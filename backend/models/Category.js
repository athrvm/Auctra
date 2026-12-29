const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    parent: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Category",
      default: null,
    },
    active: { type: Boolean, default: true },
    deleted: { type: Boolean, default: false, select: false },
  },
  { timestamps: true },
);
schema.index(
  { parent: 1, name: 1 },
  {
    unique: true,
    collation: { locale: "en", strength: 2 },
    partialFilterExpression: { deleted: false },
  },
);
schema.index({ deleted: 1, active: 1, name: 1 });
module.exports = mongoose.model("Category", schema);
