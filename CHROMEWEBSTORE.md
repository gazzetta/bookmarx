# Chrome Web Store listing — BookMarx

Last updated: 15 December 2026. Version 1.0.1 submitted for review on 15 December 2026 under publisher "GasDigital Labs", visibility Private (trusted testers only), publish automatically after review. Not public. Store item ID: `lkhcbcodokolaflkibhjenpkipcgilop`. Google sign-in redirect for the store build: `https://lkhcbcodokolaflkibhjenpkipcgilop.chromiumapp.org/`. Current launch status: [December audit](docs/LAUNCH-STATUS-2026-12-14.md).

## Store listing

**Extension name:** BookMarx

**Short description:** Keep bookmarks and folders together across browsers with a shared BookMarx collection.

**Detailed description** (paste as plain text):

BookMarx keeps your saved bookmarks and folders together across your browsers through a shared online collection.

Upload local changes when you choose, check for remote changes, and apply them to another connected browser. Keep bookmark names, folder locations and ordering together. View your master collection and receive notifications when changes are available.

Create a BookMarx account, verify your email address, and sign in to the extension. Upload your bookmarks to your collection, then connect another supported browser and apply its remote changes. Check the confirmation before importing or overwriting bookmarks, and keep an independent backup.

A free plan is available with 250 bookmarks, two connected browsers and one collection. Higher limits and extra collections are available on paid plans; see the website for current prices. An account, verified email address and internet connection are required for bookmark features.

BookMarx accesses saved bookmarks to provide synchronisation. It does not request access to your general browsing history or the contents of pages you visit. Read our privacy policy at https://www.bookmarx.cc/privacy.

Get help through https://www.bookmarx.cc/contact.

**Category:** Productivity. **Primary language:** English.

**Single purpose:** Synchronise saved bookmarks and folders between supported browsers through a user's BookMarx collection.

## Graphics and assets

| Asset | Dimensions | File | Status |
| --- | --- | --- | --- |
| Icon | 128 × 128 PNG | store-assets/icon-128.png | Ready |
| Popup screenshot | 1280 × 800 PNG | store-assets/screenshot-sync-1280x800.png | Ready |
| Collection screenshot | 1280 × 800 PNG | store-assets/screenshot-collection-1280x800.png | Ready |
| Small promotional tile | 440 × 280 PNG | store-assets/promo-440x280.png | Ready |

Screenshots come from the actual production bundle against a locally intercepted API using a synthetic demo account. The first screenshot adds explanatory text around the real popup. No personal bookmarks or credentials appear. No marquee image is supplied.

## Permissions justification

| Permission | Type | User-facing purpose |
| --- | --- | --- |
| bookmarks | permissions | Read saved bookmarks and folders, detect local edits and apply changes selected for synchronisation. |
| storage | permissions | Persist account sessions, selected collection, queued edits, bookmark identifiers and sync/notification state between browser sessions. |
| identity | permissions | Open Google's sign-in flow when the user chooses Google sign-in. Password sign-in is also available. |
| alarms | permissions | Periodically check for available collection changes and maintain background notifications while the popup is closed. |
| notifications | permissions | Notify the user of pending local or remote bookmark changes. |
| https://www.bookmarx.cc/* | host_permissions | Authenticate with BookMarx and exchange the user's bookmarks, folders, collection changes and account entitlements with its backend. |

No content scripts, general history permission, all-sites permission or remotely hosted executable code. Production exposes no web-accessible resources and requests no localhost hosts. Fonts and executable scripts are bundled.

## Privacy and data use

**Does the extension collect user data? Yes.** Declare the following conservatively in the current dashboard; check its exact category definitions before submission.

| Data type | Collected/transmitted | Purpose and recipients |
| --- | --- | --- |
| Personally identifiable information | Yes | Email, optional display name and Google identity where selected; BookMarx account services and necessary hosting/email/identity providers. |
| Authentication information | Yes | Password login, session tokens and Google sign-in credentials; BookMarx authentication and Google when chosen. Passwords are hashed server-side. |
| Financial/payment information | Limited | Plan/entitlement and associated payment/subscription metadata; PayPal processes checkout. BookMarx does not collect card numbers. |
| Web history | Saved bookmark URLs only | URLs, folder structure, positions and metadata are transmitted to BookMarx for sync. General browsing history is not read. Declare this category for saved URLs rather than claiming no URL collection. |
| User activity | Sync activity only | Browser/device identifiers, versions, timestamps, sync events and change records; BookMarx service operations. No general click or page activity tracking by the extension. |
| Website content | Bookmark titles/metadata only | Saved titles and associated bookmark data; no visited-page scraping or content scripts. |
| Health information | Not intentionally collected | A user can place sensitive information in a bookmark; saved content is handled as bookmark data. |
| Personal communications | Not by extension | Website contact requests are described separately in the privacy policy. |
| Location | No location permission | Hosting providers see IP/connection metadata; no GPS collection. |

