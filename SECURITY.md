# Security Policy

## Security Model

Phon Designer interacts with a locally connected iPhone over USB or Wi-Fi (`usbmux`) and exposes a loopback-only API (`127.0.0.1:8765`) for the Electron desktop UI and optional MCP integrations.

Key protections built into the app:

- **Loopback-only binding:** The FastAPI backend listens strictly on `127.0.0.1` and is never exposed to the LAN or internet.
- **Per-session authentication:** On every launch, the Electron main process generates a 256-bit random token (`X-Phon-Token` / `?token=`). All `/api/*` routes (except `/api/health`) and `/ws` reject unauthenticated requests (`401` / WebSocket close `1008`) using constant-time comparison (`secrets.compare_digest`).
- **Backend identity check:** Before reusing or sending the session token, the desktop app and MCP server require the process on the port to prove it already knows the token (HMAC over a random nonce via `/api/health`). Request URLs are not logged, so tokens do not end up in logs.
- **DNS-rebinding defense:** Requests with an unexpected `Host` header (anything outside `127.0.0.1`, `localhost`, `::1`) are rejected with `403`.
- **Restricted CORS:** Only explicit local origins are permitted (`http://localhost:5173`, `http://127.0.0.1:5173`, and `null` for the packaged Electron renderer).
- **Hardened Electron renderer:** `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, strict Content-Security-Policy (CSP), navigation blocking (`will-navigate`), and `https://`-only external links.
- **Input & path validation:** Strict validation for `udid`, `bundle_id`, UxPlay AirPlay `server_name` (preventing CLI argument injection), and backup restoration paths (preventing directory traversal + 10 MB size cap).
- **Mandatory automatic backups:** Every write to the iPhone's Home Screen (manual or via MCP) saves a full snapshot backup before applying changes.
- **Zero telemetry & zero secrets:** All data, backups, and caches stay locally on the user's machine.

## Reporting a Vulnerability

If you discover a security issue, please report it privately via GitHub Security Advisories on this repository before opening a public issue.
