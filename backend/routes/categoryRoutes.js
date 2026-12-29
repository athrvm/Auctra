const express = require("express");
const { z } = require("zod");
const Category = require("../models/Category");
const Product = require("../models/Product");
const requireLogin = require("../middleware/requireLogin");
const requireRole = require("../middleware/requireRole");
const { checkId, text, validate } = require("../middleware/userInput");
const { id } = require("../middleware/productInput");
const cache = require("../services/categoryCache");
const router = express.Router();
router.param("categoryId", checkId);

async function activeCategories() {
  const rows = await Category.find({ deleted: false, active: true }).sort({
    name: 1,
  });
  const parents = new Set(
    rows.filter((row) => !row.parent).map((row) => row.id),
  );
  return rows.filter((row) => !row.parent || parents.has(String(row.parent)));
}
router.get("/categories", async (req, res) =>
  res.json({ categories: await cache.read(activeCategories) }),
);
router.get("/categories/:categoryId", async (req, res) => {
  const category = (await cache.read(activeCategories)).find(
    (row) => String(row._id) === req.params.categoryId.toLowerCase(),
  );
  if (!category) return res.sendStatus(404);
  res.json({ category });
});
router.use("/admin/categories", requireLogin, requireRole("admin"));
router.get("/admin/categories", async (req, res) => {
  res.json({
    categories: await Category.find({ deleted: false }).sort({ name: 1 }),
  });
});
router.post(
  "/admin/categories",
  validate(z.strictObject({ name: text(80), parent: id.optional() })),
  async (req, res) => {
    if (
      req.body.parent &&
      !(await Category.exists({
        _id: req.body.parent,
        parent: null,
        active: true,
        deleted: false,
      }))
    ) {
      return res
        .status(422)
        .json({ error: "Choose an active top-level category." });
    }
    const category = await Category.create(req.body);
    await cache.invalidate();
    res.status(201).json({ category });
  },
);
router.patch(
  "/admin/categories/:categoryId",
  validate(z.strictObject({ name: text(80), active: z.boolean() }).partial()),
  async (req, res) => {
    const category = await Category.findOneAndUpdate(
      { _id: req.params.categoryId, deleted: false },
      { $set: req.body },
      { returnDocument: "after" },
    );
    if (!category) return res.sendStatus(404);
    await cache.invalidate();
    res.json({ category });
  },
);
router.delete("/admin/categories/:categoryId", async (req, res) => {
  const key = req.params.categoryId;
  if (
    (await Category.exists({ parent: key, deleted: false })) ||
    (await Product.exists({ $or: [{ category: key }, { subcategory: key }] }))
  ) {
    return res
      .status(409)
      .json({ error: "Category in use. Disable it instead." });
  }
  // Retain the ID so a simultaneous write can never leave a dangling reference.
  const result = await Category.updateOne(
    { _id: key, deleted: false },
    { $set: { active: false, deleted: true } },
  );
  if (result.modifiedCount) await cache.invalidate();
  res.sendStatus(result.modifiedCount ? 204 : 404);
});
module.exports = { router, activeCategories };
