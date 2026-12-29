const sharp = require("sharp");
const { randomUUID } = require("node:crypto");
const Asset = require("../models/Asset");
const Product = require("../models/Product");
const User = require("../models/User");

function fail(status, message) {
  const error = new Error(message);
  error.mediaStatus = status;
  throw error;
}
function ready(storage) {
  if (!storage.configured)
    fail(503, "Configure Cloudinary in backend/.env to use media storage.");
}
async function image(bytes, type, avatar = false) {
  if (!Buffer.isBuffer(bytes)) fail(415, "Use a PNG, JPEG or WebP image.");
  const header = bytes.subarray(0, 8).toString("hex");
  const webp =
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP";
  if (header !== "89504e470d0a1a0a" && !header.startsWith("ffd8ff") && !webp)
    fail(422, "Invalid image.");
  try {
    const source = sharp(bytes, {
      limitInputPixels: 16000000,
      failOn: "warning",
    });
    const info = await source.metadata();
    if (
      !["png", "jpeg", "webp"].includes(info.format) ||
      type !== "image/" + info.format ||
      info.pages > 1
    )
      fail(415, "Image format does not match.");
    const size = avatar ? 320 : 1920;
    return await source
      .rotate()
      .resize(size, size, {
        fit: avatar ? "cover" : "inside",
        withoutEnlargement: !avatar,
      })
      .webp()
      .toBuffer();
  } catch (error) {
    if (error.mediaStatus) throw error;
    fail(422, "Invalid image or image exceeds 16 megapixels.");
  }
}

async function upload(storage, bytes, folder, kind = "image") {
  ready(storage);
  const publicId = "auctra/" + folder + "/" + randomUUID();
  const asset = await Asset.create({ publicId, kind });
  try {
    asset.url = await storage.upload(bytes, publicId, kind);
    await asset.save();
    return publicId;
  } catch {
    // Keep the record for cleanup even if the provider timed out after saving.
    fail(502, "Cloudinary upload failed. Please retry.");
  }
}

async function read(storage, key, kind = "image") {
  ready(storage);
  try {
    return await storage.read(key, kind);
  } catch {
    fail(502, "Cloudinary media is unavailable.");
  }
}

// A failed cleanup leaves the record in MongoDB for the cleanup command.
async function discard(storage, keys) {
  for (const publicId of keys.filter(Boolean)) {
    try {
      const asset = await Asset.findOne({ publicId });
      if (!asset) continue;
      if (
        (await User.exists({ avatarKey: publicId })) ||
        (await Product.exists({
          $or: [
            { "images.file": publicId },
            { "images.thumbnail": publicId },
            { video: publicId },
          ],
        }))
      )
        continue;
      ready(storage);
      await storage.remove(publicId, asset.kind);
      await asset.deleteOne();
    } catch {
      console.warn("Media cleanup pending. Run npm run media:cleanup.");
    }
  }
}

async function send(req, res, key, kind = "image") {
  const bytes = await read(req.app.locals.storage, key, kind);
  if (kind === "image") return res.type("image/webp").send(bytes);
  res.type("video/mp4").set("Accept-Ranges", "bytes");
  const ranges = req.range(bytes.length);
  if (!ranges) return res.send(bytes);
  if (
    !Array.isArray(ranges) ||
    ranges.type !== "bytes" ||
    ranges.length !== 1
  ) {
    return res.set("Content-Range", "bytes */" + bytes.length).sendStatus(416);
  }
  const { start, end } = ranges[0];
  res
    .status(206)
    .set("Content-Range", "bytes " + start + "-" + end + "/" + bytes.length)
    .send(bytes.subarray(start, end + 1));
}
module.exports = { ready, image, upload, read, discard, send };
