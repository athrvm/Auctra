const assert = require("node:assert/strict");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { chromium } = require("../../backend/node_modules/playwright-core");
const argon2 = require("../../backend/node_modules/argon2");
const app = require("../../backend/app");
const Auction = require("../../backend/models/Auction");
const Bid = require("../../backend/models/Bid");
const User = require("../../backend/models/User");
const auctions = require("../../backend/services/auctionService");
const account = require("../../backend/tests/fixtures");
const listing = require("../../backend/tests/auctionFixture");
const { startTestServer, stopTestServer } = require("../../backend/tests/testServer");

const password = "live-room-browser-test-password";
const previousOrigin = process.env.APP_ORIGIN;
let browser, vite, origin, backend, seller, bidder, challenger, auction, initialEnd;

before(async () => {
  backend = await startTestServer({ realtime: true });
  const hash = await argon2.hash(password);
  async function create(name, role) {
    const identity = await account(role);
    const user = await User.findByIdAndUpdate(identity.id, { name, passwordHash: hash }, { returnDocument: "after" });
    return { ...identity, name, role, email: user.email };
  }
  seller = await create("Mira Seller", "seller");
  bidder = await create("Dev Buyer", "buyer");
  challenger = await create("Sam Bidder", "buyer");

  const product = await listing(seller);
  const draft = await auctions.create(seller, {
    productId: product.id, title: "Live rangefinder check", description: "F5 live room verification",
    startingPrice: 100000, minimumIncrement: 5000, durationSeconds: 180,
    antiSniping: { enabled: true, windowSeconds: 300, extensionSeconds: 30 },
  });
  auction = await auctions.change(seller, draft.id, "start");
  initialEnd = auction.endTime.getTime();
  const { preview } = await import("vite");
  vite = await preview({
    root: path.join(__dirname, ".."),
    preview: { host: "127.0.0.1", port: 0, proxy: { "/api": backend, "/socket.io": { target: backend, ws: true } } },
  });
  origin = "http://127.0.0.1:" + vite.httpServer.address().port;
  process.env.APP_ORIGIN = origin;
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome",
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
      "--autoplay-policy=no-user-gesture-required", "--disable-background-timer-throttling"],
  });
});

