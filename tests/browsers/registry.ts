// tests/browsers/registry.ts
//
// One place that knows where each browser lives on Windows, macOS and Linux.
// Tests ask the registry instead of hard-coding paths, so the same suite runs
// on every machine and a missing browser is reported as skipped, never passed.
//
// Override any entry with BOOKMARX_<NAME>_EXE, e.g. BOOKMARX_BRAVE_EXE.
// Plain erasable TypeScript only: Node runs this file directly (type stripping),
// and Playwright and the CommonJS probes import it too.

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

export type BrowserId = 'chromium' | 'msedge' | 'brave' | 'opera' | 'vivaldi' | 'helium' | 'chrome' | 'firefox';
export type Platform = 'windows' | 'macos' | 'linux';

export interface BrowserEntry {
  id: BrowserId;
  label: string;
  family: 'chromium' | 'firefox';
  // automated: Playwright can load the unpacked extension. manual: the browser exists
  // but ignores --load-extension (branded Chrome), so it is tested from the store build.
  mode: 'automated' | 'manual';
  // Playwright's own Chromium needs no install path.
  bundled?: boolean;
  paths: Partial<Record<Platform, string[]>>;
  note?: string;
  // Platforms where an otherwise automated browser can't be driven, with the reason.
  // It resolves as manual there, so reports list it as skipped with that reason.
  manualOn?: Partial<Record<Platform, string>>;
}

export interface ResolvedBrowser extends BrowserEntry {
  platform: Platform;
  status: 'installed' | 'missing';
  executablePath: string | null;
  source: 'bundled' | 'env' | 'default' | null;
  envVar: string;
}

const home = os.homedir();
const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
const programFiles = process.env.ProgramFiles || 'C:/Program Files';
const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)';

export const BROWSERS: BrowserEntry[] = [
  { id: 'chromium', label: 'Chromium (Playwright)', family: 'chromium', mode: 'automated', bundled: true, paths: {} },
  {
    id: 'msedge', label: 'Microsoft Edge', family: 'chromium', mode: 'automated',
    paths: {
      windows: [`${programFilesX86}/Microsoft/Edge/Application/msedge.exe`, `${programFiles}/Microsoft/Edge/Application/msedge.exe`],
      macos: ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
      linux: ['/opt/microsoft/msedge/msedge', '/usr/bin/microsoft-edge-stable', '/usr/bin/microsoft-edge'],
    },
  },
  {
    id: 'brave', label: 'Brave', family: 'chromium', mode: 'automated',
    paths: {
      windows: [`${programFiles}/BraveSoftware/Brave-Browser/Application/brave.exe`, `${localAppData}/BraveSoftware/Brave-Browser/Application/brave.exe`],
      macos: ['/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'],
      linux: ['/opt/brave.com/brave/brave', '/usr/bin/brave-browser', '/snap/bin/brave'],
    },
  },
  {
    id: 'opera', label: 'Opera', family: 'chromium', mode: 'automated',
    note: 'The launcher path survives Opera moving its version folder on update.',
    paths: {
      windows: [`${programFilesX86}/Opera/opera.exe`, `${programFiles}/Opera/opera.exe`, `${localAppData}/Programs/Opera/opera.exe`],
      macos: ['/Applications/Opera.app/Contents/MacOS/Opera'],
      linux: ['/usr/lib/x86_64-linux-gnu/opera/opera', '/usr/bin/opera', '/snap/bin/opera'],
    },
  },
  {
    id: 'vivaldi', label: 'Vivaldi', family: 'chromium', mode: 'automated',
    manualOn: { linux: 'Vivaldi 8.3 on Linux starts, but Playwright cannot attach to it (pipe or CDP); check it by hand.' },
    paths: {
      windows: [`${localAppData}/Vivaldi/Application/vivaldi.exe`, `${programFiles}/Vivaldi/Application/vivaldi.exe`],
      macos: ['/Applications/Vivaldi.app/Contents/MacOS/Vivaldi'],
      linux: ['/opt/vivaldi/vivaldi', '/usr/bin/vivaldi-stable', '/usr/bin/vivaldi'],
    },
  },
  {
    id: 'helium', label: 'Helium', family: 'chromium', mode: 'automated',
    note: 'On Linux Helium ships as an AppImage: set BOOKMARX_HELIUM_EXE to it.',
    paths: {
      windows: [`${localAppData}/imput/Helium/Application/chrome.exe`],
      macos: ['/Applications/Helium.app/Contents/MacOS/Helium'],
      linux: [`${home}/Applications/helium.AppImage`],
    },
  },
  {
    id: 'chrome', label: 'Google Chrome', family: 'chromium', mode: 'manual',
    note: 'Branded Chrome 137+ ignores --load-extension; test it with the store build (trusted testers).',
    paths: {
      windows: [`${programFiles}/Google/Chrome/Application/chrome.exe`, `${programFilesX86}/Google/Chrome/Application/chrome.exe`, `${localAppData}/Google/Chrome/Application/chrome.exe`],
      macos: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
      linux: ['/opt/google/chrome/chrome', '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome'],
    },
  },
  {
    id: 'firefox', label: 'Firefox', family: 'firefox', mode: 'automated',
    paths: {
      windows: [`${programFiles}/Mozilla Firefox/firefox.exe`, `${programFilesX86}/Mozilla Firefox/firefox.exe`],
      macos: ['/Applications/Firefox.app/Contents/MacOS/firefox'],
      linux: ['/usr/lib/firefox/firefox', '/usr/bin/firefox', '/snap/bin/firefox'],
    },
  },
];

