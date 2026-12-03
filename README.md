# Kanso

A self-hosted workspace: project board, ideas, notes and a calendar. Node, Express and SQLite on the back end, React on the front end. One process, one database file.

- **Projects:** issue board per project, plus an ideas board.
- **Notes:** markdown editor. Type `[[Note title]]` to link to another note.
- **Calendar:** week and month views, repeating events, and a private link you can subscribe to from Google, Apple or Outlook calendar.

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

Sign-up is open by default. Set `ALLOW_SIGNUP=false` to close it, or `MAX_USERS` to cap the number of accounts (default 500).

Caddy:

```
kanso.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Optional systemd unit, `/etc/systemd/system/kanso.service`:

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

To back up, copy the `data` folder.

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
