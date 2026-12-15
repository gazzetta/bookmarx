// tests/machine/run.ts — `npm run test:machine`
//
// Runs the whole Level A suite on this machine and writes one summary:
//   1. builds the extension (Chrome and Firefox builds);
//   2. runs the API and audit tests (Vitest, each file on its own temp database);
//   3. starts a throwaway backend on port 3005 with a fresh database in the temp
//      folder, with email, payment and analytics keys blanked, so a run can never
//      send real email, touch PayPal or use the dev database;
//   4. runs the website and extension Playwright suites against it, checks every
//      installed browser and runs the Firefox probe;
//   5. stops the server, deletes its database and writes
//      test-results/machine/<os>-<timestamp>/summary.json.
//
// Options: --skip-build, --only unit,website,extension,browsers,firefox
// Exit code 1 when anything failed. Missing browsers are listed as skipped, never passed.

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { currentPlatform } from '../browsers/registry.ts';

type Status = 'pass' | 'fail' | 'skipped';
interface Step { id: string; status: Status; durationMs: number; log: string; detail?: string }
interface TestRow { suite: string; file: string; title: string; status: Status; reason?: string; evidence?: string[] }

const root = path.resolve(import.meta.dirname, '../..');
const website = path.join(root, 'src/website');
const extension = path.join(root, 'src/extension');
const platform = currentPlatform();
const isWin = process.platform === 'win32';
const PORT = 3005; // the unpacked extension build only talks to localhost:3005
const BASE = `http://localhost:${PORT}`;

const args = process.argv.slice(2);
const skipBuild = args.includes('--skip-build');
const onlyIndex = args.indexOf('--only');
const ALL = ['unit', 'website', 'extension', 'browsers', 'firefox'];
const only = onlyIndex >= 0 ? args[onlyIndex + 1].split(',') : ALL;
for (const o of only) if (!ALL.includes(o)) throw new Error(`Unknown --only value "${o}". Use ${ALL.join(',')}`);

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const runDir = path.join(root, 'test-results/machine', `${platform}-${stamp}`);
const logDir = path.join(runDir, 'logs');
fs.mkdirSync(logDir, { recursive: true });
const rel = (p: string) => path.relative(root, p).split(path.sep).join('/');

const steps: Step[] = [];
const tests: TestRow[] = [];
let browsers: unknown = null;
const startedAt = new Date().toISOString();

// ── process helpers ──────────────────────────────────────────────────────────

function run(id: string, cmd: string, cmdArgs: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv; shell?: boolean } = {}): Promise<{ code: number; stdout: string; log: string }> {
  const log = path.join(logDir, `${id}.log`);
  const out = fs.createWriteStream(log);
  let stdout = '';
  return new Promise(resolve => {
    const child = spawn(cmd, cmdArgs, { cwd: opts.cwd ?? root, env: opts.env ?? process.env, shell: opts.shell ?? false });
    child.stdout.on('data', d => { stdout += d; out.write(d); });
    child.stderr.on('data', d => out.write(d));
    child.on('error', e => { out.write(String(e)); });
    child.on('close', code => out.end(() => resolve({ code: code ?? 1, stdout, log })));
  });
}

async function step(id: string, fn: () => Promise<{ status: Status; log: string; detail?: string }>): Promise<Status> {
  const t0 = Date.now();
  process.stdout.write(`▶ ${id} … `);
  let result: { status: Status; log: string; detail?: string };
  try { result = await fn(); } catch (e) { result = { status: 'fail', log: '', detail: (e as Error).message }; }
  const s: Step = { id, status: result.status, durationMs: Date.now() - t0, log: result.log && rel(result.log), ...(result.detail ? { detail: result.detail } : {}) };
  steps.push(s);
  console.log(`${s.status.toUpperCase()} (${Math.round(s.durationMs / 1000)}s)${s.detail ? ` — ${s.detail}` : ''}`);
  return s.status;
}

const nodeArgs = (script: string, scriptArgs: string[]): string[] => ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', script, ...scriptArgs];

