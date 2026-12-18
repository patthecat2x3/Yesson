#!/usr/bin/env bash
# Yesson Tier-3 Backup Script (PostgreSQL custom dump + Obsidian Export Mirror + Blobs + rclone sync)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

BACKUP_ROOT="${BACKUP_ROOT:-${REPO_ROOT}/.yesson-backups}"
POSTGRES_CONTAINER="${POSTGRES_CONTAINER:-yesson-postgres}"
POSTGRES_USER="${POSTGRES_USER:-yesson}"
POSTGRES_DB="${POSTGRES_DB:-yesson_dev}"
DATABASE_URL="${DATABASE_URL:-postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev}"
BLOB_STORE_LOCAL_DIR="${BLOB_STORE_LOCAL_DIR:-${REPO_ROOT}/.yesson-data/blobs}"
EXPORT_MIRROR_WORKSPACE_ID="${EXPORT_MIRROR_WORKSPACE_ID:-}"
RCLONE_REMOTE="${RCLONE_REMOTE:-}"
RCLONE_CONFIG="${RCLONE_CONFIG:-}"
SKIP_MIRROR="${SKIP_MIRROR:-0}"
SKIP_RCLONE="${SKIP_RCLONE:-0}"
DRY_RUN="${DRY_RUN:-0}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --backup-root) BACKUP_ROOT="$2"; shift 2 ;;
    --workspace) EXPORT_MIRROR_WORKSPACE_ID="$2"; shift 2 ;;
    --remote) RCLONE_REMOTE="$2"; shift 2 ;;
    --skip-mirror) SKIP_MIRROR=1; shift ;;
    --skip-rclone) SKIP_RCLONE=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    *) echo "Unknown argument: $1" >&2; exit 1 ;;
  esac
done

psql_query() {
  local sql="$1"
  if command -v psql >/dev/null 2>&1; then
    psql "${DATABASE_URL}" -t -A -c "${sql}" | tr -d '\r'
  else
    docker exec "${POSTGRES_CONTAINER}" psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -t -A -c "${sql}" | tr -d '\r'
  fi
}

sha256_file() {
  local file="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "${file}" | awk '{print $1}'
  else
    shasum -a 256 "${file}" | awk '{print $1}'
  fi
}

TIMESTAMP="$(date -u +%Y%m%d-%H%M%S)"
SNAPSHOT_DIR="${BACKUP_ROOT}/${TIMESTAMP}"
mkdir -p "${SNAPSHOT_DIR}/postgres" "${SNAPSHOT_DIR}/mirror" "${SNAPSHOT_DIR}/blobs"

echo "=== Yesson Backup (${TIMESTAMP} UTC) ==="
echo "Snapshot directory: ${SNAPSHOT_DIR}"

# [1/4] PostgreSQL custom compressed dump
echo "[1/4] Dumping PostgreSQL database (${POSTGRES_DB}) in custom compressed format..."
DUMP_PATH="${SNAPSHOT_DIR}/postgres/yesson.dump"
if command -v pg_dump >/dev/null 2>&1; then
  pg_dump "${DATABASE_URL}" -Fc -Z 9 --no-owner --no-privileges -f "${DUMP_PATH}"
else
  docker exec "${POSTGRES_CONTAINER}" pg_dump -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -Fc -Z 9 --no-owner --no-privileges > "${DUMP_PATH}"
fi

if [[ ! -s "${DUMP_PATH}" ]]; then
  echo "Error: PostgreSQL dump file is empty: ${DUMP_PATH}" >&2
  exit 1
fi
DUMP_BYTES="$(wc -c < "${DUMP_PATH}" | tr -d ' ')"
DUMP_SHA256="$(sha256_file "${DUMP_PATH}")"

# Capture table row counts
ROW_COUNTS_JSON="{"
FIRST_TBL=1
for tbl in workspace block yjs_doc collection blob_asset permission_rule; do
  exists="$(psql_query "SELECT CASE WHEN to_regclass('public.${tbl}') IS NOT NULL THEN 1 ELSE 0 END;")"
  if [[ "${exists}" == "1" ]]; then
    cnt="$(psql_query "SELECT COUNT(*) FROM \"${tbl}\";")"
  else
    cnt="-1"
  fi
  if [[ "${FIRST_TBL}" -eq 0 ]]; then ROW_COUNTS_JSON+=","; fi
  ROW_COUNTS_JSON+="\"${tbl}\":${cnt}"
  FIRST_TBL=0
done
ROW_COUNTS_JSON+="}"

