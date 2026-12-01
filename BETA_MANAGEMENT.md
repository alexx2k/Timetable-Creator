# Timetable Creator 3.1 staff guide

| Task | Where to go |
| --- | --- |
| Change the normal weekly timetable | Open the pool, edit the standard draft, then choose **Preview & publish**. |
| Prepare a seasonal timetable | Open **Manage timetables → Draft programmes → New programme**. Start blank or duplicate an existing draft for that pool. Choose **Edit draft** to use the shared editor and **Preview programme** to approve a schedule. |
| Change an upcoming publication | Open **Upcoming programmes** and choose **Edit schedule** or **Cancel schedule**. After a programme begins, duplicate it to schedule a replacement. |
| Announce a closure or session change | Open **Temporary exceptions → New temporary change**. Enter the dates and the short notice customers should see. Preview the affected days before publishing. |
| Recover a timetable | Open **Version history → Preview version → Restore as new draft**. Edit or schedule the recovered copy from **Draft programmes**. |
| Share a poster or generate a PDF | Open **QR code** in the publishing interface to download a PNG or SVG. **Print / PDF** offers standard weekly prints, a dated range of up to 31 days and an optional QR code for publicly available pools. |

## Dates and precedence

Dates use UK local time. A programme starts at midnight on its first day and runs through its last day. An open-ended programme becomes the standard from its start date. A temporary programme takes precedence over the standard and the last applicable standard resumes on the day after it ends. Two temporary programmes cannot overlap and two approved programmes cannot have the same start date. Publishing the normal weekly draft supersedes previously started open-ended programmes from before that publication date. Approved copies stay fixed until explicitly revised.

A separate temporary change overrides the applicable published programme on each day in its range. Each pool can have one published temporary change per date. Closures, alternative hours and whole-pool events suppress sessions that would overlap them. Session cancellations and replacements apply to a session with the same public time, name and pool area on each selected date. A later programme change that would invalidate such an exception is blocked until staff review the exception.

Public pages show the current London week, including changes for specific days. Approved programmes stay private until their start date. Open public pages and embeds check for updates on the existing 20-second refresh and on return to the tab. Fresh data responses are uncached and the Worker evaluates the date for each request. There is no scheduled job to configure.

## Storage and beta rollout

Each centre continues to use its existing SQLite Durable Object and credentials. The new tables are created on first access; existing draft entities, pool IDs, public links, sessions and publications retain their original storage format. Drafts and approvals use distinct records. Existing per-item revision checks also apply to programme editing.

The server retains 24 published or approved versions per pool and up to 12 recovery points per draft. It captures recovery points before a qualifying edit, at most once per 30 minutes during normal editing. Older publications already present when 3.1 is installed appear in history with their customer-visible fields; editor-only settings are reconstructed using centre defaults where the original publication did not store them. Expired schedule records are pruned when approving new schedules after roughly a year. Date-range prints use the available approved schedule and the latest standard publication; use **Version history** to see earlier standard publications.

Run `npm ci`, `npx playwright install chromium`, `npm run test:beta` and `npm run build:beta` before shipping. The existing beta deploy script targets `timetable-collaborative-beta`. Preserve its SQLite namespace and credential binding. Rollback switches Worker code back and retains the new tables for a later upgrade. The QR encoder is bundled under the MIT licence in `beta/vendor/`.
