import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import User from '../models/User.js';
import Diary from '../models/Diary.js';
import { allowedIds } from '../controllers/reminderPreference.js';

export function indiaDay(now) {
  const day = new Date(+now + 330 * 60000).toISOString().slice(0,10);
  const start = new Date(day + 'T00:00:00+05:30');
  return { day, range: { $gte: start, $lt: new Date(+start + 86400000) } };
}

export async function sendMail({ key, to, text }, request = fetch, pause = wait) {
  const body = JSON.stringify({ from: process.env.REMINDER_FROM, to: [to],
    subject: 'Your Whispr reminder', text });
  for (let attempt = 0; attempt < 3; attempt++) {
    let delay = 1000 * 2 ** attempt;
    try {
      const response = await request('https://api.resend.com/emails', {
        method: 'POST', signal: AbortSignal.timeout(10000),
        headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY,
          'Content-Type': 'application/json', 'Idempotency-Key': key }, body
      });
      if (response.ok) {
        const { id } = await response.json();
        if (!id) throw new Error('Missing provider ID');
        return id;
      }
      const details = await response.json().catch(() => null);
      const reason = String(details?.message || '');
      const hint = /your own email|testing emails/i.test(reason) ? 'Check that the recipient matches the Resend account email.' :
        /domain/i.test(reason) ? 'Check the sender domain or use onboarding@resend.dev for self-testing.' :
        /api key/i.test(reason) ? 'Check RESEND_API_KEY and its sending permissions.' :
        'Inspect the POST /emails response in Resend Logs.';
      console.error('Resend HTTP', response.status, hint);
      if (response.status !== 429 && response.status < 500) throw new Error('Request rejected');
      const seconds = Number(response.headers.get('retry-after'));
      if (seconds > 60) throw new Error('Retry later');
      if (seconds > 0) delay = Math.max(delay, seconds * 1000);
    } catch (error) {
      if (error.name === 'TimeoutError' || error instanceof TypeError)
        console.error('Resend connection error:', error.cause?.code || error.name);
      if (!(error instanceof TypeError) && error.name !== 'TimeoutError') throw error;
    }
    if (attempt < 2) await pause(delay);
  }
  throw new Error('Retry limit reached');
}

export async function remind({ ids, users = User, diary = Diary, send, now = new Date(), pause = wait, retryFailed = false }) {
  const { day, range } = indiaDay(now);
  const totals = { checked: 0, eligible: 0, accepted: 0, failed: 0, skipped: 0 };
  for (const id of new Set(ids)) {
    totals.checked++;
    const filter = { _id: id, reminderEnabled: true, ...(retryFailed ? { reminderDay: day, reminderStatus: 'failed' } : { reminderDay: { $ne: day } }) };
    if (!await users.exists(filter) || await diary.exists({ user: id, date: range })) {
      totals.skipped++;
      continue;
    }
    if (!send) { totals.eligible++; continue; }
    // Atomic daily claim. Even overlapping jobs cannot both send to this account.
    const user = await users.findOneAndUpdate(filter, {
      $set: { reminderDay: day, reminderStatus: 'pending' }, $unset: { reminderMessageId: 1 }
    }, { new: true, projection: { username: 1, email: 1 } });
    if (!user) { totals.skipped++; continue; }
    totals.eligible++;
    let messageId;
    try {
      const name = user.username.replace(/[^\p{L}\p{M} '-]/gu, '').slice(0,40).trim() || 'there';
      messageId = await send({
        key: 'journal-' + day + '-' + id,
        to: user.email,
        text: 'Hi ' + name + ',\n\nTake a moment to reflect on your day in Whispr.\nhttps://whispr-frontend-u1do.onrender.com\n\nTo unsubscribe, turn off email reminders on the Chronicles cover.'
      });
      totals.accepted++;
    } catch (error) {
      totals.failed++;
      console.error('Reminder failed:', ['Request rejected','Missing provider ID','Retry later','Retry limit reached'].includes(error.message) ? error.message : error.name);
    }
    await users.updateOne({ _id: id, reminderDay: day }, { $set: messageId ?
      { reminderStatus: 'accepted', reminderMessageId: messageId } : { reminderStatus: 'failed' } });
    await pause(600);
  }
  return totals;
}

async function main() {
  const { REMINDER_MONGO_URI, REMINDER_FROM, RESEND_API_KEY } = process.env;
  const ids = allowedIds();
  if (!ids.length) return console.log('No recipients configured');
  if (!REMINDER_MONGO_URI || !ids.every(id => /^[a-f0-9]{24}$/.test(id))) throw new Error('Invalid configuration');
  const live = process.argv.includes('--send');
  if (live && (!REMINDER_FROM || !RESEND_API_KEY)) throw new Error('Missing mail configuration');
  await mongoose.connect(REMINDER_MONGO_URI, { autoIndex: false, autoCreate: false });
  try {
    const start = performance.now();
    const result = await remind({ ids, retryFailed: process.argv.includes('--retry-failed'), send: live ? sendMail : undefined });
    console.log(live ? 'Live' : 'Dry run', result, 'elapsedMs', Math.round(performance.now()-start));
    if (result.failed) process.exitCode = 1;
  } finally { await mongoose.disconnect(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => { console.error('Reminder job failed. Check configuration and connectivity.'); process.exitCode = 1; });
