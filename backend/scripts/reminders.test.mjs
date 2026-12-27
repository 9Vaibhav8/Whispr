import test from 'node:test';
import assert from 'node:assert/strict';
import { remind, indiaDay, sendMail } from './reminders.mjs';
import { reminderPreference } from '../controllers/reminderPreference.js';
import User from '../models/User.js';

test('IST midnight includes the new day and excludes the following midnight', () => {
  const { day, range } = indiaDay(new Date('2026-01-01T18:30Z'));
  assert.equal(day, '2026-01-02');
  assert.equal(+range.$gte, Date.parse('2026-01-01T18:30Z'));
  assert.equal(+range.$lt, Date.parse('2026-01-02T18:30Z'));
});

test('dry run, opt-out, activity, races, reruns and failed sends', async () => {
  const claims = new Set(), results = [], sent = [];
  const args = { ids:['off','active','a','b','b'], pause:async()=>{},
    now:new Date('2026-01-01T14:30Z'),
    users:{
      exists: q => q.reminderEnabled && q._id !== 'off' && !claims.has(q._id),
      findOneAndUpdate(q, update) {
        assert.equal(q.reminderDay.$ne, update.$set.reminderDay);
        if (claims.has(q._id)) return null;
        claims.add(q._id);
        return { username:'Writer', email:q._id };
      },
      updateOne(q,u) { results.push(u.$set.reminderStatus); }
    }, diary:{ exists:q => q.user === 'active' }};
  assert.equal((await remind(args)).eligible, 2);
  assert.equal(claims.size,0);
  args.send = async msg => {
    sent.push(msg.key);
    if (msg.to === 'b') throw Error();
    return 'provider-id';
  };
  await Promise.all([remind(args),remind(args)]);
  assert.equal((await remind(args)).eligible,0);
  assert.deepEqual(sent.sort(),['journal-2026-01-01-a','journal-2026-01-01-b']);
  assert.deepEqual(results.sort(),['accepted','failed']);
});

test('429 and 503 retry with the same key and exponential delay', async () => {
  const delays=[], codes=[429,503,200];
  const id=await sendMail({key:'day'}, async (_,opts)=>{
    assert.equal(opts.headers['Idempotency-Key'],'day');
    return new Response('{"id":"mail"}',{status:codes.shift()});
  },ms=>delays.push(ms));
  assert.equal(id,'mail');
  assert.deepEqual(delays,[1000,2000]);
});
test('permanent rejection stops immediately and network retries are bounded', async () => {
  let count=0;
  await assert.rejects(sendMail({},async()=>{count++;return new Response('',{status:400});}));
  assert.equal(count,1);
  count=0;
  await assert.rejects(sendMail({},async()=>{count++;throw new TypeError();},()=>{}));
  assert.equal(count,3);
});
test('preferences use authenticated identity and require approval only for opt-in', async t=>{
  const id='a'.repeat(24);
  const old=process.env.REMINDER_USER_IDS;
  t.after(()=>{if(old===undefined) delete process.env.REMINDER_USER_IDS; else process.env.REMINDER_USER_IDS=old;});
  process.env.REMINDER_USER_IDS='';
  const req={user:{id},is:()=>true,method:'PUT',body:{enabled:true,id:'other'}};
  const res={set(){},sendStatus:n=>n,json:v=>v};
  t.mock.method(User,'findByIdAndUpdate',(key,u)=>{
    assert.equal(key,id);
    return u.$set;
  });
  assert.equal(await reminderPreference(req,res),403);
  req.body.enabled=false;
  assert.equal((await reminderPreference(req,res)).enabled,false);
  process.env.REMINDER_USER_IDS=id;
  req.body.enabled=true;
  assert.equal((await reminderPreference(req,res)).enabled,true);
});
