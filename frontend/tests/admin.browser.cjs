const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");
const { chromium } = require("../../backend/node_modules/playwright-core");
const argon2 = require("../../backend/node_modules/argon2");
const { startTestServer, stopTestServer } = require("../../backend/tests/testServer");
const account = require("../../backend/tests/fixtures");
const listing = require("../../backend/tests/auctionFixture");
const { winningOrder } = require("../../backend/tests/paymentFixture");
const User = require("../../backend/models/User");
const ListingReport = require("../../backend/models/ListingReport");
const payments = require("../../backend/services/paymentService");

test("admin reviews applications, manages sessions and users, and resolves reports and disputes", { timeout: 150000 }, async t => {
  let browser, vite;
  const mode = process.env.NODE_ENV;
  const previousOrigin = process.env.APP_ORIGIN;
  process.env.NODE_ENV = "test";
  t.after(async () => {
    await browser?.close();
    if (vite) await new Promise(resolve => vite.httpServer.close(resolve));
    await stopTestServer();
    if (mode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = mode;
    if (previousOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previousOrigin;
  });
  const backend = await startTestServer({ realtime: true });
  const admin = await account("admin");
  const seller = await account("seller");
  const buyer = await account();
  const applicant = await account();
  const rejected = await account();

  function request(user, route, method = "GET", data) {
    return fetch(backend + "/api/v1" + route, { method, headers: {
      Authorization: "Bearer " + user.token,
      ...(data && { "Content-Type": "application/json" }),
    }, body: JSON.stringify(data) });
  }

  const password = "admin-browser-local-test-1";
  const passwordHash = await argon2.hash(password);
  for (const [user, name] of [[admin, "Admin reviewer"], [seller, "Dev Test Seller"], [buyer, "Dev Test Buyer"], [applicant, "Mira Applicant"], [rejected, "Sam Applicant"]]) {
    const profile = await User.findByIdAndUpdate(user.id, { name, passwordHash }, { returnDocument: "after" });
    user.email = profile.email;
  }
  const product = await listing(seller);
  // Reports written before reviews existed have no status field.
  const legacy = await ListingReport.collection.insertOne({
    productId: product._id, reporterId: buyer.id, reason: "Photo does not show the listed item.", createdAt: new Date(),
  });
  const { order, addressId } = await winningOrder(seller, buyer);
  const { checkoutId } = await payments.checkout(buyer.id, { orderId: order.id, addressId });
  await payments.simulate(buyer.id, { orderId: order.id, checkoutId, outcome: "success" });
  const opened = await request(buyer, "/orders/" + order.id + "/disputes", "POST", { reason: "The serial number needs clarification." });
  assert.equal(opened.status, 201);
  const { dispute } = await opened.json();

  const { preview } = await import("vite");
  vite = await preview({ root: path.join(__dirname, ".."), preview: {
    host: "127.0.0.1", port: 0, proxy: { "/api": backend, "/socket.io": { target: backend, ws: true } },
  } });
  const origin = "http://127.0.0.1:" + vite.httpServer.address().port;
  process.env.APP_ORIGIN = origin;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome" });

  async function open(user, route, viewport) {
    const page = await browser.newPage({ viewport });
    page.setDefaultTimeout(18000);
    await page.route("https://accounts.google.com/gsi/**", route => route.abort());
    await page.goto(origin + route);
    await page.locator('input[name="email"]').fill(user.email);
    await page.locator('input[name="password"]').fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL("**" + route);
    return page;
  }

  async function apply(user, businessName) {
    const buyerPage = await open(user, "/account", { width: 390, height: 844 });
    await buyerPage.getByRole("link", { name: "Apply to sell" }).click();
    await buyerPage.getByRole("textbox", { name: "Business name" }).fill(businessName);
    await buyerPage.getByRole("textbox", { name: "What do you sell?" }).fill("We sell restored camera bodies and lenses.");
    await buyerPage.getByRole("textbox", { name: "Contact phone number" }).fill("+919876543210");
    await buyerPage.getByRole("button", { name: "Submit application", exact: true }).click();
    await buyerPage.getByText("Application pending review.").waitFor();
    return buyerPage;
  }

  const approvedBuyer = await apply(applicant, "Mira Camera Studio");
  const declinedBuyer = await apply(rejected, "Sam Trading");

  const outsider = await open(buyer, "/account/admin/reports/" + legacy.insertedId);
  await outsider.getByRole("heading", { name: "Access restricted" }).waitFor();
  assert.equal((await request(buyer, "/admin/users/" + admin.id)).status, 403);
  assert.equal((await request(buyer, "/admin/categories", "POST", { name: "Restricted category" })).status, 403);
  assert.equal((await request(buyer, "/listing-reports/" + legacy.insertedId, "PATCH", {
    status: "DISMISSED", resolution: "Unauthorized attempt",
  })).status, 403);
  assert.equal((await request(buyer, "/disputes/" + dispute._id, "PATCH", {
    status: "RESOLVED", resolution: "Unauthorized attempt",
  })).status, 403);
  await outsider.close();

  const page = await open(admin, "/account/admin", { width: 390, height: 844 });
  const heading = name => page.getByRole("heading", { name, exact: true });
  const click = name => page.getByRole("button", { name, exact: true }).click();
  const fill = (name, value) => page.locator(`:is(input, textarea)[name="${name}"]`).fill(value);
  const text = value => page.getByText(value, { exact: true });
  const link = name => page.getByRole("link", { name, exact: true }).click();
  const tab = name => page.getByRole("navigation", { name: "Admin workspace" }).getByRole("link", { name, exact: true }).click();

  await heading("Admin dashboard").waitFor();
  await page.getByRole("link", { name: /Pending seller applications 2/ }).click();
  await link("Mira Camera Studio");
  await click("Approve seller");
  await click("Confirm approval");
  await text("Application approved").waitFor();
  assert.equal((await User.findById(applicant.id)).role, "seller");
  await approvedBuyer.reload();
  await approvedBuyer.getByRole("heading", { name: "Listings", exact: true }).waitFor();
  await approvedBuyer.close();
  await link("Back to seller approvals");
  await link("Sam Trading");
  await click("Reject application");
  await fill("reason", "Add details about the products.");
  await click("Confirm rejection");
  await text("Application rejected").waitFor();
  await declinedBuyer.reload();
  await declinedBuyer.getByText("Add details about the products.").waitFor();
  await declinedBuyer.getByRole("textbox", { name: "What do you sell?" }).fill("Restored cameras with original lenses and cases.");
  await declinedBuyer.getByRole("button", { name: "Resubmit application" }).click();
  await declinedBuyer.getByText("Application pending review.").waitFor();
  await declinedBuyer.close();

  await tab("Users");
  await fill("q", "Dev Test");
  await page.getByRole("textbox", { name: "Find a user" }).press("Enter");
  await page.waitForURL(url => url.searchParams.get("q") === "Dev Test");
  assert.equal(await page.locator(":focus").getAttribute("name"), "q");
  await click("Clear filters");
  await page.waitForURL("**/users");
  assert.equal(await page.locator(":focus").getAttribute("name"), "q");
  await link("Dev Test Buyer");
  await click("End active sessions");
  await click("Confirm end sessions");
  await text("Active sessions ended.").waitFor();
  assert.equal((await request(buyer, "/auth/me")).status, 401);
  await click("Suspend account");
  await fill("reason", "Review requested by support.");
  await click("Confirm suspension");
  await text("Account suspended").waitFor();
  await click("Reactivate account");
  await fill("reason", "Review complete.");
  await click("Confirm reactivation");
  await text("Account reactivated").waitFor();

  await tab("Reports");
  await link("Photo does not show the listed item.");
  await click("Mark reviewed");
  await fill("resolution", "Asked the seller for an accurate photo.");
  await click("Confirm review");
  await text("Asked the seller for an accurate photo.").waitFor();
  assert.equal((await ListingReport.findById(legacy.insertedId)).reviewedBy.toString(), admin.id);
  const repeat = await request(admin, "/listing-reports/" + legacy.insertedId, "PATCH", {
    status: "DISMISSED", resolution: "The existing decision should stay recorded.",
  });
  assert.equal(repeat.status, 409);
  assert.ok(await page.locator(".admin-workspace").evaluate(element => element.scrollWidth <= element.clientWidth + 1));

  await tab("Disputes");
  await link("The serial number needs clarification.");
  await click("Resolve dispute");
  await fill("resolution", "Verified the order and offered a refund.");
  await click("Confirm resolution");
  await text("Verified the order and offered a refund.").waitFor();
  await click("Request simulated refund");
  await click("Confirm simulated refund");
  await text("Simulated refund requested.").waitFor();
  await text(/^Refund pending/).waitFor();

  await tab("Categories");
  await fill("name", "Photography");
  await click("Add category");
  await text("Category added.").waitFor();
  await page.locator(".admin-rows").getByText("Photography", { exact: true }).waitFor();
  await fill("name", "Cameras");
  await page.getByRole("button", { name: /Parent category/ }).press("ArrowDown");
  await page.getByRole("option", { name: "Photography", exact: true }).click();
  await click("Add category");
  await page.locator(".admin-rows").getByText("Cameras", { exact: true }).waitFor();

  const sellerPage = await open(seller, "/account/seller/listings/new", { width: 390, height: 844 });
  await sellerPage.getByRole("button", { name: /Choose category/ }).click();
  await sellerPage.getByRole("option", { name: "Photography", exact: true }).click();
  await sellerPage.getByRole("listbox").waitFor({ state: "detached" });
  await sellerPage.getByRole("button", { name: /No subcategory/ }).click();
  await sellerPage.getByRole("option", { name: "Cameras", exact: true }).click();
  await sellerPage.close();
});
