# Mauli Packaging Bill — FULL application for Render

This is the complete Mauli Packaging Bill app — New Bill, Bills,
Companies, Sizes, Insights (Money), Settings — with its own real
database. It is NOT the demo: the demo was one static page showing
Sample Bill 29 and saved nothing. This app saves real bills.

Both bill types are included: the regular Wooden Packing Bill (size
boxes, HSN 4415, GST 5%) and the Parts Bill (free-text descriptions,
HSN 39239090, GST 18%, bank details in the totals block, printed in
the Bill 70 sheet layout). The 7 Bill 70 gear descriptions are seeded
into the parts list verbatim, ready to pick with one tap.

Same code as the Muse app: the React client in `client/` and the
actions in `src/actions.ts` are copies of the live app's, with only the
host glue changed (plain fetch instead of the Muse SDK, and a local
stand-in for the Drive connector — see "Drive backup" below).

## Run locally

```sh
bun install
bun ./build-client.mjs
bun ./server.ts          # http://localhost:3000
```

## Deploy on Render

1. Push this folder as its own GitHub repository.
2. On render.com: **New + → Blueprint → pick the repo.** `render.yaml`
   creates the web service `mauli-packaging-bill` (Docker, free plan,
   health check `/health`).
3. (Strongly recommended) Set the database variables below, then deploy.

Build command: *(Docker — none; the Dockerfile builds the client)*
Start command: *(Docker — `bun ./server.ts`)*

## Database

| Variable | What |
|---|---|
| `TURSO_DATABASE_URL` | libSQL URL of a Turso database made for Mauli (free at turso.tech). Bills then survive sleeps, restarts and redeploys. |
| `TURSO_AUTH_TOKEN` | That database's auth token. |

Without these two, the server uses a local SQLite file (`./data/mauli.db`).
Every function works, but Render's free tier wipes local files on
redeploy — so a no-Turso copy is only for short tests. This database is
Mauli's own; it is NOT the CEO panel's Turso database, and no data is
shared between them.

The app starts empty (no bills), exactly like production. Settings are
seeded on first use with the real Mauli Packaging header, GSTIN
27CWKPJ9755K1ZO and next bill number 30.

## Drive backup on this copy

Google Drive backup/restore runs through the Muse host connector, which
a plain Render server does not have. On this copy the Settings screen
shows Drive as not connected, and Backup/Restore answer with a plain
message saying so — nothing hangs and nothing pretends to succeed.
Drive backup keeps working in the main Muse app. Everything else —
bills, companies, sizes, insights, PDF download/print, WhatsApp share —
works fully on Render.
