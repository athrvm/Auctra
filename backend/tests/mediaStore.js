// Isolated provider for tests only. No Cloudinary network calls or credentials.
const files = new Map();
module.exports = {
  configured: true,
  async upload(bytes, key) {
    files.set(key, Buffer.from(bytes));
    return "https://test.invalid/" + key;
  },
  async read(key) {
    if (!files.has(key)) throw new Error("Missing media");
    return files.get(key);
  },
  async remove(key) {
    files.delete(key);
  },
  files,
};