function portFree(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const srv = net.createServer().once('error', () => resolve(false)).once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port);
  });
}

// ── result parsers ───────────────────────────────────────────────────────────

function readVitest(file: string, suite: string) {
  if (!fs.existsSync(file)) return;
  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const f of report.testResults ?? []) {
    for (const a of f.assertionResults ?? []) {
      const status: Status = a.status === 'passed' ? 'pass' : a.status === 'failed' ? 'fail' : 'skipped';
      tests.push({ suite, file: rel(f.name), title: a.fullName, status, ...(status === 'fail' ? { reason: String(a.failureMessages?.[0] ?? '').split('\n')[0].slice(0, 300) } : {}) });
    }
    // A file that fails to load has no assertions but is still a failure.
    if (f.status === 'failed' && !(f.assertionResults ?? []).length) tests.push({ suite, file: rel(f.name), title: '(file failed to load)', status: 'fail', reason: String(f.message ?? '').split('\n')[0].slice(0, 300) });
  }
}

function readPlaywright(file: string, suite: string) {
  if (!fs.existsSync(file)) return;
  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  const walk = (s: any, titles: string[]) => {
    for (const spec of s.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const status: Status = t.status === 'skipped' ? 'skipped' : t.status === 'expected' || t.status === 'flaky' ? 'pass' : 'fail';
        const last = t.results?.[t.results.length - 1];
        const evidence = (last?.attachments ?? []).filter((a: any) => a.path).map((a: any) => rel(a.path));
        const reason = status === 'skipped'
          ? t.annotations?.find((a: any) => a.type === 'skip')?.description
          : status === 'fail' ? String(last?.error?.message ?? '').replace(/\u001b\[[0-9;]*m/g, '').split('\n')[0].slice(0, 300) : undefined;
        tests.push({ suite, file: spec.file, title: [...titles, spec.title].join(' › '), status, ...(reason ? { reason } : {}), ...(evidence.length ? { evidence } : {}) });
      }
    }
    for (const child of s.suites ?? []) walk(child, child.title && !child.title.endsWith('.ts') ? [...titles, child.title] : titles);
  };
  for (const s of report.suites ?? []) walk(s, []);
  for (const e of report.errors ?? []) tests.push({ suite, file: '', title: '(run error)', status: 'fail', reason: String(e.message ?? '').replace(/\u001b\[[0-9;]*m/g, '').split('\n')[0].slice(0, 300) });
}

const countFails = (suite: string) => tests.filter(t => t.suite === suite && t.status === 'fail').length;
const suiteStatus = (suite: string, code: number): { status: Status; detail?: string } => {
  const rows = tests.filter(t => t.suite === suite);
  if (!rows.length) return { status: 'fail', detail: 'no results were produced (see log)' };
  const fails = countFails(suite);
  const passes = rows.filter(t => t.status === 'pass').length;
  const skips = rows.length - fails - passes;
  return { status: fails || code ? 'fail' : 'pass', detail: `${passes} passed, ${fails} failed, ${skips} skipped` };
};

// ── display (Linux) ──────────────────────────────────────────────────────────

const headedNeeded = only.some(o => ['extension', 'browsers', 'firefox'].includes(o));
if (platform === 'linux' && headedNeeded && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
  if (fs.existsSync('/tmp/.X11-unix/X0')) process.env.DISPLAY = ':0'; // WSLg or a local X session
  else if (!process.env.BOOKMARX_UNDER_XVFB && spawnSync('sh', ['-c', 'command -v xvfb-run']).status === 0) {
    const r = spawnSync('xvfb-run', ['-a', process.execPath, ...process.execArgv, process.argv[1], ...args], { stdio: 'inherit', env: { ...process.env, BOOKMARX_UNDER_XVFB: '1' } });
    process.exit(r.status ?? 1);
  }
}

// ── throwaway backend ────────────────────────────────────────────────────────

let server: ChildProcess | null = null;
const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bookmarx-machine-'));
const dbPath = path.join(dbDir, 'bookmarx.db');

async function startServer(): Promise<{ status: Status; log: string; detail?: string }> {
  const log = path.join(logDir, 'server.log');
  if (!(await portFree(PORT))) return { status: 'fail', log: '', detail: `port ${PORT} is in use. Stop the dev server first; the extension test build only talks to localhost:${PORT}` };
  const tsx = path.join(website, 'node_modules/tsx/dist/cli.mjs');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'development', PORT: String(PORT), DATABASE_PATH: dbPath,
    JWT_SECRET: crypto.randomBytes(32).toString('hex'),
    // Blanked so .env / .env.local cannot fill them: no real email, payments or analytics from a test run.
    RESEND_API_KEY: '', PAYPAL_CLIENT_ID: '', PAYPAL_CLIENT_SECRET: '', PAYPAL_WEBHOOK_ID: '', PAYPAL_ENVIRONMENT: 'sandbox',
    POLAR_ACCESS_TOKEN: '', POLAR_WEBHOOK_SECRET: '', GOOGLE_ANALYTICS_ID: '', NEXT_PUBLIC_GOOGLE_ANALYTICS_ID: '',
    BOOKMARX_PREMIUM_EMAIL: '', BOOKMARX_PREMIUM_PASSWORD: '',
  };
  const out = fs.openSync(log, 'w');
  server = spawn(process.execPath, [tsx, 'server.ts'], { cwd: website, env, stdio: ['ignore', out, out], detached: !isWin });
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) return { status: 'fail', log, detail: 'server exited during start (see log)' };
    try {
      if ((await fetch(`${BASE}/health`)).ok) {
        await fetch(`${BASE}/`).catch(() => {}); // first page compile, so the first website test doesn't time out
        return { status: 'pass', log, detail: `database ${dbPath}` };
      }
    } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 1000));
  }
  return { status: 'fail', log, detail: 'server did not answer /health within 180 s' };
}

