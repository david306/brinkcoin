#!/usr/bin/env bash
# Installs the Brinkcoin Stratum server as a service on Linux.
# Usage: sudo ./install.sh stratum.example.com
# Run it again after downloading a newer version: it replaces the program and restarts it.
set -euo pipefail
host="${1:-}"
[ -n "$host" ] || { echo "Usage: sudo ./install.sh stratum.example.com"; exit 1; }
[ "$(id -u)" = 0 ] || { echo "Run this with sudo."; exit 1; }
here="$(cd "$(dirname "$0")" && pwd)"
live="/etc/letsencrypt/live/$host"
if [ ! -f "$live/privkey.pem" ] || [ ! -f "$live/fullchain.pem" ]; then
  echo "No certificate for $host yet. Get one first (port 80 must reach this computer):"
  echo "  sudo certbot certonly --standalone -d $host"
  exit 1
fi
if [ -e "$here/brinkcoin-data" ] || [ -e /opt/brinkcoin-stratum/brinkcoin-data ]; then
  echo "A brinkcoin-data folder (wallets) is next to the server. Move it to another computer first."
  exit 1
fi

id brinkcoin-stratum >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin brinkcoin-stratum
install -d -m 755 /opt/brinkcoin-stratum
install -m 755 "$here/brinkcoin-stratum" /opt/brinkcoin-stratum/brinkcoin-stratum
install -d -m 750 -o brinkcoin-stratum -g brinkcoin-stratum /etc/brinkcoin-stratum

# Copies the certificate where the service user can read it, now and after each renewal.
hook=/etc/letsencrypt/renewal-hooks/deploy/brinkcoin-stratum.sh
install -d -m 755 "$(dirname "$hook")"
cat > "$hook" <<HOOK
#!/usr/bin/env bash
set -euo pipefail
[ -z "\${RENEWED_LINEAGE:-}" ] || [ "\$RENEWED_LINEAGE" = "$live" ] || exit 0
install -m 600 -o brinkcoin-stratum -g brinkcoin-stratum "$live/privkey.pem" /etc/brinkcoin-stratum/key.pem
install -m 644 -o brinkcoin-stratum -g brinkcoin-stratum "$live/fullchain.pem" /etc/brinkcoin-stratum/cert.pem
HOOK
chmod 755 "$hook"
"$hook"

install -m 644 "$here/brinkcoin-stratum.service" /etc/systemd/system/brinkcoin-stratum.service
systemctl daemon-reload
systemctl enable brinkcoin-stratum >/dev/null
systemctl restart brinkcoin-stratum

if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then ufw allow 3333/tcp >/dev/null; fi

sleep 2
systemctl --no-pager --lines=5 status brinkcoin-stratum || true
echo
echo "Installed. Check it from another network:"
echo "  ./brinkcoin-stratum check $host:3333 YOUR-BRK-ADDRESS"
echo "Follow it with: journalctl -u brinkcoin-stratum -f"
