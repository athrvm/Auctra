const router = require("express").Router();
const { z } = require("zod");
const requireLogin = require("../middleware/requireLogin");
const requireRole = require("../middleware/requireRole");
const { validate, checkId } = require("../middleware/userInput");
const input = require("../middleware/auctionInput");
const auction = require("../controllers/auctionController");

const seller = [requireLogin, requireRole("seller")];
const optionalLogin = (req, res, next) =>
  req.get("Authorization") ? requireLogin(req, res, next) : next();
router.param("auctionId", checkId);
router.use(["/auctions", "/watchlist"], (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

function optionalBody(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body === undefined ? {} : req.body);
    if (!result.success)
      return res
        .status(422)
        .json({ error: "Check the auction action fields." });
    req.body = result.data;
    next();
  };
}

const bids = require("../controllers/bidController");
router.put("/auctions/:auctionId/proxy", requireLogin, bids.setProxy);
router.get("/auctions/:auctionId/proxy", requireLogin, bids.myProxy);
router.post("/auctions/:auctionId/bids", requireLogin, bids.place);
router.get("/auctions/:auctionId/bids", bids.history);
router.get("/auctions", optionalLogin, auction.list("all"));
router.get("/auctions/live", optionalLogin, auction.list("live"));
router.get("/auctions/upcoming", optionalLogin, auction.list("upcoming"));
router.get("/auctions/me", seller, auction.list("mine"));
router.get("/auctions/history", requireLogin, auction.list("history"));
router.post("/auctions", seller, validate(input.create), auction.create);
router.get("/auctions/:auctionId", optionalLogin, auction.detail);
router.patch(
  "/auctions/:auctionId",
  seller,
  validate(input.edit),
  auction.edit,
);
router.post(
  "/auctions/:auctionId/schedule",
  seller,
  optionalBody(input.schedule),
  auction.change("schedule"),
);
router.post(
  "/auctions/:auctionId/start",
  seller,
  optionalBody(z.strictObject({})),
  auction.change("start"),
);
router.post(
  "/auctions/:auctionId/cancel",
  requireLogin,
  optionalBody(input.cancel),
  auction.change("cancel"),
);
router.post(
  "/auctions/:auctionId/buy-now",
  requireLogin,
  optionalBody(z.strictObject({})),
  auction.change("buy-now"),
);
router.get("/watchlist", requireLogin, auction.list("watchlist"));
router.get("/watchlist/:auctionId", requireLogin, auction.watchStatus);
router.post("/watchlist/:auctionId", requireLogin, auction.watch);
router.delete("/watchlist/:auctionId", requireLogin, auction.unwatch);
module.exports = router;
