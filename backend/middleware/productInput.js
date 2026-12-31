const { z } = require("zod");
const { text } = require("./userInput");
const id = z
  .string()
  .regex(/^[0-9a-f]{24}$/i)
  .toLowerCase();
const condition = z.enum(["new", "like-new", "good", "fair", "used"]);
const quantity = z.number().int().min(0).max(1000000);
const product = z.strictObject({
  title: text(150),
  description: z.string().trim().min(1).max(4000).optional(),
  category: id.optional(),
  subcategory: id.nullable().optional(),
  brand: text(80).optional(),
  condition: condition.optional(),
  quantity: quantity.optional(),
  specifications: z
    .array(z.strictObject({ name: text(60), value: text(200) }))
    .max(30)
    .optional(),
  shipping: text(500).optional(),
});
const editProduct = product.partial().extend({
  brand: text(80).nullable().optional(),
  description: product.shape.description.nullable(),
  category: id.nullable().optional(),
  condition: condition.nullable().optional(),
  shipping: text(500).nullable().optional(),
});
const page = z
  .string()
  .regex(/^[1-9]\d{0,3}$/)
  .transform(Number);
const filters = z.strictObject({
  page: page.default(1),
  limit: page.refine((n) => n <= 50).default(20),
  sort: z.enum(["newest", "oldest"]).default("newest"),
  seller: id.optional(),
  category: id.optional(),
  subcategory: id.optional(),
  brand: text(80).optional(),
  condition: condition.optional(),
  search: text(100).optional(),
});
module.exports = { id, product, editProduct, quantity, filters };
