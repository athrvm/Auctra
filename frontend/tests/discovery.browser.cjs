const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { after, before, test } = require("node:test");
const path = require("node:path");
const { mkdir, readFile } = require("node:fs/promises");
const { chromium } = require("../../backend/node_modules/playwright-core");
const argon2 = require("../../backend/node_modules/argon2");
const { startTestServer, stopTestServer } = require("../../backend/tests/testServer");
const account = require("../../backend/tests/fixtures");
const listing = require("../../backend/tests/auctionFixture");
const mediaStore = require("../../backend/tests/mediaStore");
const auctions = require("../../backend/services/auctionService");
const Category = require("../../backend/models/Category");
const User = require("../../backend/models/User");

const email = "discovery-buyer@example.test";
const password = "test-password-1";
let browser, vite, backend, origin, seller, buyer, upcoming, live, hidden, cameraCategory;
const previousOrigin = process.env.APP_ORIGIN;

async function seed(title, status, { visibility = "public", brand, categoryName = title, photos = [] } = {}) {
  const product = await listing(seller);
  await Category.findByIdAndUpdate(product.category, { name: categoryName });
  if (brand) product.brand = brand;
  if (photos.length) {
    product.images = await Promise.all(photos.map(async photo => {
      const key = randomUUID();
      await mediaStore.upload(await readFile(path.join(__dirname, "../public/lots", photo)), key);
      return { file: key, thumbnail: key };
    }));
  }
  if (brand || photos.length) await product.save();
  const auction = await auctions.create({ id: seller.id, role: "seller" }, {
    productId: product.id,
    title,
    description: "Catalogue verification lot",
    durationSeconds: 900,
    startingPrice: 125000,
    minimumIncrement: 5000,
    reservePrice: 200000,
    visibility,
  });
  const owner = { id: seller.id, role: "seller" };
  if (status === "live") await auctions.change(owner, auction.id, "start", {});
  if (status === "upcoming") {
    await auctions.change(owner, auction.id, "schedule", { startTime: new Date(Date.now() + 3600000) });
  }
  return { id: auction.id, productId: product.id, category: String(product.category) };
}

