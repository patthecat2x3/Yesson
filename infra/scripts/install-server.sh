#!/usr/bin/env bash
# Yesson 1-Command Always-On Easy Installer (ADR-0016 §6)
#
# Supports:
#   - Oracle Cloud Always-Free ARM64 Ubuntu (automatic OCI iptables 80/443 unlock)
#   - Hetzner, DigitalOcean, Linode, or generic Ubuntu 22.04/24.04 & Debian 12 VPS
#   - Home Mini-PC / Linux NAS behind CGNAT (Zero-Port-Forward Tailscale or Cloudflare Tunnel)
#
# Quick start:
#   curl -fsSL https://raw.githubusercontent.com/patthecat2x3/Yesson/main/infra/scripts/install-server.sh | sudo bash

set -euo pipefail

REPO_RAW_BASE="${YESSON_RAW_BASE:-https://raw.githubusercontent.com/patthecat2x3/Yesson}"
YESSON_VERSION="${YESSON_VERSION:-v2.1.3}"
INSTALL_DIR="${YESSON_INSTALL_DIR:-/opt/yesson}"
MODE=""
DOMAIN=""
USERCONTENT_DOMAIN=""
ACME_EMAIL=""
TAILSCALE_SUBCMD="serve"
TUNNEL_TOKEN=""
SECURITY_PRESET="medium"
NON_INTERACTIVE="false"
FORCE_ENV="false"

usage() {
  cat <<'EOF'
Yesson 1-Command Always-On Easy Installer (ADR-0016)

Options:
  --mode <domain|tailscale|cloudflare>  Deployment mode (default: interactive prompt)
  --domain <fqdn>                       Primary HTTPS domain (e.g. notes.example.com or box.tailnet.ts.net)
  --usercontent-domain <fqdn>           Isolated upload domain (default: usercontent.<domain>)
  --email <email>                       Let's Encrypt ACME email (required for --mode domain)
  --tailscale-funnel                    Use public Tailscale Funnel instead of private Tailscale Serve
  --tunnel-token <token>                Cloudflare Zero Trust Tunnel token (for --mode cloudflare)
  --version <vX.Y.Z>                    Pinned GHCR stable release tag (default: v2.1.3)
  --dir <path>                          Install directory (default: /opt/yesson)
  --preset <low|medium|high|extreme>    Security preset (default: medium)
  --non-interactive                     Fail instead of prompting if required inputs are missing
  --force-env                           Regenerate .env even if one already exists
  -h, --help                            Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode) MODE="${2:?--mode requires value}"; shift 2 ;;
    --domain) DOMAIN="${2:?--domain requires value}"; shift 2 ;;
    --usercontent-domain) USERCONTENT_DOMAIN="${2:?--usercontent-domain requires value}"; shift 2 ;;
    --email) ACME_EMAIL="${2:?--email requires value}"; shift 2 ;;
    --tailscale-funnel) TAILSCALE_SUBCMD="funnel"; shift ;;
    --tunnel-token) TUNNEL_TOKEN="${2:?--tunnel-token requires value}"; shift 2 ;;
    --version) YESSON_VERSION="${2:?--version requires value}"; shift 2 ;;
    --dir) INSTALL_DIR="${2:?--dir requires value}"; shift 2 ;;
    --preset) SECURITY_PRESET="${2:?--preset requires value}"; shift 2 ;;
    --non-interactive) NON_INTERACTIVE="true"; shift ;;
    --force-env) FORCE_ENV="true"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "[install-server] Unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
done

if [[ "$(id -u)" -ne 0 ]]; then
  echo "[install-server] Please run as root (e.g. sudo bash install-server.sh)." >&2
  exit 1
fi

ARCH="$(uname -m)"
echo "========================================================================"
echo " Yesson Always-On Server Easy Installer (${YESSON_VERSION} | arch: ${ARCH})"
echo "========================================================================"

