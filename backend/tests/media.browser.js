const { test } = require("node:test");
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");
const { setTimeout: delay } = require("node:timers/promises");
const { randomUUID } = require("node:crypto");
const { startTestServer, stopTestServer } = require("./testServer");
const account = require("./fixtures");
const listing = require("./auctionFixture");
const User = require("../models/User");
const Auction = require("../models/Auction");
const auctions = require("../services/auctionService");

const viewers = Number(process.env.MEDIA_TEST_VIEWERS || 2);
if (!Number.isInteger(viewers) || viewers < 2 || viewers > 25)
  throw new Error("MEDIA_TEST_VIEWERS must be between 2 and 25.");

test("one seller forwards live camera and microphone to " + viewers + " browser viewers",
  { timeout: viewers > 2 ? 420000 : 150000 }, async t => {
  let browser;
  t.after(async () => {
    try { await browser?.close(); } finally { await stopTestServer(); }
  });
  const url = await startTestServer({ realtime: true });
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome",
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
      "--autoplay-policy=no-user-gesture-required", "--disable-background-timer-throttling",
      "--renderer-process-limit=8"],
  });
  const seller = { ...await account("seller"), role: "seller" };
  const product = await listing(seller);
  const draft = await auctions.create(seller, {
    productId: product.id, title: "Camera check", description: "Local media",
    startingPrice: 100, minimumIncrement: 10, durationSeconds: 600,
  });
  await auctions.change(seller, draft.id, "start");
  const missing = [];
  const password = randomUUID();
  const passwordHash = await require("argon2").hash(password);
  async function open(user) {
    const profile = await User.findByIdAndUpdate(user.id, { passwordHash });
    const page = await browser.newPage();
    page.on("response", response => {
      if (response.status() === 404) missing.push(new URL(response.url()).pathname);
    });
    page.on("pageerror", e => console.error(e.message));
    page.on("console", e => { if (e.type() === "error") console.error(e.text()); });
    await page.goto(url + "/studio?auction=" + draft.id);
    await page.fill("#email", profile.email);
    await page.fill("#password", password);
    await page.click("#login button");
    await page.waitForSelector("#room", { timeout: 15000 });
    return page;
  }
  const host = await open(seller);
  const viewer = await open(await account());
  await host.click("#preview");
  await host.waitForFunction(() => document.querySelector("video").videoWidth > 0);
  await host.click("#go");
  async function playing(page) {
    try {
      await page.waitForFunction(() => {
        const video = document.querySelector("video");
        return video.getVideoPlaybackQuality().totalVideoFrames > 3 &&
          video.srcObject?.getAudioTracks().some(track => track.readyState === "live" && !track.muted);
      }, null, { timeout: 25000 });
    } catch (error) {
      for (const tab of [host, page]) console.log(await tab.locator("body").innerText());
      throw error;
    }
  }
  await playing(viewer);
  const audience = [viewer];
  for (let i = 1; i < viewers; i++) {
    const page = await open(await account());
    await playing(page);
    audience.push(page);
  }
  const second = audience[1];
  await host.getByText(viewers + " watching", { exact: true }).waitFor({ timeout: 15000 });
  // Confirm that every viewer still advances frames once the whole audience is present.
  await Promise.all(audience.map(async page => {
    const start = await page.locator("video").evaluate(video => video.getVideoPlaybackQuality().totalVideoFrames);
    await page.waitForFunction(frames => document.querySelector("video")
      .getVideoPlaybackQuality().totalVideoFrames > frames, start, { timeout: 15000 });
  }));
  await host.click("#mute");
  assert.equal(await host.locator("video").evaluate(v => v.srcObject.getAudioTracks()[0].enabled), false);
  await host.click("#mute");
  await host.click("#share");
  await host.getByText("Return to camera").waitFor({ timeout: 10000 });
  await host.click("#share");
  await host.getByText("Share screen").waitFor();
  await host.click("#toggle");
  assert.equal(await host.locator("video").evaluate(v => v.srcObject.getVideoTracks()[0].enabled), false);
  await host.click("#toggle");
  await viewer.click("#retry");
  await playing(viewer);
  await host.click("#stop");
  await second.getByText("Seller offline").waitFor();
  assert.deepEqual(missing, []);
  let stored = await Auction.findById(draft.id);
  for (let tries = 0; tries < 25 && stored.peakViewers < viewers; tries++) {
    await delay(100);
    stored = await Auction.findById(draft.id);
  }
  assert.equal(stored.status, "LIVE");
  assert.equal(stored.peakViewers, viewers);
});
