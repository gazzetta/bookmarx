// tests/relay/firefox-peer.ts
//
// A real installed Firefox with the BookMarx extension, driven for relay steps.
// Playwright cannot load extensions into real Firefox, so this starts it with
// web-ext and adds a small "bridge" page to a private copy of the extension.
// The page asks a local HTTP server for the next command, runs it with the
// extension's own APIs and posts the result back. The bridge code is written
// into a file at launch, so nothing is eval'd inside the extension.

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as http from 'node:http';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { resolveBrowser } from '../browsers/registry';

export interface FirefoxPeer {
  label: string;
  profileDir: string;
  // Run one of the functions given at launch (plus "message" and "storage") inside the extension.
  call<T = any>(name: string, arg?: unknown): Promise<T>;
  close(): Promise<void>;
}

// Always available: send a message the way the popup does, and read the extension's storage.
const builtIn = {
  message: (msg: any) => new Promise((resolve) => (globalThis as any).chrome.runtime.sendMessage(msg, (r: any) => resolve(r))),
  storage: () => new Promise((resolve) => (globalThis as any).chrome.storage.local.get(null, (items: any) => resolve(items))),
  quit: () => new Promise<void>((resolve) => (globalThis as any).chrome.windows.getAll((all: any[]) => {
    for (const w of all) (globalThis as any).chrome.windows.remove(w.id);
    resolve();
  })),
};

function bridgeSource(fns: Record<string, (arg: any) => any>, serverUrl: string): string {
  const table = Object.entries({ ...builtIn, ...fns }).map(([k, f]) => `${JSON.stringify(k)}: (${f.toString()})`).join(',\n');
  return `const fns = {\n${table}\n};
const server = ${JSON.stringify(serverUrl)};
(async () => {
  await fetch(server + '/ready').catch(() => {});
  for (;;) {
    let cmd;
    try { cmd = await (await fetch(server + '/next')).json(); } catch { await new Promise(r => setTimeout(r, 500)); continue; }
    if (!cmd) continue;
    let out;
    try { out = { ok: true, value: await fns[cmd.name](cmd.arg) }; }
    catch (e) { out = { ok: false, error: String(e && e.message || e) }; }
    await fetch(server + '/result/' + cmd.id, { method: 'POST', body: JSON.stringify(out) }).catch(() => {});
  }
})();\n`;
}

// Start a new profile once without the extension, as a person's Firefox has been used before they add BookMarx:
// Firefox creates its own starting bookmarks (the "Mozilla Firefox" folder in the Bookmarks Menu) on first run.
// Without this they would appear after the extension starts and be uploaded as if the person had just made them.
async function firstRun(exe: string, profileDir: string): Promise<void> {
  const child = spawn(exe, ['-headless', '-no-remote', '-profile', profileDir, 'about:blank'], { stdio: 'ignore', detached: process.platform !== 'win32' });
  const places = path.join(profileDir, 'places.sqlite');
  const started = Date.now();
  while (!fs.existsSync(places) && Date.now() - started < 60_000) await new Promise((r) => setTimeout(r, 500));
  // Give Firefox time to import its starting bookmarks and write them out.
  await new Promise((r) => setTimeout(r, 8000));
  try {
    if (process.platform === 'win32') execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else process.kill(-child.pid!, 'SIGTERM');
  } catch { /* already gone */ }
  await new Promise((r) => setTimeout(r, 2000));
  if (!fs.existsSync(places)) throw new Error('Firefox did not create its bookmarks database on first run');
}