after(async () => {
  try {
    await browser?.close();
    if (vite) await new Promise(resolve => vite.httpServer.close(resolve));
    await stopTestServer();
  } finally {
    if (previousOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previousOrigin;
  }
});

function button(page, name) {
  return page.getByRole("button", { name, exact: true });
}
function exact(page, text) {
  return page.getByText(text, { exact: true });
}
async function open(context, route) {
  await context.route("https://accounts.google.com/gsi/**", route => route.abort());
  const page = await context.newPage();
  page.on("pageerror", error => console.error(error.message));
  page.setDefaultTimeout(20000);
  await page.goto(origin + route, { waitUntil: "domcontentloaded", timeout: 45000 });
  return page;
}
async function signIn(page, user, title = auction.title) {
  await page.locator('input[name="email"]').fill(user.email);
  await page.locator('input[name="password"]').fill(password);
  await button(page, "Sign in").click();
  await page.getByRole("heading", { name: title, exact: true }).waitFor();
}
async function watchFrames(page) {
  await page.waitForFunction(() => {
    const player = document.querySelector('video[aria-label="Auction live video"]');
    return player?.getVideoPlaybackQuality().totalVideoFrames > 3 &&
      player.srcObject?.getAudioTracks().some(track => track.readyState === "live" && !track.muted);
  }, null, { timeout: 25000 });
}
function serverSocket(user) {
  return [...app.locals.realtime.sockets.sockets.values()].find(socket =>
    socket.data.userId === user.id && socket.rooms.has("auction:" + auction.id));
}

test("seller broadcasts while buyers chat and bid, reconnect, and see the committed result", { timeout: 190000 }, async () => {
  const contexts = await Promise.all([
    browser.newContext({ viewport: { width: 1440, height: 900 } }),
    browser.newContext({ viewport: { width: 390, height: 844 } }),
    browser.newContext({ viewport: { width: 1200, height: 800 } }),
  ]);
  try {
    const route = "/auctions/" + auction.id;
    const host = await open(contexts[0], route);
    await host.getByRole("link", { name: "Sign in to watch live" }).click();
    await signIn(host, seller);
    assert.equal(await button(host, "Place bid").count(), 0);

    const buyer = await open(contexts[1], route);
    await buyer.getByRole("heading", { name: auction.title }).waitFor();
    assert.equal(await buyer.getByRole("textbox", { name: "Message" }).count(), 0);
    await buyer.getByRole("link", { name: "Sign in to watch live" }).click();
    await signIn(buyer, bidder);
    await buyer.getByRole("textbox", { name: "Your bid (₹)" }).waitFor();
    assert.ok(await buyer.locator(".live-room").evaluate(node => node.scrollWidth <= node.clientWidth + 1));

    const other = await open(contexts[2], route);
    await other.getByRole("link", { name: "Sign in to bid" }).click();
    await signIn(other, challenger);
    await exact(host, "3 in room").waitFor();

    await button(host, "Preview camera").click();
    await host.waitForFunction(() => document.querySelector('video[aria-label="Your camera preview"]')?.videoWidth > 0);
    await exact(host, "Private preview").waitFor();
    assert.equal(await buyer.locator("video").count(), 0);
    await button(host, "Go live").click();
    await exact(host, "Broadcasting live").waitFor();
    await Promise.all([watchFrames(buyer), watchFrames(other)]);
    await exact(host, "2 watching").waitFor();
    await button(host, "Mute microphone").click();
    assert.equal(await host.locator("video").evaluate(video => video.srcObject.getAudioTracks()[0].enabled), false);
    await button(host, "Unmute microphone").click();
    await button(host, "Turn camera off").click();
    assert.equal(await host.locator("video").evaluate(video => video.srcObject.getVideoTracks()[0].enabled), false);
    await button(host, "Turn camera on").click();

    const text = "<b>Is there a lens cap?</b>";
    await buyer.getByRole("textbox", { name: "Message" }).fill(text);
    await button(buyer, "Send").click();
    await exact(host, text).waitFor();
    await exact(other, text).waitFor();
    assert.equal(await other.locator(".live-chat-log b").count(), 0);
    await button(host, "Remove message from " + bidder.name).click();
    await exact(other, text).waitFor({ state: "detached" });

    const requestIds = [];
    serverSocket(bidder).use((packet, next) => {
      if (packet[0] === "bid:place") {
        requestIds.push(packet[1].clientRequestId);
        if (requestIds.length === 1) packet[2] = () => {};
      }
      next();
    });
    await buyer.getByRole("textbox", { name: "Your bid (₹)" }).fill("1100.25");
    await button(buyer, "Place bid").click();
    await host.locator(".bid-price strong").getByText("₹1,100.25", { exact: true }).waitFor();
    assert.equal((await Auction.findById(auction.id)).endTime.getTime(), initialEnd + 30000);
    await button(buyer, "Retry same bid").click();
    await exact(buyer, "Bid accepted.").waitFor();
    assert.equal(requestIds.length, 2);
    assert.equal(requestIds[0], requestIds[1]);
    assert.equal(await Bid.countDocuments({ auctionId: auction.id }), 1);

    await other.getByRole("tab", { name: "Max bid", exact: true }).click();
    await other.getByRole("textbox", { name: "Maximum bid (₹)" }).fill("2500");
    await button(other, "Set maximum bid").click();
    await exact(other, "Maximum bid saved.").waitFor();
    await exact(buyer, "You were outbid.").waitFor();
    assert.equal(await buyer.getByText(/₹2,500/).count(), 0);
    await host.getByRole("tab", { name: "Bid history" }).click();
    await exact(host, "Bid 2").waitFor();

    const old = serverSocket(bidder);
    old.conn.close();
    await buyer.waitForFunction(() => document.querySelector(".live-connection") !== null, null, { timeout: 15000 });
    await watchFrames(buyer);
    assert.notEqual(serverSocket(bidder).id, old.id);
    assert.equal(await exact(buyer, text).count(), 0);

    await button(host, "Stop broadcast").click();
    await exact(other, "Waiting for the seller").waitFor();
    assert.equal(await other.locator("video").count(), 0);
    await button(host, "Preview camera").click();
    await button(host, "Go live").click();
    await watchFrames(other);
    await host.locator("video").evaluate(video => { window.f5Tracks = video.srcObject.getTracks(); });

    await Auction.updateOne({ _id: auction.id }, { endTime: new Date(Date.now() - 1000) });
    await auctions.advance(auction.id);
    await other.getByText(/^You won this auction/).waitFor();
    await exact(buyer, "Bidding is closed.").waitFor();
    await host.waitForFunction(() => window.f5Tracks.every(track => track.readyState === "ended"));
    assert.equal((await Auction.findById(auction.id)).winnerId.toString(), challenger.id);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});

test("a scheduled room opens for bids and chat when the auction starts", { timeout: 70000 }, async () => {
  const context = await browser.newContext();
  try {
    const product = await listing(seller);
    const draft = await auctions.create(seller, {
      productId: product.id, title: "Scheduled room check", description: "Watch a scheduled auction open.",
      startingPrice: 100000, minimumIncrement: 5000, durationSeconds: 180,
    });
    await auctions.change(seller, draft.id, "schedule", { startTime: new Date(Date.now() + 120000) });

    const page = await open(context, "/auctions/" + draft.id);
    await page.getByRole("link", { name: "Sign in to watch", exact: true }).click();
    await signIn(page, bidder, draft.title);
    await exact(page, "1 in room").waitFor();
    await exact(page, "Bidding opens when the auction starts.").waitFor();
    await exact(page, "Chat opens when the auction starts.").waitFor();

    await Auction.updateOne({ _id: draft.id }, { startTime: new Date(Date.now() - 1000) });
    await auctions.advance(draft.id);
    await page.getByRole("textbox", { name: "Your bid (₹)" }).waitFor();
    assert.ok(await button(page, "Place bid").isEnabled());
    assert.ok(await page.getByRole("textbox", { name: "Message" }).isEnabled());

    const admin = { ...await account("admin"), role: "admin" };
    await auctions.change(admin, draft.id, "cancel", { reason: "Close the scheduled room test." });
    await exact(page, "Bidding is closed.").waitFor();
    await exact(page, "Chat is closed.").waitFor();
  } finally {
    await context.close();
  }
});

test("seller editor receives bids, extended deadlines and reconnect snapshots without refresh", { timeout: 70000 }, async () => {
  const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  try {
    const product = await listing(seller);
    const draft = await auctions.create(seller, {
      productId: product.id, title: "Seller live update check", description: "Seller editor realtime verification",
      startingPrice: 100000, minimumIncrement: 5000, durationSeconds: 180,
      antiSniping: { enabled: true, windowSeconds: 300, extensionSeconds: 30 },
    });
    const live = await auctions.change(seller, draft.id, "start");
    const editor = await open(contexts[0], "/login");
    await signIn(editor, seller, "Your account");
    await editor.goto(origin + "/account/seller/auctions/" + live.id);
    await exact(editor, "Live updates connected.").waitFor();
    const buyer = await open(contexts[1], "/login");
    await signIn(buyer, bidder, "Your account");
    await buyer.goto(origin + "/auctions/" + live.id);
    await buyer.getByRole("textbox", { name: "Your bid (₹)" }).fill("1100");
    await button(buyer, "Place bid").click();
    const summary = editor.locator(".seller-summary");
    await exact(summary, "₹1,100").waitFor();
    await editor.locator(".bid-list li").filter({ hasText: bidder.name }).filter({ hasText: "₹1,100" }).waitFor();
    await buyer.getByRole("tab", { name: "Bid history", exact: true }).click();
    await buyer.locator(".bid-list li").filter({ hasText: bidder.name }).filter({ hasText: "₹1,100" }).waitFor();
    assert.equal(await summary.locator("div").filter({ has: editor.locator("dt", { hasText: "Total bids" }) }).locator("dd").textContent(), "1");
    const expectedEnd = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" })
      .format(new Date(new Date(live.endTime).getTime() + 30000));
    assert.equal(await summary.locator("div").filter({ has: editor.locator("dt", { hasText: "End" }) }).locator("dd").textContent(), expectedEnd);
    assert.equal((await Auction.findById(live.id)).endTime.getTime(), new Date(live.endTime).getTime() + 30000);
    const socket = [...app.locals.realtime.sockets.sockets.values()].find(value =>
      value.data.userId === seller.id && value.rooms.has("auction:" + live.id));
    assert.ok(socket);
    socket.disconnect(true);
    await exact(editor, "Live updates connected.").waitFor();
    await buyer.getByRole("textbox", { name: "Your bid (₹)" }).fill("1200");
    await button(buyer, "Place bid").click();
    await exact(summary, "₹1,200").waitFor();
    assert.equal(await summary.locator("div").filter({ has: editor.locator("dt", { hasText: "Total bids" }) }).locator("dd").textContent(), "2");
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});
