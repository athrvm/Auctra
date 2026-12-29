const cloudinary = require("cloudinary").v2;
const {
  CLOUDINARY_CLOUD_NAME: cloud_name,
  CLOUDINARY_API_KEY: api_key,
  CLOUDINARY_API_SECRET: api_secret,
} = process.env;
const configured = Boolean(cloud_name && api_key && api_secret);
if (configured)
  cloudinary.config({ cloud_name, api_key, api_secret, secure: true });

function upload(bytes, publicId, kind) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        disable_promises: true,
        public_id: publicId,
        type: "authenticated",
        resource_type: kind,
        overwrite: false,
        allowed_formats: kind === "video" ? ["mp4"] : ["webp"],
        timeout: 60000,
      },
      (error, result) => {
        if (error) return reject(error);
        if (
          !result ||
          !result.secure_url ||
          result.public_id !== publicId ||
          result.type !== "authenticated" ||
          result.resource_type !== kind ||
          result.format !== (kind === "video" ? "mp4" : "webp") ||
          (kind === "video" && !result.video)
        ) {
          return reject(new Error("Unexpected Cloudinary response"));
        }
        resolve(result.secure_url);
      },
    );
    stream.on("error", reject);
    stream.end(bytes);
  });
}

async function read(publicId, kind) {
  // Never return this signed URL to clients. The API checks access on every read.
  const url = cloudinary.url(publicId, {
    type: "authenticated",
    resource_type: kind,
    format: kind === "video" ? "mp4" : "webp",
    secure: true,
    sign_url: true,
  });
  const response = await fetch(url, {
    signal: AbortSignal.timeout(30000),
    redirect: "error",
  });
  if (!response.ok) throw new Error("Cannot read media");
  return Buffer.from(await response.arrayBuffer());
}

async function remove(publicId, kind) {
  const result = await cloudinary.uploader.destroy(publicId, {
    resource_type: kind,
    type: "authenticated",
    invalidate: true,
  });
  if (!["ok", "not found"].includes(result.result))
    throw new Error("Cannot delete media");
}
module.exports = { configured, upload, read, remove };
