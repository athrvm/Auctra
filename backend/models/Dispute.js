const mongoose = require("mongoose");
const id = mongoose.Schema.Types.ObjectId;
const schema = new mongoose.Schema({
  orderId: { type: id, required: true, unique: true },
  buyerId: { type: id, required: true, index: true },
  sellerId: { type: id, required: true, index: true },
  reason: { type: String, required: true, maxlength: 1000 },
  status: { type: String, enum: ["OPEN", "RESOLVED", "DISMISSED"], default: "OPEN", index: true },
  resolution: String,
  resolvedBy: id,
  resolvedAt: Date,
}, { timestamps: true });
module.exports = mongoose.model("Dispute", schema);
