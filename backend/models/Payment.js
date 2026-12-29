const mongoose = require("mongoose");
const id = mongoose.Schema.Types.ObjectId;

const schema = new mongoose.Schema({
  orderId: { type: id, required: true },
  buyerId: { type: id, required: true },
  simulated: Boolean,
  providerPaymentId: { type: String, required: true, unique: true },
  amount: { type: Number, required: true },
  currency: { type: String, required: true },
  status: { type: String, enum: ["AUTHORIZED", "FAILED", "CAPTURED", "REFUND_PENDING", "REFUNDED"], required: true },
  refundId: String,
  refundError: Boolean,
}, { timestamps: true });

schema.index({ buyerId: 1, createdAt: -1, _id: -1 });
schema.index({ status: 1, updatedAt: 1 });
module.exports = mongoose.model("Payment", schema);
