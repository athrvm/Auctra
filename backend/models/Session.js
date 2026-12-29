const mongoose = require("mongoose");

// One record per sign-in. Removing it makes logout effective immediately.
const sessionSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
    index: true,
  },
  passwordVersion: { type: Number, required: true },
  refreshHash: {
    type: String,
    required: true,
    unique: true,
    sparse: true,
    select: false,
  },
  expiresAt: { type: Date, required: true, expires: 0 },
});

module.exports = mongoose.model("Session", sessionSchema);
