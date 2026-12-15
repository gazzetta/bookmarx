// tests/relay/relay.spec.ts
//
// One relay step, driven by tests/relay/run.ts (`npm run relay`). It is not meant
// to be run on its own: run.ts sets the RELAY_* variables and bridges
// localhost:3005 to the shared relay server.

import { test, expect, type Page } from '@playwright/test';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import { loginUser, type AuthState } from '../extension/_fixtures';
import { launchPeer, sendFromPopup, inBackground, getStorage, retirePeer, waitFor, type Engine, type Peer } from '../extension/_peers';
import { launchFirefoxPeer } from './firefox-peer';
import { grantLocalTestPremium, verifyLocalTestEmail } from '../local-entitlements';
import { currentPlatform } from '../browsers/registry';
import * as path from 'node:path';
import { scenario, markers, type Op, type Action } from './scenarios';
import { parseBookmarkFile, type BookmarkFileItem } from '../../src/website/backend/utils/bookmarkFiles';

declare const chrome: any;

const env = (name: string) => { const v = process.env[name]; if (!v) throw new Error(`${name} is not set; run this through npm run relay`); return v; };
const run = env('RELAY_RUN');
const scenarioId = env('RELAY_SCENARIO');
const stepNo = Number(env('RELAY_STEP'));
const engine = env('RELAY_BROWSER') as Engine | 'firefox';
const out = env('RELAY_OUT');
const profilesDir = env('RELAY_PROFILES');
const base = env('BOOKMARX_BASE_URL');
const sc = scenario(scenarioId, run);
const step = sc.steps[stepNo - 1];
const m = markers(run);
// The account is derived from the run ID, so every machine can sign in without a shared secret file.
// It only exists on the throwaway relay server.
const email = `relay-${run}@bookmarx.test`;
const password = `Relay-${crypto.createHash('sha256').update(`bookmarx-relay:${run}`).digest('hex').slice(0, 20)}`;

interface Check { name: string; pass: boolean; missing?: string[]; extra?: string[]; detail?: string }
const checks: Check[] = [];

function compare(name: string, expected: string[], actual: string[]): Check {
  const left = [...actual], missing: string[] = [];
  for (const e of expected) { const i = left.indexOf(e); if (i >= 0) left.splice(i, 1); else missing.push(e); }
  const c: Check = { name, pass: !missing.length && !left.length, ...(missing.length ? { missing } : {}), ...(left.length ? { extra: left } : {}) };
  checks.push(c);
  return c;
}

