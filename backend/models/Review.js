const mongoose = require("mongoose");
const id = mongoose.Schema.Types.ObjectId;
const schema = new mongoose.Schema({
  orderId: { type: id, required: true, unique: true },
  buyerId: { type: id, required: true },
  sellerId: { type: id, required: true, index: true },
  rating: { type: Number, required: true, min: 1, max: 5 },
  comment: { type: String, required: true, maxlength: 1000 },
}, { timestamps: true });
module.exports = mongoose.model("Review", schema);
