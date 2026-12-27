# Whispr

A digital diary for writing about your day, tracking your mood and revisiting memories by date.

**[Open Whispr](https://whispr-frontend-u1do.onrender.com)** · [Benchmarks](#benchmarks) · [Architecture](#system-architecture) · [Setup](#development-setup)

![React](https://img.shields.io/badge/React-20232a?logo=react) ![Node.js](https://img.shields.io/badge/Node.js-346a39?logo=nodedotjs&logoColor=white) ![Express](https://img.shields.io/badge/Express-333333?logo=express) ![MongoDB](https://img.shields.io/badge/MongoDB-116149?logo=mongodb&logoColor=white) ![GitHub Actions](https://img.shields.io/badge/GitHub_Actions-2357ac?logo=githubactions&logoColor=white)

[![Whispr homepage with Calendar, Inkwell and Chronicles navigation](docs/whispr-home.jpg)](https://whispr-frontend-u1do.onrender.com)

## Features

- Write and edit entries in Inkwell, attach photos and record your mood.
- Find a specific day on the calendar or browse older entries in Chronicles.
- Ask the Gemini chatbot for a writing prompt when you need a starting point.
- Opt in to evening email reminders on approved accounts.

## Benchmarks

| Synthetic test | Before | After | Reduction |
| --- | ---: | ---: | ---: |
| Mean date lookup time on Atlas across 100,000 entries | 139.61 ms | 57.99 ms | **58%** |
| Initial JSON payload for a diary with 100 entries | 58,691 bytes | 10,571 bytes | **82%** |

**Date lookup.** An indexed UTC date range replaced per-document string formatting. The measurement includes the round trip to Atlas and excludes HTTP processing.

**Pagination.** Chronicles requests 20 entries initially. The test used simulated database results and verified that all five pages returned the original 100 entries in order. The reduction applies to the first response only.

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

Express verifies the JWT in an HttpOnly cookie and checks ownership before edits and deletions. MongoDB indexes entries by user, date and document ID. The last two fields form the pagination cursor, keeping entries with identical dates in a consistent order.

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

## Daily reminders

The [GitHub Actions workflow](.github/workflows/whispr-reminders.yml) runs at **8 PM IST** (14:30 UTC). Manual runs and pushes that change the [reminder script](backend/scripts/reminders.mjs) on `main` only preview eligibility.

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

The script claims each account once per day and retries temporary failures with backoff. Check Resend for delivery status after acceptance.

## Development setup

<details>
<summary>Run the backend and frontend locally</summary>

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

</details>

<details>
<summary>Configure and test email reminders</summary>

| GitHub Actions setting | Purpose |
| --- | --- |
| Secret `REMINDER_MONGO_URI` | Connection to the Whispr database |
| Secret `REMINDER_USER_IDS` | Approved MongoDB user IDs |
| Secret `RESEND_API_KEY` | Resend sending credential |
| Secret `REMINDER_FROM` | Sender address authorised by Resend |
| Variable `WHISPR_REMINDERS_ENABLED` | Set to `true` to enable scheduled sending |

To test locally, set the two reminder database settings in `backend/.env` and run these commands from `backend/`.

~~~sh
node --test scripts/reminders.test.mjs
node --env-file=.env scripts/reminders.mjs
~~~

</details>

<details>
<summary>Reproduce the benchmarks</summary>

Run from `backend/`. The [media benchmark](backend/scripts/benchmark-media.mjs) uses simulated uploads by default.

~~~sh
node scripts/benchmark-media.mjs
~~~

For the [Atlas benchmark](backend/scripts/atlas-benchmark.mjs), put `WHISPR_BENCH_URI` in `backend/.env`. Use a dedicated account with read/write access only to `whispr_benchmark`. The live test inserts synthetic records, creates an index and removes its temporary collections by default.

~~~sh
node --env-file=.env scripts/atlas-benchmark.mjs 100000 --run
~~~

</details>
