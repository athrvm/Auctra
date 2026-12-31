import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { accountRequest, roomAccessToken } from "@/account/session";
import { apiGet } from "@/lib/api";

const roomStatuses = ["SCHEDULED", "LIVE", "ENDED"];
const authoritativeFields = [
  "version", "status", "startTime", "endTime", "currentPrice", "totalBids", "minimumBid",
  "outcome", "winningPrice", "endedAt", "winnerId",
];

export class RoomRequestError extends Error {
  constructor(message, code, uncertain = false) {
    super(message);
    this.code = code;
    this.uncertain = uncertain;
  }
}

export async function sendRoom(socket, auctionId, event, fields = {}) {
  if (!socket?.connected) throw new RoomRequestError("Reconnect to the room and try again.", "DISCONNECTED");
  let response;
  try {
    response = await socket.timeout(10000).emitWithAck(event, { ...fields, auctionId });
  } catch {
    throw new RoomRequestError("The room didn’t confirm this request.", "NO_ACK", true);
  }
  if (response?.error) throw Object.assign(new RoomRequestError(response.error, response.code), { reply: response });
  if (!response) throw new RoomRequestError("The room didn’t confirm this request.", "NO_ACK", true);
  return response;
}

function clockOffset(serverTime, receivedAt = Date.now()) {
  const server = Date.parse(serverTime);
  return Number.isFinite(server) ? server - receivedAt : 0;
}

export function mergeLot(lot, next) {
  if ((next.version ?? -1) < (lot.version ?? -1)) return lot;
  const details = {};
  for (const field of authoritativeFields) {
    if (next[field] !== undefined) details[field] = next[field];
  }
  if (next.minimumBid === undefined && next.currentPrice !== undefined)
    details.minimumBid = next.totalBids ? next.currentPrice + lot.minimumIncrement : lot.startingPrice;
  return { ...lot, ...details };
}

function mergeRows(previous, next, order, limit) {
  const rows = new Map(previous.map(row => [row.id, row]));
  for (const row of next) rows.set(row.id, row);
  return [...rows.values()].sort(order).slice(-limit);
}

const byTime = (first, second) => first.createdAt.localeCompare(second.createdAt) || first.id.localeCompare(second.id);
const byBid = (first, second) => first.sequenceNumber - second.sequenceNumber;