is_oracle_cloud() {
  if [[ -r /sys/class/dmi/id/chassis_asset_tag ]] && grep -qi "OracleCloud" /sys/class/dmi/id/chassis_asset_tag 2>/dev/null; then
    return 0
  fi
  if [[ -r /sys/class/dmi/id/product_name ]] && grep -qi "Oracle" /sys/class/dmi/id/product_name 2>/dev/null; then
    return 0
  fi
  return 1
}

gen_hex() {
  local bytes="${1:-32}"
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "${bytes}"
  else
    od -An -N "${bytes}" -tx1 /dev/urandom | tr -d ' \n'
  fi
}

prompt_val() {
  local label="$1"
  local default_val="${2:-}"
  local out=""
  if [[ "${NON_INTERACTIVE}" == "true" ]]; then
    printf '%s' "${default_val}"
    return
  fi
  if [[ -n "${default_val}" ]]; then
    read -r -p "${label} [${default_val}]: " out </dev/tty
    printf '%s' "${out:-${default_val}}"
  else
    read -r -p "${label}: " out </dev/tty
    printf '%s' "${out}"
  fi
}

ensure_docker() {
  if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    echo "==> [1/6] Docker & Docker Compose v2 detected ($(docker --version))."
    systemctl enable --now docker >/dev/null 2>&1 || true
    return
  fi

  echo "==> [1/6] Installing Docker Engine & Docker Compose plugin..."
  if command -v apt-get >/dev/null 2>&1 && [[ -r /etc/os-release ]]; then
    # shellcheck disable=SC1091
    . /etc/os-release
    apt-get update -y
    apt-get install -y ca-certificates curl gnupg openssl
    install -m 0755 -d /etc/apt/keyrings
    if [[ ! -f /etc/apt/keyrings/docker.asc ]]; then
      curl -fsSL "https://download.docker.com/linux/${ID}/gpg" -o /etc/apt/keyrings/docker.asc
      chmod a+r /etc/apt/keyrings/docker.asc
      echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/${ID} ${VERSION_CODENAME} stable" \
        > /etc/apt/sources.list.d/docker.list
      apt-get update -y
    fi
    apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
    systemctl enable --now docker
  else
    curl -fsSL https://get.docker.com | sh
    systemctl enable --now docker >/dev/null 2>&1 || true
  fi
}

unlock_firewall_for_domain_mode() {
  echo "==> Configuring firewall for HTTPS (80/tcp, 443/tcp, 443/udp)..."
  if command -v ufw >/dev/null 2>&1; then
    ufw allow 22/tcp comment "SSH" >/dev/null 2>&1 || true
    ufw allow 80/tcp comment "Yesson Caddy HTTP/ACME" >/dev/null 2>&1 || true
    ufw allow 443/tcp comment "Yesson Caddy HTTPS" >/dev/null 2>&1 || true
    ufw allow 443/udp comment "Yesson Caddy HTTP/3" >/dev/null 2>&1 || true
  fi

  if is_oracle_cloud || command -v iptables >/dev/null 2>&1; then
    if is_oracle_cloud; then
      echo "    Oracle Cloud VM detected — unlocking host iptables rules for ports 80 & 443..."
    fi
    if command -v iptables >/dev/null 2>&1; then
      iptables -C INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null || iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT || true
      iptables -C INPUT -p tcp --dport 443 -j ACCEPT 2>/dev/null || iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT || true
      iptables -C INPUT -p udp --dport 443 -j ACCEPT 2>/dev/null || iptables -I INPUT 6 -m state --state NEW -p udp --dport 443 -j ACCEPT || true
      if command -v netfilter-persistent >/dev/null 2>&1; then
        netfilter-persistent save >/dev/null 2>&1 || true
      fi
    fi
  fi
}

stage_asset() {
  local rel_path="$1"
  local dest_path="$2"
  local script_dir repo_root local_src
  script_dir="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || true)"
  repo_root="$(cd "${script_dir}/../.." 2>/dev/null && pwd || true)"
  local_src="${repo_root}/${rel_path}"

  mkdir -p "$(dirname "${dest_path}")"
  if [[ -n "${repo_root}" && -f "${local_src}" ]]; then
    cp "${local_src}" "${dest_path}"
  else
    # Try pinned tag first, fall back to main if tag has not been pushed yet
    if ! curl -fsSL "${REPO_RAW_BASE}/${YESSON_VERSION}/${rel_path}" -o "${dest_path}" 2>/dev/null; then
      curl -fsSL "${REPO_RAW_BASE}/main/${rel_path}" -o "${dest_path}"
    fi
  fi
}

