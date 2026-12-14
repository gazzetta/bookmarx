// tests/browsers/check.ts
//
// Lists every browser the registry knows on this machine and, with --launch,
// opens each automated Chromium-family browser with the built extension to
// prove it really loads (status "unlaunchable" if it does not).
//
//   node tests/browsers/check.ts            # list only
//   node tests/browsers/check.ts --launch   # list and launch-check
//   node tests/browsers/check.ts --json out.json
//
// Exit code is 0 even when browsers are missing: missing is a fact to report,
// not a failure. It is 1 only when an installed browser cannot load the extension.

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { chromium } from '@playwright/test';
import { resolveAll, type ResolvedBrowser } from './registry.ts';

const args = process.argv.slice(2);
const launch = args.includes('--launch');
const jsonIndex = args.indexOf('--json');
const jsonOut = jsonIndex >= 0 ? args[jsonIndex + 1] : null;
const extensionDir = path.resolve(import.meta.dirname, '../../src/extension/dist');

interface Row {
  id: string;
  label: string;
  mode: string;
  status: 'installed' | 'missing' | 'launchable' | 'unlaunchable';
  executablePath: string | null;
  source: string | null;
  version?: string;
  detail?: string;
}

async function launchCheck(b: ResolvedBrowser): Promise<Pick<Row, 'status' | 'version' | 'detail'>> {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), `bookmarx-check-${b.id}-`));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      headless: false,
      timeout: 30000,
      ...(b.executablePath ? { executablePath: b.executablePath } : {}),
      args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`, '--no-first-run', '--no-default-browser-check'],
    });
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 20000 }));
    const extId = new URL(sw.url()).host;
    // Brands prove which browser actually ran (Opera, Edge and Brave all share Chromium version numbers).
    const brands: string = await sw.evaluate(() => ((navigator as any).userAgentData?.brands ?? [])
      .filter((b: any) => !/not.?a.?brand/i.test(b.brand)).map((b: any) => `${b.brand} ${b.version}`).join(', '));
    const version = brands || (await sw.evaluate(() => navigator.userAgent));
    return { status: 'launchable', version, detail: `extension ${extId}` };
  } catch (error) {
    return { status: 'unlaunchable', detail: (error as Error).message.split('\n')[0] };
  } finally {
    await context?.close().catch(() => {});
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}

const rows: Row[] = [];
if (launch && !fs.existsSync(path.join(extensionDir, 'manifest.json'))) {
  console.error(`No built extension at ${extensionDir}. Run: cd src/extension && npm run build:chrome`);
  process.exit(2);
}
for (const b of resolveAll()) {
  const row: Row = { id: b.id, label: b.label, mode: b.mode, status: b.status, executablePath: b.executablePath, source: b.source };
  if (b.status === 'missing') row.detail = b.note ?? `not found; set ${b.envVar}`;
  else if (b.mode === 'manual') row.detail = b.note;
  else if (b.family === 'firefox') row.detail = 'launch is covered by tests/audit/firefox-probe.cjs';
  if (launch && b.status === 'installed' && b.mode === 'automated' && b.family === 'chromium') Object.assign(row, await launchCheck(b));
  rows.push(row);
}

const summary = {
  machine: os.hostname(),
  platform: process.platform,
  arch: process.arch,
  checkedAt: new Date().toISOString(),
  launchChecked: launch,
  browsers: rows,
};
for (const r of rows) {
  console.log(`${r.status.padEnd(12)} ${r.label.padEnd(22)} ${r.version ?? ''} ${r.detail ?? r.executablePath ?? ''}`.trimEnd());
}
if (jsonOut) {
  fs.mkdirSync(path.dirname(path.resolve(jsonOut)), { recursive: true });
  fs.writeFileSync(jsonOut, JSON.stringify(summary, null, 2));
}
if (rows.some((r) => r.status === 'unlaunchable')) process.exitCode = 1;
