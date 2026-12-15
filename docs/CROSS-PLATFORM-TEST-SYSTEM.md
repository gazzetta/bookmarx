# Cross-platform test system — design

Status: 15 December 2026. Build steps 1–3 are **done** on Windows, macOS and Linux (see Build order). Everything else is design.

## Goal

Before submitting to the Chrome Web Store, prove that BookMarx works for real people using more than one browser and more than one operating system on a single account:

- the same collection converges on Windows, macOS and Linux;
- every supported browser on each OS maps its own bar/other/mobile roots correctly;
- import, export, paste, notifications, plan limits and account isolation behave the same everywhere;
- the store build (not only the unpacked test build) signs in and syncs against the live service.

The test runner must be deterministic code. T3 threads only start runs on each machine and collect results; they never "test by clicking".

## What exists today

- **API/unit (Vitest):** 124 tests plus 28 integrity gates. Platform-independent.
- **Website (Playwright):** 33 tests against a local server on port 3005.
- **Extension (Playwright):** about 20 spec files, run headed with `--load-extension` in a fresh temporary profile for each browser. `tests/extension/_peers.ts` launches two or more browsers as separate "peers" on one account.
- **Real browsers:** Edge, Brave, Opera, Vivaldi and Helium (`browser-matrix.spec.ts`). Firefox runs in a separate probe (`tests/audit/firefox-probe.cjs`).
- **Limits:**
  - Every peer runs on the same machine against `localhost`.
  - The Firefox probe refuses any non-local server.
  - Branded Google Chrome ignores `--load-extension`, so it is never automated.

## Machines

| OS | Machine | T3 link | Status |
| --- | --- | --- | --- |
| Windows 10 | Gary's PC | this environment | ready |
| macOS (Intel x64) | Gary's iMac | linked, reachable | ready |
| Linux | WSL Ubuntu 24.04 on Gary's PC | linked, reachable | ready. GasDigital01 was rejected: it hosts about 25 live sites with 4.6 GB free memory and no browsers |

## Three levels

### Level A — the full suite on every machine

Each machine runs the whole existing suite (API, website, extension) against its own local backend, using every browser installed on that machine. This catches OS-specific problems: bookmark root names and IDs, file paths, notification permissions, file pickers for import, clipboard for paste, and fonts.

Work needed:

1. **Browser registry** (`tests/browsers/registry.ts`). One table per OS with default install paths for Chrome for Testing, Chromium, Chrome, Edge, Brave, Opera, Vivaldi, Helium and Firefox. Each entry can be overridden with an `BOOKMARX_<NAME>_EXE` variable. It reports `installed / missing / unlaunchable`. A missing browser is **listed in the report as skipped**, never silently passed.
2. Replace the hard-coded paths in `_peers.ts` and `firefox-probe.cjs` with the registry.
3. Generate the browser-matrix specs from the registry instead of the fixed Windows list.
4. **One command per machine:** `npm run test:machine`. It does the following:
   - builds the extension;
   - starts a throwaway backend on a test port with a fresh database (never the dev database);
   - runs all levels;
   - writes `test-results/machine/<os>-<timestamp>/summary.json` with one entry for each browser and scenario (pass, fail or skipped, plus evidence paths).
5. Make headed runs work on macOS (Accessibility/notification prompts granted once) and on Linux (an X/Wayland session, or `xvfb-run` for the non-notification specs).

### Level B — the cross-machine relay (the part nothing covers today)

One shared test backend and one account. Each step of a scenario runs on a different machine and browser, so changes really cross operating systems.

Example relay `R1 — tree round trip`:

| Step | Machine / browser | Action | Then check |
| --- | --- | --- | --- |
| 1 | Windows / Edge | Builds a known tree on the Favourites bar and under Other: nested folders, duplicates, Unicode, `&<>`, query strings. Uploads it. | The server tree equals the fixture |
| 2 | macOS / Chrome-family | Pulls | The local tree equals the fixture, in Chrome's own bar root. Then renames one folder, moves a bookmark and uploads. |
| 3 | Linux / Firefox | Pulls | It matches the fixture with step 2's changes. Then deletes a subtree and uploads. |
| 4 | Windows / Brave | Pulls | The final tree is correct, with no duplicates and no resurrected items |

