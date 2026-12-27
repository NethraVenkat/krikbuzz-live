# Krikbuzz Live

A live cricket match centre with a mobile scorecard, ball-by-ball updates, next-over predictions, fan chat, and **My Broadcast**. My Broadcast lets fans align the match centre with a delayed stream and explore the score as of the last delivery they saw. [Open the deployed app](https://krikbuzz-live-td50.onrender.com) or read the [architecture](ARCHITECTURE.md).

**Fixtures** supports searching the Sportmonks schedule, saving fixtures on this device, exporting match times, and opening completed scorecards. **Replay** adds a delivery timeline with an over picker and access to watch rooms. Enable wicket alerts from the scorecard to receive a visible alert while following a match. Web Push also attempts delivery when the scorecard is closed, subject to browser permission and delivery. Browsers with speech recognition can dictate an Ask question for review before submitting it.

The public `demo` match simulates T20 deliveries. An optional Sportmonks connection adds a separate real T20 feed. Production uses Firebase Authentication for accounts, MongoDB Atlas for persistence, and Gemini for commentary, match questions, and chat moderation.

## Real cricket data

Sportmonks was selected for its documented [fixture ball includes](https://docs.sportmonks.com/v2/cricket-api/relationships/scoreboards) and [sample response](https://docs.sportmonks.com/v2/cricket-api/demo-response-files). Coverage and access depend on the [provider plan](https://www.sportmonks.com/cricket-api/). Check that the plan includes the leagues and ball data you need before purchasing.

1. Create a [Sportmonks account](https://my.sportmonks.com/register) and obtain a Cricket API token with ball-by-ball access.
2. In the backend environment or Render’s secret environment variables, set `SPORTMONKS_API_TOKEN`. Never put it in a frontend variable or commit it.
3. Optionally set `SPORTMONKS_FIXTURE_ID` to a numeric T20 fixture ID. Without it, the service discovers a covered live T20 and rotates to another after completion. A pinned fixture remains pinned.
4. Restart the backend. `GET /api/matches` lists `live` when verified deliveries are available. Select the provider match in the web interface. The demo remains available separately.

The server polls Sportmonks every 3.5 seconds during normal operation. If the fixture endpoint times out, returns a server error, or returns HTTP 400, the server tries the same fixture through Sportmonks' live-score endpoint. After a successful poll, it validates the full delivery history, appends missed balls in order, and broadcasts them. Reconnecting clients replay those balls over `/ws?matchId=live&since=N`. Upstream delivery latency and polling mean end-to-end updates can exceed one second. Provider quotas and coverage apply.

`GET /api/feed-status` displays the provider readiness without exposing credentials. Check it after deploying to see whether the service is waiting for coverage or whether Sportmonks rejected the token or plan.

Set `LIVE_TELECAST_URLS` on the backend to a JSON object mapping Sportmonks fixture IDs to official public HTTPS broadcaster watch pages. For example, `{"12345":"https://broadcaster.example/matches/12345"}`. The app checks for a link every ten seconds and shows it while the configured fixture is verified live. Fans open the broadcast on the broadcaster’s site and can sync the scoreboard from My Broadcast.

To play live video inside Replay, set `LIVE_TELECAST_EMBED_URLS` to a JSON object mapping Sportmonks fixture IDs to broadcaster-approved HTTPS iframe player URLs. The provider must allow the Krikbuzz origin to frame the player. Replay shows the player while that fixture is verified live and the score is at the live position. A public watch page can be supplied separately through `LIVE_TELECAST_URLS`.

In either match mode, open **Play a YouTube live stream or replay** and paste an embeddable YouTube link. This choice is saved on the device for that mode. YouTube playback runs independently of the score timeline. An approved live stream for the selected fixture takes priority. When no video link is set, Replay shows an archived Surrey vs Somerset broadcast. Select **Use cricket replay** to return to the archive after entering another link. Use **Replay score from the start** for the selected match's recorded deliveries.

This adapter supports ordinary two-innings T20 fixtures. It applies verified attribution and runs corrections in place, updates the cumulative score and target, and regrades affected completed overs. The delivery identity, legal-ball count, and wickets must agree. Revised targets and super overs require separate scoring logic. The last verified score remains visible while the feed is delayed.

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
| `GEMINI_FALLBACK_MODEL` | Optional backup Gemini model when the primary is rate-limited. An empty value disables fallback. |
| `GEMINI_MODERATION_MODEL` | Dedicated chat moderation model. Defaults to Gemini Helium. An empty value uses the shared models. |

Enable Google and Email/Password in Firebase Authentication and add your public hostname under Authorized domains. The browser supports signing in with Google, creating an email/password account, and password reset. GitHub and Microsoft buttons appear when their OAuth clients are configured in Firebase. Set each provider’s callback to `https://FIREBASE_PROJECT_ID.firebaseapp.com/__/auth/handler`. Allow the hosting region’s outbound addresses in Atlas and set the health-check path to `/api/health`. Render’s free service may pause when idle.

The [availability workflow](https://github.com/NethraVenkat/krikbuzz-live/actions/workflows/live-availability.yml) checks the public URL hourly through January 31, 2027 UTC. This leaves the service free to sleep between visits and limits unattended simulator writes. Cold starts and provider capacity still apply.

The Firebase Admin service account must belong to the same project as the web API key. When using `FIREBASE_ADMIN_JSON`, the backend reads it directly and does not need the credential file. Never commit service-account keys or put them in frontend variables.

Without an Admin service account, the backend verifies Firebase ID tokens using public signing keys, checks the account with Firebase, and records app logout revocations in MongoDB. A service account enables Firebase-wide refresh-token revocation on logout.

## Verify

- Run `npm test` in `backend` for API, persistence, prediction locking, and WebSocket replay checks.
- Run `npm test` and `npm run build -- --mode connected` in `frontend` for scoring tests and the production build.
- After the connected frontend build, run `node tests/api-browser.mjs` from `frontend` for browser checks across nine viewport widths. Set `TEST_REDIS_URL` before running the backend suite to exercise Redis across two gateways.
- Set `API_ORIGIN` to the public URL and run `npm run test:load` in `backend` to check 50 WebSocket clients against the persisted delivery log.

### Test logins

- Public browser. Open the live URL in an incognito window. Choose **Continue with Google** or create an email/password account. New accounts start as fans. GitHub and Microsoft appear when enabled in the Firebase project.
- API contract. Create a disposable test account with `POST /api/auth/signup`, then use the same email and password with `POST /api/auth/login`. Use its returned bearer token for protected routes.
- Local fan and administrator. Run the contract suite to create isolated test fixtures for both roles. For manual local tests, create a fan and run `node --env-file=.env scripts/grant-admin.js EXISTING_UID` from `backend` to promote that test identity.

The replay endpoint is `GET /api/matches/demo/balls?since=N`. The raw WebSocket endpoint is `/ws?matchId=demo&since=N`. Authenticated writes use the bearer token returned by `POST /api/auth/signup` or `POST /api/auth/login`.

On reconnect, the socket replays persisted deliveries after the client's last sequence and buffers concurrent live deliveries until replay finishes. The load test reports ordered receipts, raw client latency, estimated clock-adjusted latency, and server time from recording to fan-out. Real Sportmonks updates also depend on the provider's delivery and polling cadence.

The scorecard displays grounded commentary immediately. The worker requests Gemini commentary in batches and validates each answer against options derived from that delivery. Ask computes statistics from stored balls. When moderation cannot reach Gemini, the server keeps unreviewed chat messages out of the room.

At larger audiences the main bottleneck is holding and serving connections on one WebSocket process. The optional `REDIS_URL` carries delivery signals across gateways. Each gateway reads any missing events from MongoDB. Clients with full socket buffers reconnect with their last received sequence. The public single-instance deployment should be load tested independently of any multi-instance setup.

### Fan tools

- My Broadcast includes a delivery timeline and invite-only watch rooms. Room guests sign in and follow the host’s ball position. Room chat is moderated and follows that position, even after a rewind.

### Bonus demo

1. Sign in on two devices. On the host, sync to a delivery, pause, and start a watch room. Open the invite on the guest, send a room message, then rewind on the host. Confirm both scores agree and the later message disappears on the guest.
2. Install Krikbuzz from a supported browser or add it to your Home Screen. View the scorecard online, then close the app, disconnect, and reopen the **Scorecard** shortcut or the last match. The saved deliveries and batting and bowling tables remain available. Reconnect after several deliveries and open the catch-up recap.
3. Enable wicket alerts and select **Test closed-app alert**, then close the scorecard. After ten seconds the server sends a notification. It opens before a recorded wicket when one is available. On iPhone or iPad, launch the installed Home Screen app before enabling alerts.
4. Open Ask while paused at a delivery. Dictate a question, stop, edit the transcript, and submit it. Dictation uses the browser's speech recognition service. The answer shows the innings and overs used. Offline, type a question about the saved scorecard.
- The reconnect recap groups missed deliveries by innings. Each highlight opens a replay. The question mark beside a delivery explains the scoring and chase from the recorded ball.
- The match calendar lists recent results and upcoming T20s covered by Sportmonks. Completed fixtures can be opened as scorecards.
- Opt in to wicket alerts per match in a browser that supports Web Push on HTTPS. Device notifications hide the score and dismissal details. The privacy toggle applies to alerts shown inside the scorecard. Server-side push keys live in MongoDB and are reused across deploys. Render must be running to send new alerts.

## Feature status

| Feature | Status |
| --- | --- |
| Scorecard, replay, predictions, chat, Ask | Available on the deployed site |
| Real Sportmonks feed | Available for covered T20s. When no covered match is active, the real scorecard shows the latest verified result. |
| Demo match | Persisted, continuously simulated while the service is awake |
| Sub-second public WebSocket target | Ordered delivery and replay verified. Public client timing has exceeded 1 second. |
| Innings highlights | Three grounded highlights from each completed innings when generation completes |
| Redis scaling | Supported through `REDIS_URL`. The public free deployment uses one instance. |
| Offline scorecard, wicket alerts, voice Ask | Implemented. Offline uses the device’s saved score. System notifications and voice depend on browser capability and permission. |

## AI usage log

- **Development**. Codex assisted with implementation, UI revisions, tests, documentation, and deployment checks.
- **Per ball**. Gemini selects from commentary lines constructed from the delivery. The backend validates the result, stores the selected line, and falls back to the recorded description when generation is unavailable.
- **Ask and summaries**. Gemini classifies supported question intents and selects summary wording. Runs, wickets, overs, extras, and leaderboard points are computed from stored data.
- **Chat**. Gemini classifies chat messages for abuse. Obvious abuse is rejected early, and unreviewed messages stay private if the model is unavailable.