export async function launchFirefoxPeer(label: string, fns: Record<string, (arg: any) => any>, opts: { profileDir?: string } = {}): Promise<FirefoxPeer> {
  const ff = resolveBrowser('firefox');
  if (ff.status !== 'installed' || !ff.executablePath) throw new Error(`Firefox is not installed on this machine (set ${ff.envVar})`);
  const dist = path.resolve('src/extension/dist-firefox');
  if (!fs.existsSync(path.join(dist, 'manifest.json'))) throw new Error('No Firefox build: run npm run build:firefox in src/extension');

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bookmarx-relay-firefox-'));
  const ext = path.join(work, 'extension');
  fs.cpSync(dist, ext, { recursive: true });
  const profileDir = opts.profileDir ?? path.join(work, 'profile');
  fs.mkdirSync(profileDir, { recursive: true });
  if (!fs.existsSync(path.join(profileDir, 'places.sqlite'))) await firstRun(ff.executablePath, profileDir);

  // Commands wait in a queue; the bridge page long-polls /next for them.
  let seq = 0;
  const queue: { id: number; name: string; arg: unknown }[] = [];
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  let poll: http.ServerResponse | null = null;
  let markReady!: () => void;
  const ready = new Promise<void>((r) => { markReady = r; });
  const send = (res: http.ServerResponse, body: unknown) => { res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); };
  const flush = () => { if (poll && queue.length) { const res = poll; poll = null; send(res, queue.shift()); } };
  const server = http.createServer((req, res) => {
    const url = req.url ?? '';
    if (url === '/ready') { markReady(); return send(res, 'ok'); }
    if (url === '/next') {
      if (poll) send(poll, null);
      poll = res;
      const timer = setTimeout(() => { if (poll === res) { poll = null; send(res, null); } }, 20_000);
      res.on('close', () => clearTimeout(timer));
      return flush();
    }
    const m = url.match(/^\/result\/(\d+)$/);
    if (m && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        send(res, 'ok');
        const p = pending.get(Number(m[1]));
        if (!p) return;
        pending.delete(Number(m[1]));
        const out = JSON.parse(body);
        out.ok ? p.resolve(out.value) : p.reject(new Error(`Firefox: ${out.error}`));
      });
      return;
    }
    res.statusCode = 404; res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const serverUrl = `http://127.0.0.1:${(server.address() as any).port}`;

  // The bridge page opens on install (web-ext installs the extension afresh on every launch).
  const manifestPath = path.join(ext, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.background.scripts.push('relay-boot.js');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  // The boot script also logs every notification Firefox shows during this launch (Firefox drops faded ones from
  // notifications.getAll), under a test-only storage key that starts empty each launch.
  fs.writeFileSync(path.join(ext, 'relay-boot.js'), `chrome.runtime.onInstalled.addListener(() => chrome.tabs.create({ url: chrome.runtime.getURL('relay-bridge.html') }));
chrome.storage.local.set({ __relayShown: [] });
if (chrome.notifications && chrome.notifications.onShown) chrome.notifications.onShown.addListener((id) =>
  chrome.storage.local.get('__relayShown', (d) => chrome.storage.local.set({ __relayShown: [...(d.__relayShown || []), id] })));`);
  fs.writeFileSync(path.join(ext, 'relay-bridge.html'), '<!doctype html><html><body>BookMarx relay bridge<script src="relay-bridge.js"></script></body></html>');
  fs.writeFileSync(path.join(ext, 'relay-bridge.js'), bridgeSource(fns, serverUrl));

  const isWindows = process.platform === 'win32';
  // web-ext installs a temporary add-on each launch; these prefs keep its storage (sign-in, browser ID, queue)
  // across launches, so a kept profile reopens as the same browser.
  const webExt = ['web-ext', 'run', '--source-dir', ext, '--firefox', ff.executablePath, '--firefox-profile', profileDir,
    '--keep-profile-changes', '--no-reload', '--no-input', '--no-config-discovery',
    '--pref', 'extensions.webextensions.keepStorageOnUninstall=true', '--pref', 'extensions.webextensions.keepUuidOnUninstall=true',
    '--args=-headless'];
  // web-ext sometimes fails to reach a Firefox that is slow to start (ECONNREFUSED); one more try is enough.
  const start = () => {
    const child: ChildProcess = isWindows
      ? spawn('cmd.exe', ['/c', 'npx', '--yes', ...webExt], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      : spawn('npx', ['--yes', ...webExt], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = { log: '' };
    child.stdout?.on('data', (c) => { out.log += c; });
    child.stderr?.on('data', (c) => { out.log += c; });
    const exited = new Promise<void>((r) => child.on('exit', () => r()));
    const kill = () => {
      try {
        if (isWindows) execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        else process.kill(-child.pid!, 'SIGTERM');
      } catch { /* already gone */ }
    };
    return { exited, kill, out };
  };
  let run = start();
  for (let attempt = 1; ; attempt++) {
    const stopped = run.exited.then(() => { throw new Error(`web-ext stopped before the relay bridge started. It said:\n${run.out.log.slice(-2000)}`); });
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`Firefox did not start the relay bridge within 120s. web-ext said:\n${run.out.log.slice(-2000)}`)), 120_000));
    // Both settle later even after a good start (when Firefox closes, or after 120s); mark them handled.
    stopped.catch(() => {}); timeout.catch(() => {});
    try { await Promise.race([ready, stopped, timeout]); break; } catch (e) {
      run.kill();
      if (attempt >= 2) { server.close(); throw e; }
      await new Promise((r) => setTimeout(r, 3000));
      run = start();
    }
  }
  const { exited, kill } = run;

  const call = <T>(name: string, arg?: unknown) => new Promise<T>((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    queue.push({ id, name, arg });
    flush();
    setTimeout(() => { if (pending.delete(id)) reject(new Error(`Firefox: ${name} gave no answer within 120s`)); }, 120_000);
  });

  return {
    label, profileDir, call,
    async close() {
      // Close the windows first so Firefox shuts down cleanly and writes its storage; then make sure it is gone.
      await Promise.race([call('quit').catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
      await Promise.race([exited, new Promise((r) => setTimeout(r, 8000))]);
      kill();
      if (poll) { send(poll, null); poll = null; }
      server.close();
      if (!opts.profileDir) fs.rmSync(work, { recursive: true, force: true });
      else fs.rmSync(ext, { recursive: true, force: true });
    },
  };
}
