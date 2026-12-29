const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    auctionId: { type: mongoose.Schema.Types.ObjectId, ref: "Auction", required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    name: { type: String, required: true },
    text: { type: String, required: true, maxlength: 500 },
  },
  { timestamps: true },
);

schema.index({ auctionId: 1, createdAt: -1, _id: -1 });
module.exports = mongoose.model("ChatMessage", schema);
