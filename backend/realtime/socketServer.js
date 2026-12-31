const { Server } = require("socket.io");
const bids = require("../services/bidService");
const Auction = require("../models/Auction");
const ChatMessage = require("../models/ChatMessage");
const sessions = require("../services/sessionService");
const redis = require("../config/redis");
const { events } = require("../services/auctionEvents");

const objectId = /^[0-9a-f]{24}$/i;
const room = (id) => `auction:${id}`;
const publicStatus = ["SCHEDULED", "LIVE", "ENDED"];

function messageView(message) {
  return {
    id: message.id,
    auctionId: String(message.auctionId),
    userId: String(message.userId),
    name: message.name,
    text: message.text,
    createdAt: message.createdAt,
  };
}

function createSocketServer(httpServer) {
  const io = new Server(httpServer, {
    maxHttpBufferSize: 65536,
    transports: ["websocket", "polling"],
    cors: { origin: false },
  });
  const adapter = redis.adapter();
  if (adapter) io.adapter(adapter);
  const media = require("./media")(io, currentUser);
  const members = new Map(); // auction ID -> user ID -> socket IDs
  const chatWindows = new Map(); // user ID -> current 10-second window

  const accountIds = auctionId => [...(members.get(auctionId)?.keys() || [])];
  io.on("auctra:presence", (auctionId, reply) => reply(accountIds(auctionId)));
  async function count(auctionId) {
    const local = accountIds(auctionId);
    if (!redis.clustered || !redis.ready()) return local.length;
    try {
      const remote = await io.serverSideEmitWithAck("auctra:presence", auctionId);
      return new Set(local.concat(...remote)).size;
    } catch {
      return accountIds(auctionId).length;
    }
  }
  async function presence(auctionId) {
    const viewers = await count(auctionId);
    io.to(room(auctionId)).emit("auction:presence", { auctionId, viewers });
    return viewers;
  }

  function enter(socket, auctionId) {
    let users = members.get(auctionId);
    if (!users) members.set(auctionId, (users = new Map()));
    const userId = String(socket.data.userId);
    let sockets = users.get(userId);
    if (!sockets) users.set(userId, (sockets = new Set()));
    sockets.add(socket.id);
    socket.join(room(auctionId));
    return presence(auctionId);
  }

  function leave(socket, auctionId) {
    if (!socket.rooms.has(room(auctionId))) return;
    media.leave(socket, auctionId);
    socket.leave(room(auctionId));
    const users = members.get(auctionId);
    const sockets = users?.get(String(socket.data.userId));
    sockets?.delete(socket.id);
    if (sockets?.size === 0) users.delete(String(socket.data.userId));
    if (users?.size === 0) members.delete(auctionId);
    void presence(auctionId);
  }

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      const authError = () => Object.assign(new Error("Please sign in again."), { data: { code: "AUTH_REQUIRED" } });
      if (typeof token !== "string" || token.length > 4096) return next(authError());
      const session = await sessions.findSession(token);
      if (!session) return next(authError());
      socket.authToken = token;
      socket.data.userId = session.userId.id;
      socket.data.sessionId = session.id;
      next();
    } catch {
      next(new Error("Authentication unavailable."));
    }
  });

  async function currentUser(socket) {
    const session = await sessions.findSession(socket.authToken);
    return session?.userId || null;
  }

  async function getAuction(id) {
    if (typeof id !== "string" || !objectId.test(id)) return null;
    const auction = await Auction.findById(id).select("status startTime endTime history __v totalBids currentPrice minimumIncrement startingPrice").lean();
    return auction && publicStatus.includes(auction.status) ? auction : null;
  }

  io.on("connection", (socket) => {
    media.attach(socket);
    socket.on("session:renew", async (data, ack) => {
      if (typeof ack !== "function") return;
      try {
        const token = data?.token;
        const session = typeof token === "string" && token.length < 4096 &&
          await sessions.findSession(token);
        if (!session || session.userId.id !== socket.data.userId || session.id !== socket.data.sessionId)
          return ack({ error: "Please sign in again." });
        socket.authToken = token;
        ack({ ok: true });
      } catch {
        ack({ error: "Could not renew session." });
      }
    });
    socket.join("user:" + socket.data.userId);
    socket.on("bid:place", (data, ack) => submit(data, ack, false));
    socket.on("proxy:set", (data, ack) => submit(data, ack, true));
    async function submit(data, ack, proxy) {
      if (typeof ack !== "function") return;
      function reject(code, error) {
        const result = { code, error };
        socket.emit("bid:rejected", result);
        ack(result);
      }
      try {
        const { auctionId, ...body } = data || {};
        if (typeof auctionId !== "string" || !objectId.test(auctionId) ||
            !socket.rooms.has(room(auctionId.toLowerCase())))
          return reject("ROOM_REQUIRED", "Join the auction first.");
        const user = await currentUser(socket);
        if (!user) return reject("ACCOUNT_RESTRICTED", "Please sign in again.");
        const result = await bids.place(user, auctionId, body, proxy);
        if (result.body.error) socket.emit("bid:rejected", result.body);
        ack(result.body);
      } catch {
        reject("BID_UNAVAILABLE", "Retry with the same request ID.");
      }
    }

    socket.on("auction:sync", async (data, ack) => {
      if (typeof ack !== "function") return;
      try {
        const id = data?.auctionId;
        if (typeof id !== "string" || !objectId.test(id) ||
            !socket.rooms.has(room(id)) || !(await currentUser(socket)))
          return ack({ error: "Join the auction first." });
        const auction = await Auction.findById(id);
        if (!auction) return ack({ error: "Auction unavailable." });
        const snapshot = { auctionId: id, serverTime: new Date(),
          ...bids.state(auction),
          status: auction.status, endTime: auction.endTime };
        socket.emit("auction:state", snapshot);
        ack(snapshot);
      } catch {
        ack({ error: "Unable to sync auction." });
      }
    });

    let joinWindow = 0;
    let joinsInWindow = 0;
    const check = setInterval(() => {
      currentUser(socket)
        .then((user) => { if (!user) socket.disconnect(true); })
        .catch(() => socket.disconnect(true));
    }, 30000);
    check.unref();

    socket.on("auction:join", async (data, ack) => {
      if (typeof ack !== "function") return;
      const id = typeof data?.auctionId === "string" ? data.auctionId.toLowerCase() : null;
      let entered = false;
      try {
        if (!(await currentUser(socket))) return ack({ code: "AUTH_REQUIRED", error: "Please sign in again." });
        const now = Date.now();
        if (now - joinWindow >= 10000) {
          joinWindow = now;
          joinsInWindow = 0;
        }
        if (++joinsInWindow > 20) return ack({ error: "Slow down before joining again." });
        const auction = await getAuction(id);
        if (!auction) return ack({ error: "Auction unavailable." });
        if (socket.rooms.size >= 12 && !socket.rooms.has(room(id)))
          return ack({ error: "Leave another auction first." });
        if (!socket.connected) return;
        entered = !socket.rooms.has(room(id));
        const viewers = enter(socket, id);
        // Subscribe first so bids and messages committed during the snapshot are delivered too.
        const [snapshot, messages, count] = await Promise.all([
          getAuction(id),
          ChatMessage.find({ auctionId: id }).sort({ createdAt: -1, _id: -1 }).limit(50),
          viewers,
        ]);
        if (!snapshot) {
          leave(socket, id);
          return ack({ error: "Auction unavailable." });
        }
        ack({
          auctionId: id,
          ...bids.state(snapshot),
          serverTime: new Date(),
          status: snapshot.status,
          startTime: snapshot.startTime,
          endTime: snapshot.endTime,
          viewers: count,
          messages: messages.reverse().map(messageView),
          activity: snapshot.history.slice(-20).map(({ status, at }) => ({ status, at })),
        });
      } catch {
        if (entered) leave(socket, id);
        ack({ error: "Unable to join auction." });
      }
    });

    socket.on("auction:leave", (data, ack) => {
      const id = data?.auctionId;
      if (typeof id === "string" && objectId.test(id)) leave(socket, id);
      if (typeof ack === "function") ack({ ok: true });
    });

    socket.on("chat:send", async (data, ack) => {
      if (typeof ack !== "function") return;
      try {
        const user = await currentUser(socket);
        if (!user) return ack({ error: "Please sign in again." });
        const id = data?.auctionId;
        if (typeof id !== "string" || !objectId.test(id) || !socket.rooms.has(room(id)))
          return ack({ error: "Join the auction first." });
        const text = data?.text;
        if (typeof text !== "string" || text.trim().length < 1 || text.trim().length > 500)
          return ack({ error: "Message must be 1–500 characters." });
        const userId = String(user.id);
        if (redis.clustered) {
          const [hits] = await redis.hit("chat:" + userId, 10000);
          if (hits > 5) return ack({ error: "Slow down before sending again." });
        } else {
          const now = Date.now();
          let window = chatWindows.get(userId);
          if (!window || now - window.start >= 10000) {
            window = { start: now, count: 0 };
            chatWindows.set(userId, window);
            const current = window;
            const cleanup = setTimeout(() => {
              if (chatWindows.get(userId) === current) chatWindows.delete(userId);
            }, 10000);
            cleanup.unref();
          }
          if (++window.count > 5) return ack({ error: "Slow down before sending again." });
        }
        const auction = await Auction.findOne({ _id: id, status: "LIVE", endTime: { $gt: new Date() } }).select("_id");
        if (!auction) return ack({ error: "Chat is available only during a live auction." });
        const message = await ChatMessage.create({ auctionId: id, userId: user.id, name: user.name, text: text.trim() });
        const view = messageView(message);
        io.to(room(id)).emit("chat:message", view);
        ack({ ok: true, message: view });
      } catch {
        ack({ error: "Unable to send message." });
      }
    });

    socket.on("disconnecting", () => {
      clearInterval(check);
      for (const name of socket.rooms) {
        if (name.startsWith("auction:")) leave(socket, name.slice(8));
      }
    });
  });

  function status(change) {
    io.to(room(change.auctionId)).emit("auction:activity", change);
    if (redis.clustered && redis.ready()) io.serverSideEmit("auctra:status", change);
  }
  io.on("auctra:status", media.status);
  const stopBids = require("./bidEvents")(io);
  events.on("status", status);

  async function close() {
    await media.close();
    await stopBids();
    events.off("status", status);
    await new Promise((resolve) => io.close(resolve));
  }

  return { io, close, media, rooms: () => members.size };
}

module.exports = createSocketServer;
