const mongoose = require("mongoose");

const addressSchema = new mongoose.Schema({
  recipient: String,
  phone: String,
  street: String,
  city: String,
  state: String,
  postalCode: String,
  country: String,
  isDefault: Boolean,
});

const applicationSchema = new mongoose.Schema({
  businessName: String,
  description: String,
  contactPhone: String,
  status: {
    type: String,
    enum: ["pending", "approved", "rejected"],
    default: "pending",
  },
  submittedAt: { type: Date, default: Date.now },
  reviewedAt: Date,
  reason: String,
});

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    phone: { type: String, default: "" },
    bio: { type: String, default: "", maxlength: 300 },
    avatarKey: { type: String, select: false, index: true, sparse: true },
    avatar: { type: Buffer, select: false },
    hasAvatar: { type: Boolean, default: false },
    addresses: { type: [addressSchema], select: false },
    addressVersion: { type: Number, default: 0 },
    application: { type: applicationSchema, select: false },
    adminHistory: {
      type: [
        {
          actor: mongoose.Schema.Types.ObjectId,
          action: String,
          reason: String,
          at: Date,
        },
      ],
      select: false,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    googleId: { type: String, unique: true, sparse: true, select: false },
    passwordHash: {
      type: String,
      required: function () {
        return !this.googleId;
      },
      select: false,
    },
    notificationPreferences: {
      email: { type: Boolean, default: true },
      realtime: { type: Boolean, default: true },
    },
    emailVerified: { type: Boolean, default: false },
    passwordVersion: { type: Number, default: 0 },
    verificationHash: {
      type: String,
      select: false,
      index: true,
      sparse: true,
    },
    verificationExpires: { type: Date, select: false },
    resetHash: { type: String, select: false, index: true, sparse: true },
    resetExpires: { type: Date, select: false },
    role: {
      type: String,
      enum: ["buyer", "seller", "admin"],
      default: "buyer",
      required: true,
    },
    suspended: { type: Boolean, default: false },
  },
  { timestamps: true },
);

userSchema.index({ "application.status": 1, _id: 1 });
module.exports = mongoose.model("User", userSchema);
