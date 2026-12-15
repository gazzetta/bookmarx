// tests/api/offline-delete-conflict.test.ts
//
// Browser A edits offline while browser B deletes a folder A was working in.
// Found by relay R2 (tests/relay): A's whole upload used to fail with
// "Parent folder is not in this collection" (SYNC_INCOMPLETE) and every retry
// failed the same way, so A's unrelated offline changes were never saved.
//
// Rules pinned here:
//   - an edit to an item another browser deleted is skipped: the delete wins;
//   - the rest of the same upload still applies;
//   - an item created offline inside the deleted folder is kept, in the nearest
//     folder that still exists, and A's next pull delivers it at that place.

import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app, baseUrl, bearer, registerUser, deviceInfo, syncMetadata, makeBookmark, makeFolder, dbReady, type DeviceMeta } from '../helpers';

beforeAll(async () => { await dbReady; });

interface Dev { user: { token: string; userId: string }; meta: DeviceMeta }
type Change = { type: 'CREATE' | 'UPDATE' | 'DELETE' | 'MOVE'; data: any };

async function initial(d: Dev, folders: any[], bookmarks: any[]) {
  const res = await request(app).post(`${baseUrl}/sync/initial`).set('Authorization', bearer(d.user.token)).set('x-device-id', d.meta.deviceId)
    .send({ folders, bookmarks, deviceId: d.meta.deviceId, metadata: syncMetadata(d.meta) });
  expect(res.status, res.text).toBe(200);
}

async function push(d: Dev, changes: Change[]) {
  return request(app).post(`${baseUrl}/sync`).set('Authorization', bearer(d.user.token)).set('x-device-id', d.meta.deviceId)
    .send({ changes: changes.map(c => ({ ...c, metadata: syncMetadata(d.meta), timestamp: Date.now() })), deviceId: d.meta.deviceId, metadata: syncMetadata(d.meta) });
}

async function master(d: Dev) {
  const res = await request(app).get(`${baseUrl}/sync/master-collection`).set('Authorization', bearer(d.user.token))
    .set('x-device-id', d.meta.deviceId).set('x-browser-instance-id', d.meta.browserInstanceId);
  expect(res.status, res.text).toBe(200);
  return res.body.data as { folders: any[]; bookmarks: any[] };
}

async function pendingBookmarkUrls(d: Dev): Promise<string[]> {
  const res = await request(app).get(`${baseUrl}/sync/pending`).set('Authorization', bearer(d.user.token))
    .set('x-device-id', d.meta.deviceId).set('x-browser-instance-id', d.meta.browserInstanceId).set('x-sync-ack', '1').set('x-sync-version', '2');
  expect(res.status, res.text).toBe(200);
  const c = res.body.data.changes;
  return [...(c.creates?.bookmarks ?? []), ...(c.updates?.bookmarks ?? []), ...(c.moves?.bookmarks ?? [])].map((b: any) => b.url);
}

describe('offline edits racing a delete on another browser', () => {
  it('skips edits to deleted items, applies the rest, and keeps items created inside the deleted folder', async () => {
    const user = await registerUser();
    const a: Dev = { user, meta: deviceInfo({ browser: 'Brave', os: 'macOS' }) };
    const b: Dev = { user, meta: deviceInfo({ browser: 'Edge', os: 'Linux' }) };

    const parentFolder = makeFolder({ id: 'a-parent', title: 'Relay', parentId: '1' });
    const doomedFolder = makeFolder({ id: 'a-doomed', title: 'To delete', parentId: 'a-parent' });
    const doomed = makeBookmark({ id: 'a-doomed-bm', title: 'Doomed', url: 'https://example.test/doomed', parentId: 'a-doomed' });
    const keep = makeBookmark({ id: 'a-keep', title: 'Rename me', url: 'https://example.test/rename', parentId: 'a-parent' });
    await initial(a, [parentFolder, doomedFolder], [doomed, keep]);

    // B pulls the tree and deletes the folder.
    let m = await master(b);
    const doomedMaster = m.folders.find(f => f.title === 'To delete')!.masterId;
    const parentMaster = m.folders.find(f => f.title === 'Relay')!.masterId;
    const doomedBmMaster = m.bookmarks.find(x => x.title === 'Doomed')!.masterId;
    const keepMaster = m.bookmarks.find(x => x.title === 'Rename me')!.masterId;
    expect((await push(b, [{ type: 'DELETE', data: { type: 'folder', masterId: doomedMaster } }])).status).toBe(200);

    // A comes back online with three offline changes.
    const res = await push(a, [
      { type: 'UPDATE', data: { type: 'bookmark', masterId: doomedBmMaster, browserId: 'a-doomed-bm', title: 'Edited offline', parentId: 'a-doomed', masterParentId: doomedMaster } },
      { type: 'CREATE', data: { ...makeBookmark({ id: 'a-saved', title: 'Saved offline into it', url: 'https://example.test/saved', parentId: 'a-doomed' }), type: 'bookmark' } },
      { type: 'UPDATE', data: { type: 'bookmark', masterId: keepMaster, browserId: 'a-keep', title: 'Renamed offline' } },
    ]);
    expect(res.status, res.text).toBe(200);
    expect(res.body.data.results[0]).toMatchObject({ success: true, superseded: 'deleted' });

    m = await master(b);
    expect(m.folders.find(f => f.title === 'To delete')).toBeUndefined();
    expect(m.bookmarks.find(x => x.title === 'Edited offline' || x.title === 'Doomed')).toBeUndefined();
    expect(m.bookmarks.find(x => x.masterId === keepMaster)?.title).toBe('Renamed offline');
    expect(m.bookmarks.find(x => x.url === 'https://example.test/saved')?.masterParentId).toBe(parentMaster);

    // A's own upload is not echoed back, except the rescued item, which moved.
    const forA = await pendingBookmarkUrls(a);
    expect(forA).toContain('https://example.test/saved');
    expect(forA).not.toContain('https://example.test/rename');

    // Retrying the same upload must not get stuck either.
    expect((await push(a, [{ type: 'UPDATE', data: { type: 'bookmark', masterId: doomedBmMaster, title: 'Edited again' } }])).status).toBe(200);
  });
});
