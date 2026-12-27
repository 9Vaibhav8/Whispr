# Whispr verification and optional reminders

Use Node 22+ from backend with dependencies installed. Run `node --test scripts/features.test.mjs`. These tests use fake storage, mail, and database calls. They do not contact real users.

## Database benchmark

Install the optional test dependency in a disposable checkout with `npm install --no-save --package-lock=false mongodb-memory-server-core@10` and run `node scripts/benchmark.mjs`. A compatible MongoDB binary is downloaded on first use. Set MONGOMS_VERSION if needed. This starts an isolated local database with 20,000 synthetic entries across 200 users. It compares identical UTC day results before and after building the compound index and switching to a date range. Each phase measures 100 loopback HTTP requests after 10 warmups. Authentication is stubbed. Report the data size, local conditions, timings and documents examined alongside any percentage. This is not a production measurement.

Deploy the backend first. Verify the user/date/_id index exists in MongoDB, especially if automatic index creation is disabled. Existing callers without pagination parameters keep their array response. Chronicles requests 20 entries per page, sorted newest first. The cursor uses date and ID to break ties. Existing documents should have a valid date.

Photos upload on Save in groups of up to three. Successful upload references are retained for retry while the form stays open. Abandoning a partially saved form can still leave orphaned media.

## Optional daily email job

No schedule is installed. Use a separate scheduler with the backend working directory. For example, run `node scripts/reminders.mjs` at 14:30 UTC (20:00 India time) using cron expression `30 14 * * *`. This previews counts only. Supply REMINDER_MONGO_URI and REMINDER_USER_IDS (comma-separated lowercase MongoDB IDs of verified recipients who explicitly opted in). The day boundary is midnight UTC, consistent with the calendar API.

Live delivery requires the --send flag, RESEND_API_KEY and REMINDER_FROM (a verified sender with a monitored reply inbox). Keep secrets in the scheduler environment. Review the allowlist and process STOP replies before each run. Start with your own verified test account. The job skips accounts with an entry today, sends no journal content, and uses a per-account daily idempotency key. Failed requests produce a nonzero exit status. Check the provider logs before retrying.
