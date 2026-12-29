const path = require("node:path");
const { iceServers } = require("../services/iceServers");
const router = require("express").Router();
const requireLogin = require("../middleware/requireLogin");
const { checkId } = require("../middleware/userInput");
const Auction = require("../models/Auction");

const directory = path.join(__dirname, "../studio");
let bundle;
router.get("/studio", (req, res) => res.sendFile(path.join(directory, "index.html")));
router.get("/studio.css", (req, res) => res.sendFile(path.join(directory, "studio.css")));
router.get("/studio.js", async (req, res) => {
  if (!bundle) {
    const result = await require("esbuild").build({
      entryPoints: [path.join(directory, "client.js")],
      bundle: true, minify: true, write: false, platform: "browser",
    });
    bundle = result.outputFiles[0].text;
  }
  res.type("js").send(bundle);
});

router.param("auctionId", checkId);
router.get("/api/v1/auctions/:auctionId/stream", requireLogin, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const auction = await Auction.findById(req.params.auctionId).select("status sellerId endTime title");
  const owner = auction?.sellerId.equals(req.user.id) && req.user.role === "seller";
  if (!auction || (auction.status === "DRAFT" && !owner))
    return res.status(404).json({ error: "Auction unavailable." });
  const live = auction.status === "LIVE" && auction.endTime > new Date();
  const info = live && req.app.locals.media?.describe(auction.id);
  let servers = [];
  try {
    if (live) servers = await iceServers();
  } catch {
    return res.status(503).json({ error: "Twilio ICE service unavailable. Check server configuration." });
  }
  res.json({
    auctionId: auction.id, title: auction.title, status: auction.status,
    owner, canPublish: owner && live, available: info?.available ?? false,
    viewers: info?.viewers ?? 0, tracks: info?.tracks ?? [], iceServers: servers,
  });
});
module.exports = router;