# [2/4] Obsidian-compatible Export Mirror
MIRRORED_JSON="[]"
if [[ "${SKIP_MIRROR}" != "1" ]]; then
  echo "[2/4] Running Obsidian-compatible Export Mirror..."
  WS_IDS=()
  if [[ -n "${EXPORT_MIRROR_WORKSPACE_ID}" ]]; then
    WS_IDS=("${EXPORT_MIRROR_WORKSPACE_ID}")
  else
    exists="$(psql_query "SELECT CASE WHEN to_regclass('public.workspace') IS NOT NULL THEN 1 ELSE 0 END;")"
    if [[ "${exists}" == "1" ]]; then
      while IFS= read -r line; do
        [[ -n "${line}" ]] && WS_IDS+=("${line}")
      done < <(psql_query "SELECT id FROM workspace ORDER BY created_at ASC;")
    fi
  fi

  MIRRORED_ITEMS=()
  for ws_id in "${WS_IDS[@]+"${WS_IDS[@]}"}"; do
    ws_out="${SNAPSHOT_DIR}/mirror/${ws_id}"
    echo "  -> Exporting workspace ${ws_id} to ${ws_out}"
    (cd "${REPO_ROOT}" && DATABASE_URL="${DATABASE_URL}" BLOB_STORE_LOCAL_DIR="${BLOB_STORE_LOCAL_DIR}" pnpm yesson export mirror --workspace "${ws_id}" --out "${ws_out}" >/dev/null)
    MIRRORED_ITEMS+=("\"${ws_id}\"")
  done
  if [[ "${#MIRRORED_ITEMS[@]}" -gt 0 ]]; then
    MIRRORED_JSON="[$(IFS=,; echo "${MIRRORED_ITEMS[*]}")]"
  fi
else
  echo "[2/4] Skipping Export Mirror (--skip-mirror)."
fi

# [3/4] Copy local BlobStore & write manifest
echo "[3/4] Copying local BlobStore and generating SHA-256 manifest..."
BLOB_COUNT=0
BLOB_BYTES=0
if [[ -d "${BLOB_STORE_LOCAL_DIR}" ]]; then
  cp -R "${BLOB_STORE_LOCAL_DIR}/." "${SNAPSHOT_DIR}/blobs/" 2>/dev/null || true
  while IFS= read -r -d '' f; do
    if [[ "${f}" != *.meta.json ]]; then
      BLOB_COUNT=$((BLOB_COUNT + 1))
      f_bytes="$(wc -c < "${f}" | tr -d ' ')"
      BLOB_BYTES=$((BLOB_BYTES + f_bytes))
    fi
  done < <(find "${SNAPSHOT_DIR}/blobs" -type f -print0)
fi

RCLONE_SYNCED="false"
# [4/4] Sync via rclone if configured
if [[ "${SKIP_RCLONE}" != "1" && -n "${RCLONE_REMOTE}" ]]; then
  echo "[4/4] Syncing backup snapshot via rclone to ${RCLONE_REMOTE}..."
  RCLONE_FLAGS=(--checksum)
  [[ "${DRY_RUN}" == "1" ]] && RCLONE_FLAGS+=(--dry-run)
  [[ -n "${RCLONE_CONFIG}" ]] && RCLONE_FLAGS+=(--config "${RCLONE_CONFIG}")

  if command -v rclone >/dev/null 2>&1; then
    rclone sync "${SNAPSHOT_DIR}" "${RCLONE_REMOTE}/snapshots/${TIMESTAMP}" "${RCLONE_FLAGS[@]}"
    if [[ "${DRY_RUN}" != "1" ]]; then
      rclone sync "${SNAPSHOT_DIR}" "${RCLONE_REMOTE}/latest" "${RCLONE_FLAGS[@]}"
    fi
    RCLONE_SYNCED="true"
  else
    DOCKER_CFG=()
    [[ -n "${RCLONE_CONFIG}" ]] && DOCKER_CFG=(-v "${RCLONE_CONFIG}:/config/rclone/rclone.conf:ro")
    docker run --rm -v "${SNAPSHOT_DIR}:/backup:ro" "${DOCKER_CFG[@]}" rclone/rclone:latest \
      sync /backup "${RCLONE_REMOTE}/snapshots/${TIMESTAMP}" "${RCLONE_FLAGS[@]}"
    RCLONE_SYNCED="true"
  fi
else
  echo "[4/4] Skipping rclone remote sync (no RCLONE_REMOTE configured or --skip-rclone)."
fi

printf '%s  postgres/yesson.dump\n' "${DUMP_SHA256}" > "${SNAPSHOT_DIR}/SHA256SUMS.txt"
cat > "${SNAPSHOT_DIR}/backup-manifest.json" <<EOF
{
  "version": "1.0",
  "timestampUtc": "${TIMESTAMP}",
  "postgres": {
    "database": "${POSTGRES_DB}",
    "dumpFile": "postgres/yesson.dump",
    "dumpBytes": ${DUMP_BYTES},
    "dumpSha256": "${DUMP_SHA256}",
    "rowCounts": ${ROW_COUNTS_JSON}
  },
  "mirror": {
    "skipped": $([[ "${SKIP_MIRROR}" == "1" ]] && echo true || echo false),
    "workspaces": ${MIRRORED_JSON}
  },
  "blobs": {
    "count": ${BLOB_COUNT},
    "bytes": ${BLOB_BYTES}
  },
  "rclone": {
    "remote": "${RCLONE_REMOTE}",
    "synced": ${RCLONE_SYNCED},
    "dryRun": $([[ "${DRY_RUN}" == "1" ]] && echo true || echo false)
  }
}
EOF

echo "BACKUP PASS: ${SNAPSHOT_DIR} (dump=${DUMP_BYTES} bytes, blobs=${BLOB_COUNT})"
