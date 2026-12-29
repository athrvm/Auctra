const Product = require("../models/Product");
const { id } = require("../middleware/productInput");

function conflict(message) {
  const error = new Error(message);
  error.status = 409;
  throw error;
}

function setQuantity(product, quantity) {
  if (quantity < product.sold + product.reserved)
    conflict("Stock cannot be lower than sold and reserved units.");
  if (quantity === 0 && product.status === "published")
    conflict("Unpublish before removing all stock.");
  product.quantity = quantity;
}

// Called by the auction backend, never by a seller's HTTP request.
// Each save checks the document version, so two stale writes cannot both succeed.
async function reserve(productId, auctionId, quantity, session = null) {
  const key = id.parse(String(auctionId));
  const product = await Product.findById(productId).session(session);
  if (!product || !["published", "in-auction"].includes(product.status))
    conflict("Product unavailable.");
  if (
    !Number.isSafeInteger(quantity) ||
    quantity < 1 ||
    product.available < quantity
  )
    conflict("Insufficient stock.");
  if (product.reservations.some((row) => String(row.auctionId) === key))
    conflict("Already reserved.");
  product.reservations.push({ auctionId: key, quantity });
  product.status = "in-auction";
  return product.save();
}

async function finish(productId, auctionId, sold, session = null) {
  const product = await Product.findById(productId).session(session);
  const index = product?.reservations.findIndex(
    (row) => String(row.auctionId) === String(auctionId),
  );
  if (index === undefined || index < 0 || typeof sold !== "boolean")
    conflict("Invalid reservation.");
  const [entry] = product.reservations.splice(index, 1);
  if (sold) product.sold += entry.quantity;
  if (!product.reservations.length)
    product.status = product.available ? "published" : "sold";
  return product.save();
}
module.exports = { setQuantity, reserve, finish, conflict };
