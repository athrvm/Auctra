const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { startTestServer, stopTestServer } = require("./testServer");
const createAccount = require("./fixtures");
const store = require("./mediaStore");
const inventory = require("../services/inventoryService");
const avatars = require("../services/avatarService");
const Product = require("../models/Product");
const User = require("../models/User");
const png = require("node:fs").readFileSync(
  require.resolve("../../postman/phase-3.2/avatar.png"),
);
let base, seller, other, admin, category, subcategory;
before(async () => {
  base = (await startTestServer()) + "/api/v1";
  seller = await createAccount("seller");
  other = await createAccount("seller");
  admin = await createAccount("admin");
  category = (
    await call(admin, "POST", "/admin/categories", { name: "Tech" }, 201)
  ).category._id;
  subcategory = (
    await call(
      admin,
      "POST",
      "/admin/categories",
      { name: "Keys", parent: category },
      201,
    )
  ).category._id;
});
after(stopTestServer);

async function call(account, method, path, data, status = 200, extra = {}) {
  const headers = { ...extra };
  if (account) headers.Authorization = "Bearer " + account.token;
  let body = data;
  if (data && !(data instanceof FormData) && !Buffer.isBuffer(data)) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(data);
  }
  const response = await fetch(base + path, { method, headers, body });
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(
    response.status,
    status,
    method + " " + path + " " + bytes.toString().slice(0, 150),
  );
  return response.headers.get("content-type")?.includes("json")
    ? JSON.parse(bytes)
    : bytes;
}
function photos(...files) {
  const body = new FormData();
  for (const file of files)
    body.append("images", new Blob([file], { type: "image/png" }), "photo.png");
  return body;
}
async function draft(title, quantity = 2) {
  const data = {
    title,
    quantity,
    condition: "good",
    description: "Mechanical board",
    brand: "Desk",
    category,
    subcategory,
    shipping: "Courier",
  };
  return (
    "/products/" +
    (await call(seller, "POST", "/products", data, 201)).product.id
  );
}
async function published(title, quantity) {
  const path = await draft(title, quantity);
  await call(seller, "POST", path + "/images", photos(png));
  await call(seller, "POST", path + "/publish");
  return path;
}

test("category hierarchy, duplicate names and referenced deletion", async () => {
  await call(admin, "POST", "/admin/categories", { name: "TECH" }, 409);
  await call(
    admin,
    "POST",
    "/admin/categories",
    { name: "Bad", parent: subcategory },
    422,
  );
  await call(admin, "DELETE", "/admin/categories/" + category, null, 409);
  await call(
    seller,
    "POST",
    "/products",
    { title: "Bad", category: subcategory },
    409,
  );
});

test("only the owner can preview, replace or delete private media", async () => {
  const path = await draft("Preview");
  await call(null, "GET", path, null, 404);
  await call(other, "PATCH", path, { title: "No" }, 404);
  await call(seller, "POST", path + "/publish", null, 409);
  await call(seller, "POST", path + "/images", Buffer.from("bad"), 400, {
    "Content-Type": "multipart/form-data",
  });
  const count = store.files.size;
  const { product } = await call(
    seller,
    "POST",
    path + "/images",
    photos(png, png),
  );
  assert.equal(product.images.length, 2);
  assert.equal(store.files.size, count + 4);
  const [a, b] = product.images;
  await call(other, "GET", a.url.slice(7), null, 404);
  await call(seller, "GET", a.thumbnail.slice(7));
  await call(seller, "PUT", path + "/images/order", { ids: [b.id, b.id] }, 409);
  const reordered = await call(seller, "PUT", path + "/images/order", {
    ids: [b.id, a.id],
  });
  assert.equal(reordered.product.cover.id, b.id);
  await call(seller, "PUT", a.url.slice(7), photos(png));
  await call(seller, "GET", a.url.slice(7), null, 404);
  await call(
    seller,
    "POST",
    path + "/images",
    photos(png, Buffer.from("broken")),
    422,
  );
  assert.equal(store.files.size, count + 4);
  await call(seller, "DELETE", path, null, 204);
  assert.equal(store.files.size, count);
});

