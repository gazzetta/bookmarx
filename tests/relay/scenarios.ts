// tests/relay/scenarios.ts
//
// Relay scenarios: each step runs on a different machine and browser against one
// shared server and one account. A step first pulls and checks that the browser
// holds exactly the state the previous steps left (`before`), then acts and
// uploads, then checks the server holds `after`.
//
// Trees are compared as sorted lists of entries, so duplicates and missing or
// resurrected items all show up as a difference:
//   folder:   "<root>|A/B/"            bookmark: "<root>|A/B/Title|<url>"
// <root> is "bar" or "other": the browser's own bookmarks bar / other bookmarks.
// Only folders inside this run's marker folders are compared, so default
// bookmarks a browser ships with never interfere.

export type Root = 'bar' | 'other';

export type Op =
  | { op: 'folder'; root: Root; path: string[] }
  | { op: 'bookmark'; root: Root; path: string[]; url: string }
  | { op: 'rename'; root: Root; path: string[]; title: string }
  | { op: 'move'; root: Root; path: string[]; to: string[] }
  | { op: 'removeTree'; root: Root; path: string[] };

export interface Step {
  intended: string; // the machine/browser the design gives this step; any machine may run it
  description: string;
  before: string[];
  ops: Op[];
  after: string[];
}

export interface Scenario { id: string; title: string; steps: Step[] }

export const markers = (run: string) => ({ bar: `Relay ${run}`, other: `Relay ${run} other` });

const entry = (root: Root, path: string[], url?: string) => `${root}|${path.join('/')}${url ? `|${url}` : '/'}`;

// The state an op list produces from an empty account, used so `after` can't drift from `ops`.
export function apply(state: string[], ops: Op[]): string[] {
  let s = [...state];
  for (const o of ops) {
    if (o.op === 'folder') s.push(entry(o.root, o.path));
    else if (o.op === 'bookmark') s.push(entry(o.root, o.path, o.url));
    else {
      const prefix = `${o.root}|${o.path.join('/')}`;
      const inside = (e: string) => e === `${prefix}/` || e.startsWith(`${prefix}/`) || e.startsWith(`${prefix}|`);
      if (o.op === 'removeTree') s = s.filter(e => !inside(e));
      else {
        const target = o.op === 'rename' ? [...o.path.slice(0, -1), o.title] : [...o.to, o.path[o.path.length - 1]];
        const next = `${o.root}|${target.join('/')}`;
        s = s.map(e => inside(e) ? next + e.slice(prefix.length) : e);
      }
    }
  }
  return s.sort();
}

function r1(run: string): Scenario {
  const m = markers(run);
  const D = 'https://developer.mozilla.org/en-US/docs/Web';
  const Q = 'https://example.test/search?b=2&a=A&q=%C3%BC#frag';
  const uni = 'Ünïcödé ✓ & <tags> "quotes"';
  const step1: Op[] = [
    { op: 'folder', root: 'bar', path: [m.bar] },
    { op: 'folder', root: 'bar', path: [m.bar, 'Docs'] },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Docs', 'MDN Web Docs'], url: D },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Docs', 'Duplicate'], url: 'https://example.test/dup?x=1' },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Docs', 'Duplicate'], url: 'https://example.test/dup?x=1' },
    { op: 'folder', root: 'bar', path: [m.bar, uni] },
    { op: 'bookmark', root: 'bar', path: [m.bar, uni, 'Query & fragment'], url: Q },
    { op: 'folder', root: 'bar', path: [m.bar, uni, 'Deeper'] },
    { op: 'bookmark', root: 'bar', path: [m.bar, uni, 'Deeper', 'Deep one'], url: 'https://example.test/deep' },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Example Domain'], url: 'https://example.com/' },
    { op: 'folder', root: 'other', path: [m.other] },
    { op: 'bookmark', root: 'other', path: [m.other, 'Other one'], url: 'https://example.org/other' },
  ];
  const step2: Op[] = [
    { op: 'rename', root: 'bar', path: [m.bar, 'Docs'], title: 'Docs (renamed)' },
    { op: 'move', root: 'bar', path: [m.bar, 'Example Domain'], to: [m.bar, 'Docs (renamed)'] },
    { op: 'bookmark', root: 'other', path: [m.other, 'Added on step 2'], url: 'https://example.test/step2' },
  ];
  const step3: Op[] = [
    { op: 'removeTree', root: 'bar', path: [m.bar, uni] },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Docs (renamed)', 'Added on step 3'], url: 'https://example.test/step3' },
  ];
  const s1 = apply([], step1), s2 = apply(s1, step2), s3 = apply(s2, step3);
  return {
    id: 'R1', title: 'Tree round trip',
    steps: [
      { intended: 'windows/msedge', description: 'Build the fixture tree (nested folders, duplicates, Unicode, &<>", query strings) on the bar and under Other, then upload.', before: [], ops: step1, after: s1 },
      { intended: 'macos/brave', description: 'Pull and check the fixture, rename a folder, move a bookmark into it, add one under Other, upload.', before: s1, ops: step2, after: s2 },
      { intended: 'linux/msedge', description: 'Pull and check, delete a subtree, add a bookmark, upload.', before: s2, ops: step3, after: s3 },
      { intended: 'windows/brave', description: 'Pull into a new browser: final tree correct, no duplicates, nothing resurrected; a second pull changes nothing.', before: s3, ops: [], after: s3 },
    ],
  };
}

export function scenario(id: string, run: string): Scenario {
  if (id === 'R1') return r1(run);
  throw new Error(`Unknown scenario ${id}. Built so far: R1`);
}
