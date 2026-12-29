const Category = require("../models/Category");
const User = require("../models/User");
const { conflict } = require("./inventoryService");

async function validateCategories(product, session = null) {
  if (product.subcategory && !product.category)
    conflict("Choose a parent category.");
  if (
    product.category &&
    !(await Category.exists({
      _id: product.category,
      parent: null,
      active: true,
      deleted: false,
    }).session(session))
  )
    conflict("Category unavailable.");
  if (
    product.subcategory &&
    !(await Category.exists({
      _id: product.subcategory,
      parent: product.category,
      active: true,
      deleted: false,
    }).session(session))
  )
    conflict("Invalid subcategory.");
}
async function visible(product, session = null) {
  if (!product || !["published", "in-auction"].includes(product.status))
    return false;
  try {
    await validateCategories(product, session);
  } catch (error) {
    if (error.status === 409) return false;
    throw error;
  }
  return Boolean(
    await User.exists({
      _id: product.seller,
      role: "seller",
      suspended: false,
      emailVerified: true,
    }).session(session),
  );
}

function present(product, owner = false) {
  const base = "/api/v1/products/" + product.id;
  const images = product.images.map((image) => ({
    id: image.id,
    url: base + "/images/" + image.id,
    thumbnail: base + "/images/" + image.id + "/thumbnail",
  }));
  const data = {
    id: product.id,
    seller: product.seller,
    title: product.title,
    description: product.description,
    category: product.category,
    subcategory: product.subcategory,
    brand: product.brand,
    condition: product.condition,
    specifications: product.specifications,
    shipping: product.shipping,
    status: product.status,
    images,
    cover: images[0] || null,
    video: product.video ? base + "/video" : null,
    available: product.available,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
  };
  if (owner)
    Object.assign(data, {
      quantity: product.quantity,
      sold: product.sold,
      reserved: product.reserved,
    });
  return data;
}
module.exports = { validateCategories, visible, present };
