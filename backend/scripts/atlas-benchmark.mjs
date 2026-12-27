// Node 20+. Preview: node scripts/atlas-benchmark.mjs 10000
// Run: set WHISPR_BENCH_URI to an Atlas URI with readWrite on whispr_benchmark only,
// then node scripts/atlas-benchmark.mjs 10000 --run
// Add --keep to inspect the generated collections. Remove only those with --cleanup RUN_ID.
import mongoose from 'mongoose';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';

const { MongoClient, ObjectId } = mongoose.mongo;
const args = process.argv.slice(2);
const cleanup = args[0] === '--cleanup';
const run = cleanup ? args[1] : randomUUID().replaceAll('-', '');
const size = cleanup ? 0 : Number(args[0] || 10000);
if (cleanup ? args.length !== 2 || !/^[a-f0-9]{32}$/.test(run || '') :
    ![1000, 10000, 100000].includes(size) || args.slice(1).some(a => !['--run','--keep'].includes(a))) {
  throw new Error('Use 1000, 10000 or 100000 [--run] [--keep], or --cleanup RUN_ID');
}

const users = Array.from({ length: size / 100 }, (_, i) => ({
  _id: new ObjectId(), username: 'Writer ' + i, email: 'writer' + i + '@example.invalid',
  password: randomBytes(24).toString('hex')
}));
function batch(offset) {
  return Array.from({ length: 1000 }, (_, j) => {
    const n = offset + j;
    const day = Math.floor(n / users.length);
    const date = new Date(Date.UTC(2026, 0, 1 + day, 12));
    const activity = ['a walk in the rain', 'a college project', 'a cricket match', 'an exam'][(day + j) % 4];
    return { _id: new ObjectId(), user: users[n % users.length]._id, date, createdAt: date, updatedAt: date,
      title: 'Day ' + (day + 1), content: 'Today I wrote about ' + activity + '. '.concat('I took time to reflect on what I learned. '.repeat(4)),
      mood: ['Happy','Sad','Neutral','Excited','Calm'][(day + n) % 5], images: [] };
  });
}

async function measure(collection, indexed) {
  const times = [];
  const ids = [];
  let plan;
  for (let i = -5; i < 30; i++) {
    const user = users[Math.abs(i) % users.length]._id;
    const start = new Date(Date.UTC(2026, 0, 1 + Math.abs(i % 30)));
    const filter = indexed ? { user, date: { $gte: start, $lt: new Date(+start + 86400000) } } :
      { user, $expr: { $eq: [{ $dateToString: { format: '%Y-%m-%d', date: '$date', timezone: 'UTC' } },
        start.toISOString().slice(0, 10)] } };
    const find = () => collection.find(filter).sort(indexed ? { date: -1, _id: -1 } : { date: -1 });
    if (i === 0) plan = (await find().explain('executionStats')).executionStats;
    const t = performance.now();
    const rows = await find().toArray();
    const elapsed = performance.now() - t;
    assert.equal(rows.length, 1);
    assert.ok(rows[0].user.equals(user));
    ids.push(String(rows[0]._id));
    if (i >= 0) times.push(elapsed);
  }
  times.sort((a,b) => a-b);
  const mean = times.reduce((a,b) => a+b, 0) / times.length;
  return { ids, stats: { meanMs: mean, medianMs: (times[14]+times[15])/2, p95Ms: times[28],
    sequentialQueriesPerSecond: 1000/mean, sampleDocsExamined: plan.totalDocsExamined,
    sampleKeysExamined: plan.totalKeysExamined } };
}

let stage = 'configuration';
class SetupError extends Error {}
async function main() {
  if (!cleanup && !args.includes('--run')) {
    const counts = new Map(users.map(u => [String(u._id), 0]));
    for (let n = 0; n < size; n += 1000)
      for (const row of batch(n)) counts.set(String(row.user), counts.get(String(row.user)) + 1);
    assert.ok([...counts.values()].every(count => count === 100));
    console.log('Offline preview only:', users.length, 'users,', size, 'entries. No database changes.');
    return;
  }
  const uri = process.env.WHISPR_BENCH_URI?.trim();
  if (!uri) throw new SetupError('WHISPR_BENCH_URI is missing or empty. From backend, use node --env-file=.env scripts/atlas-benchmark.mjs 1000 --run');
  if (!uri.startsWith('mongodb+srv://')) throw new SetupError('WHISPR_BENCH_URI must start with mongodb+srv://');
  if (/[<>]/.test(uri)) throw new SetupError('Replace Atlas placeholders and URL-encode special characters in credentials.');
  stage = 'parsing Atlas URI';
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 12000 });
  const db = client.db('whispr_benchmark');
  const names = ['users_', 'diaries_'].map(prefix => prefix + run);
  const created = [];
  console.log('whispr_benchmark run ID:', run);
  async function remove(list) {
    for (const name of list) await db.collection(name).drop();
  }
  try {
    stage = 'connecting to Atlas';
    await client.connect();
    stage = cleanup ? 'cleanup' : 'creating collections';
    if (cleanup) return await remove(names);
    const people = await db.createCollection(names[0]);
    created.push(names[0]);
    const diaries = await db.createCollection(names[1]);
    created.push(names[1]);
    stage = 'seeding';
    await people.insertMany(users);
    for (let n = 0; n < size; n += 1000) await diaries.insertMany(batch(n));
    assert.equal(await diaries.countDocuments(), size);
    console.log('Seeded', users.length, 'users and', size, 'entries');
    stage = 'baseline query';
    const before = await measure(diaries, false);
    stage = 'creating index';
    await diaries.createIndex({ user: 1, date: -1, _id: -1 });
    stage = 'indexed query';
    const after = await measure(diaries, true);
    assert.deepEqual(before.ids, after.ids);
    console.table({ original: before.stats, indexedRange: after.stats });
    console.log('Mean query latency reduction (%):', (100*(1-after.stats.meanMs/before.stats.meanMs)).toFixed(2));
    console.log('30 sequential Atlas date lookups per phase after 5 warmups. Includes network, excludes HTTP.');
  } finally {
    try {
      if (!cleanup && !args.includes('--keep')) await remove(created);
      else if (!cleanup) console.log('To remove fixtures: node scripts/atlas-benchmark.mjs --cleanup', run);
    } finally { await client.close(); }
  }
}
main().catch(err => {
  const hint = err instanceof SetupError ? err.message :
    err.code === 18 || err.code === 8000 ? 'Check Atlas database user and password encoding.' :
    err.code === 13 ? 'Check readWrite access on whispr_benchmark.' :
    stage === 'connecting to Atlas' ? 'Check cluster address, DNS, Atlas IP access list and cluster status.' :
    'Check the step above and database permissions.';
  console.error('Benchmark failed during', stage, err.name, err.code || '', hint);
  process.exitCode = 1;
});
