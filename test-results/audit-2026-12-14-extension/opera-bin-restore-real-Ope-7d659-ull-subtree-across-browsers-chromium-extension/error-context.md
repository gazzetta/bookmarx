# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: opera-bin-restore.spec.ts >> real Opera: restoring a folder from Bin restores its full subtree across browsers
- Location: tests\extension\opera-bin-restore.spec.ts:8:5

# Error details

```
Error: browserType.launchPersistentContext: Failed to launch chromium because executable doesn't exist at C:/Program Files (x86)/Opera/136.0.6008.80/opera.exe
```

# Test source

```ts
  1   | // tests/extension/_peers.ts
  2   | //
  3   | // Multi-peer helpers for cross-browser sync tests.
  4   | //
  5   | // A "peer" is one browser profile with the built extension loaded. Each peer
  6   | // gets its own temp user-data-dir, so storage, deviceId and browserInstanceId
  7   | // are fully isolated — the server sees each peer as a separate browser.
  8   | //
  9   | // Engines: bundled Chromium and Edge (msedge) accept --load-extension.
  10  | // Google Chrome (channel 'chrome') does NOT — Chrome 137+ branded builds ignore
  11  | // the flag (verified by probe, 2026-10-13). Firefox is out of scope here.
  12  | 
  13  | import { chromium, type BrowserContext, type Page } from '@playwright/test';
  14  | import * as path from 'path';
  15  | import * as fs from 'fs';
  16  | import * as os from 'os';
  17  | import { apiBase, cleanup, trackBrowser, type AuthState } from './_fixtures';
  18  | 
  19  | declare const chrome: any;
  20  | 
  21  | const EXTENSION_DIR = path.resolve(__dirname, '../../src/extension/dist');
  22  | 
  23  | export type Engine = 'chromium' | 'msedge' | 'brave' | 'opera' | 'helium';
  24  | 
  25  | export interface Peer {
  26  |   label: string;
  27  |   engine: Engine;
  28  |   context: BrowserContext;
  29  |   extId: string;
  30  |   profileDir: string;
  31  |   close(): Promise<void>;
  32  | }
  33  | 
  34  | const ENGINE_OPTS: Record<Engine, Record<string, unknown>> = {
  35  |   chromium: {},
  36  |   msedge: { channel: 'msedge' },
  37  |   brave: { executablePath: process.env.BOOKMARX_BRAVE_EXE || 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe' },
  38  |   opera: { executablePath: process.env.BOOKMARX_OPERA_EXE || 'C:/Program Files (x86)/Opera/136.0.6008.80/opera.exe' },
  39  |   helium: { executablePath: process.env.BOOKMARX_HELIUM_EXE || path.join(os.homedir(), 'AppData/Local/imput/Helium/Application/chrome.exe') },
  40  | };
  41  | 
  42  | // 'opera' keeps the bundled Chromium binary but presents an Opera UA (OPR/ token).
  43  | // detectBrowser() (background/utils/browserDetect.ts) sniffs the UA, so the server
  44  | // sees a distinct browser fingerprint. Use only where the fingerprint matters
  45  | // (free-cap tests); real Opera is still needed for true root-folder fidelity.
  46  | export type Spoof = 'opera';
  47  | 
  48  | const SPOOF_UA: Record<Spoof, string> = {
  49  |   opera: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 OPR/120.0.0.0',
  50  | };
  51  | 
  52  | export async function launchPeer(label: string, engine: Engine = 'chromium', spoof?: Spoof): Promise<Peer> {
  53  |   const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), `bookmarx-peer-${label}-`));
> 54  |   const context = await chromium.launchPersistentContext(profileDir, {
      |                   ^ Error: browserType.launchPersistentContext: Failed to launch chromium because executable doesn't exist at C:/Program Files (x86)/Opera/136.0.6008.80/opera.exe
  55  |     headless: false,
  56  |     ...ENGINE_OPTS[engine],
  57  |     args: [
  58  |       `--disable-extensions-except=${EXTENSION_DIR}`,
  59  |       `--load-extension=${EXTENSION_DIR}`,
  60  |       '--no-first-run',
  61  |       '--no-default-browser-check',
  62  |       ...(spoof ? [`--user-agent=${SPOOF_UA[spoof]}`] : []),
  63  |     ],
  64  |   } as any);
  65  | 
  66  |   const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 20000 }));
  67  |   const extId = new URL(sw.url()).host;
  68  | 
  69  |   return {
  70  |     label,
  71  |     engine,
  72  |     context,
  73  |     extId,
  74  |     profileDir,
  75  |     async close() {
  76  |       await context.close();
  77  |       fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 3 });
  78  |     },
  79  |   };
  80  | }
  81  | 
  82  | async function serviceWorker(peer: Peer) {
  83  |   return peer.context.serviceWorkers()[0] ?? (await peer.context.waitForEvent('serviceworker', { timeout: 10000 }));
  84  | }
  85  | 
  86  | // Run a function inside the peer's background service worker.
  87  | export async function inBackground<T = any>(peer: Peer, fn: (...args: any[]) => any, arg?: any): Promise<T> {
  88  |   const sw = await serviceWorker(peer);
  89  |   return (sw as any).evaluate(fn, arg) as Promise<T>;
  90  | }
  91  | 
  92  | // Send a message the way the popup does: from an extension page, via chrome.runtime.sendMessage.
  93  | // Opens the popup page as a tab, sends, then closes it.
  94  | export async function sendFromPopup<T = any>(peer: Peer, message: Record<string, unknown>): Promise<T> {
  95  |   const page: Page = await peer.context.newPage();
  96  |   await page.goto(`chrome-extension://${peer.extId}/popup/index.html`);
  97  |   const response = await page.evaluate(
  98  |     (msg) => new Promise((resolve) => chrome.runtime.sendMessage(msg, (r: any) => resolve(r))),
  99  |     message,
  100 |   );
  101 |   await page.close();
  102 |   return response as T;
  103 | }
  104 | 
  105 | export async function seedAuth(peer: Peer, auth: AuthState): Promise<void> {
  106 |   const data = {
  107 |     token: auth.token,
  108 |     user: {
  109 |       id: auth.userId,
  110 |       email: auth.email,
  111 |       displayName: null,
  112 |       isPremium: auth.isPremium,
  113 |       subscriptionTier: auth.isPremium ? 'premium' : 'free',
  114 |     },
  115 |   };
  116 |   const result = await sendFromPopup<any>(peer, { action: 'setAuth', data });
  117 |   if (!result?.success) throw new Error(`Authentication setup failed: ${JSON.stringify(result)}`);
  118 | }
  119 | 
  120 | export async function getStorage(peer: Peer): Promise<any> {
  121 |   return inBackground(peer, () => new Promise((resolve) => {
  122 |     chrome.storage.local.get(null, (items: any) => resolve(items));
  123 |   }));
  124 | }
  125 | 
  126 | // Local bookmark events are queued asynchronously in the service worker. Helpers wait for the change
  127 | // to reach the queue, so a sync started right after can't run before it is queued.
  128 | async function queueLength(peer: Peer): Promise<number> {
  129 |   return ((await getStorage(peer)).changes ?? []).length;
  130 | }
  131 | 
  132 | async function waitForQueued(peer: Peer, lengthBefore: number): Promise<void> {
  133 |   await waitFor(() => queueLength(peer), (n) => n > lengthBefore, 5000);
  134 | }
  135 | 
  136 | export async function createBookmark(peer: Peer, parentId: string, title: string, url: string): Promise<string> {
  137 |   const before = await queueLength(peer);
  138 |   const id = await inBackground<string>(peer, (p: any) => new Promise((resolve, reject) => {
  139 |     chrome.bookmarks.create({ parentId: p.parentId, title: p.title, url: p.url }, (bm: any) => {
  140 |       const err = chrome.runtime.lastError;
  141 |       if (err) reject(new Error(err.message));
  142 |       else resolve(bm.id);
  143 |     });
  144 |   }), { parentId, title, url });
  145 |   await waitForQueued(peer, before);
  146 |   return id;
  147 | }
  148 | 
  149 | export interface LocalBookmark { id: string; parentId: string; title: string; url: string }
  150 | 
  151 | export async function findLocalByUrl(peer: Peer, url: string): Promise<LocalBookmark[]> {
  152 |   return inBackground<LocalBookmark[]>(peer, (u: string) => new Promise((resolve) => {
  153 |     chrome.bookmarks.getTree((tree: any[]) => {
  154 |       const results: any[] = [];
```