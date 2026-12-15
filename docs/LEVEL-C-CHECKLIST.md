# Level C: Manual Checks on the Trusted-Tester Store Build

These are the checks automation can't do honestly: the real store package, Google sign-in with the store ID, real email and real payments. Work top to bottom. Mark each line Pass or Fail with a short note, then send the results to Claude to record in the test report.

Build under test: **1.0.1** (`release/bookmarx-chrome-1.0.1.zip`, SHA-256 `A3FB6CD3…7F13`). Store item ID: `lkhcbcodokolaflkibhjenpkipcgilop`.

## 0. Before You Start

| # | Step | Result |
| --- | --- | --- |
| 0.1 | Deploy commit `776e039` or later to live. Live was at `dc0fca9` on 15 Dec; the import, Firefox and merge fixes are not live yet. Check `https://www.bookmarx.cc/health` answers afterwards. | |
| 0.2 | Developer Dashboard → BookMarx → **Package** → upload `release/bookmarx-chrome-1.0.1.zip`. | |
| 0.3 | **Distribution** tab → **Visibility** → **Private** (trusted testers). | |
| 0.4 | Add the tester Google accounts in the developer **account settings** (trusted testers list). Each must be a Google account that will sign in to Chrome. Use your own accounts, not real customers. | |
| 0.5 | **Submit for review.** Private items get the same review as public ones: usually a few days, sometimes a few weeks. Testers can install only after it passes. | |

Google's docs describe these settings without an exact click path, so if a label differs, the options are on the item's Package and Distribution pages and in the account settings.

## 1. Install the Store Build

| # | Step | Result |
| --- | --- | --- |
| 1.1 | Windows, Chrome signed in as a tester: open the item's store link, **Add to Chrome**. In `chrome://extensions` the ID is `lkhcbcodokolaflkibhjenpkipcgilop` and the version is 1.0.1. | |
| 1.2 | Same on the Mac. | |
| 1.3 | Same on Linux (Chrome in WSL). | |
| 1.4 | Edge on Windows: install from the same Chrome store link (Edge asks to allow other stores first). | |

## 2. Accounts and Email

Use a fresh address you can read for 2.1–2.4.

| # | Step | Result |
| --- | --- | --- |
| 2.1 | In the extension, create an account. The verification email arrives from `support@bookmarx.cc` within a few minutes, not in spam. | |
| 2.2 | Before clicking the link: add a bookmark in Chrome. The popup says the email must be verified and keeps the change waiting. | |
| 2.3 | Click the link. The site confirms it. Press **Sync** in the popup: the waiting change uploads. | |
| 2.4 | Sign out, use **Forgot password**. The reset email arrives; the link sets a new password; the old one no longer works. | |
| 2.5 | Website contact form: send a message. It arrives at the support inbox. | |
| 2.6 | **Google sign-in** from the store build, on at least Windows and the Mac. It completes and lands signed in. (This is the check only the store build can do: Google allows the store ID's sign-in address.) | |

## 3. Sync with the Store Build

| # | Step | Result |
| --- | --- | --- |
| 3.1 | Chrome on Windows: add a folder and two bookmarks, **Sync**. **View Collection** on the website shows them in the right folder. | |
| 3.2 | Edge on Windows, same account: join. Choose **merge**: nothing is doubled. | |
| 3.3 | In Edge, rename the folder and move one bookmark; sync. Within a minute or two Chrome shows "BookMarx: Updates available"; pulling brings the changes. | |
| 3.4 | In Chrome, delete the folder and sync; pull in Edge: it is gone in both. | |
| 3.5 | Website: export your real Chrome bookmarks (Chrome → Bookmarks manager → ⋮ → **Export bookmarks**) and import the file on the collection page. "Other bookmarks" lands in Other bookmarks, not inside the bookmarks bar. | |

## 4. Payments (Live PayPal: Real Money)

| # | Step | Result |
| --- | --- | --- |
| 4.1 | With a test account, upgrade on the cheapest plan and pay with PayPal. | |
| 4.2 | Within a minute the account shows Premium (website and extension), without refreshing tricks. | |
| 4.3 | Cancel the subscription on the website. It shows as cancelled and still active until the period ends. | |
| 4.4 | Refund the payment in the PayPal business dashboard. The account returns to Free when PayPal reports it (record how long). | |

## 5. Reviewer Flow

| # | Step | Result |
| --- | --- | --- |
| 5.1 | Follow the reviewer instructions in the dashboard **word for word** with the reviewer account (`reviewer@bookmarx.cc`). Every step works as written. | |

## Sign-Off

All lines Pass, and the website redirects fixed (HTTP→HTTPS and bookmarx.cc→www), means the release gate in `docs/CROSS-PLATFORM-TEST-SYSTEM.md` is met and 1.0.1 can be switched from Private to Public and republished.
