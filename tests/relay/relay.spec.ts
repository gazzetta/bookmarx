// tests/relay/relay.spec.ts
//
// One relay step, driven by tests/relay/run.ts (`npm run relay`). It is not meant
// to be run on its own: run.ts sets the RELAY_* variables and bridges
// localhost:3005 to the shared relay server.

import { test, expect } from '@playwright/test';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import { loginUser, type AuthState } from '../extension/_fixtures';
import { launchPeer, seedAuth, sendFromPopup, inBackground, getStorage, retirePeer, waitFor, type Engine, type Peer } from '../extension/_peers';
import { grantLocalTestPremium, verifyLocalTestEmail } from '../local-entitlements';
import { currentPlatform } from '../browsers/registry';
import { scenario, markers, type Op } from './scenarios';

declare const chrome: any;

const env = (name: string) => { const v = process.env[name]; if (!v) throw new Error(`${name} is not set; run this through npm run relay`); return v; };
const run = env('RELAY_RUN');
const scenarioId = env('RELAY_SCENARIO');
const stepNo = Number(env('RELAY_STEP'));
const engine = env('RELAY_BROWSER') as Engine;
const out = env('RELAY_OUT');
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
      grantLocalTestPremium(base, reg.data.user.id, email);
    } else if (!/already registered/i.test(reg?.error?.message ?? '')) {
      throw new Error(`relay account registration failed: ${JSON.stringify(reg)}`);
    }
  }
  return loginUser(email, password);
}

// Local tree under this run's marker folders, as sorted entries (see scenarios.ts).
async function localState(peer: Peer): Promise<string[]> {
  return inBackground<string[]>(peer, (a: any) => new Promise((resolve, reject) => {
    const findRoot = (kind: 'bar' | 'other', cb: (id: string | null) => void) => chrome.bookmarks.getTree((t: any[]) => {
      // Independent of the extension's own mapping: the root's visible name first (Opera's folderType "other"
      // is its "Imported Bookmarks"; its real "Other bookmarks" is id 5), then folderType, then the classic ids.
      const roots = t[0].children || [];
      const type = { bar: 'bookmarks-bar', other: 'other' }[kind];
      const names = { bar: ['bookmarks bar', 'favourites bar', 'favorites bar', 'bookmarks toolbar'], other: ['other bookmarks', 'other favourites', 'other favorites'] }[kind];
      const hit = roots.find((r: any) => names.includes((r.title || '').trim().toLowerCase())) || roots.find((r: any) => r.folderType === type)
        || roots.find((r: any) => r.id === { bar: '1', other: '2' }[kind]);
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
  }), { m });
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

async function applyOps(peer: Peer, ops: Op[]) {
  const before = ((await getStorage(peer)).changes ?? []).length;
  for (const op of ops) {
    await inBackground(peer, (a: any) => new Promise<void>((resolve, reject) => {
      const { op } = a;
      const findRoot = (kind: 'bar' | 'other', cb: (id: string | null) => void) => chrome.bookmarks.getTree((t: any[]) => {
      // Independent of the extension's own mapping: the root's visible name first (Opera's folderType "other"
      // is its "Imported Bookmarks"; its real "Other bookmarks" is id 5), then folderType, then the classic ids.
      const roots = t[0].children || [];
      const type = { bar: 'bookmarks-bar', other: 'other' }[kind];
      const names = { bar: ['bookmarks bar', 'favourites bar', 'favorites bar', 'bookmarks toolbar'], other: ['other bookmarks', 'other favourites', 'other favorites'] }[kind];
      const hit = roots.find((r: any) => names.includes((r.title || '').trim().toLowerCase())) || roots.find((r: any) => r.folderType === type)
        || roots.find((r: any) => r.id === { bar: '1', other: '2' }[kind]);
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
    }), { op });
  }
  // Local bookmark events are queued asynchronously; wait until every op has reached the queue.
  const queued = await waitFor(async () => ((await getStorage(peer)).changes ?? []).length, n => n >= before + ops.length, 15000);
  checks.push({ name: 'local changes queued', pass: queued >= before + ops.length, detail: `${queued - before} of ${ops.length}` });
}

test(`relay ${scenarioId} step ${stepNo}`, async () => {
  test.setTimeout(240_000);
  const started = Date.now();
  let peer: Peer | null = null;
  let error: string | undefined;
  try {
    if (!step) throw new Error(`${scenarioId} has ${sc.steps.length} steps; there is no step ${stepNo}`);
    const auth = await account();
    // Check before acting: the server must already hold what the previous steps left.
    compare('server before', step.before, await serverState(auth));
    peer = await launchPeer(`relay-${scenarioId}-${stepNo}`, engine);
    await seedAuth(peer, auth);
    const pull = await sendFromPopup<any>(peer, { action: 'syncDown' });
    // A brand-new account has nothing to pull; the extension refuses that, which is correct.
    const emptyRefused = !step.before.length && /empty/i.test(String(pull?.error ?? ''));
    checks.push({ name: 'pull', pass: !!pull?.success || emptyRefused, ...(pull?.success ? {} : { detail: JSON.stringify(pull).slice(0, 300) }) });
    compare('browser after pull', step.before, await localState(peer));
    if (step.ops.length) {
      await applyOps(peer, step.ops);
      compare('browser after changes', step.after, await localState(peer));
      const up = await sendFromPopup<any>(peer, { action: 'syncNow' });
      checks.push({ name: 'upload', pass: !!up?.success, ...(up?.success ? {} : { detail: JSON.stringify(up).slice(0, 300) }) });
      await waitFor(() => serverState(auth), s => JSON.stringify(s) === JSON.stringify(step.after), 15000);
    } else {
      // A second pull must neither duplicate nor resurrect anything.
      const again = await sendFromPopup<any>(peer, { action: 'syncDown' });
      checks.push({ name: 'second pull', pass: !!again?.success });
      compare('browser after second pull', step.after, await localState(peer));
    }
    compare('server after', step.after, await serverState(auth));
  } catch (e) {
    error = (e as Error).message;
  } finally {
    const storage = peer ? await getStorage(peer).catch(() => null) : null;
    await retirePeer(peer, null);
    const pass = !error && checks.length > 0 && checks.every(c => c.pass);
    fs.writeFileSync(out, JSON.stringify({
      scenario: scenarioId, title: sc.title, step: stepNo, of: sc.steps.length, run, intended: step?.intended,
      ran: `${currentPlatform()}/${engine}`, description: step?.description, status: pass ? 'pass' : 'fail',
      ...(error ? { error } : {}), browserInstanceId: storage?.browserInstanceId, durationMs: Date.now() - started, checks,
    }, null, 2));
  }
  expect(error, error).toBeUndefined();
  for (const c of checks) expect(c.pass, `${c.name}: ${JSON.stringify(c)}`).toBe(true);
});
