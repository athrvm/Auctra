import { useEffect, useState } from "react";
import { accountRequest } from "@/account/session";
import { openMediaConnection } from "./mediaConnection";
import { sendRoom } from "./useAuctionRoom";

export function useViewerVideo(id, socket) {
  const [video, setVideo] = useState({ label: "Waiting for the seller", stream: null });
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!socket) return;
    const joinedSocketId = socket.id;
    let attempt = new AbortController();
    let connection;
    let queue = Promise.resolve();

    function reset(label, error) {
      attempt.abort();
      attempt = new AbortController();
      connection?.close();
      connection = null;
      queue = Promise.resolve();
      setVideo({ label, error, stream: null, socket });
    }

    function watch(track) {
      const { signal } = attempt;
      async function request(event, fields) {
        signal.throwIfAborted();
        if (socket.id !== joinedSocketId) throw new Error("The room connection changed.");
        return sendRoom(socket, id, event, fields);
      }
      queue = queue.then(async () => {
        if (signal.aborted) return;
        if (connection) {
          if (track) await connection.consume(track);
          return;
        }
        const settings = await accountRequest("/auctions/" + id + "/stream", { signal });
        if (signal.aborted || !settings.available) return;
        let transportState = "connecting";
        setVideo({ label: "Connecting to video…", stream: null, socket });
        const link = await openMediaConnection({
          request, sending: false, iceServers: settings.iceServers, signal,
          onState(state) {
            transportState = state;
            if (state === "failed") reset("Video interrupted", "Reconnect to the video to keep watching.");
            if (state === "connected") setVideo(previous => ({
              ...previous, label: "Live video", error: null,
            }));
            if (state === "disconnected") setVideo(previous => ({
              ...previous, label: "Video reconnecting…", error: "The video connection was interrupted.",
            }));
          },
        });
        if (signal.aborted) {
          link.close();
          return;
        }
        connection = link;
        for (const item of link.tracks) await link.consume(item);
        if (!signal.aborted) setVideo(previous => ({
          ...previous, label: transportState === "connected" ? "Live video" : previous.label,
          stream: link.stream, socket,
        }));
      }).catch(error => {
        if (!signal.aborted) reset("Video unavailable", error.message);
      });
    }

    function available(data) {
      if (data.auctionId === id) watch(data);
    }
    function stopped(data) {
      if (data.auctionId === id) reset("Waiting for the seller");
    }
    function removed(data) {
      if (data.auctionId === id) connection?.remove(data.id);
    }

    socket.on("stream:available", available);
    socket.on("stream:unavailable", stopped);
    socket.on("stream:producer-closed", removed);
    reset("Waiting for the seller");
    watch();
    return () => {
      attempt.abort();
      connection?.close();
      socket.off("stream:available", available);
      socket.off("stream:unavailable", stopped);
      socket.off("stream:producer-closed", removed);
    };
  }, [id, socket, revision]);

  return {
    ...(socket && video.socket === socket ? video : { label: "Waiting for the seller", stream: null }),
    retry: () => setRevision(value => value + 1),
  };
}
