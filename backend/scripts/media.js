const mongoose = require("mongoose");
const connect = require("../config/database");
const User = require("../models/User");
const Asset = require("../models/Asset");
const storage = require("../config/cloudinary");
const media = require("../services/mediaService");
const avatars = require("../services/avatarService");

async function run() {
  media.ready(storage);
  await connect(process.env.MONGODB_URI);
  if (process.argv[2] === "migrate") {
    let migrated = 0;
    const cursor = User.find({
      avatar: { $exists: true },
      avatarKey: { $exists: false },
    })
      .select("avatar")
      .cursor();
    for await (const user of cursor) {
      if (
        await avatars.replace(storage, user.id, Buffer.from(user.avatar), true)
      )
        migrated++;
    }
    console.log("Verified and migrated avatars:", migrated);
  } else if (process.argv[2] === "cleanup") {
    const cutoff = new Date(Date.now() - 3600000);
    for await (const asset of Asset.find({
      createdAt: { $lt: cutoff },
    }).cursor()) {
      await media.discard(storage, [asset.publicId]);
    }
  }
}
run()
  .catch((error) => {
    console.error(
      error.mediaStatus
        ? error.message
        : "Media operation stopped. Check MongoDB and Cloudinary.",
    );
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
