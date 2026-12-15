// tests/relay/scenarios.ts
//
// Relay scenarios: each step runs on a machine and browser against one shared
// server and one account. A step is a list of actions (pull, change, upload,
// check...). A step may keep its browser profile so a later step on the same
// machine reopens the same browser (offline edits, notifications).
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

// peer: which browser profile in this step the action uses (default "main").
export type Action = { peer?: string } & (
  | { do: 'expectServer'; state: string[] }
  | { do: 'expectLocal'; state: string[] }
  | { do: 'pull'; expect?: 'ok' | 'empty' | 'refused' }
  | { do: 'upload'; expect?: 'ok' | { code: string } }
  | { do: 'ops'; ops: Op[] }
  | { do: 'expectNotification'; within: number }
  // Open the popup: it checks with the server and records how many changes are waiting (as the timed check does).
  | { do: 'openPopup' }
  // Join the way the popup's "merge" choice does: send everything this browser has into the account.
  | { do: 'merge' }
  // How many active folders with this exact name the account holds, anywhere (e.g. Firefox's own starting folder).
  | { do: 'expectServerFolders'; title: string; count: number }
  // Website, in the same browser: import a file through "Import, export & paste bookmarks" (a given file, or the
  // file an earlier webExport in this step downloaded), or download an export and check what it holds.
  | { do: 'webImport'; file: { name: string; content: string } | { fromExport: 'html' | 'json' } }
  | { do: 'webExport'; format: 'html' | 'json'; state: string[] }
);

export interface PeerSpec {
  keep?: string;   // keep this profile under the given name for a later step on the same machine
  resume?: string; // reopen the profile a previous step kept under this name
}

export interface Step {
  intended: string; // machine/browser the design gives this step; any machine may run it unless it resumes a profile
  description: string;
  peers?: Record<string, PeerSpec>;
  actions: Action[];
}

export interface Scenario { id: string; title: string; plan: 'premium' | 'free'; steps: Step[] }

export const markers = (run: string) => ({ bar: `Relay ${run}`, other: `Relay ${run} other` });

const entry = (root: Root, path: string[], url?: string) => `${root}|${path.join('/')}${url ? `|${url}` : '/'}`;

// The state an op list produces, so expectations can't drift from the ops.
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

// The usual shapes: build-and-upload, pull-and-check, check-change-upload.
const build = (ops: Op[], after: string[]): Action[] => [
  { do: 'expectServer', state: [] }, { do: 'pull', expect: 'empty' }, { do: 'ops', ops },
  { do: 'expectLocal', state: after }, { do: 'upload' }, { do: 'expectServer', state: after },
];
const pullCheck = (state: string[], peer?: string): Action[] => [
  { peer, do: 'expectServer', state }, { peer, do: 'pull' }, { peer, do: 'expectLocal', state },
];
const change = (ops: Op[], after: string[], peer?: string): Action[] => [
  { peer, do: 'ops', ops }, { peer, do: 'expectLocal', state: after }, { peer, do: 'upload' }, { peer, do: 'expectServer', state: after },
];

function r1(run: string): Scenario {
  const m = markers(run);
  const uni = 'Ünïcödé ✓ & <tags> "quotes"';
  const step1: Op[] = [
    { op: 'folder', root: 'bar', path: [m.bar] },
    { op: 'folder', root: 'bar', path: [m.bar, 'Docs'] },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Docs', 'MDN Web Docs'], url: 'https://developer.mozilla.org/en-US/docs/Web' },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Docs', 'Duplicate'], url: 'https://example.test/dup?x=1' },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Docs', 'Duplicate'], url: 'https://example.test/dup?x=1' },
    { op: 'folder', root: 'bar', path: [m.bar, uni] },
    { op: 'bookmark', root: 'bar', path: [m.bar, uni, 'Query & fragment'], url: 'https://example.test/search?b=2&a=A&q=%C3%BC#frag' },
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
    id: 'R1', title: 'Tree round trip', plan: 'premium',
    steps: [
      { intended: 'windows/msedge', description: 'Build the fixture tree (nested folders, duplicates, Unicode, &<>", query strings) on the bar and under Other, then upload.', actions: build(step1, s1) },
      { intended: 'macos/brave', description: 'Pull and check the fixture, rename a folder, move a bookmark into it, add one under Other, upload.', actions: [...pullCheck(s1), ...change(step2, s2)] },
      { intended: 'linux/msedge', description: 'Pull and check, delete a subtree, add a bookmark, upload.', actions: [...pullCheck(s2), ...change(step3, s3)] },
      { intended: 'windows/brave', description: 'Pull into a new browser: final tree correct, no duplicates, nothing resurrected; a second pull changes nothing.', actions: [...pullCheck(s3), { do: 'pull' }, { do: 'expectLocal', state: s3 }] },
    ],
  };
}

