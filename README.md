# Whispr

[Open Whispr](https://whispr-frontend-u1do.onrender.com) · [Reminder workflow](.github/workflows/whispr-reminders.yml) · [Benchmarks](#benchmarks)

Whispr is a digital diary for writing about your day, attaching photos and tracking your mood. Pick a date on the calendar to revisit an entry, browse older entries in Chronicles, or ask the Gemini chatbot for a reflection prompt.

## System architecture

The React app calls Express for interactive requests. GitHub Actions runs the reminder script independently of the web server, so users can close the app and still receive reminders.

```mermaid
flowchart TD
    UI["React · Vite"] -->|HTTPS| API["Node.js · Express"]
    API -->|Users and entries| DB[("MongoDB Atlas")]
    API -->|Photo uploads| Media["Cloudinary"]
    API -->|Chat prompts| AI["Gemini API"]
    Jobs["GitHub Actions"] --> Worker["Reminder script"]
    Worker -->|Activity and send status| DB
    Worker -->|Email requests| Mail["Resend"]
```

## How it works

- **Diary access.** Express verifies a JWT from an HttpOnly cookie. Diary queries use the signed-in user's ID, and updates and deletions check ownership.
- **Calendar search.** A compound MongoDB index on user, date and document ID supports date-range queries and newest-first browsing.
- **Chronicles.** The first page contains up to 20 entries. The date and ID of the last entry form a cursor so entries with identical timestamps have a stable order.
- **Photos.** Cloudinary stores the images. MongoDB stores their URLs and public IDs alongside each entry.
- **Reminders.** Users can opt in through Chronicles. A daily GitHub Actions job checks approved accounts and skips anyone who already wrote that day.

### Diary data model

Each entry references its author and embeds photo metadata. Cloudinary holds the image files. The diagram shows selected fields from the [User](backend/models/User.js) and [Diary](backend/models/Diary.js) schemas.

```mermaid
erDiagram
    USER ||--o{ DIARY : writes
    DIARY ||--o{ IMAGE_METADATA : embeds
    USER ||--o{ IMAGE_METADATA : uploads
    USER {
        ObjectId _id PK
        string email UK
        boolean reminderEnabled
        string reminderDay
        string reminderStatus
    }
    DIARY {
        ObjectId _id PK
        ObjectId user FK
        string title
        string content
        string mood
        date date
    }
    IMAGE_METADATA {
        string url
        string publicId
        ObjectId uploadedBy FK
    }
```

## Benchmarks

These measurements come from synthetic datasets. They measure different parts of the application.

| Measurement | Before | After | Reduction |
| --- | ---: | ---: | ---: |
| Mean date lookup time on Atlas, 100,000 entries | 139.61 ms | 57.99 ms | 58% |
| Initial JSON size, 100 entries available | 58,691 bytes | 10,571 bytes | 82% |

The date lookup switched from formatting dates as strings to querying an indexed UTC date range. Timing includes the client round trip to Atlas and excludes the HTTP route.

The payload test compared all 100 entries with the first 20 using simulated database results. It verified that fetching all five pages returned the same entries in order. The reduction applies only to the initial response.

## Development setup

Use Node.js 22, npm, a development MongoDB database, Cloudinary credentials and a Gemini API key.

~~~sh
git clone https://github.com/9Vaibhav8/Whispr.git
cd Whispr/backend
npm install
~~~

Create a private `backend/.env` file. Replace these placeholders with development values and keep the file out of Git.

~~~dotenv
PORT=5000
MONGODB_URI=mongodb://127.0.0.1:27017/whispr_dev
JWT_SECRET=replace_with_a_random_secret
GEMINI_API_KEY=replace_me
CLOUDINARY_CLOUD_NAME=replace_me
CLOUDINARY_API_KEY=replace_me
CLOUDINARY_API_SECRET=replace_me
~~~

Start Express from `backend/` with `npm run dev`. In another terminal, start React and Vite from the repository root.

~~~sh
cd frontend
npm install
npm run dev
~~~

**Before signing in locally**, point the frontend at your development server. The checked-in configuration targets Render.

1. Search `frontend/src` for `https://whispr-backend-cgh7.onrender.com` and replace it locally with `http://localhost:5000`, including direct fetch calls and the [Axios client](frontend/src/api/axios.js).
2. Set the CORS origin in [server.js](backend/server.js) to the exact Vite origin, typically `http://localhost:5173`.
3. For local HTTP on localhost, use `secure: false` and `sameSite: "lax"` in the [cookie configuration](backend/config/utils.js) for development only. Keep the deployed HTTPS settings intact.

## Daily reminders

The [reminder script](backend/scripts/reminders.mjs) checks activity using India time. It records a daily claim to prevent duplicate sends and retries temporary failures with backoff.

### Reminder workflow

```mermaid
flowchart TD
    Start["GitHub Actions"] --> Preview["Preview eligible accounts"]
    Preview --> Live{"Scheduled run and sending enabled?"}
    Live -->|No| Stop["End after preview"]
    Live -->|Yes| Check{"Approved, opted in and no entry today?"}
    Check -->|No| Skip["Skip account"]
    Check -->|Yes| Claim{"Atomic daily claim succeeded?"}
    Claim -->|No| Skip
    Claim -->|Yes| Send["Send via Resend with a daily idempotency key"]
    Send --> Result{"Accepted after any retries?"}
    Result -->|Yes| Record["Save acceptance and message ID"]
    Result -->|No| Fail["Record failure"]
```

The live job checks each account again after the preview. The atomic claim prevents overlapping runs from sending twice. Resend acceptance confirms submission. Delivery is tracked separately.

| GitHub Actions setting | Purpose |
| --- | --- |
| Secret `REMINDER_MONGO_URI` | Connection to the Whispr database |
| Secret `REMINDER_USER_IDS` | Approved MongoDB user IDs |
| Secret `RESEND_API_KEY` | Resend sending credential |
| Secret `REMINDER_FROM` | Sender address authorised by Resend |
| Variable `WHISPR_REMINDERS_ENABLED` | Set to `true` to enable scheduled sending |

The schedule targets **8 PM IST daily** (14:30 UTC). Manual workflow runs and pushes to the reminder script on `main` only preview eligibility. A successful preview sends no email. Check Resend for delivery status after a live run.

To test locally, set the two reminder database settings in `backend/.env` and run these commands from `backend/`.

~~~sh
node --test scripts/reminders.test.mjs
node --env-file=.env scripts/reminders.mjs
~~~

## Reproduce the benchmarks

Run from `backend/`. The [media benchmark](backend/scripts/benchmark-media.mjs) uses simulated uploads by default.

~~~sh
node scripts/benchmark-media.mjs
~~~

For the [Atlas benchmark](backend/scripts/atlas-benchmark.mjs), put `WHISPR_BENCH_URI` in `backend/.env`. Use a dedicated account with read/write access only to `whispr_benchmark`. The live test inserts synthetic records, creates an index and removes its temporary collections by default.

~~~sh
node --env-file=.env scripts/atlas-benchmark.mjs 100000 --run
~~~
