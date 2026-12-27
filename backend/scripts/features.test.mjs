import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { remind } from './reminders.mjs';
import { uploadImages } from '../../frontend/src/components/uploadImages.mjs';
import { getDiaryEntries, entrybyDate } from '../controllers/diaryController.js';
import Diary from '../models/Diary.js';

test('uploads keep order, reuse saved files and bound concurrency', async () => {
  let running = 0, peak = 0;
  const saved = { url: 'u', publicId: 'p', uploadedBy: 'me' };
  const images = [5, 2, 1, 4, 3].map(file => ({ file }));
  const result = await uploadImages([...images, saved], async file => {
    peak = Math.max(++running, peak);
    await wait(file);
    running--;
    return file;
  });
  assert.equal(peak, 3);
  assert.deepEqual(result, [5, 2, 1, 4, 3, saved]);
});
test('failed batch stops subsequent uploads', async () => {
  let calls = 0;
  await assert.rejects(uploadImages(Array(4).fill({ file: 1 }), async () => {
    calls++;
    throw new Error('offline');
  }));
  assert.equal(calls, 3);
});
test('reminders skip duplicate, missing and active users and count failures', async () => {
  const args = { ids: ['a','b','c','d','d'], now: new Date('2026-01-01'),
    users: { findById: id => id === 'a' ? null : { email: id, username: 'Test' } },
    diary: { exists: q => q.user === 'b' } };
  assert.deepEqual(await remind(args), { eligible: 2, accepted: 0, failed: 0 });
  const keys = [];
  const result = await remind({ ...args, send: async msg => {
    keys.push(msg.key);
    if (msg.to === 'c') throw new Error('offline');
  } });
  assert.deepEqual(keys, ['journal-2026-01-01-c','journal-2026-01-01-d']);
  assert.deepEqual(result, { eligible: 2, accepted: 1, failed: 1 });
});
test('page boundaries use owner, date and ID and reject invalid cursors', async t => {
  const id = 'a'.repeat(24);
  const date = new Date('2026-01-01');
  let result, status, filter;
  const res = { json: x => { result = x; }, status(n) { status = n; return this; } };
  t.mock.method(Diary, 'find', q => {
    filter = q;
    return { sort() { return this; }, limit(n) { assert.equal(n, 2); return this; },
      lean: () => [{ _id: id, date }, { _id: 'b', date }] };
  });
  const req = { user: { id }, query: { limit: '1' } };
  await getDiaryEntries(req, res);
  assert.equal(result.entries.length, 1);
  req.query.before = result.next;
  await getDiaryEntries(req, res);
  assert.equal(filter.user, id);
  assert.deepEqual(filter.$or[1], { date, _id: { $lt: id } });
  req.query.before = 'invalid';
  await getDiaryEntries(req, res);
  assert.equal(status, 400);
  await entrybyDate({ user: { id }, params: { date: '2026-01-01' } }, res);
  assert.deepEqual(filter.date, { $gte: date, $lt: new Date('2026-01-02') });
});
test('one storage upload per file, using the CloudinaryStorage result', async t => {
  const express = (await import('express')).default;
  const { createUploadRouter } = await import('../routes/createUploadRouter.js');
  let calls = 0;
  const storage = {
    _handleFile(req, file, done) {
      calls++;
      file.stream.resume();
      file.stream.on('end', () => done(null, { path: 'https://example.org/photo', filename: 'folder/id' }));
    }
  };
  const app = express();
  const auth = (req, res, next) => { req.user = { id: 'test' }; next(); };
  app.use(createUploadRouter(storage, auth));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise(resolve => server.once('listening', resolve));
  const body = new FormData();
  body.append('image', new Blob(['fixture']), 'photo.jpg');
  const r = await fetch('http://127.0.0.1:' + server.address().port, { method: 'POST', body });
  assert.equal(calls, 1);
  assert.deepEqual(await r.json(), { success: true, imageUrl: 'https://example.org/photo', publicId: 'folder/id', userId: 'test' });
});
