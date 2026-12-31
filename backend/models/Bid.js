const mongoose = require("mongoose");
const id = mongoose.Schema.Types.ObjectId;

const schema = new mongoose.Schema({
  auctionId: { type: id, required: true },
  bidderId: { type: id, required: true },
  bidderName: String,
  clientRequestId: { type: String, required: true },
  amount: { type: Number, required: true },
  sequenceNumber: { type: Number, required: true },
  version: { type: Number, required: true },
  endTime: { type: Date, required: true },
  createdAt: { type: Date, required: true },
  previousLeader: id,
  leaderId: id,
  submitted: { type: Number, select: false },
  proxy: Boolean,
  extended: Boolean,
  deliveryClaimUntil: { type: Date, select: false },
  pending: { type: Boolean, default: true },
});

schema.index({ auctionId: 1, bidderId: 1, clientRequestId: 1 }, { unique: true });
schema.index({ auctionId: 1, sequenceNumber: 1 }, { unique: true });
schema.index({ bidderId: 1, auctionId: 1 });
schema.index({ pending: 1, _id: 1 }, { partialFilterExpression: { pending: true } });

module.exports = mongoose.model("Bid", schema);