Website Analytics is separate, optional and consent gated. It is not embedded in the extension. Hosting is Contabo EU; transactional email is Resend; optional identity/Analytics is Google; payments are PayPal. External favicon display may contact the icon host. The privacy policy describes these recipients and six-month database backup retention.

Data-use certifications supported by the implementation and policy:

- User data is not sold to third parties.
- User data is used only for the disclosed core functionality and necessary operations.
- User data is not used for creditworthiness or lending.

**Privacy policy:** https://www.bookmarx.cc/privacy

The new Chrome Web Store Limited Use section must be deployed and visible at that URL before submission. Store declarations must match the deployed policy and final build.

## Distribution and developer information

**Visibility:** Proposed public; owner chooses distribution regions in the dashboard.

**Publisher/operator:** GasDigital Ltd, 82 Wandsworth Bridge Rd, London, SW6 2TF, United Kingdom.

**Homepage:** https://www.bookmarx.cc/

**Support:** https://www.bookmarx.cc/contact

**Dashboard contact inbox:** support@bookmarx.cc is confirmed as the receiving inbox. Check which dashboard email fields are public before entering it: the owner requested contact through a website form rather than a direct email link.

## Version history

| Version | Date | Changes | Status |
| --- | --- | --- | --- |
| 1.0.1 | 2026-12-15 | Extension fixes from cross-machine testing: a refused pull shows the server's reason and upgrade link; the upgrade prompt appears only for plan limits; "updates available" alerts fire again after a pull. Firefox add-on ID set to `extension@bookmarx.cc`. | To upload |
| 1.0.0 | 2026-12-14 | Revalidated production bundle, refreshed build dependencies, packaged icons, production-only hosts and removal of development controls. | Draft (superseded by 1.0.1) |

1.0.1 (`release/bookmarx-chrome-1.0.1.zip`, SHA-256 `A3FB6CD3D67595402BF2800CB58F170ADE4DF5158CA06ECF3BEB2392C74C7F13`) replaces the 1.0.0 package in the draft. 1.0.0 was uploaded to the draft. The upload ZIP strips the manifest `key` field (the store rejects it); the build folder keeps it for unpacked testing, so unpacked builds have a different ID from the store build. If the dashboard changes before upload, check its version history before submitting a package.

## Reviewer instructions and remaining release requirements

1. Provide a dedicated, verified production test account through the dashboard's private reviewer instructions. Do not commit its password. Provide access to paid features if the reviewer needs them.
2. Load the package, sign in, create a disposable native bookmark and folder, upload them, open View Collection, and confirm the hierarchy. Use a second browser/profile to test remote rename, move and delete. Notifications depend on Windows/browser notification settings.
3. Email verification is mandatory for bookmark operations. An unverified account should display the verification requirement and preserve its queued local edits.
4. Confirm the final store-assigned extension ID and the exact `chrome.identity.getRedirectURL()` in the installed build. Authorise it in the Google web OAuth client's allowed redirects; then test Google sign-in from the installed store build. The bundled public manifest key is not a private credential or proof of a store-assigned ID. The unused legacy manifest OAuth block has been removed; runtime uses launchWebAuthFlow.
5. Complete the publisher/developer verification, privacy declarations, permissions justifications and distribution settings. No submission was performed during this audit.

### Known limits

Windows runtime coverage rechecked on 14 December: Chromium, Edge, Brave, Opera, Helium and Firefox 162. Firefox's initial automation launch failed; its diagnostic retry completed all six scenarios. Branded Chrome rejects automated command-line extension loading; the exact newest package still needs a manual Chrome/store-installed check. Earlier manual Chrome checks are historical evidence, not a test of this exact package. Firefox needs its separate package and Mozilla signing/distribution process. Safari is not supported. Linux/macOS have not been tested.

The automated production-bundle probe routes requests to a local backend. Live production health and public routes passed, but real production account sync, email delivery, Google sign-in and PayPal checkout/webhook/refund acceptance were not exercised in this audit. Live HTTP and non-www redirects also need correction. See [the current launch audit](docs/LAUNCH-STATUS-2026-12-14.md) before charging customers.

### Rejection history

None recorded. Approval is determined by the store review team.
