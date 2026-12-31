const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { test } = require("node:test");
const { chromium } = require("../../backend/node_modules/playwright-core");
const argon2 = require("../../backend/node_modules/argon2");
const app = require("../../backend/app");
const User = require("../../backend/models/User");
const Auction = require("../../backend/models/Auction");
const account = require("../../backend/tests/fixtures");
const listing = require("../../backend/tests/auctionFixture");
const { winningOrder } = require("../../backend/tests/paymentFixture");
const { startTestServer, stopTestServer } = require("../../backend/tests/testServer");
const auctionService = require("../../backend/services/auctionService");
const payments = require("../../backend/services/paymentService");
const { notify } = require("../../backend/services/notifications");
const { start } = require("../../backend/workers/notificationWorker");

test("buyer and seller dashboards show their own actions and the inbox stays in sync", { timeout: 125000 }, async t => {
  let worker, browser, vite;
  const mode = process.env.NODE_ENV;
  const previousOrigin = process.env.APP_ORIGIN;
  process.env.NODE_ENV = "test";
  t.after(async () => {
    await worker?.close();
    await browser?.close();
    if (vite) await new Promise(resolve => vite.httpServer.close(resolve));
    await stopTestServer();
    if (mode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = mode;
    if (previousOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previousOrigin;
  });
  const backend = await startTestServer({ realtime: true });
  const buyer = await account();
  const other = await account();
  const seller = { ...await account("seller"), role: "seller" };
  const password = "dashboard-local-test-1";
  const passwordHash = await argon2.hash(password);
  for (const user of [buyer, seller]) {
    const profile = await User.findByIdAndUpdate(user.id, { passwordHash }, { returnDocument: "after" });
    user.email = profile.email;
  }
  const awaiting = await winningOrder(seller, buyer);
  await Auction.updateOne({ _id: awaiting.order.auctionId }, { title: "Rangefinder kit" });
  const paid = await winningOrder(seller, other);
  await Auction.updateOne({ _id: paid.order.auctionId }, { title: "Walnut speakers" });
  const { checkoutId } = await payments.checkout(other.id, { orderId: paid.order.id, addressId: paid.addressId });
  await payments.simulate(other.id, { orderId: paid.order.id, checkoutId, outcome: "success" });
  const product = await listing(seller);
  const upcoming = await auctionService.create(seller, {
    productId: product.id, title: "Upcoming studio lot", description: "Dashboard fixture",
    startingPrice: 120000, minimumIncrement: 5000, durationSeconds: 600,
  });
  await auctionService.change(seller, upcoming.id, "schedule", { startTime: new Date(Date.now() + 3600000) });
  const { preview } = await import("vite");
  vite = await preview({ root: path.join(__dirname, ".."), preview: {
    host: "127.0.0.1", port: 0, proxy: { "/api": backend, "/socket.io": { target: backend, ws: true } },
  } });
  const origin = "http://127.0.0.1:" + vite.httpServer.address().port;
  process.env.APP_ORIGIN = origin;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome" });

  async function signIn(user, route, viewport) {
    const page = await browser.newPage({ viewport });
    page.setDefaultTimeout(15000);
    await page.route("https://accounts.google.com/gsi/**", route => route.abort());
    await page.goto(origin + route);
    await page.locator('input[name="email"]').fill(user.email);
    await page.locator('input[name="password"]').fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL("**" + route);
    return page;
  }

  const shopper = await signIn(buyer, "/account/buying", { width: 390, height: 844 });
  await shopper.getByRole("heading", { name: "Buying dashboard" }).waitFor();
  await shopper.getByRole("link", { name: "Rangefinder kit" }).first().waitFor();
  assert.equal(await shopper.getByText("Walnut speakers", { exact: true }).count(), 0);
  await shopper.getByRole("link", { name: "Upcoming studio lot" }).waitFor();

  const merchant = await signIn(seller, "/account/sales", { width: 1440, height: 900 });
  await merchant.getByRole("link", { name: "Walnut speakers" }).waitFor();
  await merchant.getByRole("table", { name: "Monthly revenue over the past year" }).waitFor();
  assert.equal(await merchant.getByRole("link", { name: "Rangefinder kit" }).count(), 0);
  await merchant.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: /^Notifications/ }).click();
  const shipmentAlert = merchant.getByRole("link", { name: "A paid order is ready to ship" });
  await shipmentAlert.waitFor();
  assert.equal(await shipmentAlert.getAttribute("href"), "/account/orders/" + paid.order.id);
  const denied = await fetch(backend + "/api/v1/analytics/seller", { headers: { Authorization: "Bearer " + buyer.token } });
  assert.equal(denied.status, 403);
  assert.ok(await shopper.locator(".dashboard").evaluate(element => element.scrollWidth <= element.clientWidth + 1));

  const bell = shopper.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: /^Notifications/ });
  await bell.click();
  await shopper.getByRole("heading", { name: "Notifications", exact: true }).waitFor();
  await shopper.getByRole("button", { name: "Mark all as read" }).click();
  await shopper.getByText("No unread notifications", { exact: true }).waitFor();
  await shopper.getByRole("link", { name: "Notifications", exact: true }).waitFor();

  worker = start("redis://127.0.0.1:6379", async () => {},
    (id, item) => app.locals.realtime.to("user:" + id).emit("notification:new", item), "f7-browser-" + randomUUID());
  await notify([buyer.id], "OUTBID", upcoming.id, randomUUID());
  const message = shopper.locator(".notice-list li").filter({ hasText: "You were outbid" });
  await message.getByText("Unread", { exact: true }).waitFor({ timeout: 12000 });
  await shopper.getByRole("link", { name: "Notifications 1 unread" }).waitFor();
  assert.equal(await message.getByRole("link", { name: "You were outbid" }).getAttribute("href"), "/auctions/" + upcoming.id);
  await message.getByRole("button", { name: "Mark as read", exact: true }).click();
  await shopper.getByText("No unread notifications", { exact: true }).waitFor();

  const email = shopper.getByRole("button", { name: /Email delivery/ });
  await email.press("ArrowDown");
  await shopper.getByRole("listbox", { name: "Email delivery" }).getByRole("option", { name: "Off", exact: true }).click();
  await shopper.getByRole("button", { name: /Live alerts/ }).press("ArrowDown");
  await shopper.getByRole("listbox", { name: "Live alerts" }).getByRole("option", { name: "Off", exact: true }).click();
  await shopper.getByRole("button", { name: "Save preferences" }).click();
  await shopper.getByText("Delivery preferences saved.").waitFor();
  await shopper.reload();
  await shopper.getByRole("button", { name: /Email delivery.*Off|Off.*Email delivery/ }).waitFor();
  await shopper.getByRole("button", { name: /Live alerts.*Off|Off.*Live alerts/ }).waitFor();
  await shopper.goto(origin + "/account/sales");
  await shopper.getByRole("heading", { name: "Access restricted" }).waitFor();
});
