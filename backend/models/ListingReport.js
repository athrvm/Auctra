const mongoose = require("mongoose");
const id = mongoose.Schema.Types.ObjectId;
const schema = new mongoose.Schema({
  productId: { type: id, required: true },
  reporterId: { type: id, required: true },
  reason: { type: String, required: true, maxlength: 1000 },
}, { timestamps: true });
schema.index({ productId: 1, reporterId: 1 }, { unique: true });
module.exports = mongoose.model("ListingReport", schema);
