# BookMarx Launch Status — 14 December 2026

## Where We Are

The website is live. The extension is not published, and the owner confirmed on 12 December that there is no Chrome Web Store listing. The old unanswered prompt was a request to manually test a production extension in branded Chrome; it was not evidence of a finished launch or an existing listing.

The project was still at commit `01f4b4f` from 19 October. The October audit changes, store copy, icons and ZIPs remained local and uncommitted. Today's changes also remain local. No commit, push, deployment, store submission, real payment or outgoing test email was performed.

**Decision: the core Windows website/extension is working in the checks below. Public release and charging customers still require the live-service and store acceptance steps.**

## What Was Checked Today

| Area | Current result |
| --- | --- |
| API/unit tests | 124/124 passed after dependency updates |
| Separate integrity/security gates | 28/28 passed |
| Website | Initial run 32/33; found and fixed an import navigation bug; final full run 33/33 |
| Import/export regression | Both transfer scenarios repeated three times after the fix: 6/6 passed |
| Extension | First full run 41/43. Both failures were the missing old Opera executable path, not sync assertions. After fixing that path, the targeted Opera/Windows matrix suite passed 5/5. Across these runs, all 43 scenarios have passing results; this is not a claim of a second full 43-test run. |
| Real Windows matrix | Edge, Brave, Opera and Helium: nested folders, duplicate URLs, rename/move and recursive delete; Opera Bin subtree restore also passed |
| Firefox 162 | Initial launcher failed with ECONNREFUSED; diagnostic retry passed initial upload, nesting, duplicates, native rename queue, remote rename/move and recursive delete. Startup reliability should continue to be observed. |
| Actual production extension bundle | Passed real popup password sign-in, native bookmark upload, zero pending changes and View Collection, with production requests intercepted and forwarded to the isolated local API |
| Website production build | Passed; lint has zero errors and 20 existing warnings |
| Extension builds/lint | Development and production Chromium/Firefox builds passed; lint passed; two existing font-size warnings |
| Types | Test TypeScript check passed |
| Local production-mode boot | Patched app started on port 3007; health and login returned 200 and unauthenticated collections returned 401; temporary process stopped afterward |
| Release ZIPs | Rebuilt and verified: exactly 19 allowed files each, root manifest, canonical production host only, matching entry hashes, no PEM/database/debug pages/source maps/localhost hosts |
| Existing saved local database | Read-only quick check OK, no foreign-key violations; unchanged before/after counts: 93 accounts, 84 bookmarks, 227 folders, 19 browsers and 93 collections |

The normal local website/backend is running again at **http://localhost:3005**, using the original saved database, not the test database. A consistent backup is at `.backups/bookmarx-before-resume-2026-12-14.db`.

Browser integration tests used a separate database at `.backups/audit-2026-12-14-integration.db` and disposable browser profiles/accounts. API tests used their own isolated databases. Personal profiles were not driven. Real email/payment sending was disabled on the integration test server.

Windows is the verified desktop scope. Branded Chrome needs the final manual/store-installed acceptance check. Linux, macOS, Safari and native Android/iOS launch readiness were not verified in this audit. Mobile source exists separately; it is not part of this release decision.

## Problems Fixed Today

### Import State Could Be Lost

Opening `/collections/default` started a replacement navigation to the actual collection URL while also loading and exposing the import panel. A user could choose a file or open a preview before that pending navigation replaced the page and discarded the panel state. The file-upload test failed in the full suite and again in one of two isolated repetitions.

The default alias now finishes its navigation before loading the collection and exposing import controls. The existing end-to-end import/export assertions passed six consecutive checks afterward, followed by the complete 33-test website suite. The tests were not weakened or given longer timeouts.

### New Dependency Security Alerts

October's clean dependency scan was stale. Today's scan found a critical Next.js advisory, high-severity request-parser/build-tool advisories and other newly reported issues. This establishes affected local package versions, not that any service was exploited. The exact deployed package versions could not be established without production server access.

Patched within the existing major versions, updated lockfiles, rebuilt and rechecked:

- Next.js and matching ESLint configuration: 16.4.0 → 16.4.6.
- body-parser: 1.20.9; qs: 6.16.3 in the website's resulting dependency tree.
- tsx: 4.23.16; esbuild: 0.28.2. Production startup uses tsx, so its advisory was fixed too rather than dismissed because it was listed as a development dependency.
- Root Vite/qs and compatible extension build dependencies were updated.

Final npm advisory results: **root all dependencies: zero; website all dependencies: zero; extension: zero critical/high, five moderate advisories confined to the legacy ESLint/cache/glob development toolchain.** Those five remain and are recorded; removing them requires a reviewed linter/toolchain change rather than an automatic forced major upgrade. The extension's runtime dependency has no reported advisory in this scan. A clean scan does not certify the absence of all security defects.

### Test Browser Setup and Misleading Copy