ensure_docker

echo "==> [2/6] Selecting Always-On Hosting Mode..."
if [[ -z "${MODE}" ]]; then
  if [[ "${NON_INTERACTIVE}" == "true" ]]; then
    echo "[install-server] ERROR: --mode is required in --non-interactive mode." >&2
    exit 1
  fi
  cat <<'EOF'
Choose how your devices will reach Yesson:
  1) Public Domain + Automatic Let's Encrypt HTTPS (Caddy) — Oracle Cloud ARM64 / Hetzner / VPS
  2) Zero-Port-Forward Tailscale (Serve Private Tailnet or Funnel Public HTTPS) — Home PC / NAS
  3) Zero-Port-Forward Cloudflare Tunnel — Home PC / NAS behind home router
EOF
  choice="$(prompt_val "Enter choice (1-3)" "1")"
  case "${choice}" in
    1) MODE="domain" ;;
    2) MODE="tailscale" ;;
    3) MODE="cloudflare" ;;
    *) echo "[install-server] Invalid choice: ${choice}" >&2; exit 1 ;;
  esac
fi

case "${MODE}" in
  domain)
    if [[ -z "${DOMAIN}" ]]; then
      DOMAIN="$(prompt_val "Primary domain (e.g. notes.example.com)")"
    fi
    if [[ -z "${DOMAIN}" ]]; then
      echo "[install-server] ERROR: --domain is required for domain mode." >&2
      exit 1
    fi
    if [[ -z "${USERCONTENT_DOMAIN}" ]]; then
      USERCONTENT_DOMAIN="$(prompt_val "Isolated uploads domain" "usercontent.${DOMAIN}")"
    fi
    if [[ -z "${ACME_EMAIL}" ]]; then
      ACME_EMAIL="$(prompt_val "Email for automatic Let's Encrypt HTTPS certificates")"
    fi
    if [[ -z "${ACME_EMAIL}" ]]; then
      echo "[install-server] ERROR: --email is required for Let's Encrypt HTTPS." >&2
      exit 1
    fi
    unlock_firewall_for_domain_mode
    ;;
  tailscale)
    if [[ -z "${DOMAIN}" ]]; then
      detected_ts=""
      if command -v tailscale >/dev/null 2>&1; then
        detected_ts="$(tailscale status --json 2>/dev/null | sed -n 's/.*"DNSName"[[:space:]]*:[[:space:]]*"\([^"]*\)\."*.*/\1/p' | head -n 1 || true)"
      fi
      DOMAIN="$(prompt_val "Tailscale MagicDNS hostname (e.g. my-box.tail1234.ts.net)" "${detected_ts:-yesson.tailnet.ts.net}")"
    fi
    USERCONTENT_DOMAIN="${USERCONTENT_DOMAIN:-${DOMAIN}}"
    if [[ "${NON_INTERACTIVE}" != "true" && "${TAILSCALE_SUBCMD}" == "serve" ]]; then
      ts_pub="$(prompt_val "Expose publicly via Tailscale Funnel? (y/N — N keeps it private to your Tailnet)" "N")"
      if [[ "${ts_pub}" =~ ^[Yy]$ ]]; then
        TAILSCALE_SUBCMD="funnel"
      fi
    fi
    ;;
  cloudflare)
    if [[ -z "${DOMAIN}" ]]; then
      DOMAIN="$(prompt_val "Public Cloudflare domain (e.g. notes.example.com)")"
    fi
    if [[ -z "${DOMAIN}" ]]; then
      echo "[install-server] ERROR: --domain is required for cloudflare mode." >&2
      exit 1
    fi
    USERCONTENT_DOMAIN="${USERCONTENT_DOMAIN:-usercontent.${DOMAIN}}"
    if [[ -z "${TUNNEL_TOKEN}" ]]; then
      TUNNEL_TOKEN="$(prompt_val "Cloudflare Zero Trust Tunnel Token (CLOUDFLARE_TUNNEL_TOKEN)")"
    fi
    ;;
  *)
    echo "[install-server] Unsupported --mode '${MODE}'. Expected domain, tailscale, or cloudflare." >&2
    exit 1
    ;;
