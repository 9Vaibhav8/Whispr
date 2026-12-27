import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import Diary from '../models/Diary.js';
import { entrybyDate, getDiaryEntries } from '../controllers/diaryController.js';

// Isolated database only. No production credentials or external API calls.
const db = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || '7.0.24' } });
let server;
try {
  await mongoose.connect(db.getUri(), { autoIndex: false });
  const users = Array.from({ length: 200 }, () => new mongoose.Types.ObjectId());
  const user = users[0];
  const day = '2026-01-15';
  for (let d = 0; d < 100; d++) {
    await Diary.collection.insertMany(users.map(user => ({
      user, date: new Date(Date.UTC(2026, 0, d + 1)), title: 'Test', content: 'x'.repeat(256), images: []
    })));
  }
  const app = express();
  app.use((req, res, next) => { req.user = { id: user.toString() }; next(); });
  const old = { user, $expr: { $eq: [
    { $dateToString: { format: '%Y-%m-%d', date: '$date', timezone: 'UTC' } }, day
  ] } };
  app.get('/old/:date', async (req, res) => res.json(await Diary.find(old).sort({ date: -1 })));
  app.get('/new/:date', entrybyDate);
  app.get('/list', getDiaryEntries);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const get = async (path, status = 200) => {
    const r = await fetch('http://127.0.0.1:' + server.address().port + path);
    assert.equal(r.status, status);
    return r.json();
  };
  const expected = await get('/old/' + day);
  assert.equal(expected.length, 1);
  async function measure(path, query) {
    const stats = (await Diary.find(query).sort(path === 'old' ? { date: -1 } : { date: -1, _id: -1 })
      .explain('executionStats')).executionStats;
    const times = [];
    for (let i = -10; i < 100; i++) {
      const start = performance.now();
      const data = await get('/' + path + '/' + day);
      const ms = performance.now() - start;
      assert.deepEqual(data, expected);
      if (i >= 0) times.push(ms);
    }
    console.log(path, { meanMs: times.reduce((a,b) => a+b)/times.length,
      examined: stats.totalDocsExamined, keys: stats.totalKeysExamined });
  }
  await measure('old', old);
  await Diary.createIndexes();
  await measure('new', { user, date: { $gte: new Date(day), $lt: new Date('2026-01-16') } });
  await get('/new/2026-02-30', 400);
  await get('/list?limit=51', 400);
  await get('/list?before=invalid', 400);
  await Diary.create({ user, date: new Date(day), title: 'Same time', content: 'Tie' });
  assert.equal((await get('/new/' + day)).length, 2);
  const ids = [];
  let next;
  do {
    const page = await get('/list?limit=2' + (next ? '&before=' + next : ''));
    assert.ok(page.entries.length <= 2);
    for (const row of page.entries) {
      assert.equal(row.user, user.toString());
      ids.push(row._id);
    }
    next = page.next;
    assert.ok(ids.length <= 101);
  } while (next);
  assert.equal(new Set(ids).size, 101);
  console.log('Pagination, ownership filtering, date boundaries and validation passed');
} finally {
  server?.close();
  await mongoose.disconnect();
  await db.stop();
}
