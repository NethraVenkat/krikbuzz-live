# Krikbuzz Live architecture

## Request and delivery flow

```mermaid
flowchart LR
    Fan[React match centre] -->|OAuth or email and password| Firebase[Firebase Authentication]
    Fan -->|REST with bearer token for writes| API[Fastify API]
    Fan <-->|WebSocket with last sequence| Hub[WebSocket hub]
    Simulator[Demo ball simulator] --> Store[MongoDB Atlas]
    Sportmonks[Sportmonks T20] --> Poller[Provider poller]
    Poller --> Store
    Store -->|Committed deliveries| Hub
    API --> Store
    Store -->|Commentary and summary jobs| Worker[Background worker]
    Worker <-->|Validated output| Gemini[Gemini]
    API -->|Moderation and question intent| Gemini
    Worker --> Store
    Worker --> Hub
    Hub -.->|Optional signal bus| Redis[Redis Pub/Sub]
    Hub --> Push[Web Push]
```

Render serves the frontend, REST routes, hub, simulator, provider poller, and Gemini workers from one Docker web service. Firebase handles Google and email sign-in, plus GitHub and Microsoft when an OAuth client is configured. The API validates Firebase ID tokens and loads roles from Atlas. The email/password endpoints remain available for the published API contract.

## Data model

| Collection | Stored data and constraints |
| --- | --- |
| `matches` | Per-match sequence head, provider fixture and round, source status, and simulator schedule. The simulator and predictions coordinate writes through this row. |
| `balls` | Unique `(matchId, seq)`, cumulative score, legal deliveries, batting and bowling attribution, source, and optional commentary. Round and innings indexes support replay. |
| `profiles` | Firebase UID, display name, unique email, and server-owned `fan` or `admin` role. |
| `predictions` | Unique fan, match, round, innings, and over. Stores the bucket, settlement, and points. |
| `messages` and `limits` | Match chat and a per-fan rolling window of accepted send attempts. Only approved chat is stored in the feed. |
| `jobs` and `summaries` | Leased, retryable work keyed by delivery. Summaries retain the sequence they describe. |
| `watchRooms` and alert records | Host replay cursor, private room chat, and per-device notification subscriptions. |

## How a reconnect catches up

1. The browser reconnects with its last sequence. It replays its cached real round when needed to repair provider corrections.
2. The hub registers the socket, reads the committed head, and streams the missing range in ascending order. Arrivals during replay are buffered.
3. The hub drains the buffer, deduplicates overlap, then acknowledges replay completion for the browser. A slow client with an overfull buffer reconnects and picks up from its stored sequence.

MongoDB commits a delivery and its related prediction changes before the hub sends it. Where supported, the simulator batches its conditional sequence update, delivery insert, and dependent writes into one command inside the transaction. When a competing producer advances the cursor, the simulator retries from the committed head. Score-only provider corrections preserve delivery identity, update later cumulative scores, and regrade affected overs in the same transaction. A mismatched provider history remains unpublished while the app shows the last verified score.

## Grounding and failure behavior

- Commentary renders a line derived from recorded data immediately. Gemini selects from allowed lines for each delivery. The worker validates the exact choice before storing it. Identical scripted deliveries may reuse verified Gemini output.
- Ask binds the answer to one delivery sequence and calculates figures in JavaScript. Gemini can classify the question. Unsupported questions receive a refusal.
- Failed moderation leaves the message unpublished. The separate moderation model reduces contention with commentary.
- The service worker caches the scorecard shell. A previously signed-in browser can read its saved score offline. Push notification delivery depends on subscription, browser permission, and the service running.

## Trade-offs

- The deployed free Render instance can sleep when idle. Sportmonks polling, hosting, and the viewer’s network all contribute to scoreboard latency.
- MongoDB is the durable replay source. Redis can wake multiple gateways quickly, with persisted sequence reconciliation covering missed signals. The public deployment uses one gateway.
- At large audiences, the first pressure points are open sockets, gateway egress, and simultaneous reconnect reads. Separate the producer and API from regional gateways, fan out through a shared signal bus, and cache hot replay chunks before sizing for 100,000 concurrent viewers.
- The live adapter supports ordinary two-innings T20. Revised targets and super overs need dedicated scoring logic.

## Walkthrough

| Question | Code to read |
| --- | --- |
| How does a phone recover after losing its connection? | Follow the browser cursor and `ready` acknowledgement in [transport.js](frontend/src/transport.js), then trace replay and buffered events in [hub.js](backend/src/hub.js). |
| How do you stop Gemini inventing a cricket statistic? | In [ai.js](backend/src/ai.js), follow the intent allowlist to the calculation from stored balls. Check the bounded commentary choices and the worker’s separate job path. |
| What breaks first at 100,000 viewers? | In [hub.js](backend/src/hub.js), inspect socket fan-out and the send buffer. Explain why more gateways and replay caching are required, and show the current single-instance load measurements. |
| What prevents an early pick or an account from becoming admin? | Trace the prediction transaction and unique index in [store.js](backend/src/store.js). Then trace verified identity and server-owned roles in [auth.js](backend/src/auth.js). |