async function postJSON(p: string, body: unknown) {
  const res = await fetch(`${base}/api/v1${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return res.json() as Promise<any>;
}

async function account(): Promise<AuthState> {
  if (stepNo === 1) {
    const reg = await postJSON('/auth/register', { email, password });
    if (reg?.success) {
      const db = process.env.BOOKMARX_TEST_SERVER_DATABASE;
      if (!db) throw new Error('Step 1 must run on the machine that runs npm run relay:server (it verifies the account in the database).');
      verifyLocalTestEmail(base, reg.data.user.id, email);
      if (sc.plan === 'premium') grantLocalTestPremium(base, reg.data.user.id, email);
    } else if (!/already registered/i.test(reg?.error?.message ?? '')) {
      throw new Error(`relay account registration failed: ${JSON.stringify(reg)}`);
    }
  }
  return loginUser(email, password);
}

// Run inside the extension: Chromium's service worker, or Firefox's bridge page. Each must be self-contained
// (only its argument, no outside variables): Firefox gets them as source text.
const FNS = {
  // Local tree under this run's marker folders, as sorted entries (see scenarios.ts).
  localState: (a: any) => new Promise<string[]>((resolve, reject) => {
    const findRoot = (kind: 'bar' | 'other', cb: (id: string | null) => void) => chrome.bookmarks.getTree((t: any[]) => {
      // Independent of the extension's own mapping: the root's visible name first (Opera's folderType "other"
      // is its "Imported Bookmarks"; its real "Other bookmarks" is id 5), then folderType, then the classic ids.
      const roots = t[0].children || [];
      const type = { bar: 'bookmarks-bar', other: 'other' }[kind];
      const names = { bar: ['bookmarks bar', 'favourites bar', 'favorites bar', 'bookmarks toolbar'], other: ['other bookmarks', 'other favourites', 'other favorites'] }[kind];
      const hit = roots.find((r: any) => names.includes((r.title || '').trim().toLowerCase())) || roots.find((r: any) => r.folderType === type)
        || roots.find((r: any) => ({ bar: ['1', 'toolbar_____'], other: ['2', 'unfiled_____'] }[kind]).includes(r.id));
      cb(hit ? hit.id : null);
    });
    const entries: string[] = [];
    const walk = (root: string, node: any, path: string[]) => {
      const here = [...path, node.title];
      if (node.url) entries.push(`${root}|${here.join('/')}|${node.url}`);
      else { entries.push(`${root}|${here.join('/')}/`); node.children?.forEach((c: any) => walk(root, c, here)); }
    };
    let pending = 2;
    for (const root of ['bar', 'other'] as const) {
      findRoot(root, (id: string | null) => {
        if (!id) return reject(new Error(`no ${root} root in this browser`));
        chrome.bookmarks.getSubTree(id, (nodes: any[]) => {
          for (const child of nodes[0]?.children ?? []) if (!child.url && (child.title === a.m.bar || child.title === a.m.other)) walk(root, child, []);
          if (--pending === 0) resolve(entries.sort());
        });
      });
    }
  }),
  // One bookmark change (see Op in scenarios.ts), made the way a person would in the browser.
  applyOp: (a: any) => new Promise<void>((resolve, reject) => {
    const { op } = a;
    const findRoot = (kind: 'bar' | 'other', cb: (id: string | null) => void) => chrome.bookmarks.getTree((t: any[]) => {
      const roots = t[0].children || [];
      const type = { bar: 'bookmarks-bar', other: 'other' }[kind];
      const names = { bar: ['bookmarks bar', 'favourites bar', 'favorites bar', 'bookmarks toolbar'], other: ['other bookmarks', 'other favourites', 'other favorites'] }[kind];
      const hit = roots.find((r: any) => names.includes((r.title || '').trim().toLowerCase())) || roots.find((r: any) => r.folderType === type)
        || roots.find((r: any) => ({ bar: ['1', 'toolbar_____'], other: ['2', 'unfiled_____'] }[kind]).includes(r.id));
      cb(hit ? hit.id : null);
    });
    const fail = (msg: string) => reject(new Error(`${op.op} ${op.path.join('/')}: ${msg}`));
    const done = () => chrome.runtime.lastError ? fail(chrome.runtime.lastError.message) : resolve();
    const find = (path: string[], cb: (node: any) => void) => findRoot(op.root, (rootId: string | null) => {
      if (!rootId) return fail(`no ${op.root} root in this browser`);
      let id = rootId;
      const nextPart = (i: number) => {
        if (i === path.length) return chrome.bookmarks.get(id, (n: any[]) => cb(n[0]));
        chrome.bookmarks.getChildren(id, (kids: any[]) => {
          const hit = kids.find((k) => k.title === path[i] && (i === path.length - 1 || !k.url));
          if (!hit) return fail(`"${path[i]}" not found`);
          id = hit.id; nextPart(i + 1);
        });
      };
      nextPart(0);
    });
    const parentPath = op.path.slice(0, -1), last = op.path[op.path.length - 1];
    if (op.op === 'folder' || op.op === 'bookmark') {
      find(parentPath, (parent) => chrome.bookmarks.create({ parentId: parent.id, title: last, ...(op.url ? { url: op.url } : {}) }, done));
    } else if (op.op === 'rename') find(op.path, (n) => chrome.bookmarks.update(n.id, { title: op.title }, done));
    else if (op.op === 'move') find(op.path, (n) => find(op.to, (to) => chrome.bookmarks.move(n.id, { parentId: to.id }, done)));
    else if (op.op === 'removeTree') find(op.path, (n) => chrome.bookmarks.removeTree(n.id, done));
  }),
  // "Updates available" notifications the extension is showing.
  // Listed notifications, plus (Firefox) the ones shown during this launch: Firefox drops a notification from
  // getAll() once it fades, so its test copy logs them under __relayShown (see firefox-peer.ts).
  notifications: () => new Promise<string[]>((resolve) => chrome.notifications.getAll((all: Record<string, boolean>) =>
    chrome.storage.local.get('__relayShown', (d: any) =>
      resolve([...new Set([...Object.keys(all || {}), ...(d.__relayShown || [])])].filter((id) => id.startsWith('bookmarx-remote-pending:')))))),
};

// One browser in a step, whichever kind it is.
interface Driver {
  run<T = any>(name: keyof typeof FNS, arg?: unknown): Promise<T>;
  message<T = any>(msg: Record<string, unknown>): Promise<T>;
  storage(): Promise<any>;
  site(auth: AuthState): Promise<Page>;
  close(): Promise<void>;
}

async function openDriver(label: string, profileDir?: string): Promise<Driver> {
  const opts = profileDir ? { profileDir } : {};
  if (engine === 'firefox') {
    const f = await launchFirefoxPeer(label, FNS, opts);
    return {
      run: (name, arg) => f.call(name, arg), message: (msg) => f.call('message', msg), storage: () => f.call('storage'),
      site: async () => { throw new Error('Website actions need a Chromium browser: Playwright cannot drive pages in real Firefox.'); },
      close: () => f.close(),
    };
  }
  const p = await launchPeer(label, engine, undefined, opts);
  return {
    run: (name, arg) => inBackground(p, FNS[name], arg), message: (msg) => sendFromPopup(p, msg), storage: () => getStorage(p),
    site: (auth) => sitePage(p, auth), close: () => retirePeer(p, null),
  };
}

async function seedAuth(d: Driver, auth: AuthState) {
  const result = await d.message<any>({ action: 'setAuth', data: { token: auth.token,
    user: { id: auth.userId, email: auth.email, displayName: null, isPremium: auth.isPremium, subscriptionTier: auth.isPremium ? 'premium' : 'free' } } });
  if (!result?.success) throw new Error(`Authentication setup failed: ${JSON.stringify(result)}`);
}

// Server tree under the marker folders, with the root ("bar"/"other") taken from the server's own root folders.
async function serverState(auth: AuthState): Promise<string[]> {
  const res = await fetch(`${base}/api/v1/sync/master-collection`, { headers: { Authorization: `Bearer ${auth.token}`, 'X-Device-ID': `relay-check-${run}` } });
  const body: any = await res.json();
  if (!body?.success) {
    if (/empty/i.test(body?.error ?? body?.error?.message ?? '')) return [];
    throw new Error(`master-collection read failed: ${JSON.stringify(body).slice(0, 300)}`);
  }
  const folders: any[] = body.data?.folders ?? [], bookmarks: any[] = body.data?.bookmarks ?? [];
  const byId = new Map(folders.map(f => [f.masterId, f]));
  const children = new Map<string, any[]>();
  for (const x of [...folders, ...bookmarks]) if (x.masterParentId) children.set(x.masterParentId, [...(children.get(x.masterParentId) ?? []), x]);
  const entries: string[] = [];
  const walk = (root: string, f: any, path: string[]) => {
    const here = [...path, f.title];
    entries.push(`${root}|${here.join('/')}/`);
    for (const k of children.get(f.masterId) ?? []) {
      if (k.url) entries.push(`${root}|${[...here, k.title].join('/')}|${k.url}`);
      else walk(root, k, here);
    }
  };
  for (const f of folders) {
    const parent = byId.get(f.masterParentId);
    if ((f.title === m.bar || f.title === m.other) && parent?.rootKind) walk(parent.rootKind, f, []);
  }
  return entries.sort();
}

async function applyOps(d: Driver, ops: Op[], label: string) {
  const before = ((await d.storage()).changes ?? []).length;
  for (const op of ops) await d.run('applyOp', { op });
  // Local bookmark events are queued asynchronously; wait until every op has reached the queue.
  const queued = await waitFor(async () => ((await d.storage()).changes ?? []).length, n => n >= before + ops.length, 15000);
  checks.push({ name: `${label}local changes queued`, pass: queued >= before + ops.length, detail: `${queued - before} of ${ops.length}` });
}

// The website's collection page, signed in as the relay account, in the peer's own browser.
async function sitePage(peer: Peer, auth: AuthState): Promise<Page> {
  const page = await peer.context.newPage();
  await page.addInitScript((a: AuthState) => {
    localStorage.setItem('bookmarx_token', a.token);
    localStorage.setItem('bookmarx_user', JSON.stringify({ id: a.userId, email: a.email, subscriptionTier: a.isPremium ? 'premium' : 'free', isPremium: a.isPremium, subscriptionExpiresAt: null }));
    if (!localStorage.getItem('bookmarx-consent')) localStorage.setItem('bookmarx-consent', JSON.stringify({ version: 1, savedAt: Date.now(), analytics: false, preferences: false }));
  }, auth);
  await page.goto(`${base}/collections/default`);
  // "default" is resolved to the real collection first; the import controls appear after that.
  await page.waitForURL(u => !u.pathname.endsWith('/collections/default'), { timeout: 60_000 });
  const summary = page.locator('summary', { hasText: 'Import, export & paste bookmarks' });
  await summary.waitFor({ timeout: 60_000 });
  await summary.click();
  return page;
}

// Entries under this run's marker folders in an export file, read with the site's own parser.
function fileState(items: BookmarkFileItem[]): string[] {
  const entries: string[] = [];
  const walk = (root: string, node: BookmarkFileItem, path: string[]) => {
    const here = [...path, node.title];
    if (node.type === 'bookmark') entries.push(`${root}|${here.join('/')}|${node.url}`);
    else { entries.push(`${root}|${here.join('/')}/`); node.children?.forEach(c => walk(root, c, here)); }
  };
  for (const top of items) {
    if (top.type !== 'folder' || (top.rootKind !== 'bar' && top.rootKind !== 'other')) continue;
    for (const child of top.children ?? []) if (child.type === 'folder' && (child.title === m.bar || child.title === m.other)) walk(top.rootKind, child, []);
  }
  return entries.sort();
}

test(`relay ${scenarioId} step ${stepNo}`, async () => {
  test.setTimeout(300_000);
  const started = Date.now();
  const peers = new Map<string, Driver>();
  const oldAlerts = new Map<string, Set<string>>();
  const alertFiles = new Map<string, string>();
  const instanceIds: Record<string, string | undefined> = {};
  const exported = new Map<string, { name: string; content: string }>(); // `${peer}:${format}` -> the last export downloaded
  let error: string | undefined;
  try {
    if (!step) throw new Error(`${scenarioId} has ${sc.steps.length} steps; there is no step ${stepNo}`);
    const auth = await account();
    const specs = step.peers ?? { main: {} };
    const peer = async (name: string): Promise<Driver> => {
      const open = peers.get(name);
      if (open) return open;
      const spec = specs[name] ?? {};
      const kept = spec.keep ?? spec.resume;
      const profileDir = kept ? path.join(profilesDir, `${currentPlatform()}-${engine}-${kept}`) : undefined;
      if (spec.resume && !fs.existsSync(profileDir!)) {
        throw new Error(`This step reopens the "${spec.resume}" browser profile kept by an earlier step, so it must run on the same machine and browser (${currentPlatform()}/${engine} has none).`);
      }
      const p = await openDriver(`relay-${scenarioId}-${stepNo}-${name}`, profileDir);
      if (!spec.resume) await seedAuth(p, auth);
      // Alerts a kept browser already had when an earlier step closed it don't count again (Windows keeps them in its
      // notification centre). A new profile has none.
      const saved = profileDir && path.join(path.dirname(profileDir), `${path.basename(profileDir)}.alerts.json`);
      oldAlerts.set(name, new Set(spec.resume && saved && fs.existsSync(saved) ? JSON.parse(fs.readFileSync(saved, 'utf8')) : []));
      if (saved) alertFiles.set(name, saved);
      peers.set(name, p);
      return p;
    };
    let n = 0;
    for (const action of step.actions as Action[]) {
      n++;
      const name = action.peer ?? 'main';
      const label = `${n}. ${name === 'main' ? '' : `[${name}] `}`;
      if (action.do === 'expectServer') {
        // The server may still be applying the last upload; allow a moment, then compare.
        await waitFor(() => serverState(auth), s => JSON.stringify(s) === JSON.stringify(action.state), 10000);
        compare(`${label}server holds`, action.state, await serverState(auth));
      } else if (action.do === 'expectLocal') {
        compare(`${label}browser holds`, action.state, await (await peer(name)).run<string[]>('localState', { m }));
      } else if (action.do === 'pull') {
        const r = await (await peer(name)).message<any>({ action: 'syncDown' });
        const want = action.expect ?? 'ok';
        // A brand-new account has nothing to pull and the extension refuses that, which is correct.
        const pass = want === 'ok' ? !!r?.success
          : want === 'empty' ? !!r?.success || /empty/i.test(String(r?.error ?? ''))
          : !r?.success && r?.code === 'BROWSER_LIMIT_REACHED' && /limit/i.test(String(r?.error ?? '')) && !!r?.upgradeUrl;
        checks.push({ name: `${label}pull${want === 'ok' ? '' : ` (expect ${want})`}`, pass, detail: JSON.stringify(r?.success ? r.data?.message ?? 'ok' : r?.error).slice(0, 300) });
      } else if (action.do === 'upload') {
        const d = await peer(name);
        // What was queued, for the record if the upload fails.
        const queue = ((await d.storage()).changes ?? []).map((c: any) => ({ type: c.type, ...Object.fromEntries(Object.entries(c.data ?? {})
          .filter(([k]) => ['type', 'id', 'browserId', 'masterId', 'parentId', 'masterParentId', 'oldParentId', 'title'].includes(k))) }));
        const r = await d.message<any>({ action: 'syncNow' });
        const want = action.expect ?? 'ok';
        const pass = want === 'ok' ? !!r?.success : !r?.success && r?.error?.code === want.code;
        checks.push({ name: `${label}upload${want === 'ok' ? '' : ` (expect ${want.code})`}`, pass,
          ...(pass && want === 'ok' ? {} : { detail: JSON.stringify(r?.error ?? r).slice(0, 300) + (pass ? '' : `; queued: ${JSON.stringify(queue).slice(0, 1500)}`) }) });
      } else if (action.do === 'ops') {
        await applyOps(await peer(name), action.ops, label);
      } else if (action.do === 'expectNotification') {
        const p = await peer(name);
        // Only an alert shown in this step counts; a saved count from an earlier visit does not.
        const before = oldAlerts.get(name) ?? new Set<string>();
        const look = async () => ({ ids: (await p.run<string[]>('notifications')).filter(id => !before.has(id)), state: (await p.storage()).notificationState });
        const raised = (r: { ids: string[]; state: any }) => r.ids.length > 0;
        const seen = await waitFor(look, raised, action.within);
        checks.push({ name: `${label}"updates available" notification`, pass: raised(seen),
          detail: `${seen.ids.length} new shown (${before.size} already there); notificationState ${JSON.stringify(seen.state ?? null)}; waited up to ${action.within / 1000}s` });
      } else if (action.do === 'openPopup') {
        const r = await (await peer(name)).message<any>({ action: 'getSyncStatus' });
        checks.push({ name: `${label}popup status`, pass: !!r?.success, detail: JSON.stringify(r?.data?.pendingChanges ?? r?.error ?? r).slice(0, 200) });
      } else if (action.do === 'merge') {
        const r = await (await peer(name)).message<any>({ action: 'mergeIntoMaster' });
        checks.push({ name: `${label}merge into the account`, pass: !!r?.success,
          detail: r?.success ? `${r.data?.foldersCreated ?? '?'} folders and ${r.data?.bookmarksCreated ?? '?'} bookmarks added` : JSON.stringify(r?.error ?? r).slice(0, 300) });
      } else if (action.do === 'expectServerFolders') {
        const res = await fetch(`${base}/api/v1/sync/master-collection`, { headers: { Authorization: `Bearer ${auth.token}`, 'X-Device-ID': `relay-check-${run}` } });
        const folders: any[] = ((await res.json()) as any)?.data?.folders ?? [];
        const n = folders.filter(f => f.title === action.title).length;
        checks.push({ name: `${label}account has ${action.count} "${action.title}" folder${action.count === 1 ? '' : 's'}`, pass: n === action.count, detail: `${n} found` });
      } else if (action.do === 'webImport') {
        const file = 'fromExport' in action.file ? exported.get(`${name}:${action.file.fromExport}`) : action.file;
        if (!file) throw new Error(`webImport: no ${(action.file as any).fromExport} export was downloaded earlier in this step`);
        const page = await (await peer(name)).site(auth);
        try {
          await page.locator('input[aria-label="Bookmark file"]').setInputFiles({ name: file.name, mimeType: file.name.endsWith('.json') ? 'application/json' : 'text/html', buffer: Buffer.from(file.content, 'utf8') });
          await page.getByRole('button', { name: 'Preview import' }).click();
          await page.getByRole('button', { name: 'Import bookmarks' }).click();
          const result = page.locator('[role=status], [role=alert]').filter({ hasText: /Imported \d+ bookmarks|fail|error|invalid|limit/i }).first();
          await result.waitFor({ timeout: 30_000 });
          const text = (await result.textContent()) ?? '';
          checks.push({ name: `${label}website import of ${file.name}`, pass: /^Imported \d+ bookmarks and \d+ folders\.$/.test(text.trim()), detail: text.trim() });
        } finally { await page.close(); }
      } else if (action.do === 'webExport') {
        const page = await (await peer(name)).site(auth);
        try {
          const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }),
            page.getByRole('button', { name: action.format === 'html' ? 'Export HTML' : 'Export JSON backup' }).click()]);
          const content = fs.readFileSync(await download.path(), 'utf8');
          const file = { name: download.suggestedFilename(), content };
          exported.set(`${name}:${action.format}`, file);
          fs.writeFileSync(path.join(path.dirname(out), `step-${stepNo}-${n}-${file.name}`), content);
          checks.push({ name: `${label}website ${action.format} export downloaded`, pass: file.name === `bookmarx-bookmarks.${action.format}`, detail: `${file.name}, ${content.length} characters, sha256 ${crypto.createHash('sha256').update(content).digest('hex').slice(0, 16)}` });
          compare(`${label}website ${action.format} export holds`, action.state, fileState(parseBookmarkFile(content, action.format).items));
        } finally { await page.close(); }
      }
    }
  } catch (e) {
    error = (e as Error).message;
  } finally {
    for (const [name, p] of peers) {
      instanceIds[name] = (await p.storage().catch(() => null))?.browserInstanceId;
      const saved = alertFiles.get(name);
      if (saved) fs.writeFileSync(saved, JSON.stringify(await p.run<string[]>('notifications').catch(() => [])));
      await p.close().catch(() => {});
    }
    const pass = !error && checks.length > 0 && checks.every(c => c.pass);
    fs.writeFileSync(out, JSON.stringify({
      scenario: scenarioId, title: sc.title, step: stepNo, of: sc.steps.length, run, intended: step?.intended,
      ran: `${currentPlatform()}/${engine}`, description: step?.description, status: pass ? 'pass' : 'fail',
      ...(error ? { error } : {}), browserInstanceIds: instanceIds, durationMs: Date.now() - started, checks,
    }, null, 2));
  }
  expect(error, error).toBeUndefined();
  for (const c of checks) expect(c.pass, `${c.name}: ${JSON.stringify(c)}`).toBe(true);
});
