import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import User from '../models/User.js';
import Diary from '../models/Diary.js';

// Schedule once a day in UTC. Consent is maintained outside the app.
export async function remind({ ids, users = User, diary = Diary, send, now = new Date() }) {
  const day = now.toISOString().slice(0, 10);
  const start = new Date(day + 'T00:00:00Z');
  const totals = { eligible: 0, accepted: 0, failed: 0 };
  for (const id of new Set(ids)) {
    const user = await users.findById(id);
    if (!user || await diary.exists({ user: id, date: { $gte: start } })) continue;
    totals.eligible++;
    if (!send) continue;
    try {
      await send({
        key: 'journal-' + day + '-' + id,
        to: user.email,
        text: 'Hi ' + user.username + ',\n\nTake a moment to reflect on your day in Whispr.\nhttps://whispr-frontend-u1do.onrender.com\n\nReply STOP to unsubscribe.'
      });
      totals.accepted++;
    } catch {
      totals.failed++;
    }
  }
  return totals;
}

async function main() {
  const { REMINDER_USER_IDS, REMINDER_MONGO_URI, REMINDER_FROM, RESEND_API_KEY } = process.env;
  const ids = (REMINDER_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!ids.length) return console.log('No recipients configured');
  if (!REMINDER_MONGO_URI || !ids.every(id => /^[a-f0-9]{24}$/.test(id)))
    throw new Error('Invalid reminder configuration');
  const live = process.argv.includes('--send');
  if (live && (!REMINDER_FROM || !RESEND_API_KEY)) throw new Error('Missing mail configuration');
  const send = async ({ key, to, text }) => {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bearer ' + RESEND_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ from: REMINDER_FROM, to: [to], subject: 'Your Whispr reminder', text })
    });
    if (!response.ok) throw new Error('Delivery request failed');
    await new Promise(resolve => setTimeout(resolve, 600));
  };
  await mongoose.connect(REMINDER_MONGO_URI, { autoIndex: false, autoCreate: false });
  try {
    const result = await remind({ ids, send: live ? send : undefined });
    console.log(live ? 'Live' : 'Dry run', result);
    if (result.failed) process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => { console.error('Reminder job failed. Check configuration and connectivity.'); process.exitCode = 1; });
