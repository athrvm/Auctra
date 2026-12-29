const { EventEmitter } = require("node:events");
const events = new EventEmitter();

function publish(auction) {
  if (auction) {
    events.emit("status", {
      auctionId: auction.id,
      status: auction.status,
      version: auction.__v,
      startTime: auction.startTime,
      endTime: auction.endTime,
      at: new Date(),
    });
  }
}

module.exports = { events, publish };