More relays:

- **R2 — concurrent edits:** two OSes edit while offline, then both upload.
- **R3 — import/export:** export on one OS, import on another, compare the files byte for byte.
- **R4 — plan limits:** the free tier's third browser is refused, even when it's on a different OS.
- **R5 — notifications:** a change on one OS raises a notification on another within one alarm cycle.
- **R6 — two profiles of the same browser on one machine:** they count as two browsers and stay isolated.

How it works:

- **Shared backend:** this PC runs a dedicated test server, on a separate port with its own database, reachable over the home network (`http://192.168.1.56:<port>`). Other machines don't touch the dev or live databases.
- **Relay test build:** the extension is built with that server's address added to its allowed hosts. Release builds still allow only `www.bookmarx.cc`.
- **Step runner:** `npm run relay -- --scenario R1 --step 2 --run <runId>`. The run ID points to the account and expected tree, which are stored on the test server. Each step checks before it acts, and writes `relay/<runId>/step-<n>.json`.
- **Coordination:** a coordinator thread on Windows starts the relay and works through the steps in order. Each step is a `delegate_task` on the target machine (Windows here, the iMac by its environment ID, Linux once linked). It continues only when the previous step's JSON reports pass. The coordinator merges every machine's JSON into one report.

### Level C — the real store build and live services (manual, with checklists)

These are things code can't automate honestly:

- **Branded Chrome with the store build.** Publish the draft to **Private / trusted testers** first. That installs the real store package in branded Chrome on all three OSes and is the only way to test Google sign-in with the store ID. The listing isn't public.
- **Live email:** verification, password reset and the contact form, against the live site.
- **PayPal:** sandbox checkout, webhook, cancellation and refund, then one live low-value purchase that is refunded.
- **The reviewer account flow** exactly as written in the store's test instructions.

Each item gets a one-page checklist. Results are recorded in the same report format, marked "manual".

## The release gate

Submit for public review only when all of these hold:

1. Level A is green on Windows, macOS and Linux. Every installed supported browser passes, and skipped browsers are listed.
2. Relays R1 to R8 are green across all three operating systems.
3. Level C checklists are signed off for the trusted-tester store build.
4. The live blockers are closed: verification email delivery, HTTP→HTTPS and non-www→www redirects.

## Build order

1. **Done 14 Dec on Windows.** Browser registry, plus porting `_peers.ts` and the Firefox probe to it.
   - `tests/browsers/registry.ts` is the registry. `npm run test:browsers` lists each browser and opens it with the extension, writing `test-results/browsers.json`. Browser brands are read back, so a wrong executable can't pass as another browser.
   - `tests/extension/browser-matrix.spec.ts` (was `windows-matrix.spec.ts`) runs for every installed browser and skips missing ones with the reason.
   - The Firefox probe now finds Firefox through the registry and starts and stops it on macOS and Linux too.
   - Playwright now writes to `test-results/latest-*`, so runs no longer delete the committed audit evidence.
   - Windows result: Chromium 149, Edge 159, Brave 159, Opera 142 and Helium (Chromium 141) all load the extension. The matrix passed 4 and skipped Vivaldi (not installed), and the Firefox 162 probe passed.
2. **Done 15 Dec on Windows and Linux.** `npm run test:machine` (`tests/machine/run.ts`):
   - It builds both extension builds, runs the unit tests, and starts a throwaway backend on port 3005. That backend uses a fresh database in the temp folder and blanks the email, PayPal, Polar and analytics keys, so a run can't send mail or touch payments. The script then runs the website and extension suites, the browser check and the Firefox probe, deletes the database, and writes `test-results/machine/<os>-<timestamp>/summary.json` with every test's pass, fail or skipped status, its reason and its evidence paths.
   - Options: `--skip-build` and `--only unit,website,extension,browsers,firefox`. It refuses to start if port 3005 is busy (stop the dev server first). On Linux without a display it uses WSLg's `:0` or `xvfb-run`.
   - The release-package test no longer overwrites `store-assets/`. It writes its images to the test output unless `BOOKMARX_WRITE_STORE_ASSETS=1` is set.
   - Windows 10: 206 passed, 0 failed, 4 skipped (Vivaldi not installed, branded Chrome manual-only, Firefox covered by the probe).
   - Linux (WSL Ubuntu 24.04): 204 passed, 2 failed, 4 skipped. Both failures are Vivaldi 8.3. It starts and serves DevTools when run by hand, but Playwright can't attach to it, either through the pipe or over CDP. The iMac showed the same failure, so Vivaldi is now `manual` on every platform and is reported as skipped with that reason. Gary decided on 15 Dec to leave it out of testing.
   - macOS 15.7 (Intel iMac, run through T3): 206 passed, and the only 2 failures were Vivaldi. Edge, Brave, Opera, Helium and Firefox all pass. The iMac has the repo in `~/CODING/bookmarx`, Node 24 through nvm (the default is still 22), and the browsers from Homebrew casks (`helium-browser` for Helium).
