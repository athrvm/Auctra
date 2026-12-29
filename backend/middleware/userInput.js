const { z } = require("zod");

const phone = z
  .string()
  .trim()
  .regex(/^\+?[1-9]\d{6,14}$/);
const text = (max) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\x00-\x1f\x7f]+$/);

function checkId(req, res, next, value) {
  if (!/^[0-9a-f]{24}$/i.test(value))
    return res.status(422).json({ error: "Invalid ID." });
  next();
}

function validate(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success || !Object.keys(result.data).length) {
      return res.status(422).json({
        error: "Check the request fields.",
        fields: result.error?.issues.map((issue) => issue.path.join(".")),
      });
    }
    req.body = result.data;
    next();
  };
}

module.exports = { phone, text, checkId, validate };
