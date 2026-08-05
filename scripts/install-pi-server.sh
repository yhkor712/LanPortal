#!/usr/bin/env bash
# Install LanPortal server on Raspberry Pi (64-bit OS, aarch64).
# Usage:
#   sudo bash install-pi-server.sh                              # download from UPDATE_BASE
#   sudo bash install-pi-server.sh ./lanportal-server-*-linux-arm64
#   sudo UPDATE_BASE=http://192.168.1.10:8090 bash install-pi-server.sh
set -euo pipefail

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  echo "Please run as root: sudo bash $0 $*" >&2
  exit 1
fi

ARCH="$(uname -m)"
if [[ "$ARCH" != "aarch64" && "$ARCH" != "arm64" ]]; then
  echo "This installer targets 64-bit Raspberry Pi (aarch64). Got: $ARCH" >&2
  echo "For 32-bit Pi OS, build with GOOS=linux GOARCH=arm GOARM=7." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN_SRC="${1:-}"
UPDATE_BASE="${UPDATE_BASE:-http://127.0.0.1:8090}"
INSTALL_BIN="/usr/local/bin/lanportal-server"
SERVICE_DST="/etc/systemd/system/lanportal-server.service"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

pick_local_binary() {
  if [[ -n "$BIN_SRC" ]]; then
    echo "$BIN_SRC"
    return
  fi
  local cand
  for cand in \
    "$SCRIPT_DIR"/lanportal-server-*-linux-arm64 \
    "$SCRIPT_DIR"/lanportal-server \
    ./lanportal-server-*-linux-arm64
  do
    # shellcheck disable=SC2086
    if compgen -G "$cand" > /dev/null; then
      # shellcheck disable=SC2086
      ls -1 $cand | sort -V | tail -n1
      return
    fi
  done
  echo ""
}

download_from_manifest() {
  local json url file
  if ! command -v curl >/dev/null 2>&1; then
    echo "curl is required to download the binary." >&2
    exit 1
  fi
  echo "==> Fetching latest manifest from $UPDATE_BASE/api/latest"
  json="$(curl -fsSL "$UPDATE_BASE/api/latest")"
  if command -v python3 >/dev/null 2>&1; then
    url="$(python3 -c 'import json,sys; d=json.load(sys.stdin); print((d.get("server",{}).get("platforms",{}).get("linux-arm64") or {}).get("file") or "")' <<<"$json")"
  else
    url="$(printf '%s' "$json" | sed -n 's/.*"linux-arm64"[^{]*{[^}]*"file"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n1)"
  fi
  if [[ -z "$url" ]]; then
    echo "manifest has no linux-arm64 server file." >&2
    exit 1
  fi
  case "$url" in
    http://*|https://*) ;;
    /*) url="${UPDATE_BASE}${url}" ;;
    *) url="${UPDATE_BASE}/files/${url}" ;;
  esac
  file="$TMP_DIR/lanportal-server"
  echo "==> Downloading $url"
  curl -fsSL "$url" -o "$file"
  echo "$file"
}

echo "==> Installing LanPortal server for Raspberry Pi"

BIN="$(pick_local_binary)"
if [[ -z "$BIN" || ! -f "$BIN" ]]; then
  BIN="$(download_from_manifest)"
fi

install -d /usr/local/bin
install -m 0755 "$BIN" "$INSTALL_BIN"
echo "    binary -> $INSTALL_BIN"

SERVICE_SRC=""
if [[ -f "$SCRIPT_DIR/lanportal-server.service" ]]; then
  SERVICE_SRC="$SCRIPT_DIR/lanportal-server.service"
elif [[ -f "./lanportal-server.service" ]]; then
  SERVICE_SRC="./lanportal-server.service"
fi

if [[ -n "$SERVICE_SRC" ]]; then
  install -m 0644 "$SERVICE_SRC" "$SERVICE_DST"
else
  cat > "$SERVICE_DST" <<'EOF'
[Unit]
Description=LanPortal LAN relay server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/local/bin/lanportal-server
Restart=on-failure
RestartSec=3
Environment=LANPORTAL_BIND_HOST=0.0.0.0
Environment=LANPORTAL_HTTP_PORT=8787
Environment=LANPORTAL_UDP_PORT=29765
Environment=LANPORTAL_TOKEN=lanportal
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
  chmod 0644 "$SERVICE_DST"
fi
echo "    unit   -> $SERVICE_DST"

if command -v ufw >/dev/null 2>&1; then
  ufw allow 8787/tcp >/dev/null || true
  ufw allow 29765/udp >/dev/null || true
  echo "    ufw    -> allowed 8787/tcp, 29765/udp"
fi

systemctl daemon-reload
systemctl enable --now lanportal-server.service

sleep 1
if curl -fsS "http://127.0.0.1:8787/health" >/dev/null 2>&1; then
  echo "==> OK  health check passed"
else
  echo "==> Started, but /health not ready yet. Check: journalctl -u lanportal-server -f" >&2
fi

IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo ""
echo "Server running. On Windows clients:"
echo "  - same LAN: auto-discover"
echo "  - or set manual host: ${IP:-<pi-ip>}  port 8787"
echo ""
echo "Manage:  systemctl status lanportal-server"
echo "Logs:    journalctl -u lanportal-server -f"
