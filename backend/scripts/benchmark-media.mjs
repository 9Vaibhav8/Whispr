// Node 22+. Default is offline. --cloudinary sends 36 generated PNGs to a test account
// and attempts to delete only those assets. Set WHISPR_TEST_CLOUDINARY_URL separately.
// Local HTTP server with stub authentication. No Atlas connection or real diary data.
import express from 'express';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import Diary from '../models/Diary.js';
import { getDiaryEntries } from '../controllers/diaryController.js';
import { createUploadRouter } from '../routes/createUploadRouter.js';
import { uploadImages } from '../../frontend/src/components/uploadImages.mjs';

const live = process.argv.includes('--cloudinary');
const account = process.env.WHISPR_TEST_CLOUDINARY_URL;
if (live && !account?.startsWith('cloudinary://')) throw Error('Set WHISPR_TEST_CLOUDINARY_URL for a test account');
const owner = 'a'.repeat(24);
const user = { _id: owner, username: 'Writer', email: 'writer@example.invalid' };
const rows = Array.from({length:100}, (_, i) => {
  const date = new Date(Date.UTC(2026, 0, 100-i, 12));
  return { _id: (100-i).toString(16).padStart(24,'0'), user: owner, title: 'Journal '+i,
    date, createdAt: date, updatedAt: date, images: [], mood: 'Calm',
    content: 'Today I went for a walk and reflected on what I learned. '.repeat(5) };
});
const app = express();
app.use((req,res,next) => { req.user = { id: owner }; next(); });
app.get('/api/diary', getDiaryEntries);
const reduction = (a,b) => (100*(1-b/a)).toFixed(2)+'%';

async function pagination(url) {
  // Fake only the database responses. Exercise the actual Express controller and JSON encoding.
  const original = Diary.find;
  Diary.find = ({user: id, $or}) => {
    assert.equal(id, owner);
    const data = $or ? rows.filter(r => r.date < $or[0].date.$lt ||
      (+r.date === +$or[1].date && r._id < $or[1]._id.$lt)) : rows;
    return {
      populate() { return { populate: () => data.map(row => ({...row,user})) }; },
      sort() { return { limit: n => ({ lean: () => data.slice(0,n) }) }; }
    };
  };
  try {
    async function get(query) {
      const r = await fetch(url+'/api/diary'+query);
      assert.equal(r.status,200);
      const bytes = Buffer.from(await r.arrayBuffer());
      return { bytes: bytes.length, value: JSON.parse(bytes) };
    }
    const full = await get('');
    let page = await get('?limit=20');
    assert.equal(page.value.entries.length,20);
    const first = page.bytes;
    let total = 0;
    const ids = [];
    for (;;) {
      total += page.bytes;
      ids.push(...page.value.entries.map(row => row._id));
      assert.ok(ids.length <= rows.length);
      if (!page.value.next) break;
      page = await get('?limit=20&before='+encodeURIComponent(page.value.next));
    }
    assert.deepEqual(ids,full.value.map(row => row._id));
    console.log('Synthetic JSON bytes (100 entries, 20/page):', {original:full.bytes,
      firstPage:first, allPages:total, initialReduction:reduction(full.bytes,first)});
  } finally { Diary.find = original; }
}

// Produce valid random RGB PNGs without reading any user files.
function png(width) {
  function uint(n) { const b=Buffer.alloc(4); b.writeUInt32BE(n); return b; }
  function chunk(type, data) {
    const body = Buffer.concat([Buffer.from(type),data]);
    return Buffer.concat([uint(data.length),body,uint(crc32(body))]);
  }
  const raw = randomBytes((width*3+1)*width);
  for (let i=0;i<raw.length;i+=width*3+1) raw[i]=0;
  return new Blob([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.concat([uint(width),uint(width),Buffer.from([8,2,0,0,0])])),
    chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))],{type:'image/png'});
}

let active=0, peak=0;
const pending = new Set();
let cloud;
const prefix = 'whispr-test/'+randomUUID()+'/';
if (live) {
  process.env.CLOUDINARY_URL = account;
  cloud = (await import('cloudinary')).default.v2;
  const c = new URL(account);
  cloud.config({cloud_name:c.hostname,api_key:decodeURIComponent(c.username),api_secret:decodeURIComponent(c.password)});
}
const storage = {
  _handleFile(req,file,done) {
    peak = Math.max(peak,++active);
    const id = prefix+randomUUID();
    const finish = (err,result) => { active--; done(err,result); };
    if (live) {
      pending.add(id);
      file.stream.pipe(cloud.uploader.upload_stream({public_id:id,overwrite:false},(err,result) =>
        finish(err,err ? undefined : {path:result.secure_url,filename:result.public_id})));
    } else {
      file.stream.on('end',async () => {
        await sleep(100);
        finish(null,{path:'https://example.invalid/'+id,filename:id});
      });
      file.stream.resume();
    }
  }
};
app.use('/api/upload',createUploadRouter(storage,(req,res,next)=>next()));
async function cleanup() {
  for (const id of pending) {
    try {
      const r = await cloud.uploader.destroy(id);
      if (['ok','not found'].includes(r.result)) pending.delete(id);
    } catch { /* report below */ }
  }
  if (pending.size) console.error('Verify deletion of these test IDs:',[...pending]);
}
async function uploads(url) {
  async function upload(file) {
    const data = new FormData();
    data.append('image',file,'fixture.png');
    const r = await fetch(url+'/api/upload',{method:'POST',body:data,signal:AbortSignal.timeout(90000)});
    assert.equal(r.status,200);
    const body = await r.json();
    assert.ok(body.success && body.publicId.startsWith(prefix));
    return body;
  }
  console.log(live ? 'Cloudinary test, local Express' : 'Simulated storage, 100 ms delay per upload, local Express');
  const median = a => a.sort((a,b)=>a-b)[Math.floor(a.length/2)];
  for (const count of live ? [3] : [3,5,10]) {
    const images = Array.from({length:count},()=>({file:png(count===3?410:580)}));
    const times = [[],[]];
    for (let round=0;round<6;round++) {
      for (const mode of round%2 ? [1,0] : [0,1]) {
        peak=0;
        const t=performance.now();
        const results=[];
        if (mode) results.push(...await uploadImages(images,upload));
        else for (const image of images) results.push(await upload(image.file));
        const duration=performance.now()-t;
        assert.equal(new Set(results.map(r=>r.publicId)).size,count);
        assert.ok(peak <= (mode ? 3 : 1));
        if (round) times[mode].push(duration);
        if (live) await cleanup();
      }
    }
    const [single,batch]=times.map(median);
    console.log({count,bytesPerFile:images[0].file.size,medianOf:5, sequentialMs:single.toFixed(1),
      batchedMs:batch.toFixed(1), reduction:reduction(single,batch)});
  }
}

const server = app.listen(0,'127.0.0.1');
await once(server,'listening');
try {
  const url='http://127.0.0.1:'+server.address().port;
  await pagination(url);
  await uploads(url);
} finally {
  server.close();
  if(live) await cleanup();
  if(pending.size) process.exitCode=1;
}
