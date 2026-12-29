const media = require("../services/mediaService");
const avatars = require("../services/avatarService");
const User = require("../models/User");

function profile(user, privateView) {
  const data = {
    id: user.id,
    name: user.name,
    bio: user.bio,
    role: user.role,
    avatarUrl: user.hasAvatar ? "/api/v1/users/" + user.id + "/avatar" : null,
  };
  if (privateView) {
    data.email = user.email;
    data.phone = user.phone;
  }
  return data;
}

async function getProfile(req, res) {
  const privateView = !req.params.userId;
  const user = await User.findOne({
    _id: req.params.userId || req.user.id,
    suspended: false,
    emailVerified: true,
  });
  if (!user) return res.status(404).json({ error: "Profile unavailable." });
  res.json({ user: profile(user, privateView) });
}

async function updateProfile(req, res) {
  const user = await User.findOneAndUpdate(
    { _id: req.user.id, suspended: false },
    { $set: req.body },
    { returnDocument: "after", runValidators: true },
  );
  if (!user) return res.sendStatus(401);
  res.json({ user: profile(user, true) });
}

async function uploadAvatar(req, res) {
  const bytes = await media.image(
    req.body,
    req.get("Content-Type")?.split(";")[0],
    true,
  );
  if (!(await avatars.replace(req.app.locals.storage, req.user.id, bytes)))
    return res.sendStatus(401);
  res.json({ avatarUrl: "/api/v1/users/" + req.user.id + "/avatar" });
}

async function getAvatar(req, res) {
  const user = await User.findOne({
    _id: req.params.userId,
    suspended: false,
    emailVerified: true,
    hasAvatar: true,
  }).select("avatar avatarKey");
  if (user?.avatarKey) return media.send(req, res, user.avatarKey);
  if (!user?.avatar) return res.sendStatus(404);
  res.type("image/webp").send(Buffer.from(user.avatar));
}

async function deleteAvatar(req, res) {
  await avatars.replace(req.app.locals.storage, req.user.id, null);
  res.sendStatus(204);
}

module.exports = {
  getProfile,
  updateProfile,
  uploadAvatar,
  getAvatar,
  deleteAvatar,
};
