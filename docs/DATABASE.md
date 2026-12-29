# Auctra database guide

## MongoDB and Redis

MongoDB is the source of truth for accounts, inventory, auctions, bids, payments and orders. Redis supports BullMQ jobs, temporary cache entries and live event delivery between API instances. See the [README](../README.md#how-to-run) for startup commands and the [backend guide](BACKEND.md#check-your-setup) for connection troubleshooting.

For local development, `npm run db:local` starts a single-member replica set named `auctra` on port 27017. Transactions require a replica set. The script keeps data in `~/.local/share/auctra/mongo`. `npm run redis:local` starts Redis on port 6379 with `noeviction` and append-only persistence in `~/.local/share/auctra/redis`. Both services bind to loopback. Keep them private and use test data.

When using existing services, set their URLs in `backend/.env`. The development API uses the database named in `MONGODB_URI`. The automated tests use separate `auctra_test_...` databases on local MongoDB and remove them when the test runner finishes.

## What gets saved?

- **users** holds one document per account. It stores the name, lowercase email, password hash for password accounts, role and suspension status. A unique email index prevents two simultaneous requests from creating duplicate accounts.
- **sessions** holds one document per login. Its `userId` points to a user's `_id`. Signing in on two devices creates two sessions. Logging out deletes only the current session.

The API checks `expiresAt` on each protected request. MongoDB cleans up expired sessions in the background, so an expired document can still be visible briefly.

## Verification and password changes

A user starts with `emailVerified` set to false. MongoDB stores a hash and expiry for each verification or password reset token. The API hashes the submitted token and checks it against the saved value. A successful reset consumes the code and updates the password in one database operation.

Each access token carries the account's `passwordVersion`. Changing or resetting the password increments this number. Old sessions immediately fail the version check even if their records are still waiting for automatic cleanup.

## Sessions and Google accounts

Each session stores a refresh token hash, the password version at login and a fixed seven-day expiry. A refresh replaces the hash in one MongoDB operation. If two requests present the same token, only the first can match. Refreshing never extends the original deadline. Signing out everywhere removes every session for that user.

Google accounts have a unique `googleId` and can start without a password. Password accounts can omit that field. MongoDB enforces uniqueness only where the field exists.

## Phase 3 — User data

The user document holds a bio, private phone number and optional Cloudinary avatar ID. Older photo bytes remain readable until migrated. Ordinary queries skip photos, addresses, seller applications and admin history. Each endpoint selects the fields it needs.

- **Addresses** have separate IDs. The first becomes the default. Removing the default selects the first remaining address. An update checks `addressVersion` and increments it when saving, preventing simultaneous writes from silently replacing one another.
- **Seller application** stores the latest submission and decision. The admin must match the current pending application ID. MongoDB changes the decision and role together. Resubmitting after rejection creates a new ID.
- **Admin history** keeps the last 100 seller decisions and suspension changes per user. Suspension increments `passwordVersion` and clears outstanding verification and reset codes. Reactivation requires a fresh login.

## Phase 4 — Products and inventory

- **categories** stores top-level categories and their children. Sibling names are unique ignoring case. Disabling a parent hides its children. Deleted entries keep their ID for reference safety.
- **products** stores the seller ID, listing fields, ordered image references, optional video ID and stock counts. The first image is the cover. MongoDB indexes title, description and brand for text search, plus seller, status and categories for browsing.
- **assets** records each generated Cloudinary public ID, media type and upload URL. Media bytes live in Cloudinary. The API returns local paths so it can check access before fetching signed content.

Available stock equals total quantity minus sold and reserved units. For example, five units with two reserved and one sold leave two available. Each reservation includes an auction ID. The backend checks the product version when saving, so two updates based on the same stock cannot both succeed. A conflicting HTTP update returns 409. Reload before retrying.

## Phase 5 — Auctions and jobs

- **auctions** stores the product, owner, lot size, terms, UTC timestamps, status and transition history. The reserve price and administrative notes stay private. The outcome is separate from the auction status.
- **watchlists** has a unique index on the user and auction IDs. Saving the same auction twice creates one membership.
- **products** records reservations by auction ID. A MongoDB transaction commits the auction and stock changes together. Local MongoDB must run as a replica set. The database script initializes a single member named `auctra` on first use.

The API runs a BullMQ worker using `REDIS_URL` from `.env` (local Redis by default). MongoDB holds the authoritative deadlines. The worker rebuilds delayed jobs on connection, retries failures with exponential backoff and rechecks the current status and deadline before acting. A startup scan and a five-second recovery scan process overdue auctions even when Redis is unavailable. Redis stores its local queue files under `~/.local/share/auctra/redis`.

## Live chat

Chat messages are stored in **chatmessages**, indexed by auction ID and creation time. A room join reads the latest 50. Viewer presence comes from connected API processes.

## Phase 7 — Bids

Each accepted bid creates one document in **bids**. A unique index on auction, bidder and client request ID prevents duplicate retries. Another unique index orders bids by auction and sequence number.

MongoDB checks the live status, database clock and auction version before updating the price, leader and bid count. The auction update and history insert commit together. Concurrent writers retry against fresh data with a limit of eight attempts and a five-second transaction timeout. The public version comes from Mongoose's `__v` field.

The bid starts with `pending` set to true. The socket server reads committed pending bids at startup, after acceptance and once a second. It clears the flag after emitting. A restart can cause a repeated event. A disconnected client can miss one. Use the auction version and resync on reconnect.

## Phase 8 — Proxy limits and orders

**proxybids** stores one private maximum per auction and bidder. Normal queries omit the maximum. **bids** stores the submitting account, resulting leader, public price and a private submitted value for retries. Losing limits are at or below the displayed price, so only the current leader can have unused bidding power.

The auction update uses MongoDB time to check the deadline and apply any extension in the same transaction as the bid. BullMQ schedules the new deadline. An older job reads the latest deadline before closing. The periodic scan recovers overdue auctions after downtime.

**orders** has a unique auction ID. The order, stock change, auction result and pending notification flag commit together. A failed write rolls everything back. An unsold lot releases its reservation without an order. The socket server retries pending result broadcasts after a restart. Clients should deduplicate by event name, auction ID and version.

## Phase 10 — Checkout and fulfillment

The order stores the winning buyer, price, shipping charges, payment deadline and shipping address snapshot. During simulated checkout, `checkoutId` identifies one open attempt. Existing unpaid orders receive their deadline from their original creation time.

When the buyer chooses an outcome, Auctra creates a **payments** record with that checkout ID, the server-calculated amount and `simulated: true`. Clearing the open attempt, recording its result and marking a successful order paid happen in one MongoDB transaction. Retrying a completed request reads the recorded result. A new attempt after failure gets a new ID.

The recovery worker restores inventory once when an unpaid order expires or a simulated refund completes. Existing external payment records retain their original identifiers and history.

## Phase 11 — Notifications and dashboards

A notification stores the recipient, event type, related record ID, read time and delivery state. The unique recipient and event key combination prevents duplicate inbox entries. Bid, order, review and dispute notifications are written in the same transaction as their source change. MongoDB retains pending deliveries while Redis is unavailable. BullMQ can retry email delivery if a worker is interrupted before it records successful delivery.

Reviews and disputes each allow one record per order. The review records the buyer’s rating and comment. The dispute records both parties, the reason, and any admin decision with its author and time. Listing reports allow one record per listing and reporter. Dashboard endpoints read these collections and the existing auction, order and payment records. Each auction records its highest concurrent video viewer count.

## Phase 12 — Performance and reliability

MongoDB remains authoritative for sessions, bids, orders, visibility and recovery. Public live and upcoming auction indexes use status and visibility followed by the relevant deadline and the pagination tie-breaker. Categories have an index on deletion state, activity and name for the public list. The driver caps each process at 50 pooled connections and limits connection checkout waits.

Redis stores short-lived public category snapshots and cluster rate counters. A generation key invalidates category snapshots across processes. Pending bid and result fields in MongoDB let another process take over delivery when a five-second claim expires. Delivery consumers can use bid or auction versions to handle repeats. Socket.IO room packets are transient and MongoDB retains the state used after reconnection.
