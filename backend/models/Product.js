const mongoose = require("mongoose");
const id = mongoose.Schema.Types.ObjectId;
const image = new mongoose.Schema({ file: String, thumbnail: String });
const schema = new mongoose.Schema(
  {
    seller: { type: id, ref: "User", required: true, immutable: true },
    title: { type: String, required: true, maxlength: 150 },
    description: String,
    brand: String,
    shipping: String,
    category: { type: id, ref: "Category" },
    subcategory: { type: id, ref: "Category" },
    condition: {
      type: String,
      enum: ["new", "like-new", "good", "fair", "used"],
    },
    specifications: [{ _id: false, name: String, value: String }],
    images: [image],
    video: String,
    status: {
      type: String,
      enum: ["draft", "published", "in-auction", "sold", "archived"],
      default: "draft",
    },
    quantity: { type: Number, default: 1, min: 0, max: 1000000 },
    sold: { type: Number, default: 0, min: 0 },
    reservations: [{ _id: false, auctionId: id, quantity: Number }],
  },
  { timestamps: true, optimisticConcurrency: true },
);

schema.virtual("reserved").get(function () {
  return this.reservations.reduce((sum, row) => sum + row.quantity, 0);
});
schema.virtual("available").get(function () {
  return this.quantity - this.reserved - this.sold;
});
schema.index(
  { title: "text", description: "text", brand: "text" },
  { weights: { title: 5, brand: 2 } },
);
schema.index({ status: 1, createdAt: -1, _id: -1 });
schema.index({ seller: 1, createdAt: -1, _id: -1 });
schema.index({ category: 1, subcategory: 1, status: 1 });
schema.index({ "reservations.auctionId": 1 }, { unique: true, sparse: true });
module.exports = mongoose.model("Product", schema);