before(async () => {
  backend = await startTestServer({ realtime: true });
  seller = await account("seller");
  buyer = await account();
  await User.findByIdAndUpdate(buyer.id, {
    email,
    passwordHash: await argon2.hash(password),
  });
  upcoming = await seed("35mm rangefinder camera", "upcoming", {
    brand: "Camera Works", categoryName: "Photography", photos: ["camera.webp", "camera.webp"],
  });
  cameraCategory = upcoming.category;
  live = await seed("Live studio camera", "live", { photos: ["camera.webp"] });
  hidden = await seed("Unlisted camera", "upcoming", { visibility: "unlisted" });
  await seed("Draft camera", "draft");
  await seed("Steel wristwatch", "upcoming", { photos: ["watch.webp"] });

  const { createServer } = await import("vite");
  vite = await createServer({
    root: path.join(__dirname, ".."),
    server: { host: "127.0.0.1", port: 0, proxy: { "/api": backend, "/socket.io": { target: backend, ws: true } } },
  });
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

async function request(url, user) {
  return fetch(backend + "/api/v1" + url, { headers: user ? { Authorization: "Bearer " + user.token } : {} });
}

test("public filters respect visibility and pagination, and watch status needs an account", async () => {
  const search = "/auctions?q=camera&limit=1";
  const first = await (await request(search)).json();
  const second = await (await request(search + "&page=2")).json();
  assert.equal(first.total, 2);
  assert.deepEqual(new Set([...first.auctions, ...second.auctions].map(lot => lot._id)), new Set([live.id, upcoming.id]));
  assert.equal(first.auctions[0].reservePrice, undefined);

  const categorized = await (await request("/auctions/upcoming?category=" + cameraCategory + "&seller=" + seller.id)).json();
  assert.deepEqual(categorized.auctions.map(lot => lot._id), [upcoming.id]);
  const brand = await (await request("/auctions?q=CaMeRa%20WoRkS")).json();
  assert.deepEqual(brand.auctions.map(lot => lot._id), [upcoming.id]);
  const literal = await (await request("/auctions?q=" + encodeURIComponent("*.["))).json();
  assert.equal(literal.total, 0);
  assert.equal((await request("/auctions?q=camera&q=watch")).status, 422);
  assert.equal((await request("/auctions?category=invalid")).status, 422);
  assert.equal((await request("/auctions/me?q=camera", seller)).status, 422);
  assert.equal((await request("/watchlist/" + hidden.id)).status, 401);
  const membership = await (await request("/watchlist/" + upcoming.id, buyer)).json();
  assert.deepEqual(membership, { watched: false });
});

test("browse and refine real lots, open a product and seller, then save and remove a lot", { timeout: 90000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    await page.goto(origin + "/", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.getByRole("link", { name: "Explore auctions", exact: true }).click();
    await page.getByRole("heading", { name: "Explore auctions", exact: true }).waitFor();
    await page.getByRole("heading", { name: "Steel wristwatch" }).waitFor();

    await page.getByRole("textbox", { name: "Search lots" }).fill("camera");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByText("2 lots", { exact: true }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("q"), "camera");
    await page.getByRole("navigation", { name: "Auction timing" }).getByRole("link", { name: "Live now" }).click();
    await page.getByText("1 lot", { exact: true }).waitFor();
    await page.getByRole("heading", { name: "Live studio camera" }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("q"), "camera");
    await page.getByRole("navigation", { name: "Auction timing" }).getByRole("link", { name: "Upcoming" }).click();
    await page.getByRole("heading", { name: "35mm rangefinder camera" }).waitFor();

    await page.getByRole("button", { name: /Category/ }).press("ArrowDown");
    await page.getByRole("option", { name: "Photography", exact: true }).click();
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.waitForURL(url => url.searchParams.get("category") === cameraCategory);
    const snapshotDir = process.env.AUCTRA_BROWSER_SCREENSHOTS;
    if (snapshotDir) {
      await mkdir(snapshotDir, { recursive: true });
      await page.screenshot({ path: path.join(snapshotDir, "catalogue-mobile.png"), fullPage: true });
    }
    await page.reload();
    await page.getByRole("heading", { name: "35mm rangefinder camera" }).waitFor();
    assert.ok(await page.locator(".catalogue-filters").evaluate(node => node.scrollWidth <= node.clientWidth));
    await page.getByRole("textbox", { name: "Search lots" }).fill("no matching lot");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByText("No auctions match these filters.").waitFor();
    await page.getByRole("link", { name: "Clear filters" }).click();
    await page.getByRole("heading", { name: "Steel wristwatch" }).waitFor();

    await page.getByRole("link", { name: /35mm rangefinder camera/ }).click();
    await page.getByRole("button", { name: "View photo 2" }).click();
    assert.equal(await page.getByRole("button", { name: "View photo 2" }).getAttribute("aria-pressed"), "true");
    await page.getByRole("img", { name: "35mm rangefinder camera, photo 2" }).waitFor();
    await page.getByRole("link", { name: "View product details" }).click();
    await page.waitForURL("**/products/" + upcoming.productId);
    await page.getByText("Camera Works", { exact: true }).waitFor();
    await page.getByRole("link", { name: "View seller profile" }).click();
    await page.getByRole("heading", { name: "Test seller" }).waitFor();
    await page.getByRole("heading", { name: "Live studio camera" }).waitFor();
    assert.equal(await page.getByText("Unlisted camera", { exact: true }).count(), 0);

    if (snapshotDir) {
      await page.setViewportSize({ width: 1440, height: 1000 });
      const screenshot = path.join(snapshotDir, "seller-desktop.png");
      await page.screenshot({ path: screenshot, fullPage: true });
    }
    await page.getByRole("link", { name: /35mm rangefinder camera/ }).click();
    await page.getByRole("link", { name: "Sign in to watch" }).click();
    await page.locator('[name="email"]').fill(email);
    await page.locator('[name="password"]').fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL("**/auctions/" + upcoming.id);
    await page.getByRole("button", { name: "Add to watchlist" }).click();
    await page.getByRole("button", { name: "Remove from watchlist" }).waitFor();
    await page.reload();
    await page.getByRole("button", { name: "Remove from watchlist" }).waitFor();
    await page.getByRole("link", { name: "Watchlist", exact: true }).click();
    await page.getByRole("heading", { name: "35mm rangefinder camera" }).waitFor();
    await page.getByRole("button", { name: "Remove 35mm rangefinder camera from watchlist" }).click();
    await page.getByText("Your watchlist is empty.").waitFor();
    await page.getByRole("link", { name: "Auction help" }).click();
    await page.getByRole("heading", { name: "How auctions work" }).waitFor();
  } finally {
    await context.close();
  }
});
