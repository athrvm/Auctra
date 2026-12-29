const mediasoup = require("mediasoup");
const Auction = require("../models/Auction");
const ChatMessage = require("../models/ChatMessage");
const { events } = require("../services/auctionEvents");

const mediaCodecs = [
  { kind: "audio", mimeType: "audio/opus", clockRate: 48000, channels: 2 },
  { kind: "video", mimeType: "video/VP8", clockRate: 90000 },
];

function listenInfo() {
  const min = Number(process.env.MEDIA_PORT_MIN || 41000);
  const max = Number(process.env.MEDIA_PORT_MAX || 41100);
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1024 || max > 65535 || min > max)
    throw new Error("Check media port range");
  return {
    protocol: "udp", ip: process.env.MEDIA_BIND_IP || "127.0.0.1",
    announcedAddress: process.env.MEDIA_ANNOUNCED_IP || undefined,
    portRange: { min, max },
  };
}

function createMedia(io, currentUser) {
  const rooms = new Map();
  let worker;
  let stopping = false;

  // Share one worker, but use an independent router per live seller.
  function getWorker() {
    if (!worker) {
      worker = mediasoup.createWorker().then(instance => {
        instance.once("died", () => {
          worker = null;
          for (const room of rooms.values()) stop(room);
        });
        return instance;
      }).catch(error => {
        worker = null;
        throw error;
      });
    }
    return worker;
  }

  function emit(room, name, fields = {}) {
    if (name === "viewer:count" && fields.viewers > 0)
      Auction.updateOne({ _id: room.id }, { $max: { peakViewers: fields.viewers } }, { timestamps: false })
        .catch(() => console.error("Could not record peak viewers."));
    io.local.to("auction:" + room.id).emit(name, { auctionId: room.id, ...fields });
  }

  function viewerCount(room) {
    const users = new Set();
    for (const peer of room.peers.values()) {
      if (peer.watching) users.add(peer.userId);
    }
    return users.size;
  }

  function stop(room) {
    if (rooms.get(room.id) !== room) return;
    rooms.delete(room.id);
    room.router?.close();
    room.peers.clear();
    emit(room, "stream:unavailable");
  }

  function leave(socket, id) {
    const room = rooms.get(id);
    if (!room) return;
    if (room.host === socket.id) return stop(room);
    const peer = room.peers.get(socket.id);
    room.peers.delete(socket.id);
    peer?.transport.close();
    if (peer?.watching) emit(room, "viewer:count", { viewers: viewerCount(room) });
  }

  function describe(id) {
    const room = rooms.get(id);
    const tracks = room ? [...room.producers.values()].map(p => ({ id: p.id, kind: p.kind })) : [];
    return { available: tracks.length > 0, tracks, viewers: room ? viewerCount(room) : 0 };
  }

  async function start(socket, id) {
    if (rooms.has(id)) return { error: "Another broadcast is active." };
    const room = { id, host: socket.id, peers: new Map(), producers: new Map() };
    rooms.set(id, room);
    try {
      const instance = await getWorker();
      room.router = await instance.createRouter({ mediaCodecs });
      if (rooms.get(id) !== room) {
        room.router.close();
        return { error: "Broadcast stopped." };
      }
      return { ok: true };
    } catch (error) {
      stop(room);
      throw error;
    }
  }

  async function transportFor(room, socket) {
    const transport = await room.router.createWebRtcTransport({ listenInfos: [listenInfo()] });
    if (!socket.connected || !socket.rooms.has("auction:" + room.id) || rooms.get(room.id) !== room) {
      transport.close();
      return { error: "Room closed." };
    }
    const previous = room.peers.get(socket.id);
    if (previous && room.host === socket.id) {
      transport.close();
      return { error: "Already publishing." };
    }
    if (previous) leave(socket, room.id);
    room.peers.set(socket.id, { transport, userId: socket.data.userId, consumers: new Map() });
    transport.on("dtlsstatechange", state => {
      if (["closed", "failed"].includes(state) && room.peers.get(socket.id)?.transport === transport)
        leave(socket, room.id);
    });
    return {
      routerCapabilities: room.router.rtpCapabilities, ...describe(room.id),
      transport: {
        id: transport.id, iceParameters: transport.iceParameters,
        iceCandidates: transport.iceCandidates, dtlsParameters: transport.dtlsParameters,
      },
    };
  }

  async function handle(socket, action, request) {
    const id = request?.auctionId;
    if (typeof id !== "string" || !/^[a-f0-9]{24}$/.test(id) || !socket.rooms.has("auction:" + id))
      return { error: "Join the auction first." };
    const user = await currentUser(socket);
    if (!user) return { error: "Sign in again." };
    const auction = await Auction.findOne({
      _id: id, status: "LIVE", startTime: { $lte: new Date() }, endTime: { $gt: new Date() },
    }).select("sellerId");
    if (!auction || stopping || !socket.connected || !socket.rooms.has("auction:" + id))
      return { error: "Auction unavailable." };
    const owner = user.role === "seller" && auction.sellerId.equals(user.id);
    if (action === "start") return owner ? start(socket, id) : { error: "Only the seller can broadcast." };
    if (action === "moderate") {
      if (!owner || typeof request.messageId !== "string" || !/^[a-f0-9]{24}$/.test(request.messageId))
        return { error: "Seller and message required." };
      const removed = await ChatMessage.deleteOne({ _id: request.messageId, auctionId: id });
      if (removed.deletedCount) io.to("auction:" + id).emit("chat:deleted", { auctionId: id, messageId: request.messageId });
      return { ok: true };
    }
    const room = rooms.get(id);
    if (!room?.router) return { error: "Seller offline." };
    const host = room.host === socket.id;
    if (host && !owner) return { error: "Seller access required." };
    if (action === "stop") {
      if (!host) return { error: "Only the broadcasting session can stop." };
      stop(room);
      return { ok: true };
    }
    if (action === "transport") return transportFor(room, socket);
    const peer = room.peers.get(socket.id);
    if (!peer || peer.transport.id !== request.transportId) return { error: "Invalid transport." };
    const { transport, consumers } = peer;
    if (action === "connect") {
      await transport.connect({ dtlsParameters: request.dtlsParameters });
      return { ok: true };
    }
    if (action === "produce") {
      const { kind, rtpParameters } = request;
      if (!host || !owner || !["audio", "video"].includes(kind) || room.producers.has(kind))
        return { error: "Publishing denied." };
      const producer = await transport.produce({ kind, rtpParameters });
      room.producers.set(kind, producer);
      producer.observer.once("close", () => {
        room.producers.delete(kind);
        emit(room, "stream:producer-closed", { id: producer.id });
      });
      emit(room, "stream:available", { id: producer.id, kind });
      return { id: producer.id };
    }
    if (action === "consume") {
      const { producerId, rtpCapabilities } = request;
      const track = [...room.producers.values()].find(p => p.id === producerId);
      if (host || !track || consumers.has(producerId) ||
          !room.router.canConsume({ producerId, rtpCapabilities }))
        return { error: "Track unavailable or unsupported." };
      const consumer = await transport.consume({ producerId, rtpCapabilities, paused: true });
      consumers.set(producerId, consumer);
      consumer.observer.once("close", () => consumers.delete(producerId));
      return { id: consumer.id, producerId, kind: consumer.kind, rtpParameters: consumer.rtpParameters };
    }
    if (action === "resume") {
      const consumer = consumers.get(request.producerId);
      if (!consumer) return { error: "Unknown consumer." };
      await consumer.resume();
      if (!peer.watching) {
        peer.watching = true;
        emit(room, "viewer:count", { viewers: viewerCount(room) });
      }
      return { ok: true };
    }
  }

  function attach(socket) {
    let attempts = 0;
    let reset = 0;
    let queue = Promise.resolve();
    for (const action of ["start", "stop", "transport", "connect", "produce", "consume", "resume", "moderate"]) {
      socket.on("stream:" + action, (request, ack) => {
        if (typeof ack !== "function") return;
        if (Date.now() > reset) {
          attempts = 0;
          reset = Date.now() + 10000;
        }
        if (++attempts > 40) return ack({ error: "Too many media requests." });
        // Serialize a socket's operations to prevent duplicate tracks during negotiation.
        queue = queue.then(() => handle(socket, action, request))
          .then(ack).catch(() => ack({ error: "Media negotiation failed." }));
      });
    }
  }

  function status(change) {
    const room = rooms.get(change.auctionId);
    if (room && change.status !== "LIVE") stop(room);
  }
  events.on("status", status);
  async function close() {
    stopping = true;
    events.off("status", status);
    for (const room of rooms.values()) stop(room);
    (await worker?.catch(() => null))?.close();
  }
  function counts() {
    let producers = 0;
    let consumers = 0;
    for (const room of rooms.values()) {
      producers += room.producers.size;
      for (const peer of room.peers.values()) consumers += peer.consumers.size;
    }
    return { producers, consumers };
  }
  return { attach, leave, describe, close, counts, status };
}

module.exports = createMedia;
