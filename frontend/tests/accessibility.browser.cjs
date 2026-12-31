const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before, after } = require("node:test");
const { source: axe } = require("axe-core");
const { chromium } = require("../../backend/node_modules/playwright-core");
const argon2 = require("../../backend/node_modules/argon2");
const { startTestServer, stopTestServer } = require("../../backend/tests/testServer");
const createAccount = require("../../backend/tests/fixtures");
const createListing = require("../../backend/tests/auctionFixture");
const { winningOrder } = require("../../backend/tests/paymentFixture");
const User = require("../../backend/models/User");
const auctions = require("../../backend/services/auctionService");

const password = "local-accessibility-test-1";
const previousOrigin = process.env.APP_ORIGIN;
let browser, vite, origin, screens;

before(async () => {
  const backend = await startTestServer({ realtime: true });
  const hash = await argon2.hash(password);
  async function account(role) {
    const identity = await createAccount(role);
    const user = await User.findByIdAndUpdate(identity.id, { passwordHash: hash }, { returnDocument: "after" });
    return { ...identity, role, email: user.email };
  }

  const [buyer, seller, admin] = await Promise.all(["buyer", "seller", "admin"].map(account));
  const product = await createListing(seller);
  const draft = await auctions.create(seller, {
    productId: product.id, title: "Studio keyboard", description: "A keyboard with a walnut case.",
    startingPrice: 100000, minimumIncrement: 5000, durationSeconds: 600,
  });
  const live = await auctions.change(seller, draft.id, "start");
  const { order } = await winningOrder(seller, buyer);
  screens = [
    { pages: [
      ["/", "Find your next lot."], ["/explore", "Explore auctions"], ["/login", "Sign in"],
      ["/register", "Create an account"], ["/products/" + product.id, "Keyboard"],
      ["/page-does-not-exist", "Page unavailable"],
    ] },
    { user: buyer, pages: [
      ["/account/buying", "Buying dashboard"], ["/account/notifications", "Notifications"],
      ["/account/seller-application", "Seller application"],
      ["/account/orders/" + order.id, "Payment fixture"], ["/auctions/" + live.id, live.title],
    ] },
    { user: seller, pages: [
      ["/account/seller", "Listings"], ["/account/sales", "Sales dashboard"],
    ] },
    { user: admin, pages: [
      ["/account/admin", "Admin dashboard"], ["/account/admin/users", "Users"],
      ["/account/admin/categories", "Categories"],
    ] },
  ];
  const { preview } = await import("vite");
  vite = await preview({ root: path.join(__dirname, ".."), preview: {
    host: "127.0.0.1", port: 0, proxy: { "/api": backend, "/socket.io": { target: backend, ws: true } },
  } });
  origin = "http://127.0.0.1:" + vite.httpServer.address().port;
  process.env.APP_ORIGIN = origin;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome" });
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

async function open(page, route, title) {
  await page.goto(origin + route, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", route === "/" ? { level: 1 } : { name: title, level: 1, exact: true }).waitFor();
}

async function signIn(page, user) {
  await open(page, "/login", "Sign in");
  await page.getByLabel("Email address").fill(user.email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("heading", { name: "Your account", exact: true }).waitFor();
}

test("public, buyer, seller, and admin screens pass axe and fit desktop and narrow layouts", { timeout: 180000 }, async () => {
  const findings = [];
  for (const { user, pages } of screens) {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    page.setDefaultTimeout(12000);
    await page.route("https://accounts.google.com/gsi/**", route => route.abort());
    try {
      if (user) await signIn(page, user);
      for (const [route, title] of pages) {
        await open(page, route, title);
        await page.addScriptTag({ content: axe });
        for (const width of [1440, 320]) {
          await page.setViewportSize({ width, height: 900 });
          const problems = await page.evaluate(async () => {
            await document.fonts.ready;
            const result = await window.axe.run({ runOnly: {
              type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
            } });
            return result.violations.map(({ id, nodes }) => id + " " +
              nodes.map(node => node.target.join(" ")).join(", "));
          });
          if (problems.length) findings.push(title + " at " + width + "px — " + problems.join("; "));
          const overflow = await page.locator("#root").evaluate(root => root.scrollWidth > root.clientWidth + 1);
          if (overflow) findings.push(title + " overflows at " + width + "px");
        }
      }
    } finally {
      await page.close();
    }
  }
  assert.deepEqual(findings, []);
});

test("keyboard users can skip the header, navigate, filter results, and reach mobile bids", { timeout: 60000 }, async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(12000);
  async function focus(selector) {
    await page.waitForFunction(value => document.activeElement.matches(value), selector);
  }

  try {
    await open(page, "/", "Find your next lot.");
    await page.keyboard.press("Tab");
    await focus(".skip-link");
    await page.keyboard.press("Enter");
    await focus("main");
    await page.keyboard.press("Tab");
    await focus(".featured-lot");
    await page.getByRole("link", { name: "Explore", exact: true }).click();

    await focus("main");
    await page.waitForFunction(() => document.title === "Explore auctions | Auctra");
    const search = page.getByRole("textbox", { name: "Search lots" });
    await search.fill("No matching studio lot");
    await search.press("Enter");
    await page.getByText("No auctions match these filters.").waitFor();
    await focus('input[name="q"]');
    await page.goBack();
    await page.waitForFunction(() => document.querySelector('input[name="q"]').value === "");

    const buyer = screens.find(group => group.user?.role === "buyer");
    await signIn(page, buyer.user);
    const [route, title] = buyer.pages.find(([url]) => url.startsWith("/auctions/"));
    await open(page, route, title);
    await page.getByRole("link", { name: "Bid details" }).press("Enter");
    await focus("#bid-panel");
    assert.ok(await page.locator("#bid-panel").evaluate(panel =>
      panel.getBoundingClientRect().top < document.querySelector(".mobile-bid-bar").getBoundingClientRect().top));
  } finally {
    await page.close();
  }
});
