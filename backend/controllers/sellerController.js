const User = require("../models/User");

async function apply(req, res) {
  const user = await User.findOneAndUpdate(
    {
      _id: req.user.id,
      role: "buyer",
      suspended: false,
      "application.status": { $in: [null, "rejected"] },
    },
    { $set: { application: req.body } },
    { returnDocument: "after" },
  ).select("application");
  if (!user)
    return res
      .status(409)
      .json({ error: "You already have a pending or approved application." });
  res.status(201).json({ application: user.application });
}

async function status(req, res) {
  const user = await User.findById(req.user.id).select("application");
  res.json({ application: user?.application || null });
}

module.exports = { apply, status };
