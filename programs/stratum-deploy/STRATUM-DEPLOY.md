# Putting the Brinkcoin Stratum server online

`brinkcoin-stratum` is a small separate program. It accepts miners over an encrypted
connection and passes their work to the Brinkcoin online pool, which checks every share,
submits blocks and pays miners. It contains no wallet code: it cannot create, read or
send a wallet key, and it keeps no payout books.

## The rule about keys

| Secret | Where it lives | On the Stratum computer? |
| --- | --- | --- |
| Your wallet keys (`brinkcoin-data` folder) | Your own computer and your backups | **Never.** The server refuses to start next to one. |
| The pool wallet key | With the Brinkcoin site | Never needed, never asked for. |
| The certificate key (`key.pem`) | Only on the Stratum computer | Yes. Readable by the server alone. Never send, upload or commit it. |

Miners give a public BRK address only. Nobody ever needs a secret key to mine.
If someone asks you for a key "to fix the server", it is a scam.

## What you need

1. A computer that stays on, Linux (recommended) or Windows.
2. A public IPv4 address from your internet provider. If your provider shares one
   address between customers (CGNAT), ports cannot be opened: ask them for a public
   address, or use a server elsewhere.
3. Access to your router to open ports, and to the DNS records of your domain.

Opening a port at home shows your home IP address to everyone who looks up the name.

## Step 1: name and ports

1. In your domain's DNS, add an **A** record: name `stratum`, value your public IP.
   If the DNS provider offers a proxy option, turn it off for this record (DNS only).
   The website keeps its own records; do not change them.
2. On your router, forward **TCP 3333** to the Stratum computer. Also forward
   **TCP 80** to it: it is used only to obtain and renew the certificate.

## Step 2 on Linux (recommended)

Unzip the server kit, open a terminal in its folder, then:

    sudo apt install certbot
    sudo certbot certonly --standalone -d stratum.mybrinkcoin.com
    sudo ./install.sh stratum.mybrinkcoin.com

`install.sh` creates a locked-down user that owns nothing else, copies the program to
`/opt/brinkcoin-stratum`, gives it its own copy of the certificate, starts the service
and restarts it after a crash or a reboot. Renewed certificates are copied and loaded
automatically; miners stay connected.

## Step 2 on Windows

1. Unzip the server kit into its own folder, with no `brinkcoin-data` folder in it.
2. Obtain a certificate for your name as two PEM files with an ACME client for Windows
   (for example win-acme, choosing PEM files as output; follow its documentation), and
   copy them into the folder as `key.pem` and `cert.pem`. Repeat after each renewal:
   the running server loads the new files by itself.
3. Allow the port, in a terminal opened as administrator:

       netsh advfirewall firewall add rule name="Brinkcoin Stratum" dir=in action=allow protocol=TCP localport=3333

4. Double-click `start-stratum.bat`. It restarts the server if it stops. To start it
   with Windows, add a shortcut to it in the Startup folder (Win+R, `shell:startup`).

## Step 3: check it from outside

From another connection (a phone's shared connection, not your home network):

    brinkcoin-stratum check stratum.mybrinkcoin.com:3333 YOUR-BRK-ADDRESS

It must print "Certificate accepted", "The server answers Stratum" and "Work received
from the pool". Only then give the address to miners. They connect with the secure
Stratum link for your name and port 3333; the Pool page of the site shows it.

| The check says | Usual cause |
| --- | --- |
| No answer / connection refused | Port 3333 not forwarded, firewall closed, or CGNAT |
| Name not found | The DNS record is missing or still spreading (wait up to an hour) |
| Certificate problem | Certificate made for another name, or expired |
| Server closed the connection | The online pool is unreachable from the server |

## Keeping it running

- Linux log: `journalctl -u brinkcoin-stratum -f`. Each minute with a change it prints
  connections, accepted and refused shares, and connections turned away.
- Update: download the new kit and run `sudo ./install.sh your-name` again (Linux), or
  replace `brinkcoin-stratum.exe` and restart the .bat file (Windows).
- Stop: `sudo systemctl disable --now brinkcoin-stratum`, or close the window.
- Backups: nothing on this computer needs one. Balances and payouts live with the
  online pool; a lost certificate is simply requested again.

## Built-in limits, and what they do not cover

256 connections in total, 8 from one internet address, 30 seconds to name a payout
address, 2 minutes of silence, 16 KiB per message, 8 shares waiting per connection.
Without a certificate the server only listens on its own computer.
These limits stop simple abuse. They are not protection against a large attack: for
that, use a hosting provider with network protection.

Only miners that implement BrinkHash and the job format in STRATUM.md can mine here.
