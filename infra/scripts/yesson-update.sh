#!/usr/bin/env bash
# Yesson Safe Stable-Tag Updater & Automatic Rollback Script (ADR-0016 §2 & §6)
#
# Flow:
#   1. Resolves target stable SemVer tag (vX.Y.Z via argument or GitHub Releases latest)
#   2. Creates a verified pre-update PostgreSQL dump (`pg_dump -Fc -Z 9`) + `.sha256` (fails closed)
#   3. Updates `YESSON_VERSION` in `.env`, pulls pinned GHCR stable image, restarts `yesson-server`
#   4. Polls live `/health` up to 90s (allowing `AUTO_MIGRATE` to finish cleanly)
#   5. Automatically rolls back `.env`, database dump, and container image if `/health` fails
#
# Usage:
#   sudo /opt/yesson/yesson-update.sh                # Update to latest stable GitHub Release tag
#   sudo /opt/yesson/yesson-update.sh v2.1.1         # Update to a specific pinned stable tag
#   sudo /opt/yesson/yesson-update.sh --dir /srv/yesson v2.1.1

set -euo pipefail

INSTALL_DIR="${YESSON_INSTALL_DIR:-/opt/yesson}"
TARGET_VERSION=""
SKIP_DB_RESTORE_ON_ROLLBACK="false"

usage() {
  cat <<'EOF'
Usage: yesson-update.sh [--dir <install-dir>] [vX.Y.Z | --latest]

Options:
  --dir <path>   Yesson installation directory containing .env & docker-compose.prod.yml (default: /opt/yesson)
  --latest       Resolve the latest stable release tag from GitHub Releases (default when no tag is provided)
  -h, --help     Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dir)
      INSTALL_DIR="${2:?--dir requires a path}"
      shift 2
      ;;
    --latest)
      TARGET_VERSION=""
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    v[0-9]*)
      TARGET_VERSION="$1"
      shift
      ;;
    *)
      echo "[yesson-update] Unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

ENV_FILE="${INSTALL_DIR}/.env"
if [[ ! -f "${ENV_FILE}" ]]; then
  echo "[yesson-update] ERROR: ${ENV_FILE} not found. Pass --dir <install-dir>." >&2
  exit 1
fi

read_env_var() {
  local key="$1"
  local default_val="${2:-}"
  local raw
  raw="$(grep -E "^${key}=" "${ENV_FILE}" | tail -n 1 | cut -d'=' -f2- || true)"
  if [[ -n "${raw}" ]]; then
    printf '%s' "${raw}"
  else
    printf '%s' "${default_val}"
  fi
}

set_env_var() {
  local key="$1"
  local value="$2"
  local tmp_file="${ENV_FILE}.tmp.$$"
  if grep -qE "^${key}=" "${ENV_FILE}"; then
    awk -v k="${key}" -v v="${value}" '
      BEGIN { FS = "=" }
      $1 == k { print k "=" v; next }
      { print }
    ' "${ENV_FILE}" > "${tmp_file}"
  else
    cp "${ENV_FILE}" "${tmp_file}"
    printf '%s=%s\n' "${key}" "${value}" >> "${tmp_file}"
  fi
  chmod 600 "${tmp_file}"
  mv "${tmp_file}" "${ENV_FILE}"
}

PREVIOUS_VERSION="$(read_env_var YESSON_VERSION v2.2.1)"
INSTALL_MODE="$(read_env_var YESSON_INSTALL_MODE domain)"
POSTGRES_USER="$(read_env_var POSTGRES_USER yesson)"
POSTGRES_DB="$(read_env_var POSTGRES_DB yesson)"

if [[ -z "${TARGET_VERSION}" ]]; then
  echo "==> Resolving latest stable Yesson release tag from GitHub Releases..."
  TARGET_VERSION="$(
    curl -fsSL -H "Accept: application/vnd.github+json" \
      "https://api.github.com/repos/patthecat2x3/Yesson/releases/latest" \
      | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' \
      | head -n 1
  )"
  if [[ -z "${TARGET_VERSION}" ]]; then
    echo "[yesson-update] ERROR: Could not resolve latest stable tag from GitHub Releases." >&2
    exit 1
  fi
fi

