const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const https = require("node:https");
const { once } = require("node:events");

// Exercise the actual SDK with fake keys and local HTTP responses only.
test("Cloudinary sends authenticated uploads and deletes, signs reads and handles provider errors", async (t) => {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push({ url: req.url, body });
    res.setHeader("Content-Type", "application/json");
    if (requests.length === 3) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: { message: "Rejected" } }));
      return;
    }
    res.end(
      JSON.stringify(
        req.url.endsWith("/destroy")
          ? { result: "ok" }
          : {
              public_id: "auctra/profiles/sample",
              secure_url: "https://test.invalid/sample.webp",
              type: "authenticated",
              resource_type: "image",
              format: "webp",
            },
      ),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  t.mock.method(https, "request", (options, callback) =>
    http.request(
      {
        host: "127.0.0.1",
        port: server.address().port,
        path: options.path,
        method: "POST",
        headers: options.headers,
      },
      callback,
    ),
  );
  delete process.env.CLOUDINARY_URL;
  process.env.CLOUDINARY_CLOUD_NAME = "demo-test";
  process.env.CLOUDINARY_API_KEY = "12345";
  process.env.CLOUDINARY_API_SECRET = "local-test-secret";
  const cloud = require("../config/cloudinary");
  const key = "auctra/profiles/sample";
  assert.equal(
    await cloud.upload(Buffer.from("test"), key, "image"),
    "https://test.invalid/sample.webp",
  );
  assert.match(requests[0].url, /image\/upload$/);
  assert.match(requests[0].body, /authenticated/);
  assert.match(requests[0].body, /signature/);
  t.mock.method(global, "fetch", async (url) => {
    assert.match(url, /\/image\/authenticated\/s--[^/]+--\//);
    assert.match(new URL(url).pathname, /auctra\/profiles\/sample\.webp$/);
    return new Response("test");
  });
  assert.equal((await cloud.read(key, "image")).toString(), "test");
  await cloud.remove(key, "image");
  assert.match(requests[1].url, /image\/destroy$/);
  assert.match(requests[1].body, /authenticated/);
  await assert.rejects(cloud.upload(Buffer.from("test"), key, "image"));
});
