const mongoose = require("mongoose");
// Record a generated public ID before uploading, including uploads interrupted by a crash.
module.exports = mongoose.model(
  "Asset",
  new mongoose.Schema({
    publicId: { type: String, required: true, unique: true },
    kind: { type: String, enum: ["image", "video"] },
    url: String,
    createdAt: { type: Date, default: Date.now, index: true },
  }),
);
