import { useEffect, useRef, useState } from "react";
import { RiVideoOnLine } from "@remixicon/react";
import { Link } from "react-router-dom";
import { Button } from "@/components/base/buttons/button";
import { Select, SelectItem } from "@/components/base/select/select";
import { ActionFeedback, useAction } from "@/account/forms";
import { accountRequest } from "@/account/session";
import { LotImage } from "@/pages/Discover";
import { openMediaConnection } from "./mediaConnection";
import { sendRoom } from "./useAuctionRoom";
import { useViewerVideo } from "./useViewerVideo";

function Video({ stream, preview }) {
  const video = useRef(null);
  useEffect(() => {
    const node = video.current;
    node.srcObject = stream;
    node.play().catch(() => {});
    return () => { node.srcObject = null; };
  }, [stream]);

  return <video ref={video} autoPlay playsInline muted controls={!preview}
    aria-label={preview ? "Your camera preview" : "Auction live video"} />;
}

function Stage({ lot, stream, label, preview, children }) {
  return (
    <figure className="live-stage" aria-label="Auction video">
      <div className="live-stage-screen">
        {stream ? <Video stream={stream} preview={preview} /> : <LotImage lot={lot} />}
        <span className="live-stage-status" role="status">{label}</span>
      </div>
      {children && <figcaption>{children}</figcaption>}
    </figure>
  );
}

function ViewerVideo({ lot, socket, viewers }) {
  const player = useViewerVideo(lot._id, socket);
  return (
    <Stage lot={lot} stream={player.stream} label={player.label}>
      {player.error
        ? <><p role="alert">{player.error}</p><Button className="action" variant="secondary" onClick={player.retry}>Retry video</Button></>
        : <p>{player.stream ? `${viewers} watching` : "The broadcast appears here when the seller goes live."}</p>}
    </Stage>
  );
}

