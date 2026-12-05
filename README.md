# Kanso

A self-hosted workspace: project board, ideas, notes and a calendar. Node, Express and SQLite on the back end, React on the front end. One process, one database file.

- **Projects:** issue board per project, plus an ideas board.
- **Notes:** markdown editor. Type `[[Note title]]` to link to another note.
- **Calendar:** week and month views, repeating events, and a private link you can subscribe to from Google, Apple or Outlook calendar.
- **Recently deleted:** deleted notes and projects are kept for 90 days (up to 25 MB per account) and can be restored with everything linked to them.

## Run it locally

Needs Node 20+.

```
npm install
npm run local
```

Open http://localhost:3000 and create an account. Data is stored in `./data`.

## Run it on a server

```
npm install
npm run build
npm start
```

Kanso listens on `127.0.0.1:3000`. Put a reverse proxy with HTTPS in front of it and copy `.env.example` to `.env`. Set `TRUST_PROXY=1` so it sees real visitor IPs (needed for rate limiting).

Sign-up is open by default. Set `ALLOW_SIGNUP=false` to close it, or `MAX_USERS` to cap the number of accounts (default 500). Admins can also open or close sign-ups from the Admin page.

Caddy (gets HTTPS automatically):

```
kanso.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

nginx, in `/etc/nginx/sites-available/kanso` (link it into `sites-enabled`):

```nginx
server {
    listen 80;
    server_name kanso.example.com;

    client_max_body_size 5m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Then get a certificate. certbot adds the HTTPS settings and the redirect for you:

```
sudo certbot --nginx -d kanso.example.com
sudo nginx -t && sudo systemctl reload nginx
```

Proxy everything to Kanso. Don't serve the project folder with nginx, because it contains `.env` and your database. If you change the port (`PORT` in `.env`), change it in the proxy config too.

To keep it running and start it on boot, create `/etc/systemd/system/kanso.service`. Do this after `npm install` and `npm run build`, and after copying `.env.example` to `.env`. Replace `/opt/kanso` with the full path to your Kanso folder (run `pwd` in it; `~` doesn't work here), and set `User` to your Linux username (`whoami`). If `which node` isn't `/usr/bin/node`, use that path in `ExecStart`.

```ini
[Unit]
Description=Kanso
After=network.target

[Service]
WorkingDirectory=/opt/kanso
EnvironmentFile=/opt/kanso/.env
ExecStart=/usr/bin/node server/index.js
Environment=NODE_ENV=production
User=kanso
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

Then:

```
sudo systemctl daemon-reload
sudo systemctl enable --now kanso
sudo systemctl status kanso
```

Logs: `journalctl -u kanso -f`

To back up, copy the `data` folder.

## Admin

To make yourself the first admin, put your email in `.env` and restart:

```
ADMIN_EMAILS=you@example.com
```

Accounts listed there become admins when the server starts or when they sign in, and can't be demoted from the site. You can also manage admins from the command line: `npm run admin add you@example.com`, `npm run admin remove you@example.com`, or `npm run admin list`.

Admins get an Admin link in the sidebar. From there they can manage accounts (make admin, disable, change email, set a password or send a reset link, sign out everywhere, reset settings, view a user's projects, notes and calendar), post news that everyone sees under News, open or close sign-ups, and see a log of every admin action.

## Updates

Kanso checks GitHub for a newer version every 6 hours and shows admins a notice when one is out (or when the check fails). Turn it off with `UPDATE_CHECK=false` in `.env` or under Admin → Settings. To update:

```
cd ~/Kanso && git pull && npm install && npm run build && sudo systemctl restart kanso
```

Admin → Settings can also change the site address, account limit and email settings without editing `.env`. A value set there overrides `.env` until you switch it back.

## Email (optional)

Only used for password reset links and the code when you change your email. Without it, those links and codes are printed in the server log.

Any SMTP provider works. Verify your sending address with the provider, then set these in `.env` and restart:

```
APP_URL=https://kanso.example.com
SMTP_HOST=mail.smtp2go.com
SMTP_PORT=587
SMTP_USER=your-smtp-user
SMTP_PASS=your-smtp-password
MAIL_FROM="Kanso <noreply@example.com>"
```

Use `SMTP_SECURE=true` for port 465. Host names for other providers are listed in `.env.example`.

## License

MIT, see [LICENSE](LICENSE).
