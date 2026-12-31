const mongoose = require("mongoose");
const id = mongoose.Schema.Types.ObjectId;
const schema = new mongoose.Schema({
  productId: { type: id, required: true },
  reporterId: { type: id, required: true },
  reason: { type: String, required: true, maxlength: 1000 },
  status: { type: String, enum: ["OPEN", "REVIEWED", "DISMISSED"], default: "OPEN" },
  resolution: String,
  reviewedBy: id,
  reviewedAt: Date,
}, { timestamps: true });
schema.index({ productId: 1, reporterId: 1 }, { unique: true });
schema.index({ status: 1, createdAt: -1, _id: -1 });
module.exports = mongoose.model("ListingReport", schema);
