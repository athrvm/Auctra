# Auctra frontend

## Run it locally

From the project root:

```bash
cd frontend
npm ci
npm run dev
```

Open [the frontend](http://127.0.0.1:5173/). Start the backend separately with `npm start` from `backend` to see published auctions. Vite forwards frontend requests under `/api` to Express on port 4000. If the API uses a different port, copy `frontend/.env.example` to `frontend/.env`, set `AUCTRA_API_ORIGIN`, and restart the frontend. Keep backend credentials in `backend/.env`.

Run `npm run build` from `frontend` to check the production build.

## What F1 includes

| Route | Purpose |
| --- | --- |
| `/` | Discover published auctions and open a featured lot |
| `/live` and `/upcoming` | Browse public auctions by status |
| `/auctions/:id` | Read-only room with lot details, current price, deadline, and published bid history |
| `/auctions/preview-camera` | Open the sample room to see the layout without API data |

Discover uses labeled sample lots when the API is unavailable or the current view has no auctions. The sample room illustrates the bidding controls. F2 adds the account screens below. Live video, chat and bidding come in F5.

## Where the code lives

- `frontend/src/App.jsx` defines the shared header, footer, and page routes.
- `frontend/src/pages/` contains Discover and the auction room.
- `frontend/src/lib/api.js` wraps requests to Express. `useApi.js` handles loading, cancellation, and errors for the read-only screens.
- `frontend/src/components/` contains the free BoardUI components used for actions and keyboard-friendly tabs.
- `frontend/src/app.css` defines the Auctra theme and responsive layouts.

## Design decisions

Fraunces carries page and lot headings. IBM Plex Sans carries controls, prices, times, and body copy. Prices and countdowns use tabular numerals. White provides the page background, charcoal marks primary actions, and pale gray supports status labels and separators. Live status always includes a text label. The desktop layout uses narrow outer gutters, a photo-first featured auction, four-column auction grids and shared header search. Buyer, seller and admin workspaces use the wider shared layout. On mobile, the room keeps the price and timing visible alongside a shortcut to the bid panel.

Impeccable’s craft guidelines guided the layout and hierarchy. Hallmark’s rendered checks covered Discover and the room preview at desktop and mobile widths. The two screens use local WebP sample photography in `frontend/public/lots/`. The built-in ImageGen prompt was for a four-part auction catalogue contact sheet featuring a silver-and-black rangefinder, a steel wristwatch on canvas, walnut speakers on a sideboard, and handmade ceramics, all with natural light and no branding. The files illustrate fictional lots.

BoardUI source is distributed under its [MIT license](../frontend/BOARDUI-LICENSE).

## F1 verification

The production build passed. Chrome checks covered both fonts, images, navigation, keyboard tabs, mobile layout down to 320 pixels, and the missing-page route. An isolated Express and MongoDB test confirmed that a published lot appears in Discover and opens its own details and bid history. Hallmark’s rendered check reported zero findings for both reference screens. Impeccable’s craft review was applied directly because its engine cache was unavailable in this environment.

## F2 accounts and sign-in

For the frontend to sign in, run the backend with the frontend’s browser origin explicitly allowed. From `backend`:

```bash
APP_ORIGIN=http://127.0.0.1:5173 npm start
```

You can also put that value in `backend/.env`. Open the frontend at `http://127.0.0.1:5173`. If you change the frontend address or port, match the exact address in `APP_ORIGIN`.

| Route | Purpose |
| --- | --- |
| `/register`, `/verify-email`, `/login` | Create a buyer account, verify it, and sign in |
| `/forgot-password`, `/reset-password` | Request a code and set a new password |
| `/account/profile` | Edit the profile and upload or remove a photo |
| `/account/addresses` | Add, edit, delete and select a default delivery address |
| `/account/security` | Change the password or sign out on all devices |

For local accounts, open `~/.local/share/auctra/mail/` and copy the verification or reset token from the newest matching message. Profile photo uploads use the backend’s Cloudinary configuration. Form screens use the existing BoardUI components, Fraunces headings, and IBM Plex Sans controls.

The access token lives in browser memory. On reload, the frontend restores the session through the backend’s HTTP-only refresh cookie and sends the required CSRF header. The backend verifies the session and role. The account routes also check the role before displaying seller or administrator access.

Optional Google sign-in appears when `VITE_GOOGLE_CLIENT_ID` is set in `frontend/.env`. Use the same public web client ID for `GOOGLE_CLIENT_ID` in `backend/.env`, and register the exact frontend origin in your Google OAuth client settings. The backend verifies the Google credential and issues the Auctra session.

### Test the account journeys

With the native local MongoDB replica set running, install the dependencies in both packages and run `npm run test:accounts` from `frontend`. The browser tests use Chrome at `/usr/bin/google-chrome` or `CHROME_PATH`. They start a separate frontend server and an isolated Express test database. Verification and recovery messages use a test mailbox, and the Google check uses a simulated provider response.

F2 verification passed the production build, three Chrome account journeys and 28 backend account regression tests. Hallmark reported zero findings on the five public account screens. Live Google OAuth requires your own configured client ID and authorized origin.

## F3 auction discovery and watchlist

| Route | Purpose |
| --- | --- |
| `/explore`, `/live`, `/upcoming` | Search public lots by keyword and category, then browse the matching pages |
| `/auctions/:id` | See lot photos, pricing, timing, product information and bid history |
| `/products/:id`, `/sellers/:id` | Read public product details and browse a seller’s auctions |
| `/watchlist` | View and remove saved lots after signing in |
| `/help` | Learn how to browse, save and read auction prices |

To try it, start the backend and frontend as above, then open Explore. Use a live or scheduled public auction to check keyword and category search. Search terms, category and page are stored in the URL, so the same filters work when you reload or share the link. Discover shows labeled sample lots when the catalogue is empty or unavailable. Search pages show the actual results or service status.

Open a live or upcoming lot and choose **Add to watchlist**. If you start signed out, **Sign in to watch** takes you back to the lot after sign-in. A saved lot stays in your account after reload and can be removed from its page or the watchlist.

### Test discovery

Start the native local MongoDB replica set and install both packages’ dependencies. From `frontend`, run:

```bash
npm run test:discovery
npm run test:accounts
npm run build
```

Discovery tests use an isolated Express test database, the in-memory media store and Chrome at `/usr/bin/google-chrome` or `CHROME_PATH`. They check public visibility, search and pagination, keyboard access to the category menu, lot photos, product and seller pages, and saving and removing a lot after sign-in.

F3 verification passed the production build, both discovery tests, all three account browser regressions and 29 backend auction, bidding and product tests. Hallmark reported zero findings on the rendered Explore and auction help pages. The visual review covered the BoardUI controls, the Fraunces and IBM Plex Sans hierarchy and the mobile layout.

## F4 seller workspace

Sign in with an approved seller account and open **Account → Seller workspace**.

1. Choose **New listing**. Enter the title and any details you have, then create a draft.
2. Set the listing’s condition, category, shipping, and stock. Save the details. Add up to eight JPEG, PNG or WebP photos, up to 5 MB each. Use the arrow controls to change their order. The first photo is the listing’s cover. Draft photos are accessible to the owning seller.
3. Publish the listing when it has a description, category, condition, shipping details, at least one photo and available stock. Use the status controls to unpublish, archive, restore or delete eligible listings. Listings with reserved stock have read-only details and photos.
4. Open a published listing with available stock and choose **Create auction**. Set the quantity, prices in rupees, duration, visibility, cover and late-bid extension, then save the draft.
5. Schedule the draft for a future time in your browser’s time zone, or confirm **Start now**. Scheduling or starting reserves stock. A seller can cancel a draft or a scheduled auction before it starts. The Auctions tab shows the status and history of each auction.

The seller workspace uses the existing Express and Cloudinary integration. The browser sends photo files to Auctra’s API. Storage credentials stay on the backend. Use `npm start` from `backend` and `npm run dev` from `frontend` as in the earlier setup. For a local role approval, see the seller application and administration steps in [the backend documentation](BACKEND.md).

### Test the seller workspace

With the native MongoDB replica set running and both packages’ dependencies installed, run `npm run test:seller` from `frontend`. The test uses an isolated Express test database, an in-memory media provider and Chrome at `/usr/bin/google-chrome` or `CHROME_PATH`.

F4 verification passed the production build, both seller tests, five account and discovery regressions, and 29 backend product, media, auction, and bidding tests. Hallmark reported zero findings on the rendered listings, listing editor, and auction draft screens.

## F5 live auction room

Open a live lot from **Explore**. Sign in to watch the seller’s broadcast, bid, and join the chat. The video player starts muted. Unmute it with the player controls.

- **Buyers** can place a bid in rupees or set a private maximum in the **Max bid** tab. The server confirms each bid and sets the next minimum. If a bid reply is lost, **Retry same bid** reuses its request ID. The room updates the deadline when late bidding adds time and shows the result when the auction closes.
- **Sellers** open a live auction from **Seller workspace → Auctions → Open live room**. Choose **Preview camera**, allow camera and microphone access, then select **Go live**. You can mute the microphone, turn the camera off, share a screen, or stop broadcasting. Stopping video releases the devices while the auction keeps running.
- **Chat** is available during bidding. The seller can remove messages. Reconnecting restores the latest room state and recent messages. If video needs its own reconnect, use **Retry video** when offered.

Vite sends both `/api` and `/socket.io` to the configured backend. Camera and microphone capture work on the local loopback address or HTTPS. For media across networks and optional Twilio ICE configuration, see [the backend networking guide](BACKEND.md#local-networking).

### Test the live room

Run `npm run test:room` from `frontend` with the native local MongoDB replica set running. The command builds the frontend and launches an isolated Express and Socket.IO server. Chrome uses test camera and microphone devices. The tests verify actual video frames and audio tracks, room chat and moderation, manual and maximum bids, retry deduplication, reconnects, and scheduled and live auction transitions.

F5 verification passed the production build, both live-room browser tests, seven account, discovery, and seller browser regressions, and 20 backend realtime, bidding, and media regressions. Hallmark reported zero findings on the rendered buyer, seller, and preview versions of the room.

## F6 checkout and order tracking

1. Win an auction or confirm **Buy Now** on an eligible live lot. Open **View your order** from the auction or go to **Account → Orders**.
2. Choose or add a delivery address and select **Continue to payment**. Check the saved shipping address and total, including shipping.
3. Choose a successful or failed simulated payment. A failed attempt leaves the order open until its deadline. If the reply is lost, use **Retry same payment** to check or submit the same outcome.
4. After payment, open the order as the seller and record a carrier and tracking number. As the buyer, use **Refresh order** to see the shipment and **Mark as received** after it arrives. Paid orders offer a downloadable test invoice.

This flow uses Auctra’s local payment simulator. It asks for no payment credentials, charges no money, and is disabled when the backend runs with `NODE_ENV=production`.

With local MongoDB running, use `npm run test:checkout` from `frontend`. It builds the frontend and opens Chrome against an isolated API and database. The run checks Buy Now, address entry, failed payment, recovery from a lost reply, participant access, invoice download, shipment and delivery.

F6 verification passed the production build, the checkout browser journey, two live-room browser regressions, eight backend payment tests, and all 19 Phase 10 Postman checks. Hallmark reported zero findings on the rendered order list and checkout at desktop and mobile widths.

## F7 dashboards and notifications

- **Account → Buying** shows payments due, active bids, wins and losses, purchases, watchlist items, and upcoming auctions. Open an order or auction from its row.
- **Account → Sales** shows paid orders to ship, auction performance, simulated sales and monthly revenue, top products, and buyer reviews. It is available to approved sellers, who still have access to the Buying dashboard for their own purchases.
- **Notifications** opens the inbox. Use **Mark as read** on one alert or **Mark all as read** for the inbox. Links lead to the related auction, order, review section or dispute. The header shows the unread count.
- **Delivery preferences** control email and live alerts separately. The inbox keeps stored notifications with either setting off. It refreshes when the tab becomes visible and checks periodically while open.

The backend uses MongoDB to store alerts and Redis to run the notification worker. Simulated payments, sales, and refunds use test amounts. From `frontend`, run `npm run test:dashboard` with local MongoDB and Redis running. This builds the frontend and uses an isolated API, database, and notification queue to check role isolation, dashboard figures, live alerts, read actions, and saved preferences.

F7 verification passed the production build, the dashboard browser journey, ten browser regressions for earlier phases, twelve backend tests, and 39 Phase 10 and 11 Postman checks. Hallmark reported zero findings on the buyer dashboard, seller dashboard, and notification inbox.

## F8 admin dashboard

To apply for seller access, sign in as a verified buyer and open **Account → Seller application**. Fill in your business name, what you sell, and a contact phone number. Return to the same page to check progress or revise a declined application. After approval, reload the page or sign in again to open the seller workspace.

Sign in as an administrator and open **Account → Admin dashboard**. To create a local administrator, use the setup steps in [the backend documentation](BACKEND.md#seller-applications-and-admin-review).

- **Users** searches by name or email and filters by role or account status. Open a user to see their details and decision history, suspend or reactivate a buyer or seller, or end active sessions.
- **Seller approvals** shows pending applications. Read the application, then approve it to grant seller access or reject it with a reason.
- **Categories** lets you add categories for listings. Leave **Parent category** set to **None (top-level category)** for a main category, or select a parent to add a subcategory. Sellers can reload their draft to see the new options.
- **Reports** shows listing reports by status. Open a report to read the reason, inspect the listing or seller, and record a review or dismissal with a reason.
- **Disputes** shows order disputes by status. Inspect the participants and order, then resolve or dismiss the dispute with a reason. An eligible paid order has a separate action to request a simulated refund.

Use `npm run test:admin` from `frontend` with local MongoDB running. It builds the frontend and uses an isolated API and Chrome to verify access restrictions, user and application decisions, reports, disputes, and the simulated refund action.

From `backend`, run `npm run postman -- 11` with local MongoDB and Redis running. The collection checks that administrators can review reports, buyers are denied, and a recorded decision cannot be overwritten.

F8 verification passed the production build, the admin browser journey, five browser regressions, 25 backend tests, and all 24 Phase 11 Postman checks. Hallmark reported zero findings across five desktop and mobile admin views.

## F9 frontend polish and accessibility

- Use **Tab**, then **Enter** on **Skip to content** to bypass the header. Opening another page moves keyboard focus to the main content and updates the browser title. Search and filter changes keep the controls in place.
- Forms announce errors and results. The notifications link includes the visible unread count in its accessible name.
- On a narrow screen, **Bid details** moves focus to the bidding panel. The summary bar is available for live and upcoming auctions. A completed sale shows its final price in the room.

Install both packages’ dependencies and start native MongoDB as a replica set on `127.0.0.1:27017` and Redis on `127.0.0.1:6379`. From `frontend`, run `npm test` for the production build and all browser tests, or `npm run test:a11y` for the accessibility and keyboard checks. The tests start their own API and use an isolated database. Chrome is required at `/usr/bin/google-chrome` unless `CHROME_PATH` is set.

The accessibility tests run axe on public pages and authenticated buyer, seller, and admin views at 320 and 1440 pixels. They also check keyboard focus, filtering, and the mobile bid link. Live broadcasts currently have no built-in captions. For an assistive-technology check, use a screen reader to verify route headings, form errors, and incoming chat in a local auction.

F9 verification passed the production build and all 14 Chrome browser tests. The final accessibility run found zero axe violations across 14 views at both widths. Hallmark reported zero findings across 15 rendered views.

## UI refresh verification

The white and charcoal refresh retains Fraunces, IBM Plex Sans and BoardUI controls. Shared header search opens `/explore?q=...`. Featured auction content comes from the existing API, with labeled local previews when unavailable. Account, seller and admin content uses the expanded page width.

Verification on 31 December 2026 passed the production build, header search navigation, and public homepage Chrome checks at 1440px and 320px. Both widths passed axe WCAG A/AA checks with no horizontal overflow. The database-backed discovery and accessibility suites could not finish their setup because their test MongoDB at `127.0.0.1:27017` was unavailable. Authenticated screens still require those checks after the test database is available.

## Seller live bid updates

The seller auction editor subscribes to the existing authenticated auction room. Committed bids update the current price, bid count and extended end time automatically. Version checks prevent older room snapshots from replacing newer auction state. Reconnection rejoins the room and synchronizes the current snapshot, with the existing periodic status fallback while disconnected. The page shows the live connection status.

Verification passed the production build, both existing seller browser tests, and a new two-account live-room regression covering bid updates, late-bid deadline extension and reconnection without refreshing the seller page. The regression runs with `node --test --test-name-pattern='seller editor receives' tests/live-room.browser.cjs` from `frontend`, using the isolated local test database.

Bid history in both the auction room and seller editor displays the bidder’s name next to each amount. Live events carry the same name as saved history. Automatic maximum bids display the name of the bidder holding the price shown.

Bidder-name verification passed nine backend bidding tests, the two-account browser regression for seller and buyer bid history, and the frontend production build.
