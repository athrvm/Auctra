const { z } = require("zod");
const { id } = require("./productInput");
const { text } = require("./userInput");
const price = z.number().int().positive().max(1000000000000);
const date = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value));
const fields = z.strictObject({
  title: text(150),
  description: z.string().trim().min(1).max(4000),
  startingPrice: price,
  minimumIncrement: price,
  reservePrice: price.nullable().optional(),
  buyNowPrice: price.nullable().optional(),
  shippingCharges: z.number().int().min(0).max(1000000000).optional(),
  quantity: z.number().int().min(1).max(1000000).optional(),
  durationSeconds: z.number().int().min(10).max(604800),
  startTime: date.nullable().optional(),
  thumbnailId: id.optional(),
  visibility: z.enum(["public", "unlisted"]).optional(),
  antiSniping: z
    .strictObject({
      enabled: z.boolean(),
      windowSeconds: z.number().int().min(1).max(300),
      extensionSeconds: z.number().int().min(1).max(300),
    })
    .optional(),
});
const create = fields.extend({ productId: id });
const edit = fields.partial();
const schedule = z.strictObject({ startTime: date.optional() });
const cancel = z.strictObject({ reason: text(300).optional() });
const pagination = z.strictObject({
  page: z
    .string()
    .regex(/^[1-9]\d{0,3}$/)
    .transform(Number)
    .default(1),
  limit: z
    .string()
    .regex(/^[1-9]\d?$/)
    .transform(Number)
    .refine((n) => n <= 50)
    .default(20),
});
const discovery = pagination.extend({
  q: z.string().trim().min(1).max(100).optional(),
  category: id.optional(),
  seller: id.optional(),
});
module.exports = { create, edit, schedule, cancel, pagination, discovery };
