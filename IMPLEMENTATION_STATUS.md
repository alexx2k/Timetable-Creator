# Timetable Creator staff beta

## 3.1.0 · Advanced timetable management

- Released on 1 December 2026 to the existing `timetable-collaborative-beta` Worker. Deployment `986218af-3450-44a3-be6d-b4d16661939f` serves version `ad27ee52-bcc9-4130-83cb-72e7b973acf9` on the original beta routes.
- [Staff and rollout guide](BETA_MANAGEMENT.md) covers version recovery, seasonal programme approval, temporary changes, QR codes and dated printing.
- [Validation run](https://github.com/alexx2k/Timetable-Creator/actions/runs/46552932230) passed the original, collaborative, publication and management suites using isolated data. After deployment, the beta sign-in page reported 3.1.0 and the existing demo embed rendered its dated grid and both format controls.
- The production Worker version and `main` commit matched their values before rollout.

## Earlier 3.0 beta releases

## Published timetable formats

- Build **3.0 beta 6** (`3.0.0-beta.6`) defaults to an editor-style grid on public links, embeds and staff previews. **List view** switches to the original published layout. Both views use the same publication and retain Today and Full week controls. The selected format persists while an open page receives updates.
- The grid shows published session times, colours, pool coverage and closed periods. Small screens start on Today and the grid scrolls horizontally.
- New publications store the grid interval, lane count and session positions alongside the existing customer fields. Older publications use a 15-minute grid and infer lane count from published sessions, with a minimum of four. A fresh publication uses the draft’s exact settings. No draft reads are needed for either customer view.
- Build commit `370d720cf25e3ba72fd6b457c80c52253a61b38f` is live at <https://timetable.alexbalsillie.com/beta/>. Cloudflare beta deployment `71349c5b-f71c-41f3-bf81-e4c142e5cd76` serves Worker version `20b57900-aeb2-43b6-9219-89cec84baf1e`.
- The full beta suite passed. Chromium verified both formats in staff previews and public embeds, lane positions, mobile scrolling and update behaviour. The existing live demo publication worked in both formats on mobile and inside the original cross-origin embed. The production homepage checksum and Worker version matched the previous values.

## Direct staff sign-in links

- Build **3.0 beta 5** (`3.0.0-beta.5`) accepts links in the form `/beta/#PASS_PHRASE`, with the passphrase URL-encoded. It opens the corresponding centre using the existing sign-in endpoint. When the browser already has a staff session, a valid link switches it to the requested centre.
- The page removes the fragment before sending the sign-in request. Invalid links show an error and manual sign-in is available as before. Each link grants the same access as its passphrase and inherits passphrase rotation.
- Local Chromium verified signed-out and signed-in links, the redirect for a link without a trailing slash, URL cleanup before the POST, and malformed and incorrect passphrases. The complete beta test suite passed, including the publishing and embed checks.
- Build commit `11e5aa7247406ba48f2cb916953ddefd144231c7` went live at <https://timetable.alexbalsillie.com/beta/>. Cloudflare beta deployment `88d73887-f16e-4aea-9eed-e20e6d0a4394` serves Worker version `af2d9059-269f-4e2d-8e1b-c94c007fb4f0` using the existing beta settings and staff credentials.
- Live Chromium opened Cupar directly from its link, confirmed the fragment was removed before the POST, then signed out. The synthetic publication stayed available. The production homepage checksum, production Worker version and GitHub `main` matched the pre-deployment values.

## Draft publishing and public embeds

- Build **3.0 beta 4** (`3.0.0-beta.4`) is on `feature/published-timetable-embeds`, based on `0b67c768fc2f8bf26b2ebcf28c9a63e6f9a12ada` from the collaborative branch.
- Build commit `2dafa65af015922ea9255060ec5710763b28472a` went live at <https://timetable.alexbalsillie.com/beta> on `timetable-collaborative-beta`. The beta 4 Cloudflare deployment was `37dac994-de7e-4cbb-bc46-fd455134e3a6`, version `bfbcfa10-ef7b-4cbf-9880-8315c9d15cdf`. It uses the original beta SQLite namespace and staff credential binding.
- Open **Preview & publish** from the selected pool. The preview uses the customer renderer, compares the saved draft to the current publication, and expires after 15 minutes. Confirmation checks the preview against both the pool's draft revision and the current publication. Other pools' draft changes can continue while the preview is open.
- Each centre's existing SQLite Durable Object stores up to six publications per pool. Restoring the previous publication appends a history entry and leaves the draft intact. Pool renames and archives in the editor leave the current publication live. A new publication can change the public title at the original URL.
- Staff can copy the pool or centre link and iframe code. A pool URL uses its stable pool ID. The centre page shows published pools in alphabetical order. The standalone and framed customer views use the same data and refresh every 20 seconds while open. The Today view uses Europe/London. Public embeds accept HTTPS parent pages, with HTTP enabled for local testing.
- Public responses expose the pool ID and published name, title, subtitle, address, admissions text, hours, and customer session information. Booking IDs, editor settings, authentication and both histories stay private. Existing centre timetables start unpublished.
- Local checks passed for the Worker suite, beta browser and PDF regression, publication browser suite, and all four original browser regressions. Chromium needed a local fontconfig fixture for usable text and PDFs.
- The browser suite used two independent staff sessions and a separate unauthenticated page and iframe. It verified draft privacy, stale-preview rejection in the UI and API, London-local mobile defaults, copy actions, stable pool URLs after rename, auto-updates on publication and restore, published-only centre tabs, and draft equality before and after restoration.
- The live synthetic test used two independent staff sessions and a Chromium iframe hosted on a separate HTTPS test origin. The open embed picked up the first publication in **6 seconds**. Live checks also passed for stale-preview rejection, stable links through renaming, restore, and staff API access control. The temporary demo credential was removed and returned HTTP 401 in a follow-up test.
- [Synthetic public pool](https://timetable.alexbalsillie.com/beta/public/demo/2b751775-647a-477d-9a4c-cb7de92b1623) and [synthetic centre view](https://timetable.alexbalsillie.com/beta/public/demo) are live. All nine real centre publication endpoints returned HTTP 404. The production homepage SHA-256 matched the pre-deployment body and its Worker version stayed at `f26725d1-158f-43db-b6e2-28052b9e021e`. GitHub `main` stayed at `04cb3d23527ac2f9997186343afc74b0e32d0ed8`.

The demonstration uses this iframe.

```html
<iframe src="https://timetable.alexbalsillie.com/beta/embed/demo/2b751775-647a-477d-9a4c-cb7de92b1623" title="Pool timetable" width="100%" height="720" loading="lazy" sandbox="allow-scripts allow-same-origin" style="border:0"></iframe>
```

## Earlier collaborative beta milestone and deployment

- Foundation through recovery and polish are implemented on `feature/collaborative-workspaces`.
- Build **3.0 beta 3** went live at <https://timetable.alexbalsillie.com/beta>. The separate Worker is `timetable-collaborative-beta`, with one SQLite Durable Object namespace and an object per centre. Separate objects in that namespace handle login throttling.
- The production custom domain Worker remains the origin. Cloudflare routes only the exact `/beta` path and `/beta/*` to the beta Worker. Its workers.dev and preview URLs are disabled.
- The deployed code commit for beta 3 was `cd5a790c691a2910dda73e261a449df17203880a`. Cloudflare deployment ID is `97c81cd58b664ca5a791c505436e6712`. Use `git rev-parse HEAD` for the current checkout, including this status update.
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

1. Check out `feature/published-timetable-embeds` with Node.js 22 or later. Run `npm ci`, then `npx playwright install chromium`. Install Poppler's `pdfinfo`, `pdftotext`, and `pdfimages` for PDF assertions.
2. Run `npm run test:beta`. Run `npm run dev:beta` for a locally persisted workspace at `http://localhost:8787/beta/`. The local credentials are written to the ignored `.beta-local/passphrases.json`.
3. To rotate the live credentials, run `node beta/credentials.mjs` with a private output directory outside the repository. In the Cloudflare dashboard open `timetable-collaborative-beta` → Settings → Variables and Secrets. Replace the encrypted `BETA_CREDENTIALS` value with the complete contents of `verifiers.json`. Keep the passphrases file private. Rotation invalidates existing sessions and leaves timetable data intact.
4. To update the beta Worker, set `CLOUDFLARE_ACCOUNT_ID` and a Workers Scripts Write `CLOUDFLARE_API_TOKEN`, then run `node beta/deploy.mjs` after testing. The uploader targets only the beta Worker and retains its secret and SQLite binding. The Cloudflare route configuration is already in place. Run `npm run build:beta` to generate the bundle without deploying.
