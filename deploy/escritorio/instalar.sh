#!/usr/bin/env bash
# Instala o escritório da agência num Ubuntu 24.04 limpo (Hostinger KVM). Rodar como root:
#   DOMINIO=escritorio.exemplo.com bash instalar.sh
# Pode rodar de novo à vontade (atualiza o código e reinicia). Variáveis opcionais: REPO, RAMO.
set -euo pipefail

DOMINIO="${DOMINIO:-}"
REPO="${REPO:-https://github.com/rafaeluciani/habblaud.git}"
RAMO="${RAMO:-escritorio}"
APP=/opt/habblaud
ENV_FILE=/etc/habblaud/escritorio.env

if [[ $EUID -ne 0 ]]; then echo "rode como root (sudo bash instalar.sh)"; exit 1; fi
if [[ -z "$DOMINIO" && -f $ENV_FILE ]]; then
  # rodando de novo sem DOMINIO: mantém o domínio da instalação anterior (senão o Caddy trocaria para o sslip)
  DOMINIO=$(sed -n 's/^HABBLAUD_ALLOWED_HOSTS=//p' "$ENV_FILE" | head -n 1 | cut -d, -f1 | tr -d "\"' ")
  if [[ -n "$DOMINIO" ]]; then echo "DOMINIO não informado: usando $DOMINIO (da configuração existente)"; fi
fi
if [[ -z "$DOMINIO" ]]; then
  IP=$(curl -fsS https://api.ipify.org || hostname -I | awk '{print $1}')
  DOMINIO="${IP//./-}.sslip.io"
  echo "DOMINIO não informado: usando $DOMINIO (aponta para este IP automaticamente)"
fi

echo "== pacotes"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl git ufw fail2ban debian-keyring debian-archive-keyring apt-transport-https ca-certificates gnupg

node_velho() {
  local v maior menor
  v=$(node -v | tr -d v | cut -d. -f1,2)
  maior=${v%%.*}
  menor=${v#*.}
  (( maior < 22 || (maior == 22 && menor < 12) ))
}
if ! command -v node >/dev/null || node_velho; then
  echo "== Node 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

if ! command -v caddy >/dev/null; then
  echo "== Caddy"
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

echo "== usuário e pastas"
id -u escritorio >/dev/null 2>&1 || useradd --system --create-home --home-dir /home/escritorio --shell /usr/sbin/nologin escritorio
mkdir -p /srv/escritorio/dados/usage /srv/escritorio/maquinas /etc/habblaud
chown -R escritorio:escritorio /srv/escritorio /home/escritorio
chmod 750 /srv/escritorio

echo "== código"
if [[ -d $APP/.git ]]; then
  # a pasta é do usuário escritorio; sem isto o git (como root) recusa por "dubious ownership"
  git config --global --get-all safe.directory | grep -qxF "$APP" || git config --global --add safe.directory "$APP"
  git -C "$APP" fetch --depth 1 origin "$RAMO"
  git -C "$APP" checkout -q FETCH_HEAD
else
  git clone --depth 1 --branch "$RAMO" "$REPO" "$APP"
fi
cd "$APP"
# --include=dev: o build e o escritorio:hash (tsx) precisam delas mesmo com NODE_ENV=production no shell
npm ci --include=dev --no-audit --no-fund
npm run build
chown -R escritorio:escritorio "$APP"

if [[ ! -f $ENV_FILE ]]; then
  echo "== configuração inicial"
  sed "s/DOMINIO_AQUI/$DOMINIO/g" deploy/escritorio/escritorio.env.exemplo > "$ENV_FILE"
  chmod 600 "$ENV_FILE"
fi

echo "== systemd"
cp deploy/escritorio/habblaud.service /etc/systemd/system/habblaud.service
systemctl daemon-reload
systemctl enable habblaud >/dev/null

echo "== Caddy"
sed "s/DOMINIO_AQUI/$DOMINIO/g" deploy/escritorio/Caddyfile > /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile
systemctl enable caddy >/dev/null
systemctl restart caddy

echo "== firewall"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null
systemctl enable fail2ban >/dev/null
systemctl restart fail2ban

if grep -Eq '^[^#]*HASH_AQUI' "$ENV_FILE"; then
  echo
  echo "FALTA: edite $ENV_FILE e troque cada HASH_AQUI_... INTEIRO pela linha que 'npm run escritorio:hash -- --name <nome>'"
  echo "imprime (ela já vem com o nome na frente: rafael:scrypt:...)."
  echo "Depois: systemctl restart habblaud && journalctl -u habblaud -f"
else
  systemctl restart habblaud
  sleep 2
  systemctl --no-pager --lines=5 status habblaud || true
  echo
  echo "Pronto: https://$DOMINIO"
fi
