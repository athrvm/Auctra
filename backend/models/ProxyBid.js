const mongoose = require("mongoose");
const id = mongoose.Schema.Types.ObjectId;
const schema = new mongoose.Schema({
  auctionId: { type: id, required: true },
  bidderId: { type: id, required: true },
  maximum: { type: Number, required: true, select: false },
  version: { type: Number, required: true },
});
schema.index({ auctionId: 1, bidderId: 1 }, { unique: true });
module.exports = mongoose.model("ProxyBid", schema);
