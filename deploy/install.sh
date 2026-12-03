#!/usr/bin/env bash
# Instala/actualiza "Adivina el personaje" en un servidor Linux.
# Soporta Oracle Linux / RHEL / Rocky / Alma (dnf) y Ubuntu / Debian (apt).
# Se ejecuta EN EL SERVIDOR, como root, desde el árbol del proyecto:
#
#   sudo env DOMAIN=juego.midominio.com ADMIN_PASSWORD='clave' bash deploy/install.sh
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

if command -v dnf >/dev/null 2>&1; then PM=dnf
elif command -v yum >/dev/null 2>&1; then PM=yum
elif command -v apt-get >/dev/null 2>&1; then PM=apt
else echo "Gestor de paquetes no soportado (se esperaba dnf, yum o apt)." >&2; exit 1; fi
say "Sistema detectado: gestor de paquetes = $PM"

pkg_install() {
  if [ "$PM" = apt ]; then apt-get install -y "$@"; else "$PM" install -y "$@"; fi
}

# ── 1. Herramientas base ─────────────────────────────────────────────────────
if [ "$PM" = apt ]; then apt-get update -y; fi
# Solo lo que falte (en Oracle Linux 9 "curl-minimal" ya cubre a curl y instalar "curl" daría conflicto)
for tool in curl tar openssl; do
  command -v "$tool" >/dev/null 2>&1 || pkg_install "$tool"
done

# ── 2. Node.js 24 (node:sqlite integrado, sin flags) ─────────────────────────
node_major() { command -v node >/dev/null 2>&1 && node -p 'process.versions.node.split(".")[0]' || echo 0; }
if [ "$(node_major)" -lt 24 ]; then
  say "Instalando Node.js 24"
  if [ "$PM" = apt ]; then
    curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  else
    # En Oracle Linux 8 el módulo "nodejs" del repositorio puede tapar a NodeSource
    "$PM" module disable -y nodejs >/dev/null 2>&1 || true
    curl -fsSL https://rpm.nodesource.com/setup_24.x | bash -
  fi
  pkg_install nodejs
fi
[ "$(node_major)" -ge 24 ] || { echo "No se pudo instalar Node 24 (versión actual: $(node -v 2>/dev/null || echo ninguna))." >&2; exit 1; }

# ── 3. Caddy (proxy inverso con HTTPS automático) ────────────────────────────
# Se usa el binario oficial: funciona igual en Oracle Linux y Ubuntu, sin repos adicionales.
if ! command -v caddy >/dev/null 2>&1; then
  say "Instalando Caddy"
  case "$(uname -m)" in
    x86_64) CADDY_ARCH=amd64 ;;
    aarch64|arm64) CADDY_ARCH=arm64 ;;
    *) echo "Arquitectura no soportada: $(uname -m)" >&2; exit 1 ;;
  esac
  curl -fsSL "https://caddyserver.com/api/download?os=linux&arch=$CADDY_ARCH" -o /usr/bin/caddy
  chmod 755 /usr/bin/caddy
  caddy version
  id caddy >/dev/null 2>&1 || useradd --system --home-dir /var/lib/caddy --create-home --shell /usr/sbin/nologin caddy
  mkdir -p /etc/caddy
  cat > /etc/systemd/system/caddy.service <<'EOF'
[Unit]
Description=Caddy
After=network.target network-online.target
Requires=network-online.target

[Service]
Type=notify
User=caddy
Group=caddy
ExecStart=/usr/bin/caddy run --environ --config /etc/caddy/Caddyfile
ExecReload=/usr/bin/caddy reload --config /etc/caddy/Caddyfile --force
TimeoutStopSec=5s
LimitNOFILE=1048576
PrivateTmp=true
ProtectHome=true
ProtectSystem=full
AmbientCapabilities=CAP_NET_ADMIN CAP_NET_BIND_SERVICE

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
fi
mkdir -p /etc/caddy

# ── 4. Firewall del sistema operativo (las imágenes de Oracle solo dejan SSH) ─
if systemctl is-active --quiet firewalld 2>/dev/null; then
  firewall-cmd --permanent --add-service=http --add-service=https >/dev/null
  firewall-cmd --reload >/dev/null
