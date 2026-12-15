import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, db, dbReady, registerUser, bearer, deviceInfo, syncMetadata } from '../helpers';
import { bookmarksToHtml, parseBookmarkFile, validateBookmarkItems } from '../../src/website/backend/utils/bookmarkFiles';
import { up as backfillAppliedRevisions } from '../../src/website/backend/db/migrations/009-browser-applied-revisions';

beforeAll(async () => { await dbReady; });
async function account() {
  const user = await registerUser();
  db.updateUserSubscription(user.userId, { subscriptionTier: 'premium' });
  const device = deviceInfo();
  const collectionId = db.ensureDefaultCollection(user.userId);
  db.registerBrowser({ ...device, userId: user.userId, currentCollectionId: collectionId, userAgent: 'integrity test' });
  return { ...user, collectionId, device };
}
const headers = (u: any) => ({ Authorization: bearer(u.token), 'X-Device-ID': u.device.deviceId,
  'X-Browser-Instance-ID': u.device.browserInstanceId, 'X-Collection-ID': u.collectionId, 'X-Sync-Version': '2', 'X-Sync-Ack': '1' });
const details = (u: any, id: string, position = 0) => ({ browserId: id, title: id, url: `https://example.test/${id}`,
  userId: u.userId, collectionId: u.collectionId, parentId: '1', position, metadata: syncMetadata(u.device) });

