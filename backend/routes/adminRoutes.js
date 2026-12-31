const router = require("express").Router();
const { z } = require("zod");
const requireLogin = require("../middleware/requireLogin");
const requireRole = require("../middleware/requireRole");
const { checkId, validate, text } = require("../middleware/userInput");
const admin = require("../controllers/adminController");

router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.use(requireLogin, requireRole("admin"));
router.param("userId", checkId);
router.param("applicationId", checkId);

const review = z.discriminatedUnion("decision", [
  z.strictObject({ decision: z.literal("approved") }),
  z.strictObject({ decision: z.literal("rejected"), reason: text(300) }),
]);
const suspension = z.strictObject({
  suspended: z.boolean(),
  reason: text(300),
});

router.get("/users", admin.listUsers(false));
router.get("/users/:userId", admin.getUser);
router.get("/seller-applications", admin.listUsers(true));
router.patch(
  "/users/:userId/seller-applications/:applicationId",
  validate(review),
  admin.review,
);
router.patch(
  "/users/:userId/suspension",
  validate(suspension),
  admin.setSuspension,
);
router.get("/users/:userId/history", admin.getHistory);
module.exports = router;
