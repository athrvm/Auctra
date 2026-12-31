const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { test, before, after } = require("node:test");
const path = require("node:path");
const { chromium } = require("../../backend/node_modules/playwright-core");
const { readMail, startTestServer, stopTestServer } = require("../../backend/tests/testServer");
const User = require("../../backend/models/User");
const app = require("../../backend/app");

let browser;
let vite;
let origin;
const previousOrigin = process.env.APP_ORIGIN;

before(async () => {
  process.env.VITE_GOOGLE_CLIENT_ID = "auctra-browser-test.apps.googleusercontent.com";
  const backend = await startTestServer({ realtime: true });
  app.locals.verifyGoogleToken = async credential => {
    assert.equal(credential, "test-google-credential");
    return { sub: "f2-google", name: "Google reader", email: "google-reader@example.test", email_verified: true };
  };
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

function fill(page, field, value) {
  return page.locator(`[name="${field}"]`).fill(value);
}

function click(page, name) {
  return page.getByRole("button", { name, exact: true }).click();
}

async function open(page, route) {
  await page.goto(origin + route, { waitUntil: "domcontentloaded", timeout: 30000 });
}

async function blockGoogle(page) {
  await page.route("https://accounts.google.com/gsi/client", route => route.abort());
}

async function login(page, email, password) {
  await open(page, "/login");
  await fill(page, "email", email);
  await fill(page, "password", password);
  await click(page, "Sign in");
  await page.getByRole("heading", { name: "Your account", exact: true }).waitFor();
}

test("buyer signs up, verifies, manages an account, changes and resets their password", { timeout: 120000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await blockGoogle(page);
    const email = `buyer-${randomUUID()}@example.test`;
    const password = "test-password-1";
    await open(page, "/account/profile");
    await page.getByRole("heading", { name: "Sign in", exact: true }).waitFor();
    await page.getByRole("link", { name: "Create an account", exact: true }).click();
    await fill(page, "name", "Mira Bose");
    await fill(page, "email", email);
    await fill(page, "password", password);
    await click(page, "Create account");
    await page.getByRole("heading", { name: "Verify your email" }).waitFor();

    const original = readMail(email, "verify-email");
    assert.match(original, /^[a-f0-9]{64}$/);
    await page.getByText("Request a new code", { exact: true }).click();
    await click(page, "Send code");
    await page.getByText("If verification is needed, check your inbox.").waitFor();
    const verification = readMail(email, "verify-email");
    assert.notEqual(verification, original);
    await fill(page, "token", original);
    await click(page, "Verify email");
    await page.getByRole("alert").filter({ hasText: "Invalid or expired verification token." }).waitFor();
    await fill(page, "token", verification);
    await click(page, "Verify email");
    await page.getByText("Email verified. You can sign in now.").waitFor();

    await fill(page, "email", email);
    await fill(page, "password", password);
    await click(page, "Sign in");
    await page.getByRole("heading", { name: "Your account", exact: true }).waitFor();
    const refresh = (await context.cookies()).find(cookie => cookie.name === "auctraRefresh");
    assert.equal(refresh?.httpOnly, true);
    assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);

    const second = await context.newPage();
    await blockGoogle(second);
    await Promise.all([page.reload(), open(second, "/account")]);
    await Promise.all([page, second].map(tab => tab.getByRole("heading", { name: "Your account", exact: true }).waitFor()));
    assert.notEqual((await context.cookies()).find(cookie => cookie.name === "auctraRefresh").value, refresh.value);
    await second.close();

    await page.getByRole("link", { name: "Profile", exact: true }).click();
    await fill(page, "name", "Mira Kapoor");
    await fill(page, "bio", "Collector of rangefinders.");
    await click(page, "Save profile");
    await page.getByText("Profile saved.").waitFor();
    await page.getByLabel("Upload profile photo").setInputFiles(
      path.join(__dirname, "../public/lots/camera.webp"),
    );
    await page.getByText("Profile photo updated.").waitFor();
    await page.getByRole("img", { name: "Your profile photo" }).waitFor();
    await click(page, "Remove photo");
    await page.getByText("Profile photo removed.").waitFor();

    await page.getByRole("link", { name: "Addresses", exact: true }).click();
    await page.getByText("No delivery addresses saved.").waitFor();
    async function add(recipient) {
      await click(page, "Add address");
      await fill(page, "recipient", recipient);
      await fill(page, "phone", "+919876543210");
      await fill(page, "street", "10 Market Road");
      await fill(page, "city", "Mumbai");
      await fill(page, "state", "Maharashtra");
      await fill(page, "postalCode", "400001");
      await click(page, "Save address");
      return page.getByRole("listitem").filter({ hasText: recipient });
    }
    const first = await add("Mira at home");
    await first.getByText("Default address").waitFor();
    const work = await add("Mira at work");
    await work.getByRole("button", { name: "Make default" }).click();
    await work.getByText("Default address").waitFor();
    await work.getByRole("button", { name: "Edit" }).click();
    await fill(page, "street", "12 Market Road");
    await click(page, "Save address");
    await work.getByText("12 Market Road", { exact: false }).waitFor();
    await work.getByRole("button", { name: "Remove" }).click();
    await work.getByRole("button", { name: "Remove", exact: true }).click();
    await first.getByText("Default address").waitFor();

    await open(page, "/account/admin");
    await page.getByRole("heading", { name: "Access restricted" }).waitFor();
    await open(page, "/account/seller");
    await page.getByRole("heading", { name: "Access restricted" }).waitFor();
    await User.updateOne({ email }, { role: "seller" });
    await page.reload();
    await page.getByRole("heading", { name: "Listings", exact: true }).waitFor();
    await page.getByRole("link", { name: "Seller workspace", exact: true }).waitFor();
    await User.updateOne({ email }, { role: "admin" });
    await open(page, "/account/admin");
    await page.getByRole("heading", { name: "Admin dashboard", exact: true }).waitFor();
    await open(page, "/account/seller");
    await page.getByRole("heading", { name: "Access restricted" }).waitFor();

    await page.getByRole("link", { name: "Security", exact: true }).click();
    await fill(page, "currentPassword", "wrong-password-two");
    await fill(page, "newPassword", "updated-password-2");
    await click(page, "Change password");
    await page.getByRole("alert").filter({ hasText: "Cannot change password" }).waitFor();
    await fill(page, "currentPassword", password);
    await click(page, "Change password");
    await page.getByText("Password changed. Sign in with your new password.").waitFor();
    await login(page, email, "updated-password-2");
    await page.getByRole("link", { name: "Security", exact: true }).click();
    await click(page, "Sign out on all devices");
    await page.getByText("Signed out on all devices.").waitFor();

    await page.getByRole("link", { name: "Forgot password?", exact: true }).click();
    await fill(page, "email", email);
    await click(page, "Send reset code");
    await page.getByRole("link", { name: "Enter a reset code" }).click();
    const reset = readMail(email, "reset-password");
    assert.match(reset, /^[a-f0-9]{64}$/);
    await fill(page, "token", reset);
    await fill(page, "newPassword", "reset-password-3");
    await click(page, "Set new password");
    await page.getByText("Password updated. Sign in with your new password.").waitFor();
    await login(page, email, "reset-password-3");
    await click(page, "Sign out");
    await page.getByText("You’re signed out.").waitFor();
    assert.equal((await context.cookies()).some(cookie => cookie.name === "auctraRefresh"), false);
  } finally {
    await context.close();
  }
});