describe('revision and retry integrity', () => {
  it('backfills an existing successful upload without hiding later changes', async () => {
    const u = await account();
    const initial = await request(app).post('/api/v1/sync/initial').set(headers(u)).send({
      operationId: 'previous-upload', deviceId: u.device.deviceId, folders: [],
      bookmarks: ['known', 'edited'].map(id => ({ id, title: id, url: `https://example.test/${id}`, parentId: '2' })),
      metadata: syncMetadata(u.device) });
    expect(initial.status).toBe(200);
    const editedId = initial.body.data.processed.find((item: any) => item.browserId === 'edited').masterId;
    db.updateBookmark({ masterId: editedId, userId: u.userId, collectionId: u.collectionId, title: 'Later website edit' });
    const raw = (db as any).db;
    raw.prepare('DELETE FROM sync_applied_items WHERE userId = ?').run(u.userId);
    backfillAppliedRevisions(raw);
    const pending = await request(app).get('/api/v1/sync/pending').set(headers(u));
    expect(pending.body.data.changes.creates.bookmarks.map((b: any) => [b.masterId, b.title])).toEqual([[editedId, 'Later website edit']]);
  });

  it('does not offer the first browser its own initial upload, but offers it to another browser', async () => {
    const u = await account();
    const body = { operationId: 'initial-other-bookmarks', deviceId: u.device.deviceId,
      folders: [{ id: '1', title: 'Bookmarks bar', parentId: '0', rootKind: 'bar' },
        { id: '2', title: 'Other bookmarks', parentId: '0', rootKind: 'other' }],
      bookmarks: [{ id: 'example', title: 'Example Domain', url: 'https://example.com/', parentId: '2' }],
      metadata: syncMetadata(u.device) };
    expect((await request(app).post('/api/v1/sync/initial').set(headers(u)).send(body)).status).toBe(200);
    const ownStatus = await request(app).get('/api/v1/sync/status').set(headers(u));
    expect(ownStatus.body.data.pendingChanges.adds).toBe(0);
    expect(ownStatus.body.data.pendingChanges.addsFolders).toBe(0);
    const ownPull = await request(app).get('/api/v1/sync/pending').set(headers(u));
    expect(ownPull.body.data.changes.creates.bookmarks).toHaveLength(0);
    expect(ownPull.body.data.changes.creates.folders).toHaveLength(0);
    const peer = { ...u, device: deviceInfo() };
    db.registerBrowser({ ...peer.device, userId: u.userId, currentCollectionId: u.collectionId, userAgent: 'peer' });
    const peerStatus = await request(app).get('/api/v1/sync/status').set(headers(peer));
    const peerPull = await request(app).get('/api/v1/sync/pending').set(headers(peer));
    expect(peerStatus.body.data.pendingChanges.adds).toBe(1);
    expect(peerPull.body.data.changes.creates.bookmarks).toHaveLength(1);
  });

  it('suppresses only known own revisions and retains a later peer edit after a push and retry', async () => {
    const u = await account();
    const push = (actor: any, changes: any[]) => request(app).post('/api/v1/sync').set(headers(actor))
      .send({ changes, deviceId: actor.device.deviceId, metadata: syncMetadata(actor.device) });
    const create = { type: 'CREATE', operationId: 'create-example', data: { type: 'bookmark', id: 'example',
      title: 'Example', url: 'https://example.com/', parentId: '2' } };
    const first = await push(u, [create]);
    expect(first.status).toBe(200);
    const masterId = first.body.data.processed[0].masterId;
    const peer = { ...u, device: deviceInfo() };
    db.registerBrowser({ ...peer.device, userId: u.userId, currentCollectionId: u.collectionId, userAgent: 'peer' });
    expect((await push(peer, [{ type: 'UPDATE', operationId: 'peer-rename',
      data: { type: 'bookmark', masterId, title: 'Renamed by peer' } }])).status).toBe(200);
    expect((await push(u, [create])).status).toBe(200);
    expect((await push(u, [{ ...create, operationId: 'second-create', data: { ...create.data, id: 'second', title: 'Second' } }])).status).toBe(200);
    const status = await request(app).get('/api/v1/sync/status').set(headers(u));
    expect(status.body.data.pendingChanges.adds).toBe(1);
    const pull = await request(app).get('/api/v1/sync/pending').set(headers(u));
    expect(pull.body.data.changes.creates.bookmarks.map((b: any) => [b.masterId, b.title])).toEqual([[masterId, 'Renamed by peer']]);
    expect((await push(u, [{ type: 'UPDATE', operationId: 'own-newer-rename',
      data: { type: 'bookmark', masterId, title: 'Newer local title' } }])).status).toBe(200);
    const afterOwnEdit = await request(app).get('/api/v1/sync/pending').set(headers(u));
    expect(afterOwnEdit.body.data.changes.creates.bookmarks).toHaveLength(0);
    expect((await push(peer, [{ type: 'DELETE', operationId: 'peer-delete', data: { type: 'bookmark', masterId } }])).status).toBe(200);
    const deletion = await request(app).get('/api/v1/sync/pending').set(headers(u));
    expect(deletion.body.data.changes.deletes.bookmarks.map((b: any) => b.masterId)).toEqual([masterId]);
  });

  it('acknowledges only an offered snapshot and delivers edits committed after it', async () => {
    const u = await account();
    db.createBookmark(details(u, 'before'));
    const snapshot = await request(app).get('/api/v1/sync/master-collection').set(headers(u));
    expect(snapshot.status).toBe(200); expect(snapshot.body.data.cursor).toBeGreaterThan(0);
    const after = db.createBookmark(details(u, 'after'));
    const forged = await request(app).post('/api/v1/sync/pending/ack').set(headers(u)).send({ cursor: snapshot.body.data.cursor + 1000 });
    expect(forged.status).toBe(400);
    const ack = await request(app).post('/api/v1/sync/pending/ack').set(headers(u)).send({ cursor: snapshot.body.data.cursor });
    expect(ack.status).toBe(200);
    const next = await request(app).get('/api/v1/sync/pending').set(headers(u));
    expect(next.body.data.changes.creates.bookmarks.map((b: any) => b.masterId)).toEqual([after.masterId]);
  });

  it('keeps an overwrite retry from deleting a newer remote addition', async () => {
    const u = await account();
    const body = { mode: 'replace', operationId: 'durable-snapshot', deviceId: u.device.deviceId,
      folders: [], bookmarks: [{ id: 'local', title: 'Local', url: 'https://example.test/local', parentId: '1' }], metadata: syncMetadata(u.device) };
    const first = await request(app).post('/api/v1/sync/initial').set(headers(u)).send(body);
    expect(first.status).toBe(200);
    const remote = db.createBookmark(details(u, 'new-remote'));
    const retry = await request(app).post('/api/v1/sync/initial').set(headers(u)).send(body);
    expect(retry.body.data).toEqual(first.body.data);
    expect(db.getBookmarksByCollection(u.collectionId, u.userId).map((b: any) => b.masterId)).toContain(remote.masterId);
  });

  it('atomically rejects a batch with a bad parent, then accepts an unchanged retry exactly once', async () => {
    const u = await account();
    const change = { operationId: 'first-create', type: 'CREATE', data: { type: 'bookmark', id: 'first', title: 'First', url: 'https://example.test/first', parentId: '1' } };
    const body = { changes: [change, { type: 'CREATE', data: { ...change.data, id: 'bad', parentId: 'unavailable' } }], deviceId: u.device.deviceId, metadata: syncMetadata(u.device) };
    expect((await request(app).post('/api/v1/sync').set(headers(u)).send(body)).status).toBe(400);
    expect(db.getBookmarksByCollection(u.collectionId, u.userId)).toHaveLength(0);
    body.changes = [change];
    const first = await request(app).post('/api/v1/sync').set(headers(u)).send(body);
    expect(first.status).toBe(200);
    expect((await request(app).post('/api/v1/sync').set(headers(u)).send(body)).body.data.processed).toEqual(first.body.data.processed);
    expect(db.getBookmarksByCollection(u.collectionId, u.userId)).toHaveLength(1);
    body.changes[0].data.title = 'Reused ID with different contents';
    expect((await request(app).post('/api/v1/sync').set(headers(u)).send(body)).status).toBe(400);
  });

  it('merging a browser reuses identical folders and bookmarks instead of copying them, and keeps real duplicates', async () => {
    const u = await account();
    const other = deviceInfo();
    db.registerBrowser({ ...other, userId: u.userId, currentCollectionId: u.collectionId, userAgent: 'integrity test B' });
    const merge = (device: any, folders: any[], bookmarks: any[], operationId: string) => request(app).post('/api/v1/sync/merge')
      .set({ ...headers(u), 'X-Device-ID': device.deviceId, 'X-Browser-Instance-ID': device.browserInstanceId })
      .send({ operationId, folders, bookmarks, deviceId: device.deviceId, metadata: syncMetadata(device) });
    const bar = { id: '1', title: 'Bookmarks bar', parentId: '0', rootKind: 'bar' };
    const first = await merge(u.device, [bar, { id: 'a-shared', title: 'Shared', parentId: '1' }], [
      { id: 'a-1', title: 'A', url: 'https://example.test/a', parentId: 'a-shared' },
      { id: 'a-2', title: 'Dup', url: 'https://example.test/dup', parentId: 'a-shared' },
      { id: 'a-3', title: 'Dup', url: 'https://example.test/dup', parentId: 'a-shared' }], 'merge-a');
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.data).toMatchObject({ foldersCreated: 1, bookmarksCreated: 3 });
    // A second browser has the same folder and bookmark, one more copy of Dup, the same address under another
    // title, and a folder of the same name elsewhere.
    const second = await merge(other, [bar, { id: 'b-shared', title: 'Shared', parentId: '1' }, { id: 'b-inner', title: 'Shared', parentId: 'b-shared' }], [
      { id: 'b-1', title: 'A', url: 'https://example.test/a', parentId: 'b-shared' },
      { id: 'b-2', title: 'Dup', url: 'https://example.test/dup', parentId: 'b-shared' },
      { id: 'b-3', title: 'Dup', url: 'https://example.test/dup', parentId: 'b-shared' },
      { id: 'b-4', title: 'Dup', url: 'https://example.test/dup', parentId: 'b-shared' },
      { id: 'b-5', title: 'A renamed', url: 'https://example.test/a', parentId: 'b-shared' }], 'merge-b');
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body.data).toMatchObject({ foldersCreated: 1, bookmarksCreated: 2 });
    const ids = (from: any) => Object.fromEntries(from.body.data.processed.map((p: any) => [p.browserId, p.masterId]));
    expect(ids(second)['b-shared']).toBe(ids(first)['a-shared']);
    expect(ids(second)['b-1']).toBe(ids(first)['a-1']);
    const titles = db.getBookmarksByCollection(u.collectionId, u.userId).map((b: any) => b.title).sort();
    expect(titles).toEqual(['A', 'A renamed', 'Dup', 'Dup', 'Dup']);
    expect(db.getFoldersByCollection(u.collectionId, u.userId).filter((f: any) => f.title === 'Shared')).toHaveLength(2);
  });

  it('adds a root the collection lacks when a joining browser saves into it (Firefox Bookmarks Menu)', async () => {
    // The collection was started by a Chromium browser (bar and Other only). Firefox then queues its own menu folder.
    const u = await account();
    const changes = [
      { operationId: 'ff-1', type: 'CREATE', data: { type: 'folder', id: 'ffFolder____', browserId: 'ffFolder____', title: 'Mozilla Firefox', parentId: 'menu________' } },
      { operationId: 'ff-2', type: 'CREATE', data: { type: 'bookmark', id: 'ffBookmark__', browserId: 'ffBookmark__', title: 'Get Help', url: 'https://support.mozilla.org/', parentId: 'ffFolder____' } },
    ];
    const body = { changes, deviceId: u.device.deviceId, metadata: syncMetadata(u.device) };
    const res = await request(app).post('/api/v1/sync').set(headers(u)).send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const folders = db.getFoldersByCollection(u.collectionId, u.userId);
    const menu = folders.filter((f: any) => f.rootKind === 'menu');
    expect(menu).toHaveLength(1);
    expect(menu[0]).toMatchObject({ masterParentId: null, parentId: '0' });
    expect(folders.find((f: any) => f.title === 'Mozilla Firefox')?.masterParentId).toBe(menu[0].masterId);
    // A retry, and a later save into the same root, reuse it.
    expect((await request(app).post('/api/v1/sync').set(headers(u)).send(body)).status).toBe(200);
    body.changes = [{ operationId: 'ff-3', type: 'CREATE', data: { type: 'bookmark', id: 'ffLater_____', browserId: 'ffLater_____', title: 'Later', url: 'https://example.test/later', parentId: 'menu________' } }];
    expect((await request(app).post('/api/v1/sync').set(headers(u)).send(body)).status).toBe(200);
    expect(db.getFoldersByCollection(u.collectionId, u.userId).filter((f: any) => f.rootKind === 'menu')).toHaveLength(1);
    // An unknown parent is still refused.
    body.changes = [{ operationId: 'ff-4', type: 'CREATE', data: { type: 'bookmark', id: 'ffBad_______', browserId: 'ffBad_______', title: 'Bad', url: 'https://example.test/bad', parentId: 'nowhere' } }];
    expect((await request(app).post('/api/v1/sync').set(headers(u)).send(body)).status).toBe(400);
  });

  it('resolves a restored folder parent within the same create batch, including an idempotent retry', async () => {
    const u = await account();
    const body = { deviceId: u.device.deviceId, metadata: syncMetadata(u.device), changes: [
      { operationId: 'restore-folder', type: 'CREATE', data: { type: 'folder', id: 'restored-folder', browserId: 'restored-folder', title: 'Restored folder', parentId: '1', position: 0 } },
      { operationId: 'restore-child', type: 'CREATE', data: { type: 'bookmark', id: 'restored-child', browserId: 'restored-child', title: 'Restored child', url: 'https://example.test/restored', parentId: 'restored-folder', masterParentId: 'deleted-parent-master-id', position: 0 } },
    ] };
    const first = await request(app).post('/api/v1/sync').set(headers(u)).send(body);
    expect(first.status, first.text).toBe(200);
    const parentId = first.body.data.processed[0].masterId;
    const child = db.getBookmarksByCollection(u.collectionId, u.userId).find((item: any) => item.browserId === 'restored-child');
    expect(child?.masterParentId).toBe(parentId);

    const retry = await request(app).post('/api/v1/sync').set(headers(u)).send(body);
    expect(retry.status, retry.text).toBe(200);
    expect(retry.body.data.processed).toEqual(first.body.data.processed);
    expect(db.getFoldersByCollection(u.collectionId, u.userId).filter((item: any) => item.browserId === 'restored-folder')).toHaveLength(1);
    expect(db.getBookmarksByCollection(u.collectionId, u.userId).filter((item: any) => item.browserId === 'restored-child')).toHaveLength(1);
  });

  it('reindexes mixed bookmark/folder siblings when an item moves to the front', async () => {
    const u = await account();
    const root = db.getFoldersByCollection(u.collectionId, u.userId).find((f: any) => f.rootKind === 'bar')!;
    const a = db.createBookmark({ ...details(u, 'a', 0), masterParentId: root.masterId });
    const f = db.createFolder({ ...details(u, 'folder', 1), masterParentId: root.masterId });
    const b = db.createBookmark({ ...details(u, 'b', 2), masterParentId: root.masterId });
    db.moveBookmark({ masterId: b.masterId, userId: u.userId, collectionId: u.collectionId, index: 0 });
    const all = [...db.getFoldersByCollection(u.collectionId, u.userId), ...db.getBookmarksByCollection(u.collectionId, u.userId)]
      .filter((item: any) => item.masterParentId === root.masterId).sort((a: any, b: any) => a.position - b.position);
    expect(all.map((item: any) => [item.masterId, item.position])).toEqual([[b.masterId, 0], [a.masterId, 1], [f.masterId, 2]]);
  });
});

