const { z } = require("zod");
const User = require("../models/User");

const pageForm = z.strictObject({
  page: z
    .string()
    .regex(/^[1-9]\d{0,4}$/)
    .default("1"),
});
const userFilters = pageForm.extend({
  q: z.string().trim().min(1).max(100).optional(),
  role: z.enum(["buyer", "seller", "admin"]).optional(),
  status: z.enum(["active", "suspended", "unverified"]).optional(),
});
const publicFields = "name email role emailVerified suspended createdAt";

function listUsers(pendingOnly) {
  return async (req, res) => {
    const query = (pendingOnly ? pageForm : userFilters).safeParse(req.query);
    if (!query.success) return res.status(422).json({ error: "Check the page and user filters." });
    const page = Number(query.data.page);
    const filter = pendingOnly
      ? { "application.status": "pending", suspended: false }
      : {};
    const { q, role, status } = query.data;
    if (q) {
      const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ name: pattern }, { email: pattern }];
    }
    if (role) filter.role = role;
    if (status) filter.suspended = status === "suspended" ? true : { $ne: true };
    if (status === "active") filter.emailVerified = true;
    if (status === "unverified") filter.emailVerified = { $ne: true };
    const limit = 20;
    const [users, total] = await Promise.all([
      User.find(filter).select(pendingOnly ? "name email application" : publicFields)
        .sort({ _id: 1 }).skip((page - 1) * limit).limit(limit),
      User.countDocuments(filter),
    ]);
    res.json({ page, limit, total, users });
  };
}

async function getUser(req, res) {
  const user = await User.findById(req.params.userId).select(publicFields + " application");
  if (!user) return res.status(404).json({ error: "User not found." });
  res.json({ user });
}

function history(req, action) {
  const entry = {
    actor: req.user.id,
    action,
    reason: req.body.reason,
    at: new Date(),
  };
  return { adminHistory: { $each: [entry], $slice: -100 } };
}

async function review(req, res) {
  const { decision, reason } = req.body;
  const changes = {
    "application.status": decision,
    "application.reviewedAt": new Date(),
    "application.reason": reason || "",
  };
  if (decision === "approved") changes.role = "seller";
  // Review only the exact pending submission, even after a rejection and resubmission.
  const result = await User.updateOne(
    {
      _id: req.params.userId,
      role: "buyer",
      suspended: false,
      "application._id": req.params.applicationId,
      "application.status": "pending",
    },
    { $set: changes, $push: history(req, decision) },
  );
  if (!result.modifiedCount)
    return res.status(409).json({ error: "No matching pending application." });
  res.sendStatus(204);
}

async function setSuspension(req, res) {
  const { suspended } = req.body;
  const changes = {
    $set: { suspended },
    $push: history(req, suspended ? "suspended" : "reactivated"),
  };
  if (suspended) {
    // Old sessions and recovery links must stay invalid after reactivation.
    changes.$inc = { passwordVersion: 1 };
    changes.$unset = {
      resetHash: 1,
      resetExpires: 1,
      verificationHash: 1,
      verificationExpires: 1,
    };
  }
  const result = await User.updateOne(
    { _id: req.params.userId, role: { $ne: "admin" }, suspended: !suspended },
    changes,
  );
  if (!result.modifiedCount)
    return res
      .status(409)
      .json({ error: "Account unavailable or already in that state." });
  res.sendStatus(204);
}

async function getHistory(req, res) {
  const user = await User.findById(req.params.userId).select("adminHistory");
  if (!user) return res.sendStatus(404);
  res.json({ history: user.adminHistory });
}

module.exports = { listUsers, getUser, review, setSuspension, getHistory };
