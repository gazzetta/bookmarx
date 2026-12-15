import { test, expect, chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { verifyLocalTestEmail } from '../local-entitlements';

declare const chrome: any;
const base = process.env.BOOKMARX_BASE_URL || 'http://localhost:3005';
const release = path.resolve('src/extension/dist-release');

test('the actual production package signs in, syncs, loads its collection and contains only production permissions', async () => {
  test.setTimeout(120000);
  if (!['localhost', '127.0.0.1'].includes(new URL(base).hostname)) throw new Error('The release probe requires a local backend.');
  const manifest = JSON.parse(fs.readFileSync(path.join(release, 'manifest.json'), 'utf8'));
  expect(manifest.host_permissions).toEqual(['https://www.bookmarx.cc/*']);
  expect(manifest.web_accessible_resources).toEqual([]);
  expect(fs.existsSync(path.join(release, 'popup/debug.html'))).toBe(false);
  expect(fs.readFileSync(path.join(release, 'popup/index.html'), 'utf8')).not.toContain('id="debugToggle"');
  const email = `free-l3-demo-${crypto.randomUUID().slice(0, 4)}@bookmarx.test`;
  const password = `Audit-${crypto.randomUUID()}`;
  const registration = await fetch(`${base}/api/v1/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) }).then(response => response.json());
  expect(registration.success).toBe(true);
  verifyLocalTestEmail(base, registration.data.user.id, email);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bookmarx-store-release-'));
  const context = await chromium.launchPersistentContext(profile, { headless: false, viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${release}`, `--load-extension=${release}`, '--no-first-run', '--no-default-browser-check'] });
  let proxied = 0;
  try {
    await context.route('https://www.bookmarx.cc/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/v1/__release_probe__') return route.fulfill({ json: { intercepted: true } });
      if (!url.pathname.startsWith('/api/v1/')) return route.abort();
      proxied++;
      const response = await route.fetch({ url: `${base}${url.pathname}${url.search}` });
      await route.fulfill({ response });
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    // Prove service-worker interception works before passing any local credentials.
    expect(await worker.evaluate(() => fetch('https://www.bookmarx.cc/api/v1/__release_probe__').then(response => response.json()))).toEqual({ intercepted: true });
    const id = new URL(worker.url()).host;
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${id}/popup/index.html`);
    await popup.locator('#emailInput').fill(email);
    await popup.locator('#passwordInput').fill(password);
    await popup.locator('#emailLogin').click();
    await expect(popup.locator('#authLoggedIn')).toBeVisible();
    await expect.poll(() => worker.evaluate(() => new Promise(resolve => chrome.storage.local.get('auth', resolve))))
      .toMatchObject({ auth: { user: { emailVerified: true } } });
    await worker.evaluate(() => new Promise<void>(resolve => {
      chrome.bookmarks.create({ parentId: '1', title: 'Reading list' }, (folder: any) => {
        chrome.bookmarks.create({ parentId: folder.id, title: 'MDN Web Docs', url: 'https://developer.mozilla.org/' }, () => {
          chrome.bookmarks.create({ parentId: '1', title: 'Example Domain', url: 'https://example.com/' }, () => resolve());
        });
      });
    }));
    await expect.poll(() => worker.evaluate(() => new Promise<number>(resolve => chrome.storage.local.get('changes', (data: any) => resolve(data.changes?.length || 0))))).toBeGreaterThanOrEqual(3);
    const up: any = await popup.evaluate(() => new Promise(resolve => chrome.runtime.sendMessage({ action: 'syncNow' }, resolve)));
    expect(up, JSON.stringify(up)).toMatchObject({ success: true });
    await popup.reload();
    await expect(popup.locator('#pendingUpCount')).toHaveText('0');
    await expect(popup.locator('#pendingDownCount')).toHaveText('0');
    await expect(popup.locator('#debugToggle')).toHaveCount(0);
    // Store images are rewritten only on request; normal runs keep them with the test evidence.
    const assets = process.env.BOOKMARX_WRITE_STORE_ASSETS === '1' ? path.resolve('store-assets') : test.info().outputPath('store-assets');
    fs.mkdirSync(assets, { recursive: true });
    const screenshot = await popup.locator('.popup-container').screenshot();
    await require('../../scripts/compose-store-assets.cjs')(screenshot, assets);
    const collection = await context.newPage();
    await collection.goto(`chrome-extension://${id}/pages/master-collection.html`);
    await expect(collection.getByText('MDN Web Docs', { exact: true })).toBeVisible();
    await expect(collection.getByText('Reading list', { exact: true })).toBeVisible();
    await collection.screenshot({ path: path.join(assets, 'screenshot-collection-1280x800.png') });
    expect(proxied).toBeGreaterThan(0);
  } finally {
    await context.unrouteAll({ behavior: 'wait' });
    await context.close();
    // This path is created above and cannot refer to a personal browser profile.
    if (!profile.startsWith(path.join(os.tmpdir(), 'bookmarx-store-release-'))) throw new Error('Unexpected release-test profile path.');
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
