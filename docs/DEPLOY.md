# Setting up The Secretariat

Two setups on two systems:

- **Test**: invented data, on one machine. Never use it at the conference.
- **Real**: an empty committee with your own chairs. You import your own delegations.

The specification makes the **Ubuntu server** the authoritative host. Use Windows for testing, or for the real committee only as an emergency stand-in, and not on the personal laptop.

Nothing here has been run on Ubuntu or Windows yet. Rehearse it before the conference.

## Ubuntu

### Once, for both setups

Install Node.js 24 and git:

```bash
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
```

```bash
sudo apt-get install -y nodejs git
```

```bash
node -v
```

It must say `v24`.

### Test

```bash
git clone https://github.com/kakolidas-pixel/delegate-dashboard ~/secretariat-test
```

```bash
cd ~/secretariat-test && npm ci && npm run build
```

```bash
printf 'DATABASE_PATH=./data/trial/secretariat.db\nPUBLIC_COOKIE_SECURE=false\n' > .env
```

```bash
npm run db:trial
```

```bash
npm start
```

Sign-in details are in `.secrets/trial-credentials.json`. Stop with Ctrl+C.

From your own computer, then open `http://127.0.0.1:3000/login` (Board) and `http://127.0.0.1:3001/delegate` (delegates):

```bash
ssh -L 3000:127.0.0.1:3000 -L 3001:127.0.0.1:3001 youruser@your-server
```

Stop the test before starting the real service: both use ports 3000 and 3001.

### Real

```bash
sudo mkdir -p /opt/secretariat && sudo chown $USER /opt/secretariat
```

```bash
git clone https://github.com/kakolidas-pixel/delegate-dashboard /opt/secretariat
```

```bash
cd /opt/secretariat && npm ci && npm run build
```

```bash
cp .env.example .env
```

```bash
npm run db:setup
```

It asks for each chair's username and name, then shows their passwords and the display key **once**. Write them down.

```bash
sudo cp .env /etc/secretariat.env
```

```bash
sudo useradd --system --no-create-home --shell /usr/sbin/nologin secretariat
```

```bash
sudo chown -R secretariat: /opt/secretariat
```

```bash
sudo cp /opt/secretariat/deploy/secretariat.service /etc/systemd/system/
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now secretariat
```

```bash
journalctl -u secretariat -n 30
```

The service reads `/etc/secretariat.env`. After changing it:

```bash
sudo systemctl restart secretariat
```

## Windows

Install **Node.js 24** (the `.msi` from nodejs.org, version 24, not a newer one) and **Git for Windows**. Use **Command Prompt**, not PowerShell, which may refuse to run `npm`.

```bat
node -v
```

### Test

```bat
git clone https://github.com/kakolidas-pixel/delegate-dashboard %USERPROFILE%\secretariat-test
```

```bat
cd %USERPROFILE%\secretariat-test
```

```bat
npm ci
```

```bat
npm run build
```

```bat
(echo DATABASE_PATH=./data/trial/secretariat.db& echo PUBLIC_COOKIE_SECURE=false) > .env
```

```bat
npm run db:trial
```

```bat
npm start
```

Sign-in details are in `.secrets\trial-credentials.json`. Open `http://127.0.0.1:3000/login` and `http://127.0.0.1:3001/delegate`. Stop with Ctrl+C.

### Real

```bat
git clone https://github.com/kakolidas-pixel/delegate-dashboard %USERPROFILE%\secretariat
```

```bat
cd %USERPROFILE%\secretariat
```

```bat
npm ci
```

```bat
npm run build
```

```bat
copy .env.example .env
```

```bat
npm run db:setup
```

```bat
npm start
```

Keep the window open. Closing it stops the server. It does not start again by itself after a restart.

## After the real setup, on either system

1. Sign in, open **Delegations** and import your roster (CSV columns `code,name,full_name,voting,position`).
2. Issue delegate codes there.
3. To reach the Board from other devices, set `PRIVATE_HOST` to the server's private-network address. Never expose port 3000 to the internet.
4. For delegates, point a Cloudflare Tunnel at `http://127.0.0.1:3001` only. Set `DELEGATE_PORTAL_URL` to its public address ending in `/delegate`, keep `PUBLIC_COOKIE_SECURE=true`, and restart.
5. For the crisis map, run `npm run geo:fetch` and then `npm run geo:build` once (needs the internet).
6. Back up the `data` folder.

## Updating

Back up `data` first. On Ubuntu, real setup:

```bash
sudo systemctl stop secretariat
```

```bash
sudo chown -R $USER /opt/secretariat && cd /opt/secretariat && git pull && npm ci && npm run build && sudo chown -R secretariat: /opt/secretariat
```

```bash
sudo systemctl start secretariat
```

On Windows or a test copy: stop the server, then `git pull`, `npm ci`, `npm run build`, `npm start`.
