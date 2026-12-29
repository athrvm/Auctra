const router = require("express").Router();
const { z } = require("zod");
const requireLogin = require("../middleware/requireLogin");
const requireRole = require("../middleware/requireRole");
const { checkId, validate } = require("../middleware/userInput");
const { pagination } = require("../middleware/auctionInput");
const Notification = require("../models/Notification");
const User = require("../models/User");
const { present } = require("../services/notifications");
const { fail } = require("../services/paymentPolicy");

router.use(requireLogin, (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.param("notificationId", checkId);
router.get("/", async (req, res) => {
  const parsed = pagination.safeParse(req.query);
  if (!parsed.success) fail(422, "Check page and limit.");
  const { page, limit } = parsed.data;
  const filter = { userId: req.user.id };
  const [rows, total, unread] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit),
    Notification.countDocuments(filter),
    Notification.countDocuments({ ...filter, readAt: null }),
  ]);
  res.json({ items: rows.map(present), total, unread, page, limit });
});
router.get("/preferences", async (req, res) => {
  const user = await User.findById(req.user.id).select("notificationPreferences");
  res.json({ preferences: user.notificationPreferences });
});
router.patch("/preferences", validate(z.strictObject({ email: z.boolean(), realtime: z.boolean() })), async (req, res) => {
  await User.updateOne({ _id: req.user.id }, { notificationPreferences: req.body });
  res.json({ preferences: req.body });
});
router.patch("/read-all", async (req, res) => {
  const result = await Notification.updateMany({ userId: req.user.id, readAt: null }, { readAt: new Date() });
  res.json({ updated: result.modifiedCount });
});
router.patch("/:notificationId/read", async (req, res) => {
  const filter = { _id: req.params.notificationId, userId: req.user.id };
  const item = await Notification.findOneAndUpdate({ ...filter, readAt: null }, { readAt: new Date() },
    { returnDocument: "after" }) ?? await Notification.findOne(filter);
  if (!item) fail(404, "Notification not found.");
  res.json({ notification: present(item) });
});
router.get("/failed-jobs", requireRole("admin"), async (req, res) => {
  const items = await req.app.locals.notificationWorker?.failed?.();
  if (!items) fail(503, "Notification queue unavailable.");
  res.json({ items });
});
module.exports = router;
