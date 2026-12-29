const mongoose = require("mongoose");
const id = mongoose.Schema.Types.ObjectId;
const schema = new mongoose.Schema({
  auctionId: { type: id, required: true, unique: true },
  productId: { type: id, required: true },
  sellerId: { type: id, required: true },
  buyerId: { type: id, required: true },
  quantity: { type: Number, required: true },
  price: { type: Number, required: true },
  shippingCharges: { type: Number, required: true },
  currency: { type: String, required: true },
  status: {
    type: String,
    enum: ["PAYMENT_PENDING", "PAID", "PAYMENT_EXPIRED", "SHIPPED", "DELIVERED", "REFUND_PENDING", "REFUNDED"],
    default: "PAYMENT_PENDING",
  },
  paymentDeadline: Date,
  checkoutId: id,
  providerOrderId: { type: String, unique: true, sparse: true },
  paidPaymentId: String,
  paidAt: Date,
  shippingAddress: {
    recipient: String, phone: String, street: String, city: String,
    state: String, postalCode: String, country: String,
  },
  shipment: { carrier: String, trackingNumber: String, shippedAt: Date },
  deliveredAt: Date,
  settlement: { amount: Number, currency: String, recordedAt: Date, simulated: Boolean },
}, { timestamps: true });
schema.index({ buyerId: 1, createdAt: -1, _id: -1 });
schema.index({ sellerId: 1, createdAt: -1, _id: -1 });
schema.index({ status: 1, paymentDeadline: 1 });
module.exports = mongoose.model("Order", schema);