export function useAuctionRoom(initialLot, serverTime, receivedAt, userId, enabled) {
  const id = initialLot._id;
  const canJoin = Boolean(enabled && userId && roomStatuses.includes(initialLot.status));
  const socketRef = useRef(null);
  const readyRef = useRef(false);
  const [retry, setRetry] = useState(0);
  const [room, setRoom] = useState(() => ({
    lot: initialLot, offset: clockOffset(serverTime, receivedAt), connection: canJoin ? "connecting" : "idle",
    socket: null, revision: 0, viewers: null, watching: 0, messages: [], bids: [], notice: null, error: "",
  }));

  const commit = useCallback((data, calibrate = false) => {
    setRoom(state => ({
      ...state,
      lot: mergeLot(state.lot, data),
      offset: calibrate && data.serverTime ? clockOffset(data.serverTime) : state.offset,
      bids: data.bid ? mergeRows(state.bids, [data.bid], byBid, 10) : state.bids,
    }));
  }, []);

  const request = useCallback((event, data) => {
    if (!readyRef.current) throw new RoomRequestError("Reconnect to the room and try again.", "DISCONNECTED");
    return sendRoom(socketRef.current, id, event, data);
  }, [id]);

  const readAuction = useCallback(async (signal, signedIn = Boolean(userId)) => {
    const path = "/auctions/" + id;
    const data = signedIn ? await accountRequest(path, { signal }) : await apiGet(path, signal);
    if (!signal?.aborted) commit({ ...data.auction, serverTime: data.serverTime }, true);
  }, [id, userId, commit]);

  useEffect(() => {
    if (!canJoin) return;
    const socket = io({ autoConnect: false, reconnectionDelayMax: 5000 });
    const lifetime = new AbortController();
    socketRef.current = socket;
    let access;
    let joining = false;
    let joinAttempt = 0;
    let queuedMessages = [];
    let removed = new Set();
    let refreshing = false;
    let reconnecting = false;
    let triedRefresh = false;
    let syncing = false;
    let lastVersion = initialLot.version ?? -1;

    function unavailable(message, connection = "interrupted") {
      readyRef.current = false;
      setRoom(state => ({ ...state, socket: null, viewers: null, watching: 0, connection, error: message || "" }));
    }

    async function connect(renew = false) {
      if (lifetime.signal.aborted || reconnecting) return;
      reconnecting = true;
      unavailable("", "connecting");
      try {
        access = await roomAccessToken(userId, renew ? access : undefined);
        if (lifetime.signal.aborted) return;
        socket.auth = { token: access };
        socket.connect();
      } catch (error) {
        if (!lifetime.signal.aborted) unavailable(error.message);
      } finally {
        reconnecting = false;
      }
    }

    async function sync() {
      if (!readyRef.current || !socket.connected || syncing) return;
      syncing = true;
      const connection = socket.id;
      try {
        const data = await sendRoom(socket, id, "auction:sync");
        if (socket.id !== connection || lifetime.signal.aborted) return;
        if (data.version > lastVersion + 1) setRoom(state => ({ ...state, revision: state.revision + 1 }));
        lastVersion = Math.max(lastVersion, data.version);
        commit(data, true);
      } catch (error) {
        if (socket.connected && !lifetime.signal.aborted && !error.uncertain)
          void renewConnection();
      } finally {
        syncing = false;
      }
    }

    async function renewConnection() {
      if (refreshing || !socket.connected || lifetime.signal.aborted) return;
      refreshing = true;
      const connection = socket.id;
      try {
        const next = await roomAccessToken(userId, access);
        if (lifetime.signal.aborted || socket.id !== connection) return;
        await sendRoom(socket, id, "session:renew", { token: next });
        if (lifetime.signal.aborted || socket.id !== connection) return;
        access = next;
        socket.auth = { token: next };
      } catch (error) {
        if (!lifetime.signal.aborted && socket.id === connection) {
          socket.disconnect();
          unavailable(error.message);
        }
      } finally {
        refreshing = false;
      }
    }

    socket.on("connect", async () => {
      const attempt = ++joinAttempt;
      queuedMessages = [];
      removed = new Set();
      joining = true;
      try {
        const data = await sendRoom(socket, id, "auction:join");
        if (lifetime.signal.aborted || attempt !== joinAttempt || !socket.connected) return;
        triedRefresh = false;
        joining = false;
        readyRef.current = true;
        lastVersion = Math.max(lastVersion, data.version);
        const history = mergeRows(data.messages, queuedMessages, byTime, 100).filter(message => !removed.has(message.id));
        setRoom(state => ({
          ...state, socket, joinId: socket.id, connection: "joined", error: "", viewers: state.viewers ?? data.viewers,
          lot: mergeLot(state.lot, data), offset: clockOffset(data.serverTime), messages: history,
          revision: state.revision + 1,
        }));
        if (data.status === "ENDED") void readAuction(lifetime.signal).catch(() => {});
      } catch (error) {
        if (lifetime.signal.aborted || attempt !== joinAttempt) return;
        joining = false;
        socket.disconnect();
        if (error.code === "AUTH_REQUIRED" && !triedRefresh) {
          triedRefresh = true;
          void connect(true);
        } else {
          unavailable(error.message);
        }
      }
    });

    socket.on("connect_error", error => {
      if (error.data?.code === "AUTH_REQUIRED" && !triedRefresh) {
        triedRefresh = true;
        void connect(true);
      } else {
        unavailable(socket.active ? "" : error.message);
      }
    });
    socket.on("disconnect", reason => {
      ++joinAttempt;
      joining = false;
      unavailable();
      if (reason === "io server disconnect") void connect(true);
    });

    socket.on("auction:presence", data => {
      if (data.auctionId === id) setRoom(state => ({ ...state, viewers: data.viewers }));
    });
    socket.on("viewer:count", data => {
      if (data.auctionId === id) setRoom(state => ({ ...state, watching: data.viewers }));
    });
    socket.on("stream:unavailable", data => {
      if (data.auctionId === id) setRoom(state => ({ ...state, watching: 0 }));
    });
    socket.on("chat:message", message => {
      if (message.auctionId !== id || removed.has(message.id)) return;
      if (joining) queuedMessages.push(message);
      else setRoom(state => ({ ...state, messages: mergeRows(state.messages, [message], byTime, 100) }));
    });
    socket.on("chat:deleted", data => {
      if (data.auctionId !== id) return;
      if (joining) removed.add(data.messageId);
      setRoom(state => ({ ...state, messages: state.messages.filter(message => message.id !== data.messageId) }));
    });
    socket.on("bid:accepted", data => {
      if (data.bid?.auctionId !== id) return;
      if (lastVersion >= 0 && data.version > lastVersion + 1) {
        setRoom(state => ({ ...state, revision: state.revision + 1 }));
        void sync();
      }
      lastVersion = Math.max(lastVersion, data.version);
      commit(data);
    });
    socket.on("auction:activity", data => {
      if (data.auctionId !== id) return;
      commit(data);
      if (["ENDED", "CANCELLED"].includes(data.status)) void readAuction(lifetime.signal).catch(() => {});
      void sync();
    });
    socket.on("auction:ended", data => {
      if (data.auctionId === id) commit({ ...data, status: "ENDED" });
    });
    socket.on("auction:won", data => {
      if (data.auctionId === id) setRoom(state => ({ ...state, notice: { type: "won", version: data.version } }));
    });
    socket.on("bid:outbid", data => {
      if (data.bid?.auctionId !== id) return;
      setRoom(state => state.notice?.version >= data.version || state.lot.status !== "LIVE"
        ? state : { ...state, notice: { type: "outbid", version: data.version } });
    });

    const update = window.setInterval(sync, 15000);
    const renew = window.setInterval(renewConnection, 12 * 60 * 1000);
    void connect();
    return () => {
      lifetime.abort();
      readyRef.current = false;
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
      window.clearInterval(update);
      window.clearInterval(renew);
    };
  }, [id, canJoin, userId, initialLot.version, retry, commit, readAuction]);

  const active = enabled && ["SCHEDULED", "LIVE"].includes(room.lot.status);
  useEffect(() => {
    if (!active || room.connection === "joined") return;
    const controller = new AbortController();
    const timer = window.setInterval(() => readAuction(controller.signal, false).catch(() => {}), 15000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [active, room.connection, readAuction]);

  return {
    ...room, request, commit, refresh: readAuction,
    reconnect: () => setRetry(value => value + 1),
    clearOutbid: version => setRoom(state => (state.notice?.type === "outbid" && state.notice.version < version)
      ? { ...state, notice: null } : state),
  };
}
