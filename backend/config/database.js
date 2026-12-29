const mongoose = require("mongoose");

async function connectDatabase(uri) {
  // Fail quickly if MongoDB is unavailable instead of queuing requests.
  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 5000,
    bufferCommands: false,
    maxPoolSize: 50,
    waitQueueTimeoutMS: 2500,
  });
}

module.exports = connectDatabase;
