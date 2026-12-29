const mongoose = require("mongoose");
const id = mongoose.Schema.Types.ObjectId;
const schema = new mongoose.Schema(
  {
    productId: { type: id, ref: "Product", required: true, immutable: true },
    sellerId: { type: id, ref: "User", required: true, immutable: true },
    title: { type: String, required: true },
    description: { type: String, required: true },
    thumbnailId: id,
    quantity: { type: Number, default: 1 },
    currency: { type: String, default: "INR", immutable: true },
    startingPrice: { type: Number, required: true },
    minimumIncrement: { type: Number, required: true },
    reservePrice: Number,
    buyNowPrice: Number,
    shippingCharges: { type: Number, default: 0 },
    durationSeconds: { type: Number, required: true },
    startTime: Date,
    endTime: Date,
    visibility: {
      type: String,
      enum: ["public", "unlisted"],
      default: "public",
    },
    antiSniping: {
      enabled: { type: Boolean, default: true },
      windowSeconds: { type: Number, default: 15 },
      extensionSeconds: { type: Number, default: 15 },
    },
    status: {
      type: String,
      enum: ["DRAFT", "SCHEDULED", "LIVE", "ENDED", "CANCELLED"],
      default: "DRAFT",
    },
    outcome: { type: String, enum: ["UNSOLD", "PAYMENT_PENDING"] },
    peakViewers: { type: Number, default: 0 },
    totalBids: { type: Number, default: 0 },
    currentPrice: Number,
    highestBidderId: id,
    lastBidAt: Date,
    resultClaimUntil: { type: Date, select: false },
    resultPending: { type: Boolean, select: false },
    winnerId: id,
    winningPrice: Number,
    endedAt: Date,
    history: [
      { _id: false, status: String, at: Date, actor: id, reason: String },
    ],
  },
  { timestamps: true, optimisticConcurrency: true },
);
schema.index({ resultPending: 1 }, { partialFilterExpression: { resultPending: true } });
schema.index({ status: 1, startTime: 1 });
schema.index({ status: 1, visibility: 1, startTime: 1, _id: 1 });
schema.index({ status: 1, endTime: 1 });
schema.index({ status: 1, visibility: 1, endTime: 1, _id: 1 });
schema.index({ sellerId: 1, createdAt: -1 });
schema.index({ winnerId: 1, endedAt: -1 });
module.exports = mongoose.model("Auction", schema);