The Opera test helper pointed to a version directory removed by automatic browser updates. It now uses the installed stable launcher; the actual Opera restore and hierarchy scenarios passed afterward. Firefox diagnostic logging was enabled after its first startup failure; its subsequent real Firefox 162 probe passed. Neither browser was replaced by a spoofed user agent for the runtime matrix.

The homepage incorrectly promised automatic real-time syncing and deduplication. Its explanation now matches the product: users choose Sync Up/Sync Down, notifications announce available changes, and duplicate URLs are preserved. Installation now clearly says store publication is pending and no longer exposes developer environment-variable instructions to visitors. Unsupported Safari and future native-mobile availability are described honestly.

## Live Website Findings

- `https://www.bookmarx.cc/`, `/health`, `/api/v1/config`, `/privacy`, `/terms`, `/contact`, `/verify-email` and `/login` responded successfully.
- Unauthenticated sync status, collections and account statistics returned 401, rather than exposing account data.
- **`http://www.bookmarx.cc` returned 200 rather than redirecting to HTTPS. `https://bookmarx.cc` returned 200 rather than redirecting to www.** Confirmed with requests that did not follow redirects. HSTS headers do not replace an HTTP redirect for first-time visitors.
- The live privacy page includes the company identity but lacks the locally prepared Chrome Web Store Limited Use section. That section still needs deployment.
- Local environment files contain Google, email and PayPal settings. The local settings select PayPal sandbox; the production-labelled file selects live mode and canonical email-link host. These are configuration observations, not proof of the live server's settings, valid credentials, actual email delivery or successful payment fulfilment. No secret values were printed.
- The deployment script describes a Cloudflare Flexible origin behind nginx and preserves the forwarded scheme. Correct the public HTTPS/canonical redirects at the appropriate proxy/edge layer and verify the actual deployment arrangement. Do not blindly add an origin redirect that loops behind Cloudflare.
- Only the owner's iMac was available through the linked-machine inventory; no production server link was available. Server deployment versions, provider dashboards, backups and redirect settings were not directly inspected or changed.

## Shortest Sensible Launch Order

1. **Prepare and deploy the reviewed release.** Commit the intended local changes, deploy the patched website/backend and current privacy disclosure, correct HTTP → HTTPS and non-www → www routing, and verify the live result. The deployment script fetches committed source; it will not publish uncommitted Windows files. Confirm a restorable production backup and the active package/config versions.
2. **Create the first Chrome Web Store draft.** Use the checked Chrome ZIP and prepared listing material. Keep it a draft while completing publisher details and data-use declarations. Version 1.0.0 is the initial candidate; there is no prior listing to match. Obtain the store-assigned extension ID.
3. **Complete the exact installed Chrome build.** Configure and test Google sign-in for its actual redirect URL. In a clean test profile, check email/password and Google sign-in, email verification, upload, View Collection and a second-browser rename/move/delete round trip against production. The old question was asking for part of this step. Do not ask the owner to repeat it against an uncertain old build.
4. **Verify the services needed before charging.** Complete real PayPal sandbox checkout, signed webhook delivery/retry, entitlement activation, cancellation and refund acceptance; confirm the production merchant setup separately. Check actual verification/resend and support-form inbox delivery. The payment tests currently mock provider responses; configured keys and passing mocked tests cannot establish these outcomes.
5. **Submit, then check the installed release.** Finish store disclosures and private reviewer access, submit for review and check the approved build with disposable data before promotion. Firefox requires its own signing/distribution. Broaden platform claims only after testing those platforms.

Existing privacy/consumer operational questions are recorded in `docs/PRIVACY-LAUNCH-CHECKS-2026-10-14.md`: business registration disclosures, actual retention/deletion arrangements, provider terms and consumer checkout/cancellation wording. They were not legally certified by this technical audit. The old private extension key remains excluded from current tracking/packages; historical copies in Git still need review if it was used to distribute signed packages. No history rewrite or key rotation occurred.

## Where The Evidence And Uploads Are

- Chrome ZIP: `release/bookmarx-chrome-1.0.0.zip`; hash and creation date in its adjacent `.zip.json`.
- Separate Firefox candidate: `release/bookmarx-firefox-1.0.0.zip`; not a Mozilla-signed public release.
- Store copy and assets: `CHROMEWEBSTORE.md` and `store-assets/`. Screenshots use synthetic data, not the owner's account.
- Dependency scans, including before/after findings and a dated Firefox result: `docs/audits/2026-12-14/`.
- Local logs: `audit-current-2026-12-14-*.log`; these are ignored by Git. Key logs are `unit-final`, `gates`, `website-final`, `transfer-repro`, `transfer-fixed`, `extension`, `matrix-final`, `firefox-diagnostic`, `website-build-final` and `production-server`.

The December audit supersedes the October readiness statement. The right next action is to finish the live release and store setup, rather than treat the old unanswered manual-test prompt as the whole remaining task.