describe('bookmark file integrity', () => {
  it('round-trips Unicode, escaped URLs, duplicates, nesting, and empty folders through browser HTML', () => {
    const original = [{ type: 'folder', title: 'Über & <folder>', rootKind: 'bar', children: [
      { type: 'folder', title: 'Empty', children: [] },
      { type: 'bookmark', title: '"A" & B', url: 'https://example.test/Case?a=A&b=%22' },
      { type: 'bookmark', title: 'Same URL twice', url: 'https://example.test/Case?a=A&b=%22' }
    ] }];
    const parsed = parseBookmarkFile(bookmarksToHtml(original as any), 'html');
    expect(JSON.parse(JSON.stringify(parsed.items))).toEqual(original);
    expect(parsed.bookmarks).toBe(2); expect(parsed.folders).toBe(2);
  });

  it('maps the top-level folders of Chrome, Edge and Firefox exports, and its own export, onto the browser roots', () => {
    const roles = (html: string) => parseBookmarkFile(html, 'html').items.map(i => [i.title, i.rootKind ?? null]);
    // Chrome marks only the bar; "Other bookmarks" and "Mobile bookmarks" are plain folders in its file.
    const chrome = `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL><p>
      <DT><H3 ADD_DATE="1" LAST_MODIFIED="2" PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3><DL><p><DT><A HREF="https://a.test/">A</A></DL><p>
      <DT><H3 ADD_DATE="1" LAST_MODIFIED="2">Other bookmarks</H3><DL><p><DT><A HREF="https://b.test/">B</A></DL><p>
      <DT><H3 ADD_DATE="1" LAST_MODIFIED="2">Mobile bookmarks</H3><DL><p><DT><A HREF="https://c.test/">C</A></DL><p>
    </DL><p>`;
    expect(roles(chrome)).toEqual([['Bookmarks bar', 'bar'], ['Other bookmarks', 'other'], ['Mobile bookmarks', 'mobile']]);
    expect(roles(chrome.replace('Bookmarks bar', 'Favorites bar').replace('Other bookmarks', 'Other favorites'))).toEqual([['Favorites bar', 'bar'], ['Other favorites', 'other'], ['Mobile bookmarks', 'mobile']]);
    // Firefox marks its toolbar and "Other Bookmarks" with attributes.
    const firefox = `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL><p>
      <DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks Toolbar</H3><DL><p><DT><A HREF="https://a.test/">A</A></DL><p>
      <DT><H3 UNFILED_BOOKMARKS_FOLDER="true">Andere Lesezeichen</H3><DL><p><DT><A HREF="https://b.test/">B</A></DL><p>
    </DL><p>`;
    expect(roles(firefox)).toEqual([['Bookmarks Toolbar', 'bar'], ['Andere Lesezeichen', 'other']]);
    // A folder named like a root but nested deeper stays an ordinary folder.
    const nested = parseBookmarkFile(chrome.replace('<DT><H3 ADD_DATE="1" LAST_MODIFIED="2">Other bookmarks</H3><DL><p><DT><A HREF="https://b.test/">B</A></DL><p>', ''), 'html');
    expect(nested.items[0].children?.[0]).toMatchObject({ type: 'bookmark' });
    // BookMarx's own HTML export keeps both roots on a re-import, whatever the roots are called.
    const own = bookmarksToHtml([{ type: 'folder', title: 'Favourites bar', rootKind: 'bar', children: [] }, { type: 'folder', title: 'Autres favoris', rootKind: 'other', children: [] }]);
    expect(roles(own)).toEqual([['Favourites bar', 'bar'], ['Autres favoris', 'other']]);
  });

  it('counts only the folders an import adds, not roots it merges into', async () => {
    const u = await account();
    // A new collection has bar and Other roots already; it has no mobile root.
    const items = [{ type: 'folder', title: 'Bookmarks bar', rootKind: 'bar', children: [
      { type: 'folder', title: 'Inside', children: [{ type: 'bookmark', title: 'A', url: 'https://a.test/' }] }] },
      { type: 'folder', title: 'Mobile bookmarks', rootKind: 'mobile', children: [{ type: 'bookmark', title: 'B', url: 'https://b.test/' }] }];
    const content = JSON.stringify({ format: 'bookmarx', version: 1, items });
    const run = async (operationId: string) => {
      const preview = await request(app).post(`/api/v1/collections/${u.collectionId}/import/preview`).set(headers(u)).send({ content, format: 'json' });
      const done = await request(app).post(`/api/v1/collections/${u.collectionId}/import`).set(headers(u)).send({ items, operationId });
      return [preview.body.data.folders, done.body.data.folders, done.body.data.bookmarks];
    };
    expect(await run('first')).toEqual([2, 2, 2]);  // "Inside" and the new mobile root; the bar is merged into
    expect(await run('second')).toEqual([1, 1, 2]); // the mobile root now exists too: only "Inside" is added
    const roots = db.getFoldersByCollection(u.collectionId, u.userId).filter((f: any) => f.rootKind).map((f: any) => f.rootKind).sort();
    expect(roots).toEqual(['bar', 'mobile', 'other']);
  });

  it('preserves JSON backup contents and rejects malformed or overly deep trees', () => {
    const items = [{ type: 'bookmark', title: 'Bookmarklet', url: 'javascript:alert(1)', position: 3 }];
    expect(parseBookmarkFile(JSON.stringify({ format: 'bookmarx', version: 1, items }), 'json').items).toEqual(items);
    expect(() => parseBookmarkFile('{', 'json')).toThrow();
    expect(() => validateBookmarkItems([{ type: 'bookmark', title: 'Bad', url: 'data:text/html,<script>bad</script>' }])).toThrow();
    let nested: any[] = [];
    for (let i = 0; i < 130; i++) nested = [{ type: 'folder', title: 'Depth', children: nested }];
    expect(() => validateBookmarkItems(nested)).toThrow(/deeply/);
  });

  it('imports once after a lost response and rejects another account reading its export', async () => {
    const u = await account(); const foreign = await account();
    const body = { operationId: 'file-retry', items: [{ type: 'bookmark', title: '<img src=x onerror=bad()>', url: 'https://example.test/Case?A=B' }] };
    for (let i = 0; i < 2; i++) expect((await request(app).post(`/api/v1/collections/${u.collectionId}/import`).set(headers(u)).send(body)).status).toBe(200);
    expect(db.getBookmarksByCollection(u.collectionId, u.userId)).toHaveLength(1);
    const html = await request(app).get(`/api/v1/collections/${u.collectionId}/export?format=html`).set(headers(u));
    expect(html.text).toContain('&lt;img src=x onerror=bad()&gt;');
    expect((await request(app).get(`/api/v1/collections/${u.collectionId}/export`).set(headers(foreign))).status).not.toBe(200);
  });

  it('revokes the old session after a password reset and allows only one concurrent reset', async () => {
    const u = await account(); const token = crypto.randomUUID();
    db.createPasswordResetToken(u.userId, token, Math.floor(Date.now() / 1000) + 60);
    const responses = await Promise.all([1, 2].map(() => request(app).post('/api/v1/auth/reset-password').send({ token, password: 'New-password123!' })));
    expect(responses.map(r => r.status).sort()).toEqual([200, 400]);
    expect((await request(app).get('/api/v1/auth/me').set(headers(u))).status).toBe(401);
    expect((await request(app).post('/api/v1/auth/login').send({ email: u.email, password: 'New-password123!' })).status).toBe(200);
  });
});