test("incomplete configuration fails closed and avatar migration verifies bytes", async (t) => {
  const user = await createAccount();
  await User.updateOne(
    { _id: user.id },
    { $set: { avatar: png, hasAvatar: true } },
  );
  const avatar = "/users/" + user.id + "/avatar";
  assert.deepEqual(await call(null, "GET", avatar), png);
  await assert.rejects(
    avatars.replace(
      { ...store, read: async () => Buffer.from("bad") },
      user.id,
      png,
      true,
    ),
  );
  assert.deepEqual(await call(null, "GET", avatar), png);
  assert.ok(await avatars.replace(store, user.id, png, true));
  assert.equal(
    (await User.findById(user.id).select("avatar")).avatar,
    undefined,
  );
  assert.deepEqual(await call(null, "GET", avatar), png);
  const app = require("../app");
  t.after(() => {
    app.locals.storage = store;
  });
  app.locals.storage = { configured: false };
  await call(user, "POST", "/users/me/avatar", png, 503, {
    "Content-Type": "image/png",
  });
  app.locals.storage = {
    ...store,
    upload: async () => {
      throw new Error("offline");
    },
  };
  await call(user, "POST", "/users/me/avatar", png, 502, {
    "Content-Type": "image/png",
  });
  app.locals.storage = store;
  assert.deepEqual(await call(null, "GET", avatar), png);
});

test("video access, byte ranges and cleanup", async () => {
  const path = await draft("Demo");
  const header = { "Content-Type": "video/mp4" };
  await call(seller, "POST", path + "/video", png, 415, header);
  // Only exercise the API transport here. Cloudinary handles actual video decoding.
  const bytes = Buffer.from(
    "000000186674797069736f6d0000020069736f6d6d703432",
    "hex",
  );
  await call(seller, "POST", path + "/video", bytes, 200, header);
  await call(null, "GET", path + "/video", null, 404);
  await call(seller, "HEAD", path + "/video");
  assert.deepEqual(
    await call(seller, "GET", path + "/video", null, 206, {
      Range: "bytes=4-7",
    }),
    Buffer.from("ftyp"),
  );
  await call(seller, "DELETE", path + "/video");
  await call(seller, "GET", path + "/video", null, 404);
});

test("public search, disabled categories, suspended sellers and transitions", async () => {
  const path = await published("Ergonomic keyboard");
  const query =
    "/products?search=keyboard&condition=good&brand=Desk&limit=1&category=" +
    category +
    "&subcategory=" +
    subcategory +
    "&seller=" +
    seller.id;
  const search = () => call(null, "GET", query);
  assert.equal((await search()).total, 1);
  await call(null, "GET", "/products?limit=100", null, 422);
  await call(admin, "PATCH", "/admin/categories/" + category, {
    active: false,
  });
  assert.equal((await search()).total, 0);
  await call(null, "GET", path, null, 404);
  await call(admin, "PATCH", "/admin/categories/" + category, { active: true });
  await User.updateOne({ _id: seller.id }, { suspended: true });
  assert.equal((await search()).total, 0);
  await User.updateOne({ _id: seller.id }, { suspended: false });
  await call(seller, "POST", path + "/archive");
  assert.equal((await search()).total, 0);
  await call(seller, "POST", path + "/restore");
  await call(seller, "DELETE", path, null, 204);
});

test("simultaneous reservations cannot oversell and sold units cannot be released twice", async () => {
  const path = await published("Stock", 1);
  const productId = path.split("/").pop();
  const auctions = [
    new mongoose.Types.ObjectId(),
    new mongoose.Types.ObjectId(),
  ];
  const results = await Promise.allSettled(
    auctions.map((id) => inventory.reserve(productId, id, 1)),
  );
  assert.equal(
    results.filter((result) => result.status === "fulfilled").length,
    1,
  );
  const winner =
    auctions[results.findIndex((result) => result.status === "fulfilled")];
  await call(seller, "PATCH", path, { title: "Locked" }, 409);
  await call(seller, "DELETE", path, null, 409);
  await inventory.finish(productId, winner, false);
  await inventory.reserve(productId, winner, 1);
  await inventory.finish(productId, winner, true);
  await assert.rejects(inventory.finish(productId, winner, true));
  const product = await Product.findById(productId);
  assert.equal(product.status, "sold");
  assert.equal(product.available, 0);
  assert.equal(product.sold, 1);
});
