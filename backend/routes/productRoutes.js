const express = require("express");
const multer = require("multer");
const { rateLimit } = require("express-rate-limit");
const { z } = require("zod");
const requireLogin = require("../middleware/requireLogin");
const requireRole = require("../middleware/requireRole");
const { validate, checkId } = require("../middleware/userInput");
const { product, editProduct, id, quantity } = require("../middleware/productInput");
const products = require("../controllers/productController");
const files = require("../controllers/productMedia");
const router = express.Router();
const seller = [requireLogin, requireRole("seller")];
const owner = [...seller, products.loadOwner];
const edit = [...owner, products.editable];
const view = [
  (req, res, next) =>
    req.get("Authorization") ? requireLogin(req, res, next) : next(),
  products.loadVisible,
];
const throttle = rateLimit({
  windowMs: 60000,
  limit: 15,
  keyGenerator: (req) => req.user.id,
});
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 8, fields: 0, parts: 9 },
});
function receiveImages(max) {
  const parse = upload.array("images", max);
  return (req, res, next) =>
    parse(req, res, (error) => {
      if (error && !(error instanceof multer.MulterError))
        return res.status(400).json({ error: "Invalid multipart upload." });
      next(error);
    });
}
router.param("productId", checkId);
router.param("imageId", checkId);
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/", products.list);
router.get("/me", seller, products.list);
router.post("/", seller, validate(product), products.create);
router.get("/:productId", view, products.detail);
router.patch("/:productId", edit, validate(editProduct), products.edit);
router.delete("/:productId", owner, products.remove);
router.patch(
  "/:productId/inventory",
  edit,
  validate(z.strictObject({ quantity })),
  products.edit,
);
router.post(
  "/:productId/images",
  edit,
  throttle,
  receiveImages(8),
  files.addImages,
);
router.put(
  "/:productId/images/order",
  edit,
  validate(z.strictObject({ ids: z.array(id).min(1).max(8) })),
  files.order,
);
router.put(
  "/:productId/images/:imageId",
  edit,
  throttle,
  receiveImages(1),
  files.addImages,
);
router.delete("/:productId/images/:imageId", edit, files.removeImage);
router.get(
  ["/:productId/images/:imageId", "/:productId/images/:imageId/thumbnail"],
  view,
  files.getImage,
);
router.get("/:productId/video", view, files.video);
router.post(
  "/:productId/video",
  edit,
  throttle,
  express.raw({ type: "video/mp4", limit: "20mb", inflate: false }),
  files.video,
);
router.delete("/:productId/video", edit, files.video);
router.post("/:productId/:action", owner, products.transition);
module.exports = router;
