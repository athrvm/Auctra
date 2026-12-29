const Category = require("../models/Category");
const Product = require("../models/Product");
const store = require("./mediaStore");
const sharp = require("sharp");
const { randomUUID } = require("node:crypto");

async function listing(seller, quantity = 1) {
  const category = await Category.create({ name: randomUUID() });
  const key = randomUUID();
  const image = await sharp({
    create: { width: 32, height: 32, channels: 3, background: "teal" },
  })
    .webp()
    .toBuffer();
  await store.upload(image, key);
  return Product.create({
    seller: seller.id,
    title: "Keyboard",
    description: "Test keyboard",
    category: category.id,
    shipping: "Courier",
    condition: "new",
    status: "published",
    quantity,
    images: [{ file: key, thumbnail: key }],
  });
}
module.exports = listing;
