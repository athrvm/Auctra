import { createContext, createElement, useCallback, useContext, useEffect, useState } from "react";
import { io } from "socket.io-client";
import { accountGet, roomAccessToken } from "@/account/session";

const NotificationContext = createContext({ unread: null, revision: 0, refresh() {} });

export function NotificationProvider({ accountId, children }) {
  const [revision, revise] = useState(0);
  const [count, setCount] = useState(null);
  const refresh = useCallback(() => revise(value => value + 1), []);

  useEffect(() => {
    if (!accountId) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
    accountGet("/notifications?limit=1", signal).then(data => {
      if (!controller.signal.aborted) setCount({ accountId, unread: data.unread });
    }).catch(() => {});
    return () => controller.abort();
  }, [accountId, revision]);

  useEffect(() => {
    if (!accountId) return;
    const socket = io({ autoConnect: false, reconnectionDelayMax: 5000 });
    let active = true;
    let token;
    let retried = false;
    let timer;
    let refreshing = false;

    function refreshVisible() {
      if (document.visibilityState === "visible") refresh();
    }
    function received() {
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, 150);
    }

    async function connect(expired) {
      try {
        const access = await roomAccessToken(accountId, expired);
        if (!active) return;
        token = access;
        socket.auth = { token };
        socket.connect();
      } catch {
        // The HTTP inbox and session recovery still work without push.
      }
    }

    async function renew() {
      if (!socket.connected || refreshing) return;
      refreshing = true;
      const connection = socket.id;
      try {
        const access = await roomAccessToken(accountId, token);
        if (!active || socket.id !== connection) return;
        const reply = await socket.timeout(8000).emitWithAck("session:renew", { token: access });
        if (!active || socket.id !== connection) return;
        if (!reply?.ok) throw new Error("Session renewal failed.");
        token = access;
        socket.auth = { token };
      } catch {
        if (active && socket.id === connection) {
          socket.disconnect();
          void connect();
        }
      } finally {
        refreshing = false;
      }
    }

    socket.on("connect", () => { retried = false; refresh(); });
    socket.on("connect_error", error => {
      if (!retried && error.data?.code === "AUTH_REQUIRED") {
        retried = true;
        void connect(token);
      }
    });
    socket.on("disconnect", reason => {
      if (reason === "io server disconnect") void connect(token);
    });
    socket.on("notification:new", received);
    const poll = window.setInterval(refreshVisible, 30000);
    const keepAlive = window.setInterval(renew, 12 * 60000);
    document.addEventListener("visibilitychange", refreshVisible);
    void connect();
    return () => {
      active = false;
      window.clearInterval(poll);
      window.clearInterval(keepAlive);
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [accountId, refresh]);

  const unread = count?.accountId === accountId ? count?.unread ?? null : null;
  return createElement(NotificationContext.Provider, { value: { revision, unread, refresh } }, children);
}

export function useNotifications() {
  return useContext(NotificationContext);
}

const types = {
  AUCTION_STARTING_SOON: ["A watched auction starts soon", "auction"],
  AUCTION_STARTED: ["A watched auction has started", "auction"],
  AUCTION_EXTENDED: ["An auction deadline was extended", "auction"],
  OUTBID: ["You were outbid", "auction"],
  AUCTION_WON: ["You won an auction", "purchase"],
  AUCTION_LOST: ["An auction you bid on has ended", "auction"],
  PAYMENT_PENDING: ["An order is ready for checkout", "order"],
  PAYMENT_SUCCESSFUL: ["Simulated payment completed", "order"],
  PAYMENT_FAILED: ["Simulated payment failed", "order"],
  PAYMENT_EXPIRED: ["An order’s payment deadline passed", "order"],
  ORDER_READY_TO_SHIP: ["A paid order is ready to ship", "order"],
  ORDER_REFUNDED: ["A simulated refund was completed", "order"],
  ORDER_SHIPPED: ["Your order has shipped", "order"],
  ORDER_DELIVERED: ["Delivery was confirmed", "order"],
  NEW_REVIEW: ["A buyer reviewed an order", "reviews"],
  DISPUTE_UPDATE: ["An order dispute was updated", "dispute"],
};
const routes = {
  auction: "/auctions/", purchase: "/account/orders?auctionId=", order: "/account/orders/",
  dispute: "/account/notifications/disputes/",
};

export function noticeDetails(item) {
  const [label, destination] = types[item.type] ?? ["Account update"];
  const base = routes[destination];
  const href = destination === "reviews" ? "/account/sales#reviews"
    : base && /^[a-f0-9]{24}$/i.test(item.referenceId ?? "") ? base + item.referenceId : null;
  return { label, href };
}
