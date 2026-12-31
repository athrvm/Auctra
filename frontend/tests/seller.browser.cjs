const assert = require("node:assert/strict");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { chromium } = require("../../backend/node_modules/playwright-core");
const argon2 = require("../../backend/node_modules/argon2");
const Category = require("../../backend/models/Category");
const Product = require("../../backend/models/Product");
const User = require("../../backend/models/User");
const account = require("../../backend/tests/fixtures");
const { startTestServer, stopTestServer } = require("../../backend/tests/testServer");

const root = path.join(__dirname, "..");
const sellerHome = "/account/seller";
const password = "seller-browser-test-1";
const emails = { seller: "workspace-seller@example.test", buyer: "workspace-buyer@example.test" };
const previousOrigin = process.env.APP_ORIGIN;
let browser, vite, origin, backend, seller, buyer, outsider;

before(async () => {
  backend = await startTestServer({ realtime: true });
  seller = await account("seller");
  buyer = await account();
  const other = await account("seller");
  const passwordHash = await argon2.hash(password);
  await Promise.all([
    User.findByIdAndUpdate(seller.id, { email: emails.seller, passwordHash }),
    User.findByIdAndUpdate(buyer.id, { email: emails.buyer, passwordHash }),
  ]);
  const category = await Category.create({ name: "Photography" });
  await Category.create({ name: "Film cameras", parent: category.id });
  outsider = await Product.create({ title: "Another seller’s draft", seller: other.id });
  const { createServer } = await import("vite");
  vite = await createServer({ root, server: { host: "127.0.0.1", port: 0, proxy: { "/api": backend, "/socket.io": { target: backend, ws: true } } } });
  await vite.listen();
  origin = "http://127.0.0.1:" + vite.httpServer.address().port;
  process.env.APP_ORIGIN = origin;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome" });
});

after(async () => {
  try {
    await browser?.close();
    await vite?.close();
    await stopTestServer();
  } finally {
    if (previousOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previousOrigin;
  }
});

function button(page, name) {
  return page.getByRole("button", { name, exact: true });
}

function link(page, name) {
  return page.getByRole("link", { name, exact: true });
}

function heading(page, name) {
  return page.getByRole("heading", { name, exact: true });
}

function fill(page, name, value) {
  return page.locator(`:is(input, textarea)[name="${name}"]`).fill(value);
}

async function open(page, route) {
  await page.goto(origin + route, { waitUntil: "domcontentloaded", timeout: 45000 });
}

async function signIn(page, role) {
  await heading(page, "Sign in").waitFor();
  await fill(page, "email", emails[role]);
  await fill(page, "password", password);
  await button(page, "Sign in").click();
}

async function select(page, label, option) {
  const trigger = page.getByRole("button", { name: new RegExp(label) });
  await page.locator('[role="listbox"]').waitFor({ state: "detached" });
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function upload(page, label, names) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button(page, label).click()]);
  await chooser.setFiles(names.map(name => path.join(root, "public/lots", name)));
}

function request(route, user, method = "GET", data) {
  const headers = {};
  if (user) headers.Authorization = "Bearer " + user.token;
  if (data) headers["Content-Type"] = "application/json";
  return fetch(backend + "/api/v1" + route, { method, headers, body: JSON.stringify(data) });
}

async function savedListing(id) {
  return (await (await request("/products/" + id, seller)).json()).product;
}

async function goToAuctionDraft(page, title) {
  await link(page, "Create auction").click();
  await heading(page, "New auction").waitFor();
  await fill(page, "title", title);
  await fill(page, "startingPrice", "1250.75");
  await fill(page, "minimumIncrement", "5.25");
  await fill(page, "reservePrice", "1300.00");
  await fill(page, "buyNowPrice", "1800.50");
  await fill(page, "shippingCharges", "0.50");
  await button(page, "Create auction draft").click();
  await heading(page, title).waitFor();
  assert.match(new URL(page.url()).pathname, /\/auctions\/[a-f0-9]{24}$/);
  return new URL(page.url()).pathname.split("/").at(-1);
}

