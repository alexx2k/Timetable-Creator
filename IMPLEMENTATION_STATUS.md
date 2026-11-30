# Timetable Creator 3.0 beta

## Milestone and deployment

- Foundation through recovery and polish are implemented on `feature/collaborative-workspaces`.
- Build **3.0 beta 3** is live at <https://timetable.alexbalsillie.com/beta>. The separate Worker is `timetable-collaborative-beta`, with one SQLite Durable Object namespace and an object per centre. Separate objects in that namespace handle login throttling.
- The production custom domain Worker remains the origin. Cloudflare routes only the exact `/beta` path and `/beta/*` to the beta Worker. Its workers.dev and preview URLs are disabled.
- Latest deployed code commit is `cd5a790c691a2910dda73e261a449df17203880a`. Cloudflare deployment ID is `97c81cd58b664ca5a791c505436e6712`. Use `git rev-parse HEAD` for the current checkout, including this status update.
- Synthetic bookings only. The initial East Sands Cloudflare smoke write was removed from the active timetable after verification.

## Functionality

- Passphrase sign-in for all nine existing named leisure centre presets, with a logout action, eight-hour sessions, per-address throttling and same-origin checks. Shared passphrases identify the centre only.
- Separate pool tabs with new, rename, duplicate, order, archive and restore. A centre starts with one empty Main Pool. Cupar's documented midday closure is supported. Hours are sourced from [FSLT's venue pages](https://www.fifeleisure.org.uk/locations/) and configured in `beta/presets.mjs`. Defaults describe the venue's operating span. Swimming sessions and member-only periods are managed in the timetable.
- Booking, type, day and setting edits are stored as independently versioned entities. The Worker checks the authenticated centre, and the Durable Object compares the expected revision of each entity. An atomic transaction writes the changes, deduplication receipt and history. Its output gate holds the acknowledgement and WebSocket broadcast until the write is durable.
- The browser queues completed editor changes. WebSockets use the Hibernation API and carry a snapshot on connect and deltas afterwards. Session validity is checked before sending change data and expired sessions are closed using the Durable Object alarm. Disconnected editing is disabled. The tab retains pending edits across refresh, and rejected edits can be downloaded for review.
- Current, selected and all active pool printing use the existing renderer and the last acknowledged workspace snapshot. V2 and older timetable files can be explicitly imported as another pool or replace the current timetable. Individual JSON export is available. Legacy browser autosaves are preserved.
- Persistent history keeps the last 120 workspace revisions. A restoration creates a new revision for the selected pool's timetable content. Undo and redo apply personal, entity-level edits, with revision checks. Pool management changes appear in the history, and archives can be reversed in Archived timetables.

## Tests

- Local Workers integration covers authentication, isolation, expiry, credential rotation, revocation, persisted storage across a runtime reload, no duplicate initialisation, simultaneous separate edits, stale same-entity edits, validation, deduplication, live delivery, pool operations and history restoration.
- Live Cloudflare smoke verified the login page and unauthenticated API, two independent East Sands sessions, Cupar isolation, a synthetic write and cross-session WebSocket delivery, and WebSocket close on logout. Workspace revisions survived the beta update. The production homepage body matched the pre-deployment SHA-256 and the production Worker version stayed the same.
- Chromium passed the beta workflow and all four original browser tests. The executor needed a font fixture because system fonts were unavailable to Chromium. The beta browser test covered live booking drag creation, personal undo/redo while keeping a peer change, pool creation, V2 replacement, history, offline controls and reconnection. PDF inspection confirmed one, two and three A4 landscape pages for the three print options, logos on all pages in the print-all run, and no editor controls. Sample pages were inspected visually.

## Known limits and decisions

- Windows Edge and Chrome on the reception PCs have yet to be exercised. The beta uses free-tier-capable Workers and SQLite Durable Objects. No R2 bucket, paid add-on or billing change. Quotas are shared at the account level.
- Up to 12 pools, including archives, and 512 bookings and 64 types per pool. One optional within-day closure is supported. The Hibernation socket reports connected browsers and omits per-booking cursors.
- Centre defaults are configured in source. Personal settings and pending browser edits stay local to the browser. Closing the tab can clear session storage. Export or wait for acknowledgement before closing a tab with edits in progress.
- The beta and production use the same browser origin. The beta has an independent cookie scoped to `/beta`, separate server storage, secrets and routes. Scripts running on that origin are inside the same browser security boundary.
- Inputs and credentials are designed for a staff demo. Shared credentials omit individual account attribution. Microsoft Entra ID or staff accounts can be added behind the Worker authentication layer.

## Running and resuming

1. Check out `feature/collaborative-workspaces` with Node.js 22 or later. Run `npm ci`, then `npx playwright install chromium`. Install Poppler's `pdfinfo`, `pdftotext`, and `pdfimages` for PDF assertions.
2. Run `npm run test:beta`. Run `npm run dev:beta` for a locally persisted workspace at `http://localhost:8787/beta/`. The local credentials are written to the ignored `.beta-local/passphrases.json`.
3. To rotate the live credentials, run `node beta/credentials.mjs` with a private output directory outside the repository. In the Cloudflare dashboard open `timetable-collaborative-beta` → Settings → Variables and Secrets. Replace the encrypted `BETA_CREDENTIALS` value with the complete contents of `verifiers.json`. Keep the passphrases file private. Rotation invalidates existing sessions and leaves timetable data intact.
4. To update the beta Worker, set `CLOUDFLARE_ACCOUNT_ID` and a Workers Scripts Write `CLOUDFLARE_API_TOKEN`, then run `node beta/deploy.mjs` after testing. The uploader targets only the beta Worker and retains its secret and SQLite binding. The Cloudflare route configuration is already in place. Run `npm run build:beta` to generate the bundle without deploying.
