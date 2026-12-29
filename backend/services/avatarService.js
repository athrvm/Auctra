const User = require("../models/User");
const media = require("./mediaService");

async function replace(storage, userId, bytes, legacyOnly = false) {
  let key;
  if (bytes) {
    key = await media.upload(storage, bytes, "profiles");
    if (legacyOnly && !(await media.read(storage, key)).equals(bytes)) {
      throw new Error("Migration verification failed");
    }
  }
  const filter = { _id: userId };
  if (legacyOnly)
    Object.assign(filter, { avatar: bytes, avatarKey: { $exists: false } });
  else filter.suspended = false;
  const changes = key
    ? { $set: { avatarKey: key, hasAvatar: true }, $unset: { avatar: 1 } }
    : { $set: { hasAvatar: false }, $unset: { avatar: 1, avatarKey: 1 } };
  const old = await User.findOneAndUpdate(filter, changes, {
    returnDocument: "before",
  }).select("avatarKey");
  await media.discard(storage, [old ? old.avatarKey : key]);
  return Boolean(old);
}
module.exports = { replace };
