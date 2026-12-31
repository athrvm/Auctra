const assert = require("node:assert/strict");
const { test } = require("node:test");
const path = require("node:path");
const argon2 = require("../../backend/node_modules/argon2");
const { chromium } = require("../../backend/node_modules/playwright-core");
const { startTestServer, stopTestServer } = require("../../backend/tests/testServer");
const User = require("../../backend/models/User");
const Payment = require("../../backend/models/Payment");
const account = require("../../backend/tests/fixtures");
const listing = require("../../backend/tests/auctionFixture");
const auctions = require("../../backend/services/auctionService");

test("buyer checks out with simulated payments and tracks the seller shipment through delivery", { timeout: 150000 }, async t => {
  let browser, vite;
  const previousOrigin = process.env.APP_ORIGIN;
  const previousMode = process.env.NODE_ENV;
  // Vite preview defaults the shared process to production without an explicit mode.
  process.env.NODE_ENV = "test";
  t.after(async () => {
    await browser?.close();
    if (vite) await new Promise(resolve => vite.httpServer.close(resolve));
    await stopTestServer();
    if (previousOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previousOrigin;
    if (previousMode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousMode;
  });
  const backend = await startTestServer({ realtime: true });
  const seller = { ...await account("seller"), role: "seller" };
  const buyer = await account("buyer");
  const outsider = await account("buyer");
  const password = "checkout-local-test-1";
  const passwordHash = await argon2.hash(password);
  for (const user of [seller, buyer]) {
    const profile = await User.findByIdAndUpdate(user.id, { passwordHash }, { returnDocument: "after" });
    user.email = profile.email;
  }
  const product = await listing(seller);
  const draft = await auctions.create(seller, {
    productId: product.id, title: "Checkout camera", description: "Checkout verification",
    startingPrice: 10000, minimumIncrement: 1000, buyNowPrice: 25000, shippingCharges: 1500, durationSeconds: 600,
  });
  await auctions.change(seller, draft.id, "start");
  const { preview } = await import("vite");
  vite = await preview({ root: path.join(__dirname, ".."), preview: {
    host: "127.0.0.1", port: 0, proxy: { "/api": backend, "/socket.io": { target: backend, ws: true } },
  } });
  const origin = "http://127.0.0.1:" + vite.httpServer.address().port;
  process.env.APP_ORIGIN = origin;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome" });

  const click = (page, name) => page.getByRole("button", { name, exact: true }).click();
  const fill = async (page, fields) => {
    for (const [name, value] of Object.entries(fields)) await page.locator(`input[name="${name}"]`).fill(value);
  };
  async function signIn(user, route, viewport) {
    const page = await browser.newPage({ viewport });
    page.on("pageerror", error => console.error(error.message));
    await page.route("https://accounts.google.com/gsi/**", route => route.abort());
    await page.goto(origin + route);
    if (route.startsWith("/auctions/")) await page.getByRole("link", { name: "Sign in to bid", exact: true }).click();
    await fill(page, { email: user.email, password });
    await click(page, "Sign in");
    await page.waitForURL("**" + route);
    return page;
  }

  const page = await signIn(buyer, "/auctions/" + draft.id, { width: 390, height: 844 });
  await click(page, "Buy Now ₹250");
  await click(page, "Confirm Buy Now");
  await page.waitForURL("**/account/orders/*");
  const orderPath = new URL(page.url()).pathname;
  const orderId = orderPath.split("/").at(-1);
  await click(page, "Add delivery address");
  await fill(page, { recipient: "Test Buyer", phone: "+919876543210", street: "10 Test Road",
    city: "Pune", state: "Maharashtra", postalCode: "411001", country: "IN" });
  await click(page, "Save delivery address");
  await click(page, "Continue to payment");
  await page.getByRole("heading", { name: "Confirm shipping address" }).waitFor();
  assert.match(await page.locator('[aria-labelledby="checkout-heading"]').innerText(), /Total\s*₹265/);
  await click(page, "Simulate failed payment");
  await page.getByText("Failed", { exact: true }).waitFor();
  await click(page, "Continue to payment");
  await page.reload();
  await page.getByRole("heading", { name: "Confirm shipping address" }).waitFor();
  let lost = false;
  await page.route("**/api/v1/payments/simulate", async route => {
    if (lost) return route.continue();
    const result = await route.fetch();
    assert.equal(result.ok(), true);
    lost = true;
    await route.abort();
  });
  await click(page, "Simulate successful payment");
  await click(page, "Retry same payment");
  await page.locator(".order-status").filter({ hasText: /^Paid$/ }).waitFor();
  assert.equal(await Payment.countDocuments({ orderId }), 2);
  const denied = await fetch(backend + "/api/v1/orders/" + orderId, {
    headers: { Authorization: "Bearer " + outsider.token },
  });
  assert.equal(denied.status, 404);
  const download = page.waitForEvent("download");
  await click(page, "Download test invoice");
  assert.equal((await download).suggestedFilename(), "auctra-" + orderId + ".txt");

  const sellerPage = await signIn(seller, orderPath);
  await fill(sellerPage, { carrier: "Test Courier", trackingNumber: "LOCAL-12345" });
  await click(sellerPage, "Mark as shipped");
  await sellerPage.locator(".order-status").filter({ hasText: /^Shipped$/ }).waitFor();
  await click(page, "Refresh order");
  await page.getByText("LOCAL-12345", { exact: true }).waitFor();
  await click(page, "Mark as received");
  await click(page, "Confirm I received it");
  await page.locator(".order-status").filter({ hasText: /^Delivered$/ }).waitFor();
  await click(sellerPage, "Refresh order");
  await sellerPage.getByText("Simulated settlement recorded for ₹265.").waitFor();
  await page.goto(origin + "/auctions/" + draft.id);
  await page.getByText("Final price", { exact: true }).waitFor();
  assert.equal(await page.getByRole("link", { name: "Bid details" }).count(), 0);
  await page.getByRole("link", { name: "View your order" }).click();
  await page.waitForURL("**" + orderPath);
});