function HostVideo({ lot, socket, viewers }) {
  const action = useAction();
  const resources = useRef(null);
  const [preview, setPreview] = useState(null);
  const [broadcasting, setBroadcasting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [devices, setDevices] = useState([]);
  const [enabled, setEnabled] = useState({ audio: true, video: true });
  const [warning, setWarning] = useState("");

  useEffect(() => {
    const lifetime = new AbortController();
    const current = { lifetime, camera: null, screen: null, connection: null, opened: false };
    resources.current = current;
    function release() {
      current.connection?.close();
      current.connection = null;
      current.camera?.getTracks().forEach(track => track.stop());
      current.camera = null;
      current.screen?.stop();
      current.screen = null;
    }
    current.release = release;
    function stopped(data) {
      if (data.auctionId !== lot._id || !current.opened) return;
      current.opened = false;
      release();
      setPreview(null);
      setBroadcasting(false);
      setSharing(false);
      setWarning("Broadcast interrupted. Preview your camera to resume.");
    }
    socket.on("stream:unavailable", stopped);
    return () => {
      lifetime.abort();
      socket.off("stream:unavailable", stopped);
      release();
      if (current.opened && socket.connected) void sendRoom(socket, lot._id, "stream:stop").catch(() => {});
    };
  }, [lot._id, socket]);

  async function capture(constraints) {
    if (!navigator.mediaDevices?.getUserMedia)
      throw new Error("Open Auctra on HTTPS or at its local address to use your camera.");
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (resources.current.lifetime.signal.aborted) {
        stream.getTracks().forEach(track => track.stop());
        return null;
      }
      return stream;
    } catch (error) {
      if (error.name === "NotAllowedError") throw new Error("Allow camera and microphone access in your browser, then try again.");
      if (error.name === "NotFoundError") throw new Error("Connect a camera and microphone, then try again.");
      throw error;
    }
  }

  async function startPreview() {
    setWarning("");
    const current = resources.current;
    const stream = await capture({ audio: true, video: { width: { ideal: 1280 }, frameRate: { ideal: 30 } } });
    if (!stream) return;
    if (current.lifetime.signal.aborted) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    current.camera = stream;
    setPreview(stream);
    setEnabled({ audio: true, video: true });
    const available = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    if (!current.lifetime.signal.aborted) setDevices(available);
  }

  async function goLive() {
    const current = resources.current;
    const { signal } = current.lifetime;
    setWarning("");
    const settings = await accountRequest("/auctions/" + lot._id + "/stream", { signal });
    signal.throwIfAborted();
    if (!settings.canPublish) throw new Error("The auction must be live before broadcasting.");
    let link;
    try {
      await sendRoom(socket, lot._id, "stream:start");
      current.opened = true;
      signal.throwIfAborted();
      link = await openMediaConnection({
        request: (event, data) => sendRoom(socket, lot._id, event, data),
        sending: true, iceServers: settings.iceServers, signal,
        onState(state) {
          if (state === "failed") void stopBroadcast(current).catch(() => {});
        },
      });
      current.connection = link;
      signal.throwIfAborted();
      await link.publish(current.screen ?? current.camera.getVideoTracks()[0]);
      await link.publish(current.camera.getAudioTracks()[0]);
      signal.throwIfAborted();
      setBroadcasting(true);
    } catch (error) {
      link?.close();
      current.connection = null;
      current.opened = false;
      if (socket.connected) await sendRoom(socket, lot._id, "stream:stop").catch(() => {});
      throw error;
    }
  }

  async function stopBroadcast(current = resources.current) {
    const open = current.opened;
    current.opened = false;
    current.release();
    setPreview(null);
    setBroadcasting(false);
    setSharing(false);
    if (open) await sendRoom(socket, lot._id, "stream:stop");
  }

  function setTrackEnabled(kind) {
    const current = resources.current;
    const track = current.camera?.getTracks().find(item => item.kind === kind);
    if (!track) return;
    track.enabled = !track.enabled;
    setEnabled(state => ({ ...state, [kind]: track.enabled }));
  }

  async function switchDevice(kind, id) {
    const current = resources.current;
    const old = current.camera.getTracks().find(item => item.kind === kind);
    if (old.getSettings().deviceId === id) return;
    const stream = await capture({ audio: false, video: false, [kind]: { deviceId: { exact: id } } });
    if (!stream) return;
    const next = stream.getTracks()[0];
    next.enabled = old.enabled;
    try {
      current.lifetime.signal.throwIfAborted();
      if (!current.screen || kind === "audio") await current.connection?.replace(kind, next);
      if (current.lifetime.signal.aborted || !current.camera) { next.stop(); return; }
      current.camera.removeTrack(old);
      current.camera.addTrack(next);
      old.stop();
      if (!current.screen) setPreview(new MediaStream(current.camera.getTracks()));
    } catch (error) {
      next.stop();
      throw error;
    }
  }

  async function useCamera(current, track) {
    if (current.screen !== track) return;
    current.screen = null;
    track.stop();
    if (!current.camera) return;
    setSharing(false);
    setPreview(current.camera);
    await current.connection?.replace("video", current.camera.getVideoTracks()[0]);
  }

  async function shareScreen() {
    const current = resources.current;
    if (current.screen) return useCamera(current, current.screen);
    if (!navigator.mediaDevices.getDisplayMedia) throw new Error("Screen sharing is unavailable in this browser.");
    const display = await navigator.mediaDevices.getDisplayMedia({ video: true });
    const track = display.getVideoTracks()[0];
    if (current.lifetime.signal.aborted || !current.camera) { track.stop(); return; }
    try {
      await current.connection?.replace("video", track);
      if (current.lifetime.signal.aborted || !current.camera) { track.stop(); return; }
      current.screen = track;
      track.addEventListener("ended", () => {
        void useCamera(current, track).catch(() => setWarning("Couldn’t return to the camera. Restart your preview."));
      }, { once: true });
      setSharing(true);
      setPreview(display);
    } catch (error) {
      track.stop();
      throw error;
    }
  }

  const camera = resources.current?.camera;
  const label = broadcasting ? "Broadcasting live" : preview ? "Private preview" : "Start your broadcast";
  return (
    <Stage lot={lot} stream={preview} label={label} preview>
      <div className="live-video-controls">
        {!preview ? (
          <Button className="action" leadingIcon={RiVideoOnLine} disabled={action.pending}
            onClick={() => action.run(startPreview)}>Preview camera</Button>
        ) : (
          <>
            <div className="live-video-buttons">
              {!broadcasting && <Button className="action" disabled={action.pending} onClick={() => action.run(goLive)}>Go live</Button>}
              <Button className="action" variant="secondary" disabled={action.pending} onClick={() => setTrackEnabled("audio")}>
                {enabled.audio ? "Mute microphone" : "Unmute microphone"}
              </Button>
              {!sharing && <Button className="action" variant="secondary" disabled={action.pending} onClick={() => setTrackEnabled("video")}>
                {enabled.video ? "Turn camera off" : "Turn camera on"}
              </Button>}
              <Button className="action" variant="secondary" disabled={action.pending} onClick={() => action.run(shareScreen)}>
                {sharing ? "Return to camera" : "Share screen"}
              </Button>
              <Button className="action" variant={broadcasting ? "danger" : "secondary"} disabled={action.pending}
                onClick={() => action.run(() => stopBroadcast())}>{broadcasting ? "Stop broadcast" : "Close preview"}</Button>
            </div>
            {camera && (
              <div className="live-device-controls">
                {["video", "audio"].map(kind => {
                  const options = devices.filter(device => device.kind === kind + "input" && device.deviceId);
                  if (options.length < 2) return null;
                  const id = camera.getTracks().find(track => track.kind === kind)?.getSettings().deviceId;
                  return (
                    <Select key={kind} label={kind === "video" ? "Camera" : "Microphone"} value={id} modal isDisabled={action.pending}
                      onChange={value => action.run(() => switchDevice(kind, value))}>
                      {options.map(device => <SelectItem id={device.deviceId} key={device.deviceId}>{device.label || device.kind}</SelectItem>)}
                    </Select>
                  );
                })}
              </div>
            )}
          </>
        )}
        {broadcasting && <p>{viewers} watching</p>}
        {action.pending && <p role="status">Updating the video…</p>}
        {warning && <p role="alert">{warning}</p>}
        <ActionFeedback action={action} />
      </div>
    </Stage>
  );
}

export default function RoomVideo({ lot, user, host, socket, generation, viewers }) {
  if (!user) return (
    <Stage lot={lot} label="Live auction">
      <Link className="text-action" to="/login" state={{ from: "/auctions/" + lot._id }}>Sign in to watch live</Link>
    </Stage>
  );
  if (!socket) return <Stage lot={lot} label="Connecting to the auction" />;
  const Participant = host ? HostVideo : ViewerVideo;
  return <Participant key={generation} lot={lot} socket={socket} viewers={viewers} />;
}