// R2: two machines edit while one is offline, then both upload. Includes an offline edit to an item
// another machine deleted: the delete must win and the editing browser must not get stuck.
function r2(run: string): Scenario {
  const m = markers(run);
  const base: Op[] = [
    { op: 'folder', root: 'bar', path: [m.bar] },
    { op: 'folder', root: 'bar', path: [m.bar, 'Shared'] },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Shared', 'Alpha'], url: 'https://example.test/alpha' },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Shared', 'Beta'], url: 'https://example.test/beta' },
    { op: 'folder', root: 'bar', path: [m.bar, 'To delete'] },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'To delete', 'Doomed'], url: 'https://example.test/doomed' },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Rename me'], url: 'https://example.test/rename' },
  ];
  const macOffline: Op[] = [
    { op: 'rename', root: 'bar', path: [m.bar, 'Rename me'], title: 'Renamed offline on Mac' },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Shared', 'Added offline on Mac'], url: 'https://example.test/mac' },
    { op: 'rename', root: 'bar', path: [m.bar, 'To delete', 'Doomed'], title: 'Edited offline, deleted elsewhere' },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'To delete', 'Saved offline into it'], url: 'https://example.test/saved' },
  ];
  const linux: Op[] = [
    { op: 'removeTree', root: 'bar', path: [m.bar, 'To delete'] },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Shared', 'Added on Linux'], url: 'https://example.test/linux' },
  ];
  const s0 = apply([], base);
  const macLocal = apply(s0, macOffline);
  const afterLinux = apply(s0, linux);
  // Delete wins over the offline edit; the rest of both machines' changes survive. A bookmark saved offline into
  // the deleted folder is kept, in the nearest folder that still exists.
  const merged = apply(afterLinux, [...macOffline.filter(o => o.path[1] !== 'To delete'),
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Saved offline into it'], url: 'https://example.test/saved' }]);
  return {
    id: 'R2', title: 'Offline edits on two machines', plan: 'premium',
    steps: [
      { intended: 'windows/msedge', description: 'Build the base tree and upload; keep this browser.', peers: { main: { keep: 'win' } }, actions: build(base, s0) },
      { intended: 'macos/brave', description: 'Pull, then edit while "offline" (no upload): rename, add, and edit an item another machine will delete. Keep this browser.', peers: { main: { keep: 'mac' } },
        actions: [...pullCheck(s0), { do: 'ops', ops: macOffline }, { do: 'expectLocal', state: macLocal }, { do: 'expectServer', state: s0 }] },
      { intended: 'linux/msedge', description: 'Pull, delete the folder the Mac edited inside, add a bookmark, upload.', actions: [...pullCheck(s0), ...change(linux, afterLinux)] },
      { intended: 'macos/brave', description: 'Reopen the Mac browser and come back online: upload the offline edits, then pull. Both machines\' changes survive; the deleted folder stays deleted.', peers: { main: { resume: 'mac' } },
        actions: [{ do: 'expectLocal', state: macLocal }, { do: 'upload' }, { do: 'expectServer', state: merged }, { do: 'pull' }, { do: 'expectLocal', state: merged },
          { do: 'upload' }, { do: 'expectServer', state: merged }] },
      { intended: 'windows/msedge', description: 'Reopen the first Windows browser and pull: it converges on the merged tree.', peers: { main: { resume: 'win' } },
        actions: [{ do: 'expectLocal', state: s0 }, { do: 'pull' }, { do: 'expectLocal', state: merged }] },
    ],
  };
}

const smallBase = (m: ReturnType<typeof markers>): Op[] => [
  { op: 'folder', root: 'bar', path: [m.bar] },
  { op: 'bookmark', root: 'bar', path: [m.bar, 'First'], url: 'https://example.test/first' },
  { op: 'folder', root: 'bar', path: [m.bar, 'Folder'] },
  { op: 'bookmark', root: 'bar', path: [m.bar, 'Folder', 'Second'], url: 'https://example.test/second' },
];

// R4: the free plan's two-browser limit holds across operating systems.
function r4(run: string): Scenario {
  const m = markers(run);
  const base = smallBase(m), s0 = apply([], base);
  return {
    id: 'R4', title: 'Free plan browser limit across machines', plan: 'free',
    steps: [
      { intended: 'windows/msedge', description: 'Free account: first browser builds and uploads.', actions: build(base, s0) },
      { intended: 'macos/brave', description: 'Second browser on another OS: allowed, pulls the tree.', actions: pullCheck(s0) },
      { intended: 'linux/msedge', description: 'Third browser on a third OS: refused on pull and upload; it gets no data and the server is unchanged.',
        actions: [{ do: 'pull', expect: 'refused' }, { do: 'expectLocal', state: [] }, { do: 'upload', expect: { code: 'BROWSER_LIMIT_REACHED' } }, { do: 'expectServer', state: s0 }] },
    ],
  };
}

// R5: a change uploaded on one machine raises "updates available" on another within one status check.
function r5(run: string): Scenario {
  const m = markers(run);
  const base = smallBase(m), s0 = apply([], base);
  const linux: Op[] = [
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Folder', 'From Linux 1'], url: 'https://example.test/l1' },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'From Linux 2'], url: 'https://example.test/l2' },
  ];
  const s1 = apply(s0, linux);
  return {
    id: 'R5', title: 'Update notification across machines', plan: 'premium',
    steps: [
      { intended: 'windows/msedge', description: 'Build and upload the base tree.', actions: build(base, s0) },
      { intended: 'macos/brave', description: 'Open the popup (it records the changes waiting), pull, and keep this browser, so it knows it is up to date.', peers: { main: { keep: 'mac' } },
        actions: [{ do: 'openPopup' }, ...pullCheck(s0)] },
      { intended: 'linux/msedge', description: 'Pull, add two bookmarks, upload.', actions: [...pullCheck(s0), ...change(linux, s1)] },
      { intended: 'macos/brave', description: 'Reopen the Mac browser: an "updates available" notification appears within one status check, and a pull brings the changes.', peers: { main: { resume: 'mac' } },
        actions: [{ do: 'expectNotification', within: 90_000 }, { do: 'pull' }, { do: 'expectLocal', state: s1 }] },
    ],
  };
}

// R6: two profiles of the same browser on one machine are two browsers, kept apart.
function r6(run: string): Scenario {
  const m = markers(run);
  const base = smallBase(m), s0 = apply([], base);
  const onlyA: Op[] = [{ op: 'bookmark', root: 'bar', path: [m.bar, 'Only on profile A'], url: 'https://example.test/only-a' }];
  const s1 = apply(s0, onlyA);
  return {
    id: 'R6', title: 'Two profiles of one browser', plan: 'free',
    steps: [
      { intended: 'windows/msedge', description: 'Free account, three profiles of the same browser: A and B count as two browsers and stay isolated until A uploads; C is refused.',
        peers: { a: {}, b: {}, c: {} },
        actions: [
          ...build(base, s0).map(a => ({ ...a, peer: 'a' })),
          ...pullCheck(s0, 'b'),
          { peer: 'a', do: 'ops', ops: onlyA }, { peer: 'a', do: 'expectLocal', state: s1 },
          { peer: 'b', do: 'pull' }, { peer: 'b', do: 'expectLocal', state: s0 },
          { peer: 'a', do: 'upload' }, { peer: 'a', do: 'expectServer', state: s1 },
          { peer: 'b', do: 'pull' }, { peer: 'b', do: 'expectLocal', state: s1 },
          { peer: 'c', do: 'pull', expect: 'refused' }, { peer: 'c', do: 'expectLocal', state: [] },
          { peer: 'c', do: 'upload', expect: { code: 'BROWSER_LIMIT_REACHED' } }, { peer: 'c', do: 'expectServer', state: s1 },
        ] },
    ],
  };
}

// A bookmark file exactly as Chrome writes one (Edge and Brave write the same): only the bar is marked;
// "Other bookmarks" is a plain top-level folder known only by its name. Built from folder/bookmark ops.
export function chromeExport(ops: Op[]): string {
  type Node = { title: string; url?: string; children: Node[] };
  const roots: Record<Root, Node> = { bar: { title: 'Bookmarks bar', children: [] }, other: { title: 'Other bookmarks', children: [] } };
  for (const o of ops) {
    if (o.op !== 'folder' && o.op !== 'bookmark') throw new Error('chromeExport takes folder and bookmark ops only');
    let at = roots[o.root];
    for (const part of o.path.slice(0, -1)) {
      const next = at.children.find(c => !c.url && c.title === part);
      if (!next) throw new Error(`chromeExport: "${part}" comes before its folder`);
      at = next;
    }
    at.children.push({ title: o.path[o.path.length - 1], ...(o.op === 'bookmark' ? { url: o.url } : {}), children: [] });
  }
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  let date = 1_700_000_000;
  const render = (nodes: Node[], pad: string): string => nodes.map(n => n.url
    ? `${pad}<DT><A HREF="${esc(n.url)}" ADD_DATE="${++date}" ICON="data:image/png;base64,iVBORw0KGgo=">${esc(n.title)}</A>\n`
    : `${pad}<DT><H3 ADD_DATE="${++date}" LAST_MODIFIED="${date}">${esc(n.title)}</H3>\n${pad}<DL><p>\n${render(n.children, pad + '    ')}${pad}</DL><p>\n`).join('');
  return `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file.
     It will be read and overwritten.
     DO NOT EDIT! -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="${date}" LAST_MODIFIED="${date}" PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
    <DL><p>
${render(roots.bar.children, '        ')}    </DL><p>
    <DT><H3 ADD_DATE="${date}" LAST_MODIFIED="${date}">Other bookmarks</H3>
    <DL><p>
${render(roots.other.children, '        ')}    </DL><p>
</DL><p>
`;
}

// R3: the website's import and export agree with what every browser syncs, and a backup restores the tree.
function r3(run: string): Scenario {
  const m = markers(run);
  const uni = 'Ünïcödé ✓ & <tags> "quotes"';
  const file: Op[] = [
    { op: 'folder', root: 'bar', path: [m.bar] },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Example Domain'], url: 'https://example.com/' },
    { op: 'folder', root: 'bar', path: [m.bar, 'Docs'] },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Docs', 'MDN Web Docs'], url: 'https://developer.mozilla.org/en-US/docs/Web' },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Docs', 'Duplicate'], url: 'https://example.test/dup?x=1' },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Docs', 'Duplicate'], url: 'https://example.test/dup?x=1' },
    { op: 'folder', root: 'bar', path: [m.bar, uni] },
    { op: 'bookmark', root: 'bar', path: [m.bar, uni, 'Query & fragment'], url: 'https://example.test/search?b=2&a=A&q=%C3%BC#frag' },
    { op: 'folder', root: 'bar', path: [m.bar, uni, 'Empty folder'] },
    { op: 'folder', root: 'other', path: [m.other] },
    { op: 'bookmark', root: 'other', path: [m.other, 'Other one'], url: 'https://example.org/other' },
  ];
  const mac: Op[] = [
    { op: 'rename', root: 'bar', path: [m.bar, 'Docs'], title: 'Docs (renamed on Mac)' },
    { op: 'bookmark', root: 'other', path: [m.other, 'Added on Mac'], url: 'https://example.test/mac' },
  ];
  const wipe: Op[] = [{ op: 'removeTree', root: 'bar', path: [m.bar] }, { op: 'removeTree', root: 'other', path: [m.other] }];
  const s0 = apply([], file), s1 = apply(s0, mac);
  const restore = (format: 'html' | 'json'): Action[] => [
    { do: 'webExport', format, state: s1 }, { do: 'ops', ops: wipe }, { do: 'expectLocal', state: [] }, { do: 'upload' }, { do: 'expectServer', state: [] },
    { do: 'webImport', file: { fromExport: format } }, { do: 'expectServer', state: s1 }, { do: 'pull' }, { do: 'expectLocal', state: s1 },
  ];
  return {
    id: 'R3', title: 'Website import and export', plan: 'premium',
    steps: [
      { intended: 'windows/msedge', description: 'Import a Chrome bookmark file on the website before any browser has synced. The bar and Other bookmarks land on the browser\'s own roots; pull, upload and pull again add no duplicates; the HTML and JSON exports hold the same tree.',
        actions: [{ do: 'expectServer', state: [] }, { do: 'webImport', file: { name: 'bookmarks_chrome.html', content: chromeExport(file) } }, { do: 'expectServer', state: s0 },
          { do: 'pull' }, { do: 'expectLocal', state: s0 }, { do: 'upload' }, { do: 'expectServer', state: s0 }, { do: 'pull' }, { do: 'expectLocal', state: s0 },
          { do: 'webExport', format: 'html', state: s0 }, { do: 'webExport', format: 'json', state: s0 }] },
      { intended: 'macos/brave', description: 'Pull, rename a folder, add a bookmark under Other, upload; both website exports show the change.',
        actions: [...pullCheck(s0), ...change(mac, s1), { do: 'webExport', format: 'html', state: s1 }, { do: 'webExport', format: 'json', state: s1 }] },
      { intended: 'linux/msedge', description: 'Restore from a JSON backup: download it, delete everything in the browser and upload, import the backup on the website, pull: the tree is back.',
        actions: [...pullCheck(s1), ...restore('json')] },
      { intended: 'windows/brave', description: 'Restore from the website\'s own HTML export in a new browser: the same round trip, and both roots come back in place.',
        actions: [...pullCheck(s1), ...restore('html')] },
    ],
  };
}

// R7: real Firefox (on macOS and Linux) and Chromium browsers share one collection. Firefox joins a collection a
// Chromium browser started, so its own Bookmarks Menu is new to the server; its roots map onto the others'.
function r7(run: string): Scenario {
  const m = markers(run);
  const fixture = r1(run).steps[0].actions.find(a => a.do === 'ops') as { do: 'ops'; ops: Op[] };
  const uni = 'Ünïcödé ✓ & <tags> "quotes"';
  const s0 = apply([], fixture.ops);
  const mac: Op[] = [
    { op: 'rename', root: 'bar', path: [m.bar, 'Docs'], title: 'Docs (renamed in Firefox)' },
    { op: 'move', root: 'bar', path: [m.bar, 'Example Domain'], to: [m.bar, 'Docs (renamed in Firefox)'] },
    { op: 'bookmark', root: 'other', path: [m.other, 'Added in Firefox on Mac'], url: 'https://example.test/ff-mac' },
  ];
  const linux: Op[] = [
    { op: 'removeTree', root: 'bar', path: [m.bar, uni] },
    { op: 'bookmark', root: 'bar', path: [m.bar, 'Docs (renamed in Firefox)', 'Added in Firefox on Linux'], url: 'https://example.test/ff-linux' },
  ];
  const s1 = apply(s0, mac), s2 = apply(s1, linux);
  return {
    id: 'R7', title: 'Firefox with Chromium browsers', plan: 'premium',
    steps: [
      { intended: 'windows/msedge', description: 'A Chromium browser starts the collection: build the fixture tree and upload.', actions: build(fixture.ops, s0) },
      { intended: 'macos/firefox', description: 'Firefox joins: pull (bar and Other land on Firefox\'s toolbar and Other Bookmarks), rename, move, add under Other, upload. Keep this Firefox.',
        peers: { main: { keep: 'mac' } }, actions: [{ do: 'openPopup' }, ...pullCheck(s0), ...change(mac, s1)] },
      { intended: 'linux/firefox', description: 'A second Firefox on another OS: pull, delete a subtree, add a bookmark, upload.', actions: [...pullCheck(s1), ...change(linux, s2)] },
      { intended: 'macos/firefox', description: 'Reopen the Mac\'s Firefox: it is still signed in as the same browser, raises "updates available", and a pull brings Linux\'s changes.',
        peers: { main: { resume: 'mac' } },
        actions: [{ do: 'expectLocal', state: s1 }, { do: 'expectNotification', within: 90_000 }, { do: 'pull' }, { do: 'expectLocal', state: s2 }, { do: 'upload' }, { do: 'expectServer', state: s2 }] },
      { intended: 'windows/brave', description: 'A new Chromium browser pulls the final tree: no duplicates, nothing resurrected, and a second pull changes nothing.',
        actions: [...pullCheck(s2), { do: 'pull' }, { do: 'expectLocal', state: s2 }] },
    ],
  };
}

// R8: browsers that already have bookmarks join with "merge". What the account already holds is not doubled; what is
// new is added; and each Firefox's own starting bookmarks end up in the account once, not once per Firefox.
function r8(run: string): Scenario {
  const m = markers(run);
  const base = smallBase(m), s0 = apply([], base);
  const extra: Op[] = [{ op: 'bookmark', root: 'bar', path: [m.bar, 'Folder', 'Only in the joining browser'], url: 'https://example.test/joiner' }];
  const s1 = apply(s0, extra);
  const firefoxJoins: Action[] = [{ do: 'merge' }, { do: 'expectServerFolders', title: 'Mozilla Firefox', count: 1 }, { do: 'expectServer', state: s1 },
    { do: 'pull' }, { do: 'expectLocal', state: s1 }];
  return {
    id: 'R8', title: 'Joining with bookmarks already in the browser', plan: 'premium',
    steps: [
      { intended: 'windows/msedge', description: 'Start the account: build a small tree and upload.', actions: build(base, s0) },
      { intended: 'windows/brave', description: 'A browser that already has the same bookmarks, plus one more, joins with "merge": nothing is doubled and the extra one is added.',
        actions: [{ do: 'ops', ops: [...base, ...extra] }, { do: 'expectLocal', state: s1 }, { do: 'merge' }, { do: 'expectServer', state: s1 }, { do: 'pull' }, { do: 'expectLocal', state: s1 }] },
      { intended: 'macos/firefox', description: 'Firefox joins with "merge": the account gets its starting "Mozilla Firefox" folder once, and the tree is unchanged.', actions: firefoxJoins },
      { intended: 'linux/firefox', description: 'A second Firefox joins with "merge": its starting folder matches the first Firefox\'s, so it is not doubled.', actions: firefoxJoins },
      { intended: 'windows/msedge', description: 'A new browser pulls: the tree is correct, with no duplicates.', actions: pullCheck(s1) },
    ],
  };
}

const ALL: Record<string, (run: string) => Scenario> = { R1: r1, R2: r2, R3: r3, R4: r4, R5: r5, R6: r6, R7: r7, R8: r8 };

export function scenario(id: string, run: string): Scenario {
  const make = ALL[id];
  if (!make) throw new Error(`Unknown scenario ${id}. Built so far: ${Object.keys(ALL).join(', ')}`);
  return make(run);
}
