const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      ref: "User",
    },
    auctionId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      ref: "Auction",
    },
  },
  { timestamps: true },
);
schema.index({ userId: 1, auctionId: 1 }, { unique: true });
schema.index({ userId: 1, createdAt: -1 });
schema.index({ auctionId: 1, userId: 1 });
module.exports = mongoose.model("Watchlist", schema);
