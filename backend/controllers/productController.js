const mongoose = require("mongoose");
const Product = require("../models/Product");
const { activeCategories } = require("../routes/categoryRoutes");
const { filters } = require("../middleware/productInput");
const { validateCategories, present, visible } = require("../services/catalog");
const { setQuantity, conflict } = require("../services/inventoryService");
const media = require("../services/mediaService");

async function create(req, res) {
  const product = new Product({ ...req.body, seller: req.user.id });
  await validateCategories(product);
  await product.save();
  res.status(201).json({ product: present(product, true) });
}

async function loadOwner(req, res, next) {
  const product = await Product.findOne({
    _id: req.params.productId,
    seller: req.user.id,
  });
  if (!product) return res.sendStatus(404);
  req.product = product;
  next();
}
function editable(req, res, next) {
  if (!["draft", "published"].includes(req.product.status))
    conflict("Listing is locked.");
  next();
}
async function loadVisible(req, res, next) {
  const product = await Product.findById(req.params.productId);
  if (
    !product ||
    (String(product.seller) !== req.user?.id && !(await visible(product)))
  )
    return res.sendStatus(404);
  req.product = product;
  next();
}
function detail(req, res) {
  res.json({
    product: present(req.product, String(req.product.seller) === req.user?.id),
  });
}

async function list(req, res) {
  const own = Boolean(req.user);
  const result = filters.safeParse(req.query);
  if (!result.success)
    return res
      .status(422)
      .json({ error: "Check filters, page and limit (1–50)." });
  const {
    page,
    limit,
    sort,
    search,
    category,
    subcategory,
    brand,
    condition,
    seller,
  } = result.data;
  const match = {};
  if (search) match.$text = { $search: search };
  if (condition) match.condition = condition;
  if (brand) match.brand = brand;
  if (own || seller)
    match.seller = new mongoose.Types.ObjectId(own ? req.user.id : seller);
  const pipeline = [{ $match: match }];
  if (!own) {
    match.status = { $in: ["published", "in-auction"] };
    const ids = (await activeCategories()).map((row) => row._id);
    match.category = { $in: ids };
    match.subcategory = { $in: [null, ...ids] };
    // Filter unavailable sellers before counting and paging.
    pipeline.push(
      {
        $lookup: {
          from: "users",
          localField: "seller",
          foreignField: "_id",
          as: "owner",
          pipeline: [
            {
              $match: { role: "seller", suspended: false, emailVerified: true },
            },
            { $project: { _id: 1 } },
          ],
        },
      },
      { $match: { "owner.0": { $exists: true } } },
      { $unset: "owner" },
    );
  }
  const selected = {};
  if (category) selected.category = new mongoose.Types.ObjectId(category);
  if (subcategory)
    selected.subcategory = new mongoose.Types.ObjectId(subcategory);
  const direction = sort === "oldest" ? 1 : -1;
  pipeline.push(
    { $match: selected },
    { $sort: { createdAt: direction, _id: direction } },
    {
      $facet: {
        rows: [{ $skip: (page - 1) * limit }, { $limit: limit }],
        count: [{ $count: "total" }],
      },
    },
  );
  const [data] = await Product.aggregate(pipeline);
  const total = data.count[0]?.total || 0;
  res.json({
    page,
    limit,
    total,
    pages: Math.ceil(total / limit),
    products: data.rows.map((row) => present(Product.hydrate(row), own)),
  });
}

async function save(req, res) {
  await req.product.save();
  detail(req, res);
}

async function edit(req, res) {
  const product = req.product;
  if (product.status === "published" &&
      ["description", "condition", "category", "shipping"].some((field) => req.body[field] === null))
    conflict("Unpublish the listing before clearing a required field.");
  if (req.body.quantity !== undefined) setQuantity(product, req.body.quantity);
  product.set(req.body);
  await validateCategories(product);
  return save(req, res);
}

async function transition(req, res) {
  const product = req.product;
  const action = req.params.action;
  const allowed = {
    publish: ["draft"],
    unpublish: ["published"],
    archive: ["draft", "published", "sold"],
    restore: ["archived"],
  };
  if (
    !Object.hasOwn(allowed, action) ||
    !allowed[action].includes(product.status)
  )
    conflict("Invalid listing transition.");
  if (action === "publish") {
    if (
      !product.description ||
      !product.condition ||
      !product.category ||
      !product.shipping ||
      !product.images.length ||
      product.available < 1
    ) {
      conflict(
        "Add description, condition, category, shipping, a photo and available stock before publishing.",
      );
    }
    await validateCategories(product);
    product.status = "published";
  }
  if (action === "archive") product.status = "archived";
  if (action === "unpublish" || action === "restore") product.status = "draft";
  return save(req, res);
}

async function remove(req, res) {
  const product = req.product;
  if (product.status !== "draft" || product.sold)
    conflict("Only unsold drafts can be deleted. Archive other listings.");
  const result = await Product.deleteOne({
    _id: product.id,
    __v: product.__v,
    status: "draft",
  });
  if (!result.deletedCount) conflict("Listing changed. Reload it.");
  await media.discard(req.app.locals.storage, [
    product.video,
    ...product.images.flatMap((i) => [i.file, i.thumbnail]),
  ]);
  res.sendStatus(204);
}
module.exports = {
  create,
  loadOwner,
  editable,
  loadVisible,
  detail,
  list,
  save,
  edit,
  transition,
  remove,
};