export function currentPlatform(): Platform {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'macos';
  return 'linux';
}

export function envVarFor(id: BrowserId): string {
  return `BOOKMARX_${id.toUpperCase()}_EXE`;
}

export function resolveBrowser(id: BrowserId, platform: Platform = currentPlatform()): ResolvedBrowser {
  const entry = BROWSERS.find((b) => b.id === id);
  if (!entry) throw new Error(`Unknown browser: ${id}`);
  const envVar = envVarFor(id);
  const manualReason = entry.manualOn?.[platform];
  const base = { ...entry, platform, envVar, ...(manualReason ? { mode: 'manual' as const, note: manualReason } : {}) };
  const override = process.env[envVar];
  if (override) {
    // An override that points nowhere is a setup mistake: report it as missing, not silently ignored.
    return { ...base, status: fs.existsSync(override) ? 'installed' : 'missing', executablePath: override, source: 'env' };
  }
  if (entry.bundled) return { ...base, status: 'installed', executablePath: null, source: 'bundled' };
  const candidate = (entry.paths[platform] ?? []).find((p) => fs.existsSync(p));
  const found = candidate ? path.normalize(candidate) : null;
  return { ...base, status: found ? 'installed' : 'missing', executablePath: found, source: found ? 'default' : null };
}

export function resolveAll(platform: Platform = currentPlatform()): ResolvedBrowser[] {
  return BROWSERS.map((b) => resolveBrowser(b.id, platform));
}

// Chromium-family browsers the extension suite can drive on this machine.
export function automatedChromium(platform: Platform = currentPlatform()): ResolvedBrowser[] {
  return resolveAll(platform).filter((b) => b.family === 'chromium' && b.mode === 'automated');
}

// Launch options for Playwright's chromium.launchPersistentContext.
export function launchOptions(id: BrowserId): { executablePath?: string } {
  const b = resolveBrowser(id);
  if (b.source === 'bundled') return {};
  if (b.status !== 'installed' || !b.executablePath) {
    throw new Error(`${b.label} is not installed on this ${b.platform} machine. Set ${b.envVar} to its executable.`);
  }
  return { executablePath: b.executablePath };
}
