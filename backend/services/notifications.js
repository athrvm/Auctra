const Notification = require("../models/Notification");
const Watchlist = require("../models/Watchlist");

async function notify(userIds, type, referenceId, eventId, session) {
  const users = [...new Set(userIds.filter(Boolean).map(String))];
  if (!users.length) return;
  const eventKey = type + "-" + eventId;
  await Notification.bulkWrite(users.map(userId => ({
    updateOne: {
      filter: { userId, eventKey },
      update: { $setOnInsert: { userId, eventKey, type, referenceId, delivery: "pending", createdAt: new Date() } },
      upsert: true,
      timestamps: false,
    },
  })), { session });
}

// The watchlist also serves as the subscription list for auction reminders.
async function watchers(auctionId, session) {
  return Watchlist.distinct("userId", { auctionId }).session(session ?? null);
}

function present(row) {
  return { id: row.id, type: row.type, referenceId: row.referenceId,
    readAt: row.readAt ?? null, createdAt: row.createdAt };
}

module.exports = { notify, watchers, present };