esac

echo "==> [3/6] Staging hardened Docker Compose stack into ${INSTALL_DIR}..."
mkdir -p "${INSTALL_DIR}" "${INSTALL_DIR}/backups" "${INSTALL_DIR}/caddy"
chmod 700 "${INSTALL_DIR}" "${INSTALL_DIR}/backups"

stage_asset "infra/docker-compose.prod.yml" "${INSTALL_DIR}/docker-compose.prod.yml"
stage_asset "infra/docker-compose.tunnel.yml" "${INSTALL_DIR}/docker-compose.tunnel.yml"
stage_asset "infra/caddy/Caddyfile" "${INSTALL_DIR}/caddy/Caddyfile"
stage_asset "infra/scripts/yesson-update.sh" "${INSTALL_DIR}/yesson-update.sh"
chmod 700 "${INSTALL_DIR}/yesson-update.sh"
if [[ -d /usr/local/bin ]]; then
  ln -sf "${INSTALL_DIR}/yesson-update.sh" /usr/local/bin/yesson-update
fi

ENV_FILE="${INSTALL_DIR}/.env"
if [[ -f "${ENV_FILE}" && "${FORCE_ENV}" != "true" ]]; then
  echo "==> [4/6] Preserving existing ${ENV_FILE} (pass --force-env to regenerate secrets)."
else
  echo "==> [4/6] Generating CSPRNG secrets & writing ${ENV_FILE} (chmod 600)..."
  AUTH_SECRET="$(gen_hex 32)"
  HOST_ADMIN_TOKEN="$(gen_hex 32)"
  POSTGRES_PASSWORD="$(gen_hex 24)"

  TLS_DIRECTIVE="${ACME_EMAIL:-internal}"
  HOST_ADMIN_LOOPBACK_ONLY="false"
  HOST_ADMIN_ALLOW_LOOPBACK="false"
  if [[ "${MODE}" == "tailscale" || "${MODE}" == "cloudflare" ]]; then
    HOST_ADMIN_LOOPBACK_ONLY="true"
    HOST_ADMIN_ALLOW_LOOPBACK="true"
  fi

  cat > "${ENV_FILE}" <<EOF
# Yesson Always-On Production Environment (generated by install-server.sh)
# Keep chmod 600. NEVER commit to version control.
YESSON_INSTALL_MODE=${MODE}
YESSON_VERSION=${YESSON_VERSION}
APP_VERSION=${YESSON_VERSION}
YESSON_DOMAIN=${DOMAIN}
YESSON_USERCONTENT_DOMAIN=${USERCONTENT_DOMAIN}
YESSON_TLS_DIRECTIVE=${TLS_DIRECTIVE}
YESSON_SECURITY_PRESET=${SECURITY_PRESET}

# Fail-closed pre-migration backups & seamless native Tauri/PWA sync (ADR-0016)
AUTO_MIGRATE=true
AUTO_MIGRATE_BACKUP=true
ALLOW_NATIVE_CLIENTS=true
CORS_ALLOWED_ORIGINS=
TRUST_PROXY=1

# Cryptographic & Host Control-Plane Secrets
AUTH_SECRET=${AUTH_SECRET}
HOST_ADMIN_TOKEN=${HOST_ADMIN_TOKEN}
HOST_ADMIN_ALLOW_LOOPBACK=${HOST_ADMIN_ALLOW_LOOPBACK}
HOST_ADMIN_LOOPBACK_ONLY=${HOST_ADMIN_LOOPBACK_ONLY}

