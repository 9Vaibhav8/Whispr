# Whispr verification and optional reminders

Use Node 22+ from backend with dependencies installed. Run `node --test scripts/features.test.mjs`. These tests use fake storage, mail, and database calls. They do not contact real users.

## Database benchmark

Install the optional test dependency in a disposable checkout with `npm install --no-save --package-lock=false mongodb-memory-server-core@10` and run `node scripts/benchmark.mjs`. A compatible MongoDB binary is downloaded on first use. Set MONGOMS_VERSION if needed. This starts an isolated local database with 20,000 synthetic entries across 200 users. It compares identical UTC day results before and after building the compound index and switching to a date range. Each phase measures 100 loopback HTTP requests after 10 warmups. Authentication is stubbed. Report the data size, local conditions, timings and documents examined alongside any percentage. This is not a production measurement.

Deploy the backend first. Verify the user/date/_id index exists in MongoDB, especially if automatic index creation is disabled. Existing callers without pagination parameters keep their array response. Chronicles requests 20 entries per page, sorted newest first. The cursor uses date and ID to break ties. Existing documents should have a valid date.

Photos upload on Save in groups of up to three. Successful upload references are retained for retry while the form stays open. Abandoning a partially saved form can still leave orphaned media.

## Daily reminder pilot

Run `node --test scripts/*.test.mjs` from backend. Tests stub all external services.
Deploy backend and frontend together. Set REMINDER_USER_IDS on both backend and cron
to the same comma-separated Atlas user IDs after manually confirming mailbox ownership.
Start with your own test account. Removing an ID stops future sends. Recheck ownership
if an email address changes. Approved users must also check the box on the Chronicles
cover. A PUT to /api/reminders changes only the signed-in user's preference. The default
is off. Users can turn it off even after removal from the pilot.

Set REMINDER_MONGO_URI on the worker to the same application database, not the
benchmark database. Preview locally with Node 22 from backend using
`node --env-file=.env scripts/reminders.mjs`. The preview makes no writes and sends
no email. Keep secrets out of git. Use the optional render-reminders.yaml Blueprint
only when ready to provision a separate cron service. It starts in preview mode.
Check the selected branch before deployment. Alternatively, configure an existing
scheduler with the same UTC schedule and command.

For live use, set RESEND_API_KEY and REMINDER_FROM (verified sender) on the worker
and add --send to its command. Triggering the live command manually sends immediately.
The scheduled time is 14:30 UTC (20:00 India). Activity is evaluated using the India
calendar day. The legacy diary calendar API still filters dates in UTC.

The worker claims each eligible user once per India day before sending. It retries
transient failures twice using the same provider key. A crash or exhausted retries
can leave a pending or failed claim until the next day. Check Resend before intervening.
The latest reminderDay, reminderStatus and provider message ID are stored on the user.
Accepted means provider acceptance only. Inbox delivery and bounces require provider
logs. Summary counts exclude retries. No diary text is sent to the provider.
