const sharp = require("sharp");
const media = require("../services/mediaService");
const { conflict } = require("../services/inventoryService");
const { save } = require("./productController");

function findImage(req) {
  return req.product.images.id(req.params.imageId);
}

async function addImages(req, res) {
  const storage = req.app.locals.storage;
  const files = req.files;
  const images = req.product.images;
  const previous = req.params.imageId ? findImage(req) : null;
  if (req.params.imageId && !previous) return res.sendStatus(404);
  if (!files?.length || (previous && files.length !== 1))
    return res
      .status(422)
      .json({ error: "Supply image files in the images field." });
  if (!previous && images.length + files.length > 8)
    conflict("A product can have up to eight images.");
  const uploaded = [];
  try {
    for (const file of files) {
      const bytes = await media.image(file.buffer, file.mimetype);
      const thumbnail = await sharp(bytes)
        .resize(320, 320, { fit: "cover" })
        .webp()
        .toBuffer();
      const key = await media.upload(storage, bytes, "products/images");
      uploaded.push(key);
      const thumb = await media.upload(
        storage,
        thumbnail,
        "products/thumbnails",
      );
      uploaded.push(thumb);
      const data = { file: key, thumbnail: thumb };
      if (previous) images.set(images.indexOf(previous), data);
      else images.push(data);
    }
    await save(req, res);
  } catch (error) {
    await media.discard(storage, uploaded);
    throw error;
  }
  if (previous)
    await media.discard(storage, [previous.file, previous.thumbnail]);
}

async function order(req, res) {
  const images = req.product.images;
  const { ids } = req.body;
  if (
    ids.length !== images.length ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !images.id(id))
  )
    conflict("Include every image ID exactly once.");
  req.product.images = ids.map((id) => images.id(id));
  return save(req, res);
}

async function removeImage(req, res) {
  const image = findImage(req);
  if (!image) return res.sendStatus(404);
  if (req.product.images.length === 1 && req.product.status === "published")
    conflict("Keep a cover photo or unpublish first.");
  req.product.images.pull(image._id);
  await save(req, res);
  await media.discard(req.app.locals.storage, [image.file, image.thumbnail]);
}

async function getImage(req, res) {
  const image = findImage(req);
  if (!image) return res.sendStatus(404);
  return media.send(
    req,
    res,
    req.path.endsWith("/thumbnail") ? image.thumbnail : image.file,
  );
}

async function video(req, res) {
  const product = req.product;
  const storage = req.app.locals.storage;
  const old = product.video;
  if (req.method === "GET" || req.method === "HEAD") {
    if (!old) return res.sendStatus(404);
    return media.send(req, res, old, "video");
  }
  if (req.method === "POST") {
    if (
      !Buffer.isBuffer(req.body) ||
      req.body.length < 24 ||
      req.body.toString("ascii", 4, 8) !== "ftyp"
    ) {
      return res.status(415).json({ error: "Send an MP4 video." });
    }
    product.video = await media.upload(
      storage,
      req.body,
      "products/videos",
      "video",
    );
  } else if (req.method === "DELETE") product.video = undefined;
  else return res.sendStatus(405);
  try {
    await save(req, res);
  } catch (error) {
    await media.discard(storage, [product.video]);
    throw error;
  }
  await media.discard(storage, [old]);
}
module.exports = { addImages, order, removeImage, getImage, video };