test("buyer access and private listing ownership are enforced across the workspace", { timeout: 100000 }, async () => {
  const context = await browser.newContext();
  try {
    await context.route("https://accounts.google.com/gsi/**", route => route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    await open(page, sellerHome + "/listings/new");
    await signIn(page, "buyer");
    await heading(page, "Access restricted").waitFor();
    assert.equal(await link(page, "Seller workspace").count(), 0);
    assert.equal((await request("/products/me", buyer)).status, 403);
    assert.equal((await request("/auctions/me", buyer)).status, 403);
    assert.equal((await request("/products/" + outsider.id, seller)).status, 404);
  } finally {
    await context.close();
  }
});

test("seller creates a listing, manages private photos, and schedules, cancels and starts auctions", { timeout: 160000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Asia/Kolkata" });
  try {
    await context.route("https://accounts.google.com/gsi/**", route => route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    await open(page, sellerHome);
    await signIn(page, "seller");
    await heading(page, "Listings").waitFor();
    const search = page.getByRole("textbox", { name: "Find a listing" });
    await search.fill("No matching lens");
    await search.press("Enter");
    await page.getByText("No listings match your search.").waitFor();
    assert.equal(await page.locator(":focus").getAttribute("name"), "search");
    await page.getByRole("link", { name: "Clear search" }).click();
    await link(page, "New listing").click();
    await heading(page, "New listing").waitFor();
    await fill(page, "title", "Rangefinder kit");
    await fill(page, "description", "A serviced camera and spare lens.");
    await fill(page, "brand", "Camera Works");
    await fill(page, "quantity", "3");
    await fill(page, "shipping", "Tracked courier delivery");
    await select(page, "Condition", "Good");
    await select(page, "Category", "Photography");
    await select(page, "Subcategory", "Film cameras");
    await button(page, "Add specification").click();
    await fill(page, "specName", "Film");
    await fill(page, "specValue", "35 mm");
    await button(page, "Create draft").click();
    await heading(page, "Rangefinder kit").waitFor();
    const listingRoute = new URL(page.url()).pathname;
    const productId = listingRoute.split("/").at(-1);
    assert.match(productId, /^[a-f0-9]{24}$/);
    const original = await savedListing(productId);
    assert.equal(original.status, "draft");
    assert.equal(original.quantity, 3);
    assert.deepEqual(original.specifications, [{ name: "Film", value: "35 mm" }]);
    assert.equal(original.condition, "good");
    assert.ok(original.category && original.subcategory);
    assert.ok(await button(page, "Publish listing").isDisabled());

    await upload(page, "Upload photos", ["camera.webp", "watch.webp"]);
    await page.getByText("Photos uploaded.", { exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector('.seller-photos img')?.naturalWidth > 0);
    const uploaded = await savedListing(productId);
    assert.equal(uploaded.images.length, 2);
    assert.equal((await fetch(backend + uploaded.images[0].thumbnail)).status, 404);
    await button(page, "Move photo 2 earlier").click();
    await page.getByText("Photo order saved.", { exact: true }).waitFor();
    assert.equal((await savedListing(productId)).cover.id, uploaded.images[1].id);
    await upload(page, "Replace photo 2", ["speakers.webp"]);
    await page.getByText("Photo replaced.", { exact: true }).waitFor();
    assert.notEqual((await savedListing(productId)).images[1].id, uploaded.images[0].id);
    await button(page, "Remove photo 2").click();
    await button(page, "Confirm remove photo").click();
    await page.getByText("Photo removed.", { exact: true }).waitFor();
    assert.equal((await savedListing(productId)).images.length, 1);
    assert.ok(await page.locator(".seller-workspace").evaluate(el => el.scrollWidth <= el.clientWidth + 1));

    await button(page, "Publish listing").click();
    await link(page, "View public listing").waitFor();
    assert.ok(await button(page, "Remove photo 1").isDisabled());
    await fill(page, "brand", "");
    await button(page, "Save listing").click();
    await page.getByText("Listing details saved.", { exact: true }).waitFor();
    assert.equal((await savedListing(productId)).brand, null);
    assert.equal((await request("/products/" + productId, seller, "PATCH", { category: null })).status, 409);
    await button(page, "Archive listing").click();
    await button(page, "Confirm archive").click();
    await page.locator(".seller-heading").getByText("Archived", { exact: true }).waitFor();
    await button(page, "Restore to drafts").click();
    await page.locator(".seller-heading").getByText("Draft", { exact: true }).waitFor();
    await button(page, "Publish listing").click();

    const scheduledId = await goToAuctionDraft(page, "Weekend rangefinder auction");
    const terms = await (await request("/auctions/" + scheduledId, seller)).json();
    assert.equal(terms.auction.startingPrice, 125075);
    assert.equal(terms.auction.minimumIncrement, 525);
    assert.equal(terms.auction.buyNowPrice, 180050);
    assert.equal(terms.auction.shippingCharges, 50);
    assert.equal((await request("/auctions/" + scheduledId, buyer)).status, 404);
    await fill(page, "quantity", "2");
    await button(page, "Save auction settings").click();
    await page.getByText("Auction settings saved.", { exact: true }).waitFor();
    const schedule = await page.evaluate(() => {
      const time = new Date(Date.now() + 3600000);
      time.setSeconds(0, 0);
      const date = new Date(time.getTime() - time.getTimezoneOffset() * 60000);
      return { local: date.toISOString().slice(0, 16), utc: time.toISOString() };
    });
    await fill(page, "startTime", schedule.local);
    await button(page, "Schedule auction").click();
    await page.locator(".seller-heading").getByText("Scheduled", { exact: true }).waitFor();
    const scheduled = await (await request("/auctions/" + scheduledId, seller)).json();
    assert.equal(scheduled.auction.startTime, schedule.utc);
    assert.equal((await savedListing(productId)).reserved, 2);
    await button(page, "Cancel auction").click();
    await fill(page, "reason", "Seller moved the date");
    await button(page, "Confirm cancellation").click();
    await page.locator(".seller-heading").getByText("Cancelled", { exact: true }).waitFor();
    await page.getByText("Seller moved the date", { exact: true }).waitFor();
    assert.equal((await savedListing(productId)).reserved, 0);

    await open(page, listingRoute);
    await link(page, "Create auction").waitFor();
    const liveId = await goToAuctionDraft(page, "Live rangefinder auction");
    await button(page, "Start now").click();
    await button(page, "Confirm start now").click();
    await page.locator(".seller-heading").getByText("Live", { exact: true }).waitFor();
    assert.equal(await button(page, "Cancel auction").count(), 0);
    assert.equal((await request("/auctions/" + liveId + "/cancel", seller, "POST")).status, 403);
    await link(page, "Back to auctions").click();
    await heading(page, "Auctions").waitFor();
    await page.getByRole("link", { name: /Live rangefinder auction/ }).waitFor();
    await page.getByRole("link", { name: /Weekend rangefinder auction/ }).waitFor();

    const temporary = await (await request("/products", seller, "POST", { title: "Draft to delete" })).json();
    await open(page, sellerHome + "/listings/" + temporary.product.id);
    await button(page, "Delete draft").click();
    await button(page, "Confirm delete").click();
    await heading(page, "Listings").waitFor();
    assert.equal((await request("/products/" + temporary.product.id, seller)).status, 404);

    await open(page, sellerHome + "/listings/" + outsider.id);
    await page.getByText("Listing unavailable.", { exact: true }).waitFor();
  } finally {
    await context.close();
  }
});
