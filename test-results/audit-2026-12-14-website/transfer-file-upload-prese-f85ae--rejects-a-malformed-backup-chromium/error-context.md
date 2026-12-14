# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: transfer.spec.ts >> file upload preserves an empty folder and rejects a malformed backup
- Location: tests\website\transfer.spec.ts:38:5

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: getByText('0 bookmarks and 1 folders will be added.')
Expected: visible
Timeout: 5000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" with timeout 5000ms
  - waiting for getByText('0 bookmarks and 1 folders will be added.')

```

```yaml
- alert
- banner:
  - link "BookMarx":
    - /url: /
    - img
    - text: BookMarx
  - navigation:
    - link "My Dashboard":
      - /url: /dashboard
    - link "My Collections":
      - /url: /collections
    - link "My Subscription":
      - /url: /settings/subscription
    - link "Account settings":
      - /url: /settings/account
    - link "Manage Browsers":
      - /url: /settings/browsers
  - button "Switch to light mode":
    - img
    - img
  - link "Upgrade":
    - /url: /settings/subscription
  - button "f":
    - text: f
    - img
- main:
  - group: Import, export & paste bookmarks
  - link:
    - /url: /collections
    - img
  - heading "Master Collection" [level=1]
  - paragraph: Your main bookmark collection
  - text: Master Collection 2 saved items
  - link "⭐ Upgrade to Edit":
    - /url: /settings/subscription
  - text: Folders 2 Bookmarks 0 Restore Points 0
  - link "View Restore Points":
    - /url: "#restore-points"
    - text: View Restore Points
    - img
  - text: Latest Activity No activity yet Your next import or edit will appear here
  - img
  - textbox "Search titles, folders, or URLs..."
  - button "Expand all"
  - button "Collapse all"
  - text: 2 visible Structure & Content Action Browse your saved folders and links in browser order.
  - button "📁 Bookmarks Bar 0 items":
    - img
    - text: 📁 Bookmarks Bar 0 items
  - button "📁 Other Bookmarks 0 items":
    - img
    - text: 📁 Other Bookmarks 0 items
- contentinfo:
  - link "BookMarx":
    - /url: /
    - img
    - text: BookMarx
  - paragraph: The unified bookmark sync solution for professionals who work across multiple browsers, devices, and accounts.
  - img "Chrome logo"
  - img "Firefox logo"
  - img "Microsoft Edge logo"
  - img "Brave logo"
  - heading "Product" [level=4]
  - list:
    - listitem:
      - link "Features":
        - /url: /#features
    - listitem:
      - link "Pricing":
        - /url: /#pricing
    - listitem:
      - link "How It Works":
        - /url: /#how-it-works
    - listitem:
      - link "FAQ":
        - /url: /#faq
  - heading "Support" [level=4]
  - list:
    - listitem:
      - link "Dashboard":
        - /url: /dashboard
    - listitem:
      - link "Manage Browsers":
        - /url: /settings/browsers
    - listitem:
      - link "Subscription":
        - /url: /settings/subscription
    - listitem:
      - link "Help & requests":
        - /url: /contact
  - heading "Legal" [level=4]
  - list:
    - listitem:
      - link "Privacy Policy":
        - /url: /privacy
    - listitem:
      - link "Terms of Service":
        - /url: /terms
    - listitem:
      - link "Cookies & local storage":
        - /url: /cookies
  - paragraph: © 2026 BookMarx. All rights reserved.
  - link "Made by BookMarx":
    - /url: https://www.bookmarx.cc/
- button "Cookie settings"
```

# Test source

```ts
  1  | import { test, expect, loginAs, apiBase } from './_fixtures';
  2  | 
  3  | test('paste, preview, cancel, import duplicates, and export a lossless backup', async ({ page, freeAccount }) => {
  4  |   await loginAs(page, freeAccount);
  5  |   await page.goto('/collections/default');
  6  |   await page.getByText('Import, export & paste bookmarks', { exact: true }).click();
  7  |   const content = 'Über & <safe>\thttps://example.test/Case?A=B\nDuplicate\thttps://example.test/Case?A=B';
  8  |   await page.getByLabel('Paste bookmarks').fill(content);
  9  |   await page.getByRole('button', { name: 'Preview import', exact: true }).click();
  10 |   await expect(page.getByText('2 bookmarks and 0 folders will be added.')).toBeVisible();
  11 |   await page.getByRole('button', { name: 'Cancel preview' }).click();
  12 |   const headers = { Authorization: `Bearer ${freeAccount.token}` };
  13 |   const before = await page.request.get(`${apiBase()}/collections/default/export`, { headers });
  14 |   expect(JSON.stringify((await before.json()).items)).not.toContain('example.test/Case');
  15 |   await page.getByRole('button', { name: 'Preview import', exact: true }).click();
  16 |   await page.getByRole('button', { name: 'Import bookmarks', exact: true }).click();
  17 |   await expect(page.getByRole('status')).toContainText('Imported 2 bookmarks and 0 folders.');
  18 |   const downloaded = page.waitForEvent('download');
  19 |   await page.getByRole('button', { name: 'Export JSON backup' }).click();
  20 |   const download = await downloaded;
  21 |   expect(download.suggestedFilename()).toBe('bookmarx-bookmarks.json');
  22 |   const stream = await download.createReadStream();
  23 |   const chunks = []; for await (const chunk of stream!) chunks.push(chunk);
  24 |   const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  25 |   const bookmarks: any[] = [];
  26 |   const visit = (items: any[]) => items.forEach(item => item.type === 'bookmark' ? bookmarks.push(item) : visit(item.children));
  27 |   visit(data.items);
  28 |   expect(bookmarks.map(b => [b.title, b.url])).toEqual([
  29 |     ['Über & <safe>', 'https://example.test/Case?A=B'], ['Duplicate', 'https://example.test/Case?A=B'],
  30 |   ]);
  31 |   await page.getByLabel('Paste bookmarks').fill('https://valid.test/\nnot a URL');
  32 |   await page.getByRole('button', { name: 'Preview import', exact: true }).click();
  33 |   await expect(page.locator('details').getByRole('alert')).toContainText('Invalid bookmark URL');
  34 |   const after = await page.request.get(`${apiBase()}/collections/default/export`, { headers });
  35 |   expect(JSON.stringify((await after.json()).items)).not.toContain('valid.test');
  36 | });
  37 | 
  38 | test('file upload preserves an empty folder and rejects a malformed backup', async ({ page, freeAccount }) => {
  39 |   await loginAs(page, freeAccount);
  40 |   await page.goto('/collections/default');
  41 |   await page.getByText('Import, export & paste bookmarks', { exact: true }).click();
  42 |   await page.getByLabel('Bookmark file').setInputFiles({ name: 'bookmarks.html', mimeType: 'text/html',
  43 |     buffer: Buffer.from('<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><H3>Empty ü</H3><DL><p></DL><p></DL><p>') });
  44 |   await page.getByRole('button', { name: 'Preview import', exact: true }).click();
> 45 |   await expect(page.getByText('0 bookmarks and 1 folders will be added.')).toBeVisible();
     |                                                                            ^ Error: expect(locator).toBeVisible() failed
  46 |   await page.getByRole('button', { name: 'Import bookmarks', exact: true }).click();
  47 |   await expect(page.getByRole('status')).toContainText('Imported 0 bookmarks and 1 folders.');
  48 |   await page.getByLabel('Bookmark file').setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  49 |   await page.getByRole('button', { name: 'Preview import', exact: true }).click();
  50 |   await expect(page.locator('details').getByRole('alert')).toBeVisible();
  51 | });
  52 | 
```