# BookMarx final release audit — 19 October 2026

## Decision

**Automated Windows checks pass; release ZIPs and store assets are prepared. Public submission and paid launch remain conditional on the production acceptance steps below.** No deployment, commit, store upload or payment was performed during this audit. A store review cannot be guaranteed.

Audited from HEAD `01f4b4f` plus the changes described here. Local API and website run together at http://localhost:3005. The production extension uses https://www.bookmarx.cc exclusively.

## Evidence

| Check | Result | Evidence |
| --- | --- | --- |
| Unit/API suite | 124/124 passed, 13 files | audit-final-2026-10-19-unit.log |
| Separate integrity/security gates | 28/28 passed | audit-final-2026-10-19-gates.log |
| Website browser tests | 33/33 passed | audit-final-2026-10-19-website.log |
| Existing full extension suite | 42/42 passed | audit-final-2026-10-19-extension.log |
| Actual production bundle | 1/1 passed after final packaging fixes | audit-final-2026-10-19-release-test.log |
| Final combined extension run | 43/43 passed, 4.6 minutes; includes production bundle and real Windows browser matrix | audit-final-2026-10-19-extension-final.log |
| Firefox 157 native runtime | Passed all six scenarios | docs/firefox-runtime-results.json; audit-final-2026-10-19-firefox.log |
| Firefox release validator | 0 errors, 0 notices, 5 warnings | audit-final-2026-10-19-firefox-lint.log |
| Test TypeScript | Passed | audit-final-2026-10-19-test-types-final.log |
| Website API + Next production build | Passed after policy update | audit-final-2026-10-19-website-build-final.log |
| Website lint | 0 errors; 20 existing warnings | audit-final-2026-10-19-website-lint-final.log |
| Extension lint/build | Lint passed; Chromium/Firefox builds passed | audit-final-2026-10-19-release-build-final.log; two bundled-font size warnings |
| Dependency audit | 0 reported vulnerabilities | docs/audits/2026-10-19/*.json; root/extension all dependencies, website production dependencies |
| ZIP verification | Passed, 19 exact allowed files each, entry hashes match source | scripts/package-extension.ps1; release/*.zip.json |
| Live public routes | HTTP 200 | Production /health, /api/v1/config, /privacy, /terms, /contact, /verify-email |
| Live verification endpoint | HTTP 400 INVALID_VERIFICATION_TOKEN as expected | Deliberately invalid, non-secret token; no account changed |

Root audit logs and Playwright traces remain local and are ignored by Git. Dependency results are retained in the versionable evidence directory. Passing a dependency advisory scan is not a claim that all security issues are absent.

Firefox validator warnings were reviewed: two refer to `notifications.getPermissionLevel`, which is guarded by an explicit function-existence check and has a Firefox fallback; three refer to fixed literal dropdown loading/error HTML. Collection names are inserted with `textContent`, not interpolated HTML. These warnings remain visible rather than being suppressed. Firefox's source ID is currently `bookmarx@example.com`; confirm the intended permanent Mozilla identity before its separate submission.

The production-package test loads the real, unmodified release bundle and proves service-worker interception before passing credentials. Production API requests are forwarded to the local backend; other production requests are blocked. A synthetic verified test account signs in through the popup, creates native folders/bookmarks, uploads them, reaches zero pending changes and views the resulting collection. This establishes production build configuration and local integration, **not** live production write-path acceptance.

### Behaviour exercised

- Bidirectional create, rename, move/reorder and recursive deletion; nested folders and duplicate URLs.
- Native system root identities, including localized root handling, Edge/Chrome naming differences, Opera roots and Firefox menu/toolbar/other/mobile roots.
- Initial upload, overwrite retry safety, account and collection isolation, collection switching/deletion, pending-pull acknowledgements, concurrent queue writes and edits made during an in-flight push.
- No acknowledgement/discard of unapplied remote changes after repeated failures; no own-push watermark skipping of earlier remote edits.
- Email verification enforcement, auth/account transitions, browser limits and subscription entitlements.
- Website paste/preview/cancel/import, duplicate handling and lossless backup export; consent rejection/acceptance/withdrawal/expiry and private-page Analytics restrictions.
- Actual extension notification state and scheduled alarm checks. These do not prove that every OS configuration displays a toast banner.
- Payment ownership, amount/currency checks, idempotency, trials, cancellation and refund integrity with mocked provider responses. Real provider acceptance remains outstanding.

### Browser scope

| Runtime | Evidence | Limit |
| --- | --- | --- |
| Chromium | Full automated extension tests and actual release bundle | Branded Chrome needs its own final manual/store check |
| Edge | Installed Windows browser, native bookmark hierarchy scenarios | Not every browser/version/profile combination |
| Brave | Installed Windows browser, native bookmark hierarchy scenarios | Same limit |
| Opera | Installed Windows browser, native bookmark hierarchy scenarios | Same limit; not merely an Opera user-agent |
| Helium | Installed Windows browser, native bookmark hierarchy scenarios | Same limit |
| Firefox 157 | Real Firefox probe: initial upload, nested folders, duplicate URLs, native rename queue, remote rename/move and recursive delete | Separate package/signing; not the Chrome ZIP |
| Linux/macOS | Not tested | Do not advertise platform verification yet |
| Safari | No supported extension package | Do not advertise Safari support |

## Changes made

1. Added genuine packaged BookMarx 16/32/48/128 PNG icons, toolbar icons and a production homepage URL in both manifests. A repeatable icon generator uses the existing bookmark mark.
2. Removed the obsolete manifest OAuth client configuration. Runtime Google sign-in continues to use launchWebAuthFlow and the configured web client. The identity permission remains necessary.
3. Removed development controls from production popup HTML. The release previously displayed controls that linked to an excluded debug page. Development builds retain the tools.
4. Added an actual-release-bundle regression test, production package validation, two store screenshots and a promotional tile. No private account data is used in the images.
5. Added the Chrome Web Store Limited Use privacy disclosure and updated legal-page dates. This policy change is local until deployed.
6. Corrected a contact-test helper's TypeScript parameter type; no runtime behaviour changed.
7. Removed a tracked private signing key and an old browser-cache database WAL from the Git index. Both local files are preserved and existing ignore rules prevent re-adding them accidentally. **The key still exists in Git history.** Review who could access that history and whether the key was used for any distributed CRX. Do not delete or rotate it blindly: existing extension identity/update behaviour may depend on it. No history rewrite or key rotation was performed. It is excluded from both upload ZIPs.

## Deliverables and reproduction

- Chrome upload candidate: release/bookmarx-chrome-1.0.0.zip
- Separate unsigned Firefox candidate: release/bookmarx-firefox-1.0.0.zip
- Exact archive SHA-256 values: adjacent `.zip.json` files.
- Listing copy, permission explanations, privacy disclosures and reviewer notes: CHROMEWEBSTORE.md.
- Store graphics: store-assets/.

From the repository root:

```powershell
npm.cmd test
npm.cmd run test:audit
npm.cmd run typecheck
npm.cmd --prefix src/extension run build:all
npm.cmd --prefix src/extension run build:release
npx.cmd playwright test --config=playwright.website.config.ts
npx.cmd playwright test --config=playwright.extension.config.ts
powershell -NoProfile -File scripts/package-extension.ps1
powershell -NoProfile -File scripts/package-extension.ps1 -Browser firefox
```

These integration tests require the local server at port 3005, installed test browsers and the documented synthetic-account entitlement helpers. They create test accounts/data in the local database. Before testing, a consistent SQLite backup was made at `.backups/bookmarx-before-final-audit-2026-10-19.db`. Personal browser profiles were not used by the automated tests. No schema migration was added by this audit.

## Final release order

1. **Confirm the store listing and version.** Obtain its extension ID and latest submitted version. The candidate is 1.0.0; increase it and rebuild if that version is already used. Complete publisher verification and dashboard disclosures. The store dashboard reached a Google sign-in screen; no account access or submission occurred.
2. **Resolve signing-key exposure.** Establish whether the tracked PEM was accessible outside trusted owners and whether it signs a distributed CRX. Document the containment/rotation decision without breaking existing installations. Removing it from the current tree does not remove historical copies.
3. **Deploy the reviewed backend/website changes**, including the new Limited Use policy text, through the normal release process. Confirm production migrations/configuration, recovery backup and rollback procedure. Existing live route checks passed, but this audit did not deploy anything or inspect production secrets.
4. **Check the exact release in branded Chrome**, in a clean disposable profile, against production: email/password sign-in, verification gate/resend, initial upload, website collection and a second-browser rename/move/delete round trip. Earlier manual Chrome/Brave checks were successful but did not exercise this exact artifact. The current manual request is pending.
5. **Test Google sign-in from the store-installed build.** Authorise the actual installed extension's getRedirectURL() for the web OAuth client. Do not infer the store ID from the development key. Test password and Google account-linking behaviour without exposing credentials in logs or Git.
6. **Complete PayPal sandbox acceptance before charging:** one subscription/trial and one lifetime purchase, signed webhook delivery/retry, entitlement activation, cancellation, full/partial refund and correct account association. Recheck production merchant configuration separately. Mocked tests cannot establish real provider delivery.
7. **Finish operational acceptance:** verification mail delivery and resend, support-form delivery to the confirmed inbox, Analytics consent on the deployed site, restore from a backup, retention/deletion procedures and required publisher/business details. Legal copy is not a professional legal sign-off. Company registration number and actual provider/retention arrangements still need owner confirmation where applicable.
8. **Upload the Chrome ZIP and store assets as a draft**, provide private verified reviewer credentials, review all disclosures and then submit. Check the installed published build with two disposable profiles before broad promotion. Firefox requires Mozilla's separate signing/review process.

The backend's browser-neutral sync protocol passed the tested Windows matrix. This audit does not establish universal browser compatibility, store approval, production-scale resilience or readiness to accept money before the remaining provider/operational checks.
