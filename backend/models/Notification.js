const mongoose = require("mongoose");
const id = mongoose.Schema.Types.ObjectId;
const schema = new mongoose.Schema({
  userId: { type: id, required: true },
  type: { type: String, required: true },
  referenceId: { type: id, required: true },
  eventKey: { type: String, required: true },
  readAt: Date,
  delivery: { type: String, enum: ["pending", "sent", "failed"], default: "pending" },
}, { timestamps: true });
schema.index({ userId: 1, eventKey: 1 }, { unique: true });
schema.index({ userId: 1, createdAt: -1, _id: -1 });
schema.index({ delivery: 1, createdAt: 1 });
module.exports = mongoose.model("Notification", schema);
