const { z } = require("zod");
const User = require("../models/User");

const pageForm = z.strictObject({
  page: z
    .string()
    .regex(/^[1-9]\d{0,4}$/)
    .default("1"),
});

function listUsers(pendingOnly) {
  return async (req, res) => {
    const query = pageForm.safeParse(req.query);
    if (!query.success) return res.status(422).json({ error: "Invalid page." });
    const page = Number(query.data.page);
    const filter = pendingOnly
      ? { "application.status": "pending", suspended: false }
      : {};
    const fields = pendingOnly
      ? "name email application"
      : "name email role emailVerified suspended";
    const users = await User.find(filter)
      .select(fields)
      .sort({ _id: 1 })
      .skip((page - 1) * 20)
      .limit(20);
    res.json({ page, users });
  };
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

module.exports = { listUsers, review, setSuspension, getHistory };
