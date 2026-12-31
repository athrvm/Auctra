# Auctra backend guide

## Run the backend locally

Use the [README quick start](../README.md#how-to-run) to install dependencies and start the API. MongoDB and Redis run as ordinary services. You can run the installed binaries locally or connect to existing services using `backend/.env`.

| Setting | What it controls |
| --- | --- |
| `PORT` | Local HTTP and Socket.IO port. The default is `4000`. |
| `MONGODB_URI` | Connection URL for the replica set and application database. MongoDB stores users, sessions, catalogue data, auctions, bids, orders and notifications. |
| `REDIS_URL` | Connection URL for Redis. BullMQ uses Redis for delayed jobs and notification delivery. Redis also supports caching and optional sharing of Socket.IO events between API processes. |
| Cloudinary credentials | Required for live photo and video uploads. See [Cloudinary setup](#cloudinary-setup). |
| Google and Twilio credentials | Enable Google sign-in and a WebRTC relay. Local password sign-in and loopback video work with these fields blank. |
| `PAYMENT_WINDOW_HOURS` | How long a winner can pay through the local simulator. The default is 24 hours. |

Use the names in [`.env.example`](../backend/.env.example). `npm start`, `npm run dev`, `npm run local`, `npm run db`, and `npm run redis` read `backend/.env`. The `db:local` and `redis:local` scripts launch native services on loopback. Keep `backend/.env`, service URLs containing passwords, and local mail files private. Keep `backend/.env` out of the backend branch. Share `backend/.env.example` as the configuration template with its credential fields blank.

### Check your setup

- **The database port is already in use.** Run `npm run db` or `npm run redis` to check the connection configured in `.env`. Start a local service only if you need one. The MongoDB ping confirms connectivity. If it passes and auction or order transactions still fail, check that MongoDB is running as a replica set.
- **Redis reports `volatile-lru`.** The connection check succeeded. Set the Redis instance used by BullMQ to `noeviction` in its configuration. The local Redis script sets this policy at startup.
- **The API port is already in use.** Stop the earlier API process or set a different `PORT` in `.env`.
- **A verification or reset email is missing.** Open the local mailbox at `~/.local/share/auctra/mail/` and match the recipient and action.

## Find your way around the code

`server.js` connects MongoDB, starts Express and Socket.IO, and starts the background workers. An HTTP request reaches a route in `routes/`, passes through authentication and validation as needed, and reaches a controller or handler. Business rules and database transactions live mainly in `services/`. The Mongoose models in `models/` define the stored data. Socket.IO and live video logic live in `realtime/`, and job processing and recovery live in `workers/`.

Start with the registration walkthrough below, then follow the feature sections for the APIs you want to try.

## Run the tests

Start the native local MongoDB replica set and Redis before running the full suite. The runner creates an isolated database and starts its own API on a temporary port, so your regular API can stay running. Install Newman with `npm install -g newman@6` if `newman --version` is unavailable.

From `backend`:

```bash
npm test
npm run postman
npm run postman -- 12
```

`npm test` runs the test cases in `backend/tests/`. The Postman command runs the collections in `postman/phase-<number>/`. Pass a phase number to run just those checks. For example, use `npm run postman -- 10` for the payment simulator and orders. See [TESTING.md](../TESTING.md) for browser tests, benchmark commands and the latest verification results.

## Follow a registration request

1. `server.js` connects to MongoDB and starts the HTTP server. `await` makes it wait for the connection before accepting requests.
2. `app.js` reads the JSON body and sends requests starting with `/api/v1/auth` to `routes/authRoutes.js`.
3. The route `router.post("/register", limitAttempts, auth.register)` checks the request limit, then calls the controller. Registration and login share 20 attempts per IP per minute.
4. `controllers/authController.js` checks the fields. For example, it rejects a request that tries to choose an admin role.
5. `services/authService.js` hashes the password with Argon2id and calls `User.create()` to save the buyer.

The controller uses `require("../services/authService")` to load the functions the service shares through `module.exports`. The `..` means go up one folder.

## Phase 2.2 — Verify an email or recover an account

Registering creates a local message. Login requires verification. If a local account has an expired code, request a fresh one.

For local development, open the newest matching text file in `~/.local/share/auctra/mail/`. Check the recipient and action. Copy only the token into the request body. These files simulate email delivery and stay on disk until you delete them. Keep them private. No real email is sent.

Send JSON with **POST** under `/api/v1/auth`.

| Path                   | JSON fields                      | Result                                    |
| ---------------------- | -------------------------------- | ----------------------------------------- |
| `/resend-verification` | `email`                          | 202 · Request a fresh verification token  |
| `/verify-email`        | `token`                          | 204 · Enable sign-in                      |
| `/forgot-password`     | `email`                          | 202 · Request a reset token               |
| `/reset-password`      | `token`, `newPassword`           | 204 · Set a password and verify the email |
| `/change-password`     | `currentPassword`, `newPassword` | 204 · Change a password while signed in   |

For a password change, include `Authorization: Bearer <accessToken>`. Passwords must be 12–128 characters. After either password operation, sign in again on every device.

Verification tokens last 24 hours and reset tokens last 15 minutes. Only the latest token for each action works, and only once. A 202 response keeps account existence private. It doesn't confirm delivery.

## Phase 2.3 — Staying signed in

Login returns a 15-minute access token in JSON. Send it as `Authorization: Bearer <accessToken>` for protected requests. The browser also saves two cookies for a maximum of seven days.

- `auctraRefresh` is HTTP-only. The browser sends it automatically and JavaScript cannot read it.
- `auctraCsrf` is readable. Copy its current value into the `X-CSRF-Token` header when refreshing. This stops another site from using the browser's cookies alone.

Use **POST** under `/api/v1/auth`.

| Path                              | Required input                                 | Result                                         |
| --------------------------------- | ---------------------------------------------- | ---------------------------------------------- |
| `/refresh`                        | Refresh cookie and CSRF header                 | 200 · New access token and replacement cookies |
| `/logout`                         | Access token                                   | 204 · End this session                         |
| `/logout-all`                     | Access token                                   | 204 · End all your sessions                    |
| `/admin/users/:userId/logout-all` | Admin access token and target user ID          | 204 · End that user's sessions                 |
| `/google`                         | JSON field `credential` with a Google ID token | 200 · Start a session                          |

Refresh only once at a time. Reusing the old cookie returns 401. A missing or incorrect CSRF header with a refresh cookie returns 403. With the default temporary keys, restarting the API invalidates both token types. Set separate `SESSION_SIGNING_KEY` and `SESSION_REFRESH_KEY` values to keep sessions usable across restarts. The built-in studio uses the local API origin. To sign in through Vite, set `APP_ORIGIN` to the exact frontend origin, for example `http://127.0.0.1:5173`. See the [frontend guide](FRONTEND.md#f2-accounts-and-sign-in). The Secure cookie flag is enabled in production mode.

The API checks the current database role on every protected request. A buyer or seller calling the admin route gets 403 even if they submit an admin role in JSON.

### Optional Google sign-in

Set `GOOGLE_CLIENT_ID` in `backend/.env` to your Google Identity Services web client ID and restart the API. Without it, a Google sign-in request with a credential returns 503. The backend verifies the token with Google's library, checks the email is verified and identifies the account by Google subject ID. It never automatically links a matching password account. The sign-in button belongs to the later frontend phase.

## Phase 3 — User management

All paths below start with `/api/v1`. Use a bearer token except for the two public reads. Replace IDs such as `:userId` with the actual value.

### Profiles and photos

| Request                   | Purpose                                          |
| ------------------------- | ------------------------------------------------ |
| GET /users/me             | Read your own profile, including phone and email |
| PATCH /users/me           | Change any of `name`, `phone` and `bio`          |
| GET /users/:userId        | Public profile of an active, verified user       |
| POST /users/me/avatar     | Upload or replace your image                     |
| GET /users/:userId/avatar | Public WebP image                                |
| DELETE /users/me/avatar   | Remove your image                                |

Send a photo as the raw request body with the matching `image/png`, `image/jpeg` or `image/webp` content type. The limit is 2 MiB and 16 megapixels. Sharp crops to 320 × 320 and strips metadata. The server limits each account to ten upload attempts per minute.

### Shipping addresses

Use GET or POST on `/users/me/addresses` to list or add addresses. An example POST body follows.

```json
{
  "recipient": "Test Buyer",
  "phone": "+919876543210",
  "street": "Test Lane",
  "city": "Pune",
  "state": "Maharashtra",
  "postalCode": "411001",
  "country": "IN"
}
```

Use PATCH or DELETE on `/users/me/addresses/:addressId` to edit or remove one. PATCH the same path with `/default` appended to choose a default. Use the address's `_id` from the list. Up to ten addresses are allowed. If another request changed the list, reload before retrying.

### Seller applications and admin review

1. As a buyer, POST `/users/me/seller-application` with `businessName`, `description` and `contactPhone`. GET the same path to check progress.
2. As an admin, GET `/admin/seller-applications` for pending applications. Use the user's `_id` and the nested application's `_id` for the next step.
3. PATCH `/admin/users/:userId/seller-applications/:applicationId` with `{"decision":"approved"}` or `{"decision":"rejected","reason":"Please describe the products"}`. Approval grants the seller role immediately. A rejected buyer can submit a new application.

For local setup only, register and verify a separate buyer you control. From `backend`, run `npm run make-admin -- admin@example.test` using that buyer's actual email. This grants admin privileges and requires a fresh login. The buyer must be active with no pending application. The automated tests create their own admins.

Admins can GET `/admin/users?page=1` or `/admin/seller-applications?page=1` with 20 entries per page. PATCH `/admin/users/:userId/suspension` with `{"suspended":true,"reason":"Under review"}` to suspend a buyer or seller. Use `false` and a reason to reactivate. GET `/admin/users/:userId/history` to review decisions.

The user list also accepts `q` for a literal name or email search, `role`, and `status` of `active`, `suspended`, or `unverified`. GET `/admin/users/:userId` returns the account summary and its latest seller application. Both admin lists return pagination totals.

## Phase 4 — Product management

### Cloudinary setup

In your Cloudinary account, copy the cloud name and API credentials into the matching fields in `backend/.env`. See `backend/.env.example` for the names. Restart the API after changing them. A missing configuration returns 503 on uploads. Provider errors return 502. Draft creation and the automated tests work without these credentials.

New avatars, product photos, thumbnails and videos use authenticated Cloudinary storage. The API verifies access before serving them. From `backend`, run `npm run media:migrate` to move any old local avatars. The script verifies each downloaded copy before removing the old bytes. Run `npm run media:cleanup` to retry deleting unreferenced uploads older than one hour.

### Create a listing

All routes below use `/api/v1`. Send your bearer token for seller and admin actions.

1. As an admin, POST `/admin/categories` with `{"name":"Electronics"}`. Include `parent` with a top-level category ID when creating a subcategory. GET `/categories` lists active categories. Admins can list disabled entries at `/admin/categories`, PATCH a name or `active` flag at `/admin/categories/:id` and DELETE unused categories there.
2. As an approved seller, POST `/products`. A title alone saves a private draft. Replace the category placeholder in this example with a real ID.

```json
{
  "title": "Mechanical Keyboard",
  "description": "Compact keyboard with tactile switches",
  "category": "<category ID>",
  "brand": "Desk",
  "condition": "like-new",
  "specifications": [{ "name": "Layout", "value": "75%" }],
  "quantity": 3,
  "shipping": "Courier delivery within India"
}
```

3. POST `/products/:id/images` as multipart form data. Repeat the `images` field for each JPEG, PNG or WebP photo. A listing supports eight photos, each up to 5 MiB and 16 megapixels. Sharp removes metadata and creates WebP previews and thumbnails. Use the returned URLs to preview drafts with the seller token.
4. POST `/products/:id/publish` when the draft has a description, active category, condition, shipping details, stock and a photo. Accepted conditions are `new`, `like-new`, `good`, `fair` and `used`.

### Manage listings

| Request                                     | Action                                                              |
| ------------------------------------------- | ------------------------------------------------------------------- |
| GET /products/me                            | List your own inventory, including drafts                           |
| GET or PATCH /products/:id                  | View a product or edit your own draft or published listing          |
| DELETE /products/:id                        | Remove an unsold draft and clean up its media                       |
| POST /products/:id/unpublish                | Return a published item to draft                                    |
| POST /products/:id/archive or /restore      | Hide a listing or restore it as a draft                             |
| PATCH /products/:id/inventory               | Set total stock with `{"quantity":5}`                               |
| PUT /products/:id/images/order              | Send `ids` with every image ID once, cover first                    |
| PUT or DELETE /products/:id/images/:imageId | Replace one photo using multipart `images` or remove it             |
| POST, GET or DELETE /products/:id/video     | Upload a raw `video/mp4` body up to 20 MiB, play or remove the demo |

Public search example — `GET /api/v1/products?search=keyboard&condition=like-new&brand=Desk&page=1&limit=10&sort=newest`. You can also filter by `category`, `subcategory` and `seller` IDs. Sorting accepts `newest` or `oldest`. Pages contain at most 50 results.

Only backend auction code can reserve stock or mark units sold. Reservations lock seller edits.

When editing a listing, send `null` to clear its brand or subcategory. A draft also accepts `null` for description, category, condition and shipping. Unpublish a listing before clearing those required fields.

## Phase 5 — Auctions

Use `/api/v1` before the paths below. Sign in as an approved seller and choose one of your published products with a photo. POST `/auctions` with its ID and the terms for the whole lot. This example starts at ₹2,000 with a ₹100 minimum increment. All amounts are integer paise.

```json
{
  "productId": "<published product ID>",
  "title": "Mechanical keyboard",
  "description": "Compact keyboard with tactile switches",
  "quantity": 1,
  "startingPrice": 200000,
  "minimumIncrement": 10000,
  "reservePrice": 300000,
  "buyNowPrice": 500000,
  "shippingCharges": 5000,
  "durationSeconds": 120,
  "visibility": "public",
  "antiSniping": {
    "enabled": true,
    "windowSeconds": 15,
    "extensionSeconds": 15
  }
}
```

The response contains `auction._id`. Use that value for `:id`. The cover photo is used unless you supply another product image's `thumbnailId`. A draft can include a future `startTime`. Durations range from 10 seconds to seven days.

| Request                                           | What it does                                                                                           |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| PATCH /auctions/:id                               | Edit a draft. The seller and product stay fixed.                                                       |
| POST /auctions/:id/schedule                       | Reserve the lot and schedule a future start. Send `startTime` as an ISO timestamp with Z or an offset. |
| POST /auctions/:id/start                          | Start a draft immediately. Scheduled auctions cannot start early.                                      |
| POST /auctions/:id/cancel                         | Seller cancels before the start. Only admins can cancel live auctions. Admins must send a `reason`.    |
| GET /auctions, /auctions/upcoming, /auctions/live | Browse public auctions with `page` and `limit` (up to 50).                                             |
| GET /auctions/:id                                 | Read details, history and countdown. Unlisted auctions are visible by link.                            |
| GET /auctions/me, /auctions/history               | List your listings or past auctions you sold, listed or won.                                           |
| GET, POST or DELETE /watchlist/:id                | Check, save or remove an auction for the signed-in account. GET /watchlist lists saved auctions.         |
| POST /auctions/:id/buy-now                        | Claim the lot at the saved price without sending a price in the request.                               |

The three public auction lists accept optional `q`, `category` and `seller` filters. `q` is a case-insensitive literal match on the auction title or description, or the product title or brand, with a maximum of 100 characters. `category` matches a category or subcategory ID. Filters apply before paging. GET `/watchlist/:id` returns `{ "watched": true }` or `{ "watched": false }` for the current account.

A draft holds no stock. Scheduling or starting reserves stock and locks product edits. Cancellation and unsold expiry release it. Relist an unsold product through a new auction. The old auction cannot restart.

Instant purchase is optional and works only while live, before the first accepted bid and before the deadline. The owner and admins cannot purchase. One transaction records the winner, marks the lot sold and closes the auction with `PAYMENT_PENDING`. No money is collected.

For a countdown, use `serverTime`, `startTime`, `endTime` and `remainingMs`. Scheduled auctions count down to the start and live auctions to the end. Refetch after reconnecting. The server decides when time is up.

## Phase 6 — Live rooms and chat

The API accepts Socket.IO connections at the same address as HTTP (`http://127.0.0.1:4000`). Pass the current access token in `auth: { token }` when connecting. A missing, expired, logged-out or suspended session cannot connect. After a token expires, sign in or refresh it and reconnect with the new token. The server also rechecks sessions on room and chat actions and every 30 seconds.

| Client event | Data | Server response |
| --- | --- | --- |
| `auction:join` | `{ auctionId }` | Acknowledgement with status, times, viewer count, last 50 messages and last 20 status changes |
| `auction:leave` | `{ auctionId }` | `{ ok: true }` |
| `chat:send` | `{ auctionId, text }` | `{ ok: true, message }` or `{ error }` |

Listen for `auction:presence` (unique signed-in viewer count), `auction:activity` (committed status change), and `chat:message`. After reconnecting, join each room again and use the join acknowledgement to refill missed chat and status history. Rooms accept scheduled, live and ended auctions by ID, including unlisted auctions. Chat is available only while an auction is live and before its end time. Messages are plain text, 1–500 characters, at most five per 10 seconds per user. Display them as text, never as HTML. A connection can join at most ten auctions and request at most 20 joins per 10 seconds.

## Phase 7 — Manual bidding

Send a bearer token with `POST /api/v1/auctions/:id/bids`. For example, this offers ₹2,500.

```json
{
  "amount": 250000,
  "clientRequestId": "7eb43ef3-974a-4acd-8b15-dd501b041976"
}
```

Generate a fresh UUID for each new bid. If a response is lost, retry with the same UUID and amount. A new bid returns 201. A successful retry returns 200 with the original bid, price, count, version and deadline. Changing the amount on a successful request ID returns 409 with `IDEMPOTENCY_CONFLICT`.

Buyers and sellers can bid on someone else's live auction. Admins cannot bid. Send whole paise up to 1,000,000,000,000. The first bid can equal the starting price. Later bids must reach the current price plus the minimum increment. A low bid returns 409 with `BID_TOO_LOW`, `currentPrice` and `minimumBid`. Each account has 20 attempts per 10 seconds across HTTP and sockets in one API process. A 429 means wait before retrying.

Use `GET /api/v1/auctions/:id/bids?page=1&limit=20` for newest-first public history. The maximum page size is 50. Responses include the bidder’s display name and omit bidder and request IDs. New bids snapshot the display name associated with the displayed price inside the bid transaction. When an automatic maximum bid defends the price, this name belongs to the defending bidder. Older history records resolve the name from the account when available, falling back to “Bidder”.

For Socket.IO, join the room and send `bid:place` with the same fields plus `auctionId` and an acknowledgement callback. The room gets `bid:accepted`, the previous leader gets `bid:outbid`, and failures go to the sender as `bid:rejected`. Ignore duplicate or older versions. On a gap or reconnect, rejoin and send `auction:sync` with `{ auctionId }` and a callback to get the current `auction:state`. Use a fresh snapshot for the current price after a retry.

At expiry a qualifying high bid consumes the reserved stock and the auction awaits payment. If no bid meets the reserve, the worker releases stock.

## Phase 8 — Proxy bids and auction closing

Use your bearer token with `PUT /api/v1/auctions/:id/proxy`. Send a maximum in whole paise and a new UUID for each increase.

```json
{
  "maximum": 500000,
  "clientRequestId": "bc63668f-213a-48c5-88f3-3308287ca4e1"
}
```

Use `GET /api/v1/auctions/:id/proxy` to read your own maximum or `null`. After joining a room you can also send `proxy:set` with the same fields plus `auctionId` and an acknowledgement callback. Your sockets receive `proxy:updated`. A committed limit can increase only. Lowering or cancelling it would undo a price another bidder already competed against.

### How the price is calculated

- A lone proxy opens at the starting price. If the winning proxy can cover the reserve, the displayed price rises to at least the reserve.
- A challenger must meet the displayed minimum. The higher limit wins. The earlier accepted limit wins ties. MongoDB serializes concurrent changes through the auction version.
- A winning proxy pays the smaller of its maximum and the runner-up's offer plus one increment, subject to the reserve rule. With ₹5,000 and ₹3,000 limits and a ₹100 increment, the price is ₹3,100. If the higher limit were ₹3,050, the price would be ₹3,050.
- A manual challenger pays the submitted amount if it wins. Otherwise the incumbent proxy responds once using the same formula. A leader increasing a private maximum does not compete against itself.
- Each accepted request records one price in history. The response shows the resulting public price. An immediately outbid buyer receives `bid:outbid`.

### Time and results

By default, an accepted request with 15 seconds or less left adds 15 seconds to the existing deadline. Ten seconds left becomes 25. Rejections, retries and internal counterbids add no extra time. Sellers can set `antiSniping.enabled`, `windowSeconds` and `extensionSeconds` on a draft. Listen for `auction:extended` and use the new `endTime` and `serverTime`. Resync after reconnecting.

The first accepted bid disables Buy Now. Buy Now and a successful auction close each create a single order awaiting payment. No funds move. The room, connected seller and participating bidders receive `auction:ended`. The winner also receives `auction:won`. Offline clients can fetch auction details after reconnecting.

## Phase 9 — Live video

Run `npm ci` and `npm start` from `backend`. The API serves a small browser studio and player at [127.0.0.1:4000/studio](http://127.0.0.1:4000/studio). Use your configured port if different.

1. Use a verified seller with an existing auction. Copy its ID from the auction creation response. Sign in to the studio with email, password and that ID.
2. Choose **Preview**, allow camera and microphone access and check the microphone meter. Preview stays on your device. Start a draft with **Start auction**, or wait for the scheduled start.
3. Choose **Go live**. Switch devices, mute, disable the camera or share a screen. While sharing, the camera switch affects the camera you return to. Use **Return to camera** to stop sharing. The seller can remove messages from the room.
4. Open the same URL in another browser profile. Sign in as a different verified user with the same auction ID. Playback starts muted. Use the browser video controls for audio, fullscreen and picture-in-picture where supported.
5. **Stop broadcast** releases the devices. Bidding continues until the auction closes. **Reconnect** rejoins the room and negotiates a new media connection. After a media worker failure the seller can go live again.

The room count includes all joined accounts. The watching count includes unique accounts with a resumed media consumer. The connection indicator shows WebRTC status and round-trip time when available. If permissions are blocked, enable them in the browser's site settings and preview again.

### How media travels

The seller sends one VP8 video track and one Opus audio track to a mediasoup worker. Its router forwards tracks to each viewer. Socket.IO carries signalling. Media is live only, with no recordings or uploads. The API starts one worker on demand and creates a router for each active broadcast. Leaving, disconnecting or ending the auction releases media resources.

Authenticated `GET /api/v1/auctions/:auctionId/stream` returns availability, track IDs, viewer count, browser ICE servers and publishing permissions. A seller must join their own live auction before `stream:start`. Both sides request `stream:transport`, load the router capabilities and complete `stream:connect`. The seller calls `stream:produce`. Viewers call `stream:consume` and then `stream:resume` after installing each track. Only the originating seller socket can call `stream:stop`.

### Local networking

The defaults use loopback UDP ports 41000–41100. This works on a single machine without a relay. Keep the API and media worker in one process. Browser media capture requires a secure context such as loopback or HTTPS.

For other networks, configure an HTTPS reverse proxy with WebSocket support and an explicitly trusted login origin. For a custom browser origin, set `APP_ORIGIN` to that exact origin. Bind the worker to its network interface with `MEDIA_BIND_IP`, set `MEDIA_ANNOUNCED_IP` to the address reachable by viewers and forward the configured UDP range (`MEDIA_PORT_MIN` through `MEDIA_PORT_MAX`) through NAT and the firewall. The HTTP proxy alone cannot forward UDP media.

For restricted networks, Auctra uses Twilio Network Traversal Service. Add `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN` from your Twilio Console account dashboard to `backend/.env`, then restart the API. Keep both blank for local loopback use. Partial configuration returns a clear error. The backend requests one-hour temporary STUN/TURN credentials, caches them until one minute before expiry and returns only the ICE configuration to authenticated live-auction users. Provider errors return 503. Account credentials stay on the server.

`STUN_URL`, `TURN_URL` and `TURN_SECRET` are no longer used. The coturn example is an optional reference and is not needed for Twilio. `MEDIA_ANNOUNCED_IP` remains the reachable address of your mediasoup server. Twilio does not generate that address or make a loopback media server reachable from another network.

### Verification

Use local MongoDB for all three checks. The tests launch isolated APIs. From `backend`, run these separately.

```bash
node --test tests/stream.test.js
npm run postman -- 9
npm run test:media
```

The last command uses installed Chrome at `/usr/bin/google-chrome` or the path in `CHROME_PATH`. It supplies simulated devices and uses a real mediasoup worker. It needs available loopback UDP ports. The ordinary `npm test` includes signalling tests and requires local Redis for earlier phases.

To verify configured Twilio credentials, run `npm run check:twilio` from `backend`. It requests temporary credentials and uses Chrome to verify a public STUN candidate and TURN relay allocations over each returned endpoint. It prints no credentials. On 29 December 2026 all four endpoint checks passed. This verifies ICE allocation from the current network, not video playback across remote networks. Chrome must be installed, with `CHROME_PATH` set if needed.

## Phase 10 — Payments and orders

The winning buyer can simulate a successful or failed payment through the local API. No money moves. Start the backend normally with `npm start`. Payment accounts, API keys, card details and public webhook URLs are unnecessary. Simulation is disabled when `NODE_ENV=production`.

### Try checkout

1. Sign in as the buyer who won an auction or used Buy Now. Use the buyer's bearer token for both requests below. Get the pending order ID from `GET /api/v1/orders` and a saved address ID from `GET /api/v1/users/me/addresses`. Add an address with `POST /api/v1/users/me/addresses` if needed.
2. Start checkout with the order and address IDs. Auctra saves a shipping address snapshot for this attempt and returns a `checkoutId`, a payment deadline, and the total in minor currency units. For example, `26500` INR means ₹265.00 including shipping. Repeating the request while the attempt is open returns the same ID.

   ```http
   POST /api/v1/payments/create
   Authorization: Bearer <buyer-token>
   Content-Type: application/json

   {"orderId":"<order-id>","addressId":"<address-id>"}
   ```

3. Paste that checkout ID into the second request. Set `outcome` to `success` or `failure`.

   ```http
   POST /api/v1/payments/simulate
   Authorization: Bearer <buyer-token>
   Content-Type: application/json

   {"orderId":"<order-id>","checkoutId":"<checkout-id>","outcome":"success"}
   ```

A success returns `paymentStatus: "CAPTURED"` and changes the order to `PAID`. A failure returns `FAILED` and leaves the order open. Repeat step 2 for a fresh checkout ID to try again before the deadline. If the response was lost, repeat step 3 with the same ID and outcome to retrieve its recorded status. See attempts at `GET /api/v1/payments/history`.

Checkout creation returns the shipping snapshot for that attempt. The buyer can retrieve an open simulated checkout ID from `GET /api/v1/orders/:id` after a reload. Order lists accept an optional `auctionId` filter, and payment history accepts an optional `orderId` filter. Both filters retain the account’s existing access limits.

### Fulfillment and refunds

- The buyer or seller can download the paid invoice from `GET /api/v1/orders/:id/invoice`.
- The seller sends `carrier` and `trackingNumber` to `POST /api/v1/orders/:id/ship`. The buyer confirms receipt with `POST /api/v1/orders/:id/deliver`. Delivery records a simulated seller settlement.
- An administrator can request a simulated refund before shipment with `POST /api/v1/orders/:id/refund`. The order enters `REFUND_PENDING`. The recovery worker marks it `REFUNDED` and returns the lot to stock.
- Unpaid orders expire after 24 hours by default. Set `PAYMENT_WINDOW_HOURS` to change the window for newly created orders. The worker releases expired stock.
- Orders previously started with an external gateway keep their original history. Use a fresh order to try the simulator.

### Run the tests

With the local MongoDB replica set running, run these commands from `backend`. The Postman runner creates a test buyer, address and winning order so you can try the full flow from your terminal.

```bash
node --test tests/payments.test.js
npm run postman -- 10
```

## Phase 11 — Notifications and dashboards

### Notifications

Run the API with MongoDB and Redis. Auctra saves notifications in MongoDB and uses BullMQ to deliver them. It retries temporary delivery failures with exponential backoff. The development mailbox is `~/.local/share/auctra/mail`. The email files contain the event type and related auction, order, review or dispute ID. Signed-in Socket.IO clients receive `notification:new` in their account room.

Add an auction to the existing watchlist with `POST /api/v1/watchlist/:auctionId` to receive a reminder during the five minutes before its scheduled start. Subscribers receive start and extension alerts. Bidders receive outbid and result alerts. Sellers receive a shipment alert after payment, and order participants receive alerts for expired orders and completed simulated refunds as well as shipping, delivery, reviews and disputes.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/notifications?page=1&limit=20` | List your inbox with total and unread counts |
| `PATCH /api/v1/notifications/:id/read` | Mark one of your notifications read |
| `PATCH /api/v1/notifications/read-all` | Mark your inbox read |
| `GET /api/v1/notifications/preferences` | Get your delivery preferences |
| `PATCH /api/v1/notifications/preferences` | Set `email` and `realtime` using boolean values |
| `GET /api/v1/notifications/failed-jobs` | Inspect up to 50 failed BullMQ jobs as an admin |

Email and realtime are enabled by default. Changing either preference keeps the in-app inbox available.

### Dashboard APIs

- `GET /api/v1/analytics/buyer` gives the signed-in account active bids, wins and losses, spending, pending payments, the watchlist, purchase history with tracking, recent notifications and upcoming public auctions.
- `GET /api/v1/analytics/seller` gives sellers sales by currency, auction and bid counts, peak video viewers, pending shipments, product performance and review ratings. Revenue excludes shipping and refunded orders.
- `GET /api/v1/analytics/admin` gives admins user, auction, payment, report and dispute totals, recent activity and service status. Concurrent connections are counted on the current API process.

All endpoints use bearer authentication. Dashboard lists show up to ten entries. The buyer response includes `paymentsDue` ordered by deadline, and the seller response includes `shipmentsDue` ordered by payment time. These lists are independent of the recent activity lists. Money uses minor currency units. The payment totals describe simulated transactions.

### Reviews, disputes and listing reports

- A buyer can submit one review after delivery using `POST /api/v1/orders/:orderId/reviews` with `rating` from 1 to 5 and a `comment`. Signed-in users can list seller reviews at `GET /api/v1/reviews/sellers/:sellerId`.
- The buyer can open one dispute on a paid order using `POST /api/v1/orders/:orderId/disputes` with a `reason`. The buyer, seller and admins can read it at `GET /api/v1/disputes/:disputeId` or list disputes at `GET /api/v1/disputes`. An admin can send `status` as `RESOLVED` or `DISMISSED` and a `resolution` to `PATCH /api/v1/disputes/:disputeId`. Use the separate refund endpoint when a decision calls for a refund.
- Report another seller’s listing with `POST /api/v1/listing-reports/:productId` and a `reason`. Admins can list the reports at `GET /api/v1/listing-reports`.

Admins can open a report with `GET /api/v1/listing-reports/:reportId` and PATCH the same path with a `status` of `REVIEWED` or `DISMISSED` and a `resolution`. The first decision records its administrator and time. Subsequent decisions return 409. Report and dispute lists accept a `status` filter. Earlier reports with no stored status are treated as open.

### Run the tests

With local MongoDB and Redis running, run these commands from `backend`.

```bash
node --test tests/phase11.test.js
npm run postman -- 11
```

## Phase 12 — Performance and reliability

### Run two API instances locally

Single-process use still works with `npm start`. To share Socket.IO room events across two local API processes, set the following in the same `backend/.env` used by both.

```dotenv
REALTIME_CLUSTER=true
SESSION_SIGNING_KEY=<first 64-character hexadecimal key>
SESSION_REFRESH_KEY=<second 64-character hexadecimal key>
```

Run `openssl rand -hex 32` twice to generate the two independent keys. Both processes must use the same key pair, MongoDB database and trusted Redis instance. Redis channels and command keys are scoped to the MongoDB database. Changing either key invalidates the corresponding credentials issued with the old key. Running without configured keys in single-process mode still generates temporary keys at startup.

From separate terminals in `backend`, run `PORT=4000 npm start` and `PORT=4001 npm start`. A session issued by either process works on both. Socket.IO shares auction and account room broadcasts, chat, and user presence. WebSocket connections can land on either process. HTTP long-polling needs sticky routing if you later add a proxy. WebRTC transport state is local to one process, so connect a broadcaster and their video viewers to the same instance. See [Socket.IO Redis adapter documentation](https://socket.io/docs/v4/redis-adapter/).

### Caching and recovery

- The public category list uses a 15-second Redis cache. Category writes update its generation so other API processes read the new list. Redis failure falls back to MongoDB. Auction prices, orders, sessions and permissions always use authoritative data.
- In cluster mode, Redis shares auth, bid and chat limits across instances. Requests that need those limits return a temporary error if Redis is unavailable. Liveness and MongoDB reads remain available. Auction recovery checks MongoDB every five seconds and uses transactions to prevent duplicate winners or stock changes.
- Bid and result broadcasts use short MongoDB delivery claims so multiple workers can process the pending records safely. Socket.IO Pub/Sub is transient. Reconnect, rejoin and use `auction:sync` to get persisted state after a missed event. Retry a bid with its original request ID after an uncertain response.
- MongoDB uses a bounded connection pool and indexed filters for public auction listings, categories and existing recovery queries.

### Health, metrics and logs

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/health/live` | Checks whether the process answers HTTP |
| `GET /api/v1/health/ready` | Checks MongoDB and reports Redis state. Cluster mode requires both |
| `GET /api/v1/health` | Existing MongoDB health check |
| `GET /metrics` | Prometheus data for the local process, accessible over loopback |

HTTP requests have an `X-Request-Id` for log correlation. Pino records request method, status and duration at `LOG_LEVEL=debug` and keeps errors visible at the default `info` level. Request bodies, session tokens and raw URLs stay out of the request logs. Keep `/metrics` off public proxy routes.

Run Prometheus locally with [the scrape configuration](../monitoring/prometheus.yml). Import [the Grafana dashboard](../monitoring/grafana-dashboard.json) and select that Prometheus data source. The dashboard shows request and bid latency, sockets, auction rooms, media, cache, worker failures, CPU and memory per process where applicable. Test commands, workload sizes and measured results are in [TESTING.md](../TESTING.md).
