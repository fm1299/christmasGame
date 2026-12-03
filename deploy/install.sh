#!/usr/bin/env bash
# Instala/actualiza "Adivina el personaje" en un servidor Ubuntu/Debian (probado para Oracle Cloud).
# Se ejecuta EN EL SERVIDOR, como root, desde el árbol del proyecto:
#
#   sudo DOMAIN=juego.midominio.com ADMIN_PASSWORD='clave' bash deploy/install.sh
#
# Es idempotente: la primera vez provisiona todo; las siguientes solo actualiza el código.
#   DOMAIN          (opcional) dominio para HTTPS. Si falta y es la 1ª vez, usa <ip>.sslip.io
#   ADMIN_PASSWORD  (opcional) si falta y es la 1ª vez, se genera una al azar y se imprime
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "Ejecuta con sudo." >&2; exit 1; }

SRC="$(cd "$(dirname "$0")/.." && pwd)"
APP_DIR=/opt/adivina/app
DATA_DIR=/var/lib/adivina
ENV_FILE=/etc/adivina.env
CADDYFILE=/etc/caddy/Caddyfile
export DEBIAN_FRONTEND=noninteractive

say() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }

# ── 1. Node.js 24 (node:sqlite integrado, sin flags) ─────────────────────────
node_major() { command -v node >/dev/null 2>&1 && node -p 'process.versions.node.split(".")[0]' || echo 0; }
if [ "$(node_major)" -lt 24 ]; then
  say "Instalando Node.js 24"
  apt-get update -y
  apt-get install -y curl ca-certificates gnupg
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi

# ── 2. Caddy (proxy inverso con HTTPS automático) ────────────────────────────
if ! command -v caddy >/dev/null 2>&1; then
  say "Instalando Caddy"
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

# ── 3. Firewall del sistema operativo (las imágenes de Oracle bloquean todo salvo SSH) ──
if command -v iptables >/dev/null 2>&1; then
  for port in 80 443; do
    iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p tcp --dport "$port" -j ACCEPT
  done
  if command -v netfilter-persistent >/dev/null 2>&1; then netfilter-persistent save >/dev/null; fi
fi

# ── 4. Usuario y carpetas ────────────────────────────────────────────────────
id adivina >/dev/null 2>&1 || useradd --system --home-dir /opt/adivina --shell /usr/sbin/nologin adivina
mkdir -p "$APP_DIR" "$DATA_DIR"

# ── 5. Variables de entorno (/etc/adivina.env) ───────────────────────────────
GENERATED_PW=""
if [ -n "${ADMIN_PASSWORD:-}" ] || [ ! -f "$ENV_FILE" ]; then
  PW="${ADMIN_PASSWORD:-}"
  if [ -z "$PW" ]; then
    PW="$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-16)"
    GENERATED_PW="$PW"
  fi
  case "$PW" in *\"*|*\\*|*\$*|*\`*) echo "ADMIN_PASSWORD no debe contener \" \\ \$ ni \`" >&2; exit 1;; esac
  umask 077
  cat > "$ENV_FILE" <<EOF
ADMIN_PASSWORD="$PW"
PORT=3000
HOST=127.0.0.1
DATA_DIR=$DATA_DIR
EOF
  chmod 600 "$ENV_FILE"
fi

# ── 6. Código de la aplicación ───────────────────────────────────────────────
say "Desplegando la aplicación"
rm -rf "${APP_DIR:?}"/*
cp -a "$SRC"/. "$APP_DIR"/
rm -rf "$APP_DIR/node_modules" "$APP_DIR/data" "$APP_DIR/.git" "$APP_DIR"/*.jpeg "$APP_DIR/logo dunarp.png"
( cd "$APP_DIR" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund )
chown -R adivina:adivina /opt/adivina "$DATA_DIR"

# ── 7. Servicio systemd ──────────────────────────────────────────────────────
install -m 644 "$APP_DIR/deploy/adivina.service" /etc/systemd/system/adivina.service
systemctl daemon-reload
systemctl enable adivina >/dev/null
systemctl restart adivina

# ── 8. Caddy / dominio ───────────────────────────────────────────────────────
if [ -n "${DOMAIN:-}" ] || [ ! -f "$CADDYFILE" ] || ! grep -q reverse_proxy "$CADDYFILE"; then
  HOSTNAME_="${DOMAIN:-}"
  if [ -z "$HOSTNAME_" ]; then
    IP="$(curl -fsS https://api.ipify.org || curl -fsS https://ifconfig.me)"
    HOSTNAME_="$(echo "$IP" | tr . -).sslip.io"
    echo "Sin DOMAIN: usando $HOSTNAME_ (resuelve a $IP, sin registrar nada)"
  fi
  sed "s/__DOMAIN__/$HOSTNAME_/" "$APP_DIR/deploy/Caddyfile.template" > "$CADDYFILE"
fi
systemctl enable caddy >/dev/null
systemctl restart caddy

# ── 9. Verificación ──────────────────────────────────────────────────────────
sleep 2
if curl -fsS http://127.0.0.1:3000/api/public >/dev/null; then
  say "Aplicación en marcha"
else
  echo "La aplicación no responde. Revisa: journalctl -u adivina -n 50 --no-pager" >&2
  exit 1
fi

SITE="$(awk 'NR==1{print $1}' "$CADDYFILE")"
echo
echo "  Jugadores : https://$SITE/"
echo "  Pantalla  : https://$SITE/pantalla"
echo "  Admin     : https://$SITE/admin"
if [ -n "$GENERATED_PW" ]; then
  echo
  echo "  Contraseña de admin generada (guárdala, no se vuelve a mostrar): $GENERATED_PW"
fi
echo "  (El certificado HTTPS puede tardar ~1 minuto en emitirse la primera vez.)"
echo