3. **Done 15 Dec.** Linux is WSL Ubuntu 24.04 on Gary's PC, linked to T3 over loopback (`http://127.0.0.1:3774`). It has Edge, Brave, Opera, Vivaldi, Firefox and Chrome from the vendors' apt repositories, Node 24 in `~/.local/node`, and the repo in `~/bookmarx`.
4. Shared test server and step runner, plus R1. **R1 passed across all three OSes on 15 Dec** (run `r1-1215`): step 1 Windows/Edge, step 2 macOS/Brave, step 3 Linux/Edge, step 4 Windows/Brave. Every tree check passed on both the browser and the server.
   - `npm run relay:server` runs on the coordinator PC. It starts a throwaway backend on port 3015 with a temp database and with email and payments off, and writes `test-results/relay/server.json`. It can't run alongside the dev server, because Next.js allows one dev server per folder.
   - `npm run relay -- --scenario R1 --step <n> --run <id> --server http://192.168.1.56:3015 [--browser <id>]` runs one step on any machine. It bridges that machine's `localhost:3005` to the relay server, so the normal unpacked test build works unchanged and no special relay build is needed. It writes `test-results/relay/<id>/step-<n>.json`.
   - **Account:** derived from the run ID (`relay-<id>@bookmarx.test`). Step 1 runs on the server's PC, verifies the account and grants it premium in the database.
   - **Checks:** each step checks the server tree, pulls, then checks the browser tree before acting. It applies its changes, uploads, and checks the server again. Trees are compared as sorted path lists, which catches duplicates, missing items and resurrected items. The root (bar/other) is checked on both sides. The test finds a browser's roots by their visible name: Opera's `folderType: other` root is "Imported Bookmarks", and its real "Other bookmarks" has id 5.
   - **Network:** Gary's PC needs the inbound firewall rule "BookMarx relay test server" (TCP 3015, LocalSubnet) and the home network set to Private. An old Public-only block rule for nvm's Node v24.16.0 otherwise overrides the allow rule.
   - **Rehearsal on Windows** (Opera, Brave, Opera, Helium): all 4 steps pass.
   - Scenarios are lists of actions (pull, change, upload, check server, check browser, expect notification). A step can keep its browser profile and a later step on the same machine can reopen it, for offline edits and notifications. A step can also drive several profiles (R6).
   - **R2** (offline edits on two machines) found a data-loss bug, now fixed (dc0fca9, deployed 15 Dec). If a browser edited an item offline while another browser deleted its folder, the server rejected the browser's whole upload (`SYNC_INCOMPLETE` "Parent folder is not in this collection"). Every retry failed the same way, so its unrelated offline changes were never saved. Now the delete wins over the edit, the rest of the upload applies, and an item created offline inside the deleted folder is kept in the nearest folder that still exists. That item is also sent back on the uploader's next pull. `tests/api/offline-delete-conflict.test.ts` pins this.
   - **R4** also showed that a refused pull said only "Server returned 403". Pulls now carry the server's message, code and upgrade link, and the popup shows them.
   - **15 Dec, across all three machines:**
     - R2: Windows/Edge → macOS/Brave (offline) → Linux/Edge (deletes) → macOS/Brave (back online) → Windows/Edge (kept profile). Pass.
     - R4: Windows → macOS → Linux refused with BROWSER_LIMIT_REACHED. Pass.
     - R5: Windows → macOS (kept) → Linux uploads → macOS shows "Updates available" and pulls. Pass.
     - R6: three Edge profiles on Windows. Pass.
   - **R3 (website import and export)** drives the website's "Import, export & paste bookmarks" panel in each browser: it imports a Chrome-format bookmark file, checks the HTML and JSON downloads, and restores from both. It found that a real Chrome or Edge export put "Other bookmarks" inside the bookmarks bar after import, and so did re-importing BookMarx's own HTML export. Fixed in 3ba88fc: top-level root folders are recognised by name or by Firefox's `UNFILED_BOOKMARKS_FOLDER`, which the export now writes. The import message also counts only folders it adds. Cross-machine run x1215-r3 passed: Windows/Edge imports → macOS/Brave edits → Linux/Edge restores from JSON → Windows/Brave restores from HTML. The Mac's and Linux's JSON backups were byte-for-byte identical.
   - **Firefox in the relay.** Playwright cannot load extensions into real Firefox, so `tests/relay/firefox-peer.ts` starts it with web-ext and adds a bridge page to a private copy of the extension. The page runs the step's commands with the extension's own APIs; the code is written into a file at launch, so nothing is eval'd. A new profile first starts once without the extension, so Firefox's own starting bookmarks exist before BookMarx, as for a real user. Kept profiles keep the extension's storage across launches (`keepStorageOnUninstall`). Website actions need a Chromium browser.
   - Firefox found that when a Chromium browser started the account, a Firefox saving into its Bookmarks Menu had its **whole upload refused** (`PARENT_NOT_FOUND`), and the popup offered an upgrade for it. Fixed in 816d9d8: the server adds the missing root, and only plan limits show the upgrade prompt.
   - **R7 (Firefox with Chromium browsers):** cross-machine run x1215-r7 passed: Windows/Edge → macOS/Firefox → Linux/Firefox → macOS/Firefox reopened → Windows/Brave.
   - That run's alert check on the reopened Mac passed only on a stale record, which exposed a real bug: the extension never cleared its "already alerted" count after a pull, so a browser closed before its next timed check **never alerted about later changes**. Fixed: a successful pull clears the count and every sync re-checks. The check now counts only alerts shown in that step (a kept browser saves the alerts it had when it closed). On Windows the old code fails R7 step 4 and the fixed code passes; R5 passes too.
   - **R8 (joining with bookmarks already in the browser):** "merge" used to add everything the browser had, so a browser with the same bookmarks doubled them and every Firefox added another "Mozilla Firefox" folder. Merge now reuses an identical folder (same name, same folder) or bookmark (same title and address, same folder); each existing item is used once, so real duplicates are kept. Pinned in `tests/api/integrity.test.ts`. On Windows, R8 passes: Brave's merge adds only its one extra bookmark, the first Firefox adds its starting folder once, and the second Firefox adds nothing.
   - **Cross-machine runs at 776e039 (15 Dec), all pass:**
     - R7 (x1215-r7b): Windows/Edge → macOS/Firefox → Linux/Firefox → macOS/Firefox reopened (a new "updates available" alert, 5 changes) → Windows/Brave.
     - R8 (x1215-r8b): Windows/Edge → Windows/Brave merges (adds only its 1 extra bookmark) → macOS/Firefox merges (its starting folder, once) → Linux/Firefox merges → Windows/Edge. Linux's American-English Firefox calls one starting bookmark "Customize Firefox" where the Mac's British one says "Customise", so merge kept both: same address, different title. Everything else matched.
5. Publish to trusted testers, then run the Level C checklists.
6. Coordinator: a reusable T3 workflow or prompt that runs Level A everywhere, then the relays, then publishes the merged report.

## Known findings this design must cover

- **Fixed 14 December:** the live server sent no verification emails because the live `.env` sender address used the misspelt domain `bookmarks.cc`. It now sends from `support@bookmarx.cc`, and delivery to `reviewer@bookmarx.cc` is confirmed.
- Unpacked builds have ID `njfflcfmnfgkbojmejlgkcjhobddbkgc`, and the store build is `lkhcbcodokolaflkibhjenpkipcgilop`. Both are authorised for Google sign-in. Only the store build tests the real ID.