elif command -v iptables >/dev/null 2>&1; then
  for port in 80 443; do
    iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p tcp --dport "$port" -j ACCEPT
  done
  if command -v netfilter-persistent >/dev/null 2>&1; then netfilter-persistent save >/dev/null
  elif [ -f /etc/sysconfig/iptables ]; then iptables-save > /etc/sysconfig/iptables; fi
fi

# ── 5. Usuario y carpetas ────────────────────────────────────────────────────
id adivina >/dev/null 2>&1 || useradd --system --home-dir /opt/adivina --shell /usr/sbin/nologin adivina
mkdir -p "$APP_DIR" "$DATA_DIR"

# ── 6. Variables de entorno (/etc/adivina.env) ───────────────────────────────
GENERATED_PW=""
if [ -n "${ADMIN_PASSWORD:-}" ] || [ ! -f "$ENV_FILE" ]; then
  PW="${ADMIN_PASSWORD:-}"
  if [ -z "$PW" ]; then
    PW="$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-16)"
    GENERATED_PW="$PW"
  fi
  case "$PW" in *\"*|*\\*|*\$*|*\`*) echo "ADMIN_PASSWORD no debe contener \" \\ \$ ni \`" >&2; exit 1;; esac
  # umask solo dentro del subshell: si no, el resto de archivos (p. ej. el Caddyfile) quedarían ilegibles
  ( umask 077
    cat > "$ENV_FILE" <<EOF
ADMIN_PASSWORD="$PW"
PORT=3000
HOST=127.0.0.1
DATA_DIR=$DATA_DIR
EOF
  )
  chmod 600 "$ENV_FILE"
fi

# ── 7. Código de la aplicación ───────────────────────────────────────────────
say "Desplegando la aplicación"
rm -rf "${APP_DIR:?}"/*
cp -a "$SRC"/. "$APP_DIR"/
rm -rf "$APP_DIR/node_modules" "$APP_DIR/data" "$APP_DIR/.git" "$APP_DIR"/*.jpeg "$APP_DIR/logo dunarp.png"
( cd "$APP_DIR" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund )
chown -R adivina:adivina /opt/adivina "$DATA_DIR"

# ── 8. Servicio systemd ──────────────────────────────────────────────────────
install -m 644 "$APP_DIR/deploy/adivina.service" /etc/systemd/system/adivina.service
systemctl daemon-reload
systemctl enable adivina >/dev/null
systemctl restart adivina

# ── 9. Caddy / dominio ───────────────────────────────────────────────────────
if [ -n "${DOMAIN:-}" ] || [ ! -f "$CADDYFILE" ] || ! grep -q reverse_proxy "$CADDYFILE"; then
  HOSTNAME_="${DOMAIN:-}"
  if [ -z "$HOSTNAME_" ]; then
    IP="$(curl -fsS https://api.ipify.org || curl -fsS https://ifconfig.me)"
    HOSTNAME_="$(echo "$IP" | tr . -).sslip.io"
    echo "Sin DOMAIN: usando $HOSTNAME_ (resuelve a $IP, sin registrar nada)"
  fi
  sed "s/__DOMAIN__/$HOSTNAME_/" "$APP_DIR/deploy/Caddyfile.template" > "$CADDYFILE"
fi
chmod 644 "$CADDYFILE" # Caddy corre como usuario "caddy" y debe poder leerlo

# SELinux (Oracle Linux/RHEL): etiquetar correctamente lo que se copió/creó
if command -v restorecon >/dev/null 2>&1; then
  restorecon -R /opt/adivina "$DATA_DIR" /etc/caddy /etc/adivina.env /etc/systemd/system 2>/dev/null || true
fi

systemctl enable caddy >/dev/null
systemctl restart caddy

# ── 10. Verificación ─────────────────────────────────────────────────────────
sleep 2
if curl -fsS http://127.0.0.1:3000/api/public >/dev/null; then
  say "Aplicación en marcha"
else
  echo "La aplicación no responde. Revisa: journalctl -u adivina -n 50 --no-pager" >&2
  exit 1
fi
systemctl is-active --quiet caddy || { echo "Caddy no arrancó. Revisa: journalctl -u caddy -n 50 --no-pager" >&2; exit 1; }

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
