# cardinal-front

The Cardinal panel: sign-in (GitHub, Google via Supabase), projects, settings, environment variables,
the live build flowchart and logs, databases and the storage meter.

Plain HTML, CSS and JavaScript in `web/`, compiled into one Rust binary of about 1 MB that serves them
with a strict Content-Security-Policy. No build step, no third-party scripts at runtime
(`web/vendor/supabase.js` is supabase-js 2.120.0, MIT).

The panel talks to `cardinal-back` on the same domain (`/api/...`); Sozu (`cardinal-proxy`) routes it.

```bash
cargo build --release
FRONT_BIND=127.0.0.1:8081 SUPABASE_URL=https://YOUR-PROJECT.supabase.co ./target/release/cardinal-front
```

`deploy/cardinal-front.service` is a systemd unit for the edge VM.

## Container (Coolify)

Every push to `main` builds `ghcr.io/heathcliffn/cardinal-front:latest` with GitHub Actions
(`Dockerfile`, `.github/workflows/image.yml`). The image is the static binary on an empty base,
listening on `0.0.0.0:8081`, running as an unprivileged user, using about 1 MB of RAM.

In Coolify: New resource → Docker Image → `ghcr.io/heathcliffn/cardinal-front:latest`,
port `8081`, environment `SUPABASE_URL=https://YOUR-PROJECT.supabase.co`.
The reverse proxy must still send `/api/*`, `/webhooks/*` and `/healthz` to cardinal-back and
everything else to this container.
