// tests/relay/run.ts — `npm run relay -- --scenario R1 --step 2 --run <id> --server http://<host>:3015 [--browser brave] [--skip-build]`
//
// Runs one step of a relay scenario on this machine against the shared relay server
// (`npm run relay:server` on the coordinator machine). It bridges localhost:3005 to
// that server so the normal unpacked test build works unchanged, runs
// tests/relay/relay.spec.ts in the chosen browser, and writes
// test-results/relay/<run>/step-<n>.json. Exit code 1 when the step failed.
//
// --browser defaults to the step's intended browser if it is automated here, else bundled Chromium.

import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as path from 'node:path';
import { automatedChromium, currentPlatform, resolveBrowser } from '../browsers/registry.ts';
import { portFree } from '../support/test-server.ts';
import { scenario } from './scenarios.ts';

const root = path.resolve(import.meta.dirname, '../..');
const args = process.argv.slice(2);
const arg = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const scenarioId = arg('scenario') ?? 'R1';
const stepNo = Number(arg('step'));
const run = arg('run');
const serverUrl = arg('server');
if (!stepNo || !run || !serverUrl || !/^[a-z0-9-]{3,40}$/.test(run)) {
  console.error('Usage: npm run relay -- --scenario R1 --step <n> --run <id: a-z 0-9 -> --server http://<host>:<port> [--browser <id>] [--skip-build]');
  process.exit(2);
}
const sc = scenario(scenarioId, run);
const step = sc.steps[stepNo - 1];
if (!step) { console.error(`${scenarioId} has ${sc.steps.length} steps`); process.exit(2); }

const platform = currentPlatform();
const automated = automatedChromium().filter(b => b.status === 'installed').map(b => b.id as string);
// Real Firefox runs through web-ext with a bridge page (tests/relay/firefox-peer.ts); website actions need Chromium.
if (resolveBrowser('firefox').status === 'installed') automated.push('firefox');
const intended = step.intended.split('/');
const browser = arg('browser') ?? (intended[0] === platform && automated.includes(intended[1]) ? intended[1] : 'chromium');
if (!automated.includes(browser)) { console.error(`${browser} is not an installed automated browser here. Installed: ${automated.join(', ')}`); process.exit(2); }

const outDir = path.join(root, 'test-results/relay', run);
fs.mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, `step-${stepNo}.json`);
fs.rmSync(out, { force: true });

// The relay server is reachable?
const target = new URL(serverUrl);
try {
  const health = await fetch(`${serverUrl}/health`, { signal: AbortSignal.timeout(8000) });
  if (!health.ok) throw new Error(`HTTP ${health.status}`);
} catch (e) {
  console.error(`Relay server ${serverUrl} is not reachable from this machine: ${(e as Error).message}`);
  process.exit(1);
}

if (!args.includes('--skip-build')) {
  const isWin = process.platform === 'win32';
  console.log('Building the extension…');
  const script = browser === 'firefox' ? 'build:firefox' : 'build:chrome';
  const r = spawnSync(isWin ? `npm run ${script}` : 'npm', isWin ? [] : ['run', script], { cwd: path.join(root, 'src/extension'), shell: isWin, stdio: 'ignore' });
  if (r.status !== 0) { console.error(`Extension build failed (run npm run ${script} in src/extension to see why)`); process.exit(1); }
}

// Bridge localhost:3005 (IPv4 and IPv6) to the relay server.
if (!(await portFree(3005, '127.0.0.1'))) {
  console.error('Port 3005 is in use on this machine. Stop the dev server first: the test build only talks to localhost:3005.');
  process.exit(1);
}
const bridges: net.Server[] = [];
for (const host of ['127.0.0.1', '::1']) {
  const bridge = net.createServer(socket => {
    const upstream = net.connect(Number(target.port || 80), target.hostname);
    socket.pipe(upstream).pipe(socket);
    socket.on('error', () => upstream.destroy());
    upstream.on('error', () => socket.destroy());
  });
  await new Promise<void>(resolve => bridge.once('error', () => resolve()).listen(3005, host, () => { bridges.push(bridge); resolve(); }));
}

// Step 1 runs on the server's machine and reads the database path from server.json.
const stateFile = path.join(root, 'test-results/relay/server.json');
const dbPath = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')).dbPath : undefined;

console.log(`${scenarioId} step ${stepNo}/${sc.steps.length} on ${platform}/${browser}: ${step.description}`);
const child = spawn(process.execPath, [path.join(root, 'node_modules/@playwright/test/cli.js'), 'test', '--config=playwright.relay.config.ts',
  `--output=${path.join(outDir, `evidence-step-${stepNo}`)}`], {
  cwd: root, stdio: 'inherit',
  env: {
    ...process.env, BOOKMARX_BASE_URL: 'http://localhost:3005', RELAY_RUN: run, RELAY_SCENARIO: scenarioId, RELAY_STEP: String(stepNo),
    RELAY_BROWSER: browser, RELAY_OUT: out, RELAY_PROFILES: path.join(outDir, 'profiles'), ...(dbPath ? { BOOKMARX_TEST_SERVER_DATABASE: dbPath } : {}),
  },
});
const code: number = await new Promise(resolve => child.on('close', c => resolve(c ?? 1)));
for (const b of bridges) b.close();

const result = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
if (!result) { console.error('The step wrote no result.'); process.exit(1); }
console.log(`\n${result.status.toUpperCase()}: ${scenarioId} step ${stepNo} on ${result.ran}`);
for (const c of result.checks) console.log(`  ${c.pass ? '✓' : '✗'} ${c.name}${c.detail ? ` (${c.detail})` : ''}${c.missing ? `\n      missing: ${c.missing.join('\n               ')}` : ''}${c.extra ? `\n      extra:   ${c.extra.join('\n               ')}` : ''}`);
if (result.error) console.log(`  error: ${result.error}`);
console.log(`Result: ${path.relative(root, out).split(path.sep).join('/')}`);
process.exit(result.status === 'pass' && code === 0 ? 0 : 1);