if ! [[ "${TARGET_VERSION}" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "[yesson-update] ERROR: Refusing non-SemVer tag '${TARGET_VERSION}'. Only stable vX.Y.Z tags are allowed." >&2
  exit 1
fi

if [[ "${TARGET_VERSION}" == "${PREVIOUS_VERSION}" ]]; then
  echo "[yesson-update] Already on pinned stable release ${PREVIOUS_VERSION}."
  exit 0
fi

COMPOSE_ARGS=(-f "${INSTALL_DIR}/docker-compose.prod.yml")
if [[ "${INSTALL_MODE}" == "tailscale" || "${INSTALL_MODE}" == "cloudflare" ]] && [[ -f "${INSTALL_DIR}/docker-compose.tunnel.yml" ]]; then
  COMPOSE_ARGS+=(-f "${INSTALL_DIR}/docker-compose.tunnel.yml")
fi
if [[ "${INSTALL_MODE}" == "cloudflare" ]]; then
  COMPOSE_ARGS+=(--profile cloudflare)
fi

run_compose() {
  (cd "${INSTALL_DIR}" && docker compose --env-file "${ENV_FILE}" "${COMPOSE_ARGS[@]}" "$@")
}

wait_for_health() {
  local max_attempts="${1:-45}"
  local attempt
  for attempt in $(seq 1 "${max_attempts}"); do
    if run_compose exec -T yesson-server node -e \
      "fetch('http://127.0.0.1:3001/health').then(async (r) => { if (!r.ok) process.exit(1); const b = await r.json(); process.exit(b && b.status === 'ok' ? 0 : 1); }).catch(() => process.exit(1));" \
      >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  return 1
}

BACKUP_DIR="${INSTALL_DIR}/backups"
mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"
TIMESTAMP="$(date -u +%Y%m%d-%H%M%S)"
DUMP_FILE="${BACKUP_DIR}/pre-update-${TIMESTAMP}-${PREVIOUS_VERSION}.dump"
SHA_FILE="${DUMP_FILE}.sha256"

echo "==> [1/4] Creating mandatory fail-closed pre-update PostgreSQL backup (${DUMP_FILE})..."
if ! run_compose exec -T postgres pg_dump -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -Fc -Z 9 --no-owner --no-privileges > "${DUMP_FILE}"; then
  rm -f "${DUMP_FILE}"
  echo "[yesson-update] ERROR: pg_dump failed; update aborted with zero changes applied." >&2
  exit 1
fi

if [[ ! -s "${DUMP_FILE}" ]]; then
  rm -f "${DUMP_FILE}"
  echo "[yesson-update] ERROR: pg_dump produced an empty archive; update aborted." >&2
  exit 1
fi

if command -v sha256sum >/dev/null 2>&1; then
  (cd "${BACKUP_DIR}" && sha256sum "$(basename "${DUMP_FILE}")" > "${SHA_FILE}")
elif command -v shasum >/dev/null 2>&1; then
  (cd "${BACKUP_DIR}" && shasum -a 256 "$(basename "${DUMP_FILE}")" > "${SHA_FILE}")
fi
chmod 600 "${DUMP_FILE}"
[[ -f "${SHA_FILE}" ]] && chmod 600 "${SHA_FILE}"

rollback_update() {
  echo "[yesson-update] WARNING: Update to ${TARGET_VERSION} failed! Rolling back to ${PREVIOUS_VERSION}..." >&2
  set_env_var YESSON_VERSION "${PREVIOUS_VERSION}"
  set_env_var APP_VERSION "${PREVIOUS_VERSION}"

  if [[ "${SKIP_DB_RESTORE_ON_ROLLBACK}" != "true" && -s "${DUMP_FILE}" ]]; then
    echo "==> Restoring pre-update PostgreSQL dump (${DUMP_FILE})..." >&2
    run_compose stop yesson-server >/dev/null 2>&1 || true
    if run_compose exec -T postgres pg_restore -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" \
      --clean --if-exists --no-owner --no-privileges --exit-on-error < "${DUMP_FILE}"; then
      echo "==> Database restored cleanly from ${DUMP_FILE}." >&2
    else
      echo "[yesson-update] CRITICAL: pg_restore rollback reported errors. Inspect ${DUMP_FILE} manually." >&2
    fi
  fi

  run_compose up -d --no-deps yesson-server || true
  if wait_for_health 30; then
    echo "[yesson-update] Rollback succeeded: Yesson ${PREVIOUS_VERSION} is healthy again." >&2
  else
    echo "[yesson-update] CRITICAL: Rollback container did not report /health ok. Check 'docker compose logs yesson-server'." >&2
  fi
  exit 1
}

echo "==> [2/4] Pinning YESSON_VERSION=${TARGET_VERSION} and pulling GHCR stable image..."
set_env_var YESSON_VERSION "${TARGET_VERSION}"
set_env_var APP_VERSION "${TARGET_VERSION}"

if ! run_compose pull yesson-server; then
  SKIP_DB_RESTORE_ON_ROLLBACK="true"
  rollback_update
fi

echo "==> [3/4] Restarting yesson-server (AUTO_MIGRATE runs fail-closed pre-migration backup if needed)..."
if ! run_compose up -d --no-deps yesson-server; then
  rollback_update
fi

echo "==> [4/4] Verifying live /health on ${TARGET_VERSION}..."
if ! wait_for_health 45; then
  rollback_update
fi

echo "==> SUCCESS: Yesson upgraded cleanly from ${PREVIOUS_VERSION} -> ${TARGET_VERSION}."
echo "    Pre-update backup retained at: ${DUMP_FILE}"