# PostgreSQL 17
POSTGRES_USER=yesson
POSTGRES_PASSWORD=${POSTGRES_PASSWORD}
POSTGRES_DB=yesson

# Optional Cloudflare Tunnel Token (used when --profile cloudflare is active)
CLOUDFLARE_TUNNEL_TOKEN=${TUNNEL_TOKEN}
EOF
  chmod 600 "${ENV_FILE}"
fi

COMPOSE_ARGS=(-f "${INSTALL_DIR}/docker-compose.prod.yml")
if [[ "${MODE}" == "tailscale" || "${MODE}" == "cloudflare" ]]; then
  COMPOSE_ARGS+=(-f "${INSTALL_DIR}/docker-compose.tunnel.yml")
fi
if [[ "${MODE}" == "cloudflare" ]]; then
  COMPOSE_ARGS+=(--profile cloudflare)
fi

echo "==> [5/6] Pulling pinned GHCR stable image (${YESSON_VERSION}) and starting Yesson..."
(
  cd "${INSTALL_DIR}"
  docker compose --env-file "${ENV_FILE}" "${COMPOSE_ARGS[@]}" pull
  docker compose --env-file "${ENV_FILE}" "${COMPOSE_ARGS[@]}" up -d
)

if [[ "${MODE}" == "tailscale" ]] && command -v tailscale >/dev/null 2>&1; then
  echo "==> Configuring Tailscale ${TAILSCALE_SUBCMD} HTTPS proxy (-> 127.0.0.1:3001 & /ws -> 127.0.0.1:1234)..."
  tailscale "${TAILSCALE_SUBCMD}" --bg --https=443 --set-path=/ws http://127.0.0.1:1234 || true
  tailscale "${TAILSCALE_SUBCMD}" --bg --https=443 http://127.0.0.1:3001 || true
fi

echo "==> [6/6] Verifying live /health..."
HEALTH_OK="false"
for _ in $(seq 1 45); do
  if (cd "${INSTALL_DIR}" && docker compose --env-file "${ENV_FILE}" "${COMPOSE_ARGS[@]}" exec -T yesson-server \
    node -e "fetch('http://127.0.0.1:3001/health').then(async (r) => { if (!r.ok) process.exit(1); const b = await r.json(); process.exit(b && b.status === 'ok' ? 0 : 1); }).catch(() => process.exit(1));" \
    >/dev/null 2>&1); then
    HEALTH_OK="true"
    break
  fi
  sleep 2
done

if [[ "${HEALTH_OK}" != "true" ]]; then
  echo "[install-server] WARNING: yesson-server did not report /health ok within 90s." >&2
  echo "  Inspect logs: cd ${INSTALL_DIR} && docker compose ${COMPOSE_ARGS[*]} logs --tail=80 yesson-server" >&2
  exit 1
fi

echo ""
echo "========================================================================"
echo " Yesson Always-On Server is LIVE (${YESSON_VERSION})"
echo "========================================================================"
echo "  App URL        : https://${DOMAIN}"
echo "  Hosting Portal : https://${DOMAIN}/hosting"
echo "  Install Dir    : ${INSTALL_DIR}"
echo "  Env Secrets    : ${ENV_FILE} (chmod 600 — retrieve HOST_ADMIN_TOKEN here)"
echo "  Safe Updater   : sudo yesson-update (backup -> pull stable tag -> /health -> auto-rollback)"
if is_oracle_cloud && [[ "${MODE}" == "domain" ]]; then
  echo "  Oracle Cloud   : Remember to allow Ingress TCP 80 & 443 in your OCI VCN Security List."
fi
if [[ "${MODE}" == "tailscale" ]] && ! command -v tailscale >/dev/null 2>&1; then
  echo "  Tailscale Next : Install Tailscale and run:"
  echo "                   tailscale ${TAILSCALE_SUBCMD} --bg --https=443 --set-path=/ws http://127.0.0.1:1234"
  echo "                   tailscale ${TAILSCALE_SUBCMD} --bg --https=443 http://127.0.0.1:3001"
fi
echo "========================================================================"
