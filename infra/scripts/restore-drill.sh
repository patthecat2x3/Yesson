#!/usr/bin/env bash
# Yesson Clean-Container Disaster Recovery Restore Drill
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

BACKUP_DIR=""
BACKUP_ROOT="${BACKUP_ROOT:-${REPO_ROOT}/.yesson-backups}"
POSTGRES_IMAGE="${POSTGRES_IMAGE:-postgres:17-alpine}"
DRILL_POSTGRES_PORT="${DRILL_POSTGRES_PORT:-55432}"
KEEP_CONTAINER=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --backup-dir) BACKUP_DIR="$2"; shift 2 ;;
    --backup-root) BACKUP_ROOT="$2"; shift 2 ;;
    --port) DRILL_POSTGRES_PORT="$2"; shift 2 ;;
    --keep-container) KEEP_CONTAINER=1; shift ;;
    *) echo "Unknown argument: $1" >&2; exit 1 ;;
  esac
done

sha256_file() {
  local file="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "${file}" | awk '{print $1}'
  else
    shasum -a 256 "${file}" | awk '{print $1}'
  fi
}

if [[ -z "${BACKUP_DIR}" ]]; then
  BACKUP_DIR="$(find "${BACKUP_ROOT}" -mindepth 1 -maxdepth 1 -type d | sort -r | head -n 1)"
  if [[ -z "${BACKUP_DIR}" ]]; then
    echo "Error: No backup snapshots found under ${BACKUP_ROOT}" >&2
    exit 1
  fi
fi

MANIFEST_PATH="${BACKUP_DIR}/backup-manifest.json"
DUMP_PATH="${BACKUP_DIR}/postgres/yesson.dump"
BLOBS_DIR="${BACKUP_DIR}/blobs"

[[ -f "${MANIFEST_PATH}" ]] || { echo "Missing ${MANIFEST_PATH}" >&2; exit 1; }
[[ -f "${DUMP_PATH}" ]] || { echo "Missing ${DUMP_PATH}" >&2; exit 1; }

CONTAINER_NAME="yesson-restore-drill-$$"
DRILL_DB="yesson_drill"
DRILL_USER="yesson"
DRILL_PASS="yesson_drill_password"
DRILL_DB_URL="postgres://${DRILL_USER}:${DRILL_PASS}@127.0.0.1:${DRILL_POSTGRES_PORT}/${DRILL_DB}"

cleanup() {
  if [[ "${KEEP_CONTAINER}" != "1" ]]; then
    docker rm -f "${CONTAINER_NAME}" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

echo "=== Yesson Clean-Container Restore Drill ==="
echo "Snapshot: ${BACKUP_DIR}"

# [1/5] Verify dump SHA-256
echo "[1/5] Verifying dump SHA-256 integrity..."
ACTUAL_SHA="$(sha256_file "${DUMP_PATH}")"
EXPECTED_SHA="$(node -e "const m=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); console.log(m.postgres.dumpSha256);" "${MANIFEST_PATH}")"
if [[ "${ACTUAL_SHA}" != "${EXPECTED_SHA}" ]]; then
  echo "RESTORE DRILL FAIL: Dump SHA-256 mismatch (expected=${EXPECTED_SHA}, actual=${ACTUAL_SHA})" >&2
  exit 1
fi

# [2/5] Start clean ephemeral Postgres 17 container
echo "[2/5] Starting clean ephemeral container ${CONTAINER_NAME} (${POSTGRES_IMAGE} on port ${DRILL_POSTGRES_PORT})..."
docker run -d --name "${CONTAINER_NAME}" \
  -e "POSTGRES_USER=${DRILL_USER}" \
  -e "POSTGRES_PASSWORD=${DRILL_PASS}" \
  -e "POSTGRES_DB=${DRILL_DB}" \
  -p "127.0.0.1:${DRILL_POSTGRES_PORT}:5432" \
  "${POSTGRES_IMAGE}" >/dev/null

READY=0
for _ in $(seq 1 30); do
  if docker exec "${CONTAINER_NAME}" pg_isready -h 127.0.0.1 -U "${DRILL_USER}" -d "${DRILL_DB}" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 1
done
if [[ "${READY}" != "1" ]]; then
  echo "RESTORE DRILL FAIL: Ephemeral Postgres container did not become ready within 30s" >&2
  exit 1
fi

# [3/5] Restore custom dump
echo "[3/5] Restoring yesson.dump into clean Postgres container..."
docker exec -i "${CONTAINER_NAME}" pg_restore -U "${DRILL_USER}" -d "${DRILL_DB}" --no-owner --no-privileges --exit-on-error < "${DUMP_PATH}"

# [4/5] Verify table row counts + blob SHA-256 hashes
echo "[4/5] Verifying restored table row counts and blob SHA-256 checksums..."
for tbl in workspace block yjs_doc collection blob_asset permission_rule; do
  expected="$(node -e "const m=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); console.log(m.postgres.rowCounts[process.argv[2]] ?? -1);" "${MANIFEST_PATH}" "${tbl}")"
  if [[ "${expected}" -lt 0 ]]; then continue; fi
  actual="$(docker exec "${CONTAINER_NAME}" psql -U "${DRILL_USER}" -d "${DRILL_DB}" -t -A -c "SELECT COUNT(*) FROM \"${tbl}\";" | tr -d '\r ')"
  if [[ "${actual}" != "${expected}" ]]; then
    echo "RESTORE DRILL FAIL: Row count mismatch on ${tbl} (expected=${expected}, actual=${actual})" >&2
    exit 1
  fi
done

VERIFIED_BLOBS=0
if [[ -d "${BLOBS_DIR}" ]]; then
  while IFS= read -r -d '' bf; do
    base="$(basename "${bf}")"
    if [[ "${base}" == *.meta.json ]]; then continue; fi
    if [[ "${base}" =~ ^[0-9a-fA-F]{64}$ ]]; then
      actual_blob_sha="$(sha256_file "${bf}")"
      if [[ "${actual_blob_sha}" != "${base,,}" ]]; then
        echo "RESTORE DRILL FAIL: Corrupted blob ${bf} (expected=${base}, actual=${actual_blob_sha})" >&2
        exit 1
      fi
    fi
    VERIFIED_BLOBS=$((VERIFIED_BLOBS + 1))
  done < <(find "${BLOBS_DIR}" -type f -print0)
fi

# [5/5] Boot clean Yesson server check against restored DB & BlobStore
echo "[5/5] Verifying Yesson server /health against restored Postgres + BlobStore..."
(
  cd "${REPO_ROOT}"
  DATABASE_URL="${DRILL_DB_URL}" BLOB_STORE_DRIVER="local-fs" BLOB_STORE_LOCAL_DIR="${BLOBS_DIR}" \
    pnpm yesson health
)

echo "RESTORE DRILL PASS: all 5 integrity checks succeeded (verifiedBlobs=${VERIFIED_BLOBS})."
