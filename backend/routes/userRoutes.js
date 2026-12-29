const express = require("express");
const { z } = require("zod");
const { rateLimit } = require("express-rate-limit");
const requireLogin = require("../middleware/requireLogin");
const requireRole = require("../middleware/requireRole");
const { checkId, validate, phone, text } = require("../middleware/userInput");
const profile = require("../controllers/profileController");
const address = require("../controllers/addressController");
const seller = require("../controllers/sellerController");

const router = express.Router();
router.param("userId", checkId);
router.param("addressId", checkId);
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

const profileForm = z
  .strictObject({
    name: text(80).refine((name) => name.length >= 2),
    phone: phone.or(z.literal("")),
    bio: z.string().trim().max(300),
  })
  .partial();
const addressForm = z.strictObject({
  recipient: text(80),
  phone,
  street: text(180),
  city: text(80),
  state: text(80),
  postalCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9 -]{1,11}$/),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/),
});
const application = z.strictObject({
  businessName: text(100),
  description: text(500),
  contactPhone: phone,
});

router.get("/:userId/avatar", profile.getAvatar);
router.get("/me", requireLogin, profile.getProfile);
router.get("/:userId", profile.getProfile);
router.use(requireLogin);
router.patch("/me", validate(profileForm), profile.updateProfile);
router.post(
  "/me/avatar",
  rateLimit({ windowMs: 60000, limit: 10, keyGenerator: (req) => req.user.id }),
  express.raw({
    type: ["image/jpeg", "image/png", "image/webp"],
    limit: "2mb",
    inflate: false,
  }),
  profile.uploadAvatar,
);
router.delete("/me/avatar", profile.deleteAvatar);

router.get("/me/addresses", address.loadAddresses, address.list);
router.post(
  "/me/addresses",
  validate(addressForm),
  address.loadAddresses,
  address.add,
);
router.patch(
  "/me/addresses/:addressId",
  validate(addressForm.partial()),
  address.loadAddresses,
  address.edit,
);
router.patch(
  "/me/addresses/:addressId/default",
  address.loadAddresses,
  address.setDefault,
);
router.delete(
  "/me/addresses/:addressId",
  address.loadAddresses,
  address.remove,
);
router.post(
  "/me/seller-application",
  requireRole("buyer"),
  validate(application),
  seller.apply,
);
router.get("/me/seller-application", seller.status);

module.exports = router;