test("optional Google button forwards the credential to the backend verifier", { timeout: 30000 }, async () => {
  const page = await browser.newPage();
  try {
    await page.route("https://accounts.google.com/gsi/client", route => route.fulfill({
      contentType: "application/javascript",
      body: `window.google = { accounts: { id: {
        initialize(config) { this.config = config },
        renderButton(container) {
          const button = document.createElement("button");
          button.textContent = "Sign in with Google";
          button.onclick = () => this.config.callback({ credential: "test-google-credential" });
          container.append(button);
        }
      } } }`,
    }));
    await open(page, "/login");
    await click(page, "Sign in with Google");
    await page.getByRole("heading", { name: "Your account", exact: true }).waitFor();
    await page.getByText("google-reader@example.test").waitFor();
  } finally {
    await page.close();
  }
});

test("an expired tab never retries a profile edit under a different account", { timeout: 45000 }, async () => {
  const page = await browser.newPage();
  try {
    const password = "account-switch-test";
    const passwordHash = await require("../../backend/node_modules/argon2").hash(password);
    const [first, second] = await User.create([
      { name: "First reader", email: "first-session@example.test", passwordHash, emailVerified: true },
      { name: "Second reader", email: "second-session@example.test", passwordHash, emailVerified: true },
    ]);
    await blockGoogle(page);
    await login(page, first.email, password);
    await page.getByRole("link", { name: "Profile", exact: true }).click();
    await fill(page, "name", "Edit intended for first reader");

    const newSession = await page.context().request.post(origin + "/api/v1/auth/login", {
      data: { email: second.email, password },
    });
    assert.equal(newSession.status(), 200);
    await User.updateOne({ _id: first.id }, { $inc: { passwordVersion: 1 } });
    await click(page, "Save profile");
    await page.getByText("Second reader", { exact: true }).waitFor();
    assert.equal((await User.findById(first.id)).name, "First reader");
    assert.equal((await User.findById(second.id)).name, "Second reader");
  } finally {
    await page.close();
  }
});
