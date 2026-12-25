# Krikbuzz Live

A live cricket match centre with a mobile scorecard, ball-by-ball updates, next-over predictions, fan chat, and **My Broadcast**. My Broadcast lets fans align the match centre with a delayed stream and explore the score as of the last delivery they saw.

The public `demo` match simulates T20 deliveries. Production uses Firebase Authentication for accounts, MongoDB Atlas for persistence, and Gemini for commentary, match questions, and chat moderation.

## Run locally

Use Node.js 22.12 or later. Install MongoDB with `mongod` on your PATH, or supply a MongoDB replica-set URI.

```sh
cd backend
npm ci
npm run dev
```

In a second terminal, start the connected frontend:

```sh
cd frontend
npm ci
npm run dev:api
```

Open the URL printed by Vite. The backend listens on port 3000 by default. Without cloud credentials, local development uses a loopback MongoDB replica set, development accounts, and score-derived answers.

## Deploy on Render

Connect this repository to Render as a Docker web service, or use its Blueprint. The frontend, REST API, and WebSocket hub share one origin. Configure the following settings in Render, using [backend/.env.example](backend/.env.example) as the reference.

| Setting | Value |
|---|---|
| `MONGODB_URI` | Atlas connection string for the app’s database user |
| `MONGODB_DB` | `krikbuzz` |
| `FIREBASE_PROJECT_ID` | Firebase project ID |
| `FIREBASE_WEB_API_KEY` | Firebase web API key for the same project |
| `GOOGLE_APPLICATION_CREDENTIALS` | Optional path to a Firebase Admin service-account file |
| `FIREBASE_ADMIN_JSON` | Alternative to the secret file, the complete service-account JSON stored as a secret environment variable |
| `GEMINI_API_KEY` | Server-side Gemini key |
| `GEMINI_MODEL` | A model enabled for the Gemini project |

Enable Firebase Email/Password sign-in and allow the hosting region’s outbound addresses in Atlas. Set the health-check path to `/api/health`. Render’s free service may pause when idle.

The Firebase Admin service account must belong to the same project as the web API key. When using `FIREBASE_ADMIN_JSON`, the backend reads it directly and does not need the credential file. Never commit service-account keys or put them in frontend variables.

Without an Admin service account, the backend verifies Firebase ID tokens using public signing keys, checks the account with Firebase, and records app logout revocations in MongoDB. A service account enables Firebase-wide refresh-token revocation on logout.

## Verify

- Run `npm test` in `backend` for API, persistence, prediction locking, and WebSocket replay checks.
- Run `npm test` and `npm run build -- --mode connected` in `frontend` for scoring tests and the production build.
- Set `API_ORIGIN` to the public URL and run `npm run test:load` in `backend` to check 50 WebSocket clients against the persisted delivery log.

The replay endpoint is `GET /api/matches/demo/balls?since=N`. The raw WebSocket endpoint is `/ws?matchId=demo&since=N`. Authenticated writes use the bearer token returned by `POST /api/auth/signup` or `POST /api/auth/login`.