function stopServer() {
  if (!server || server.exitCode !== null) return;
  try {
    if (isWin) spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F']);
    else process.kill(-server.pid!, 'SIGTERM');
  } catch { /* already gone */ }
  server = null;
}

function cleanup() {
  stopServer();
  try { fs.rmSync(dbDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* reported by leaving it */ }
}
process.on('SIGINT', () => { cleanup(); process.exit(130); });

// ── the run ──────────────────────────────────────────────────────────────────

const testEnv: NodeJS.ProcessEnv = { ...process.env, BOOKMARX_BASE_URL: BASE, BOOKMARX_TEST_SERVER_DATABASE: dbPath, BOOKMARX_PREMIUM_PASSWORD: '' };
const vitest = path.join(root, 'node_modules/vitest/vitest.mjs');
const playwright = path.join(root, 'node_modules/@playwright/test/cli.js');

try {
  console.log(`BookMarx machine run — ${platform} ${os.release()} (${os.arch()}), Node ${process.version}`);
  console.log(`Results: ${rel(runDir)}\n`);

  let built = true;
  if (!skipBuild && only.some(o => o !== 'unit')) {
    built = (await step('build-extension', async () => {
      const r = await run('build-extension', isWin ? 'npm run build:all' : 'npm', isWin ? [] : ['run', 'build:all'], { cwd: extension, shell: isWin });
      return { status: r.code === 0 ? 'pass' : 'fail', log: r.log };
    })) === 'pass';
  }

  if (only.includes('unit')) {
    await step('unit', async () => {
      const json = path.join(runDir, 'vitest.json');
      const r = await run('unit', process.execPath, [vitest, 'run', '--reporter=json', `--outputFile=${json}`]);
      readVitest(json, 'unit');
      return { ...suiteStatus('unit', r.code), log: r.log };
    });
  }

  const needsServer = only.some(o => ['website', 'extension', 'firefox'].includes(o));
  const serverUp = needsServer && built && (await step('server', startServer)) === 'pass';

  for (const [suite, config] of [['website', 'playwright.website.config.ts'], ['extension', 'playwright.extension.config.ts']] as const) {
    if (!only.includes(suite)) continue;
    await step(suite, async () => {
      if (!serverUp) return { status: 'fail', log: '', detail: built ? 'test server did not start' : 'extension build failed' };
      const json = path.join(runDir, `playwright-${suite}.json`);
      const r = await run(suite, process.execPath, [playwright, 'test', `--config=${config}`, '--reporter=json', `--output=${path.join(runDir, `evidence-${suite}`)}`],
        { env: { ...testEnv, PLAYWRIGHT_JSON_OUTPUT_FILE: json } });
      readPlaywright(json, suite);
      return { ...suiteStatus(suite, r.code), log: r.log };
    });
  }

  if (only.includes('browsers')) {
    await step('browsers', async () => {
      if (!built) return { status: 'fail', log: '', detail: 'extension build failed' };
      const json = path.join(runDir, 'browsers.json');
      const r = await run('browsers', process.execPath, nodeArgs(path.join(root, 'tests/browsers/check.ts'), ['--launch', '--json', json]));
      if (fs.existsSync(json)) browsers = JSON.parse(fs.readFileSync(json, 'utf8'));
      const rows: any[] = Array.isArray(browsers) ? browsers : (browsers as any)?.browsers ?? [];
      for (const b of rows) {
        const status: Status = b.status === 'launchable' ? 'pass' : b.status === 'unlaunchable' ? 'fail' : 'skipped';
        tests.push({ suite: 'browsers', file: 'tests/browsers/check.ts', title: `${b.label ?? b.id} loads the extension`, status,
          ...(status !== 'pass' ? { reason: b.detail ?? (b.status === 'missing' ? 'not installed' : b.mode === 'manual' ? 'manual only (branded Chrome ignores --load-extension)' : b.status) } : {}) });
      }
      return { ...suiteStatus('browsers', r.code), log: r.log };
    });
  }

  if (only.includes('firefox')) {
    await step('firefox', async () => {
      if (!serverUp) return { status: 'fail', log: '', detail: 'test server did not start' };
      const r = await run('firefox', process.execPath, nodeArgs(path.join(root, 'tests/audit/firefox-probe.cjs'), []), { env: testEnv });
      const line = r.stdout.trim().split('\n').reverse().find(l => l.trim().startsWith('{'));
      const result = line ? JSON.parse(line) : null;
      const status: Status = result?.skipped ? 'skipped' : result?.passed ? 'pass' : 'fail';
      tests.push({ suite: 'firefox', file: 'tests/audit/firefox-probe.cjs', title: 'Firefox loads the extension and maps its bookmark roots', status,
        ...(status !== 'pass' ? { reason: result?.reason ?? 'probe produced no result (see log)' } : {}) });
      return { status, log: r.log, detail: result?.reason };
    });
  }
} finally {
  cleanup();
}

const counts = { pass: tests.filter(t => t.status === 'pass').length, fail: tests.filter(t => t.status === 'fail').length, skipped: tests.filter(t => t.status === 'skipped').length };
const result = steps.some(s => s.status === 'fail') || counts.fail ? 'fail' : 'pass';
const commit = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root }).stdout?.toString().trim();
const dirty = (spawnSync('git', ['status', '--porcelain'], { cwd: root }).stdout?.toString().trim() ?? '') !== '';

const summary = {
  result, counts,
  machine: { platform, os: `${os.type()} ${os.release()}`, arch: os.arch(), node: process.version, commit, dirty },
  startedAt, finishedAt: new Date().toISOString(), options: { only, skipBuild },
  steps, browsers, tests,
};
fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(summary, null, 2));

console.log(`\n${result.toUpperCase()}: ${counts.pass} passed, ${counts.fail} failed, ${counts.skipped} skipped`);
for (const t of tests.filter(t => t.status === 'fail')) console.log(`  ✗ [${t.suite}] ${t.title}${t.reason ? ` — ${t.reason}` : ''}`);
console.log(`Summary: ${rel(path.join(runDir, 'summary.json'))}`);
process.exitCode = result === 'pass' ? 0 : 1;
