const { Device } = require("mediasoup-client");
const { io } = require("socket.io-client");
const $ = id => document.getElementById(id);
const video = $("video");
const badge = text => $("badge").textContent = text;
let socket, token, auctionId, details, transport, device, local, screen, audioContext;
let publishing = false;
let deadline, clockOffset = 0, version = -1;
let received = new MediaStream();
const producers = new Map();
const consumers = new Map();

function report(error) {
  $("error").textContent = error.name === "NotAllowedError"
    ? "Permission denied. Allow camera and microphone access or choose a screen to share."
    : error.message;
}
function click(id, action) {
  $(id).onclick = async () => {
    $("error").textContent = "";
    try { await action(); } catch (error) { report(error); }
  };
}
async function api(path, body) {
  const response = await fetch("/api/v1/" + path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + (token || "") },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}
async function send(event, fields = {}) {
  const reply = await socket.timeout(10000).emitWithAck(event, { auctionId, ...fields });
  if (reply.error) throw new Error(reply.error);
  return reply;
}
function reset() {
  transport?.close();
  transport = null;
  producers.clear();
  consumers.clear();
  received = new MediaStream();
  if (!details.owner) video.srcObject = null;
  $("health").textContent = "";
}
function stopPreview() {
  local?.getTracks().forEach(track => track.stop());
  screen?.stop();
  screen = local = null;
  audioContext?.close();
  audioContext = null;
  video.srcObject = null;
  $("level").value = 0;
  $("share").textContent = "Share screen";
  $("toggle").textContent = "Camera off";
  $("mute").textContent = "Mute";
}

async function preview() {
  if (!navigator.mediaDevices) throw new Error("Use HTTPS or open the local 127.0.0.1 address.");
  const constraint = id => $(id).value ? { deviceId: { exact: $(id).value } } : true;
  const next = await navigator.mediaDevices.getUserMedia({
    audio: constraint("mic"), video: constraint("camera"),
  });
  const old = local;
  local = next;
  for (const track of next.getTracks()) {
    track.enabled = old?.getTracks().find(t => t.kind === track.kind)?.enabled ?? true;
    if (!(screen && track.kind === "video"))
      await producers.get(track.kind)?.replaceTrack({ track });
  }
  old?.getTracks().forEach(track => track.stop());
  if (!screen) video.srcObject = local;
  video.muted = true;
  video.controls = false;
  const devices = await navigator.mediaDevices.enumerateDevices();
  for (const [id, kind] of [["camera", "video"], ["mic", "audio"]]) {
    $(id).replaceChildren();
    for (const item of devices.filter(d => d.kind === kind + "input"))
      $(id).add(new Option(item.label || kind, item.deviceId));
    $(id).value = local.getTracks().find(t => t.kind === kind).getSettings().deviceId;
  }
  await audioContext?.close();
  audioContext = new AudioContext();
  const analyser = audioContext.createAnalyser();
  audioContext.createMediaStreamSource(local).connect(analyser);
  const levels = new Uint8Array(analyser.frequencyBinCount);
  function meter() {
    if (local !== next) return;
    analyser.getByteFrequencyData(levels);
    $("level").value = Math.max(...levels) * 100 / 255;
    requestAnimationFrame(meter);
  }
  meter();
  if (!publishing) badge("Private preview");
}
click("preview", preview);
$("camera").onchange = $("mic").onchange = () => preview().catch(report);
for (const [id, kind, on, off] of [["toggle", "video", "Camera off", "Camera on"], ["mute", "audio", "Mute", "Unmute"]]) {
  click(id, () => {
    const track = local?.getTracks().find(t => t.kind === kind);
    if (!track) throw new Error("Start preview first.");
    track.enabled = !track.enabled;
    $(id).textContent = track.enabled ? on : off;
  });
}
click("share", async () => {
  if (!local) throw new Error("Start preview first.");
  if (screen) {
    screen.stop();
    screen = null;
  } else {
    if (!navigator.mediaDevices.getDisplayMedia) throw new Error("Screen sharing is unavailable in this browser.");
    screen = (await navigator.mediaDevices.getDisplayMedia({ video: true })).getVideoTracks()[0];
    screen.onended = () => $("share").click();
  }
  $("share").textContent = screen ? "Return to camera" : "Share screen";
  const track = screen || local.getVideoTracks()[0];
  video.srcObject = screen ? new MediaStream([track]) : local;
  await producers.get("video")?.replaceTrack({ track });
});

async function negotiate(host) {
  const setup = await send("stream:transport");
  device = new Device();
  await device.load({ routerRtpCapabilities: setup.routerCapabilities });
  const options = { ...setup.transport, iceServers: details.iceServers };
  const link = host ? device.createSendTransport(options) : device.createRecvTransport(options);
  transport = link;
  link.on("connect", ({ dtlsParameters }, done, fail) => {
    send("stream:connect", { transportId: link.id, dtlsParameters }).then(done, fail);
  });
  link.on("connectionstatechange", state => {
    if (link !== transport) return;
    $("health").textContent = state;
    if (state === "connected") badge("LIVE");
    if (state === "failed") reconnect();
  });
  if (host) {
    link.on("produce", ({ kind, rtpParameters }, done, fail) => {
      send("stream:produce", { transportId: link.id, kind, rtpParameters }).then(done, fail);
    });
    for (const track of [screen || local.getVideoTracks()[0], local.getAudioTracks()[0]]) {
      const producer = await link.produce({ track, stopTracks: false });
      producers.set(track.kind, producer);
    }
  } else {
    for (const track of setup.tracks) await consume(track);
  }
}
async function consume(track) {
  if (consumers.has(track.id)) return;
  const link = transport;
  const params = await send("stream:consume", {
    transportId: link.id, producerId: track.id, rtpCapabilities: device.rtpCapabilities,
  });
  const consumer = await link.consume(params);
  consumers.set(track.id, consumer);
  received.addTrack(consumer.track);
  video.srcObject = received;
  await send("stream:resume", { transportId: link.id, producerId: track.id });
  await video.play().catch(() => badge("Press play to watch"));
}
let watching = Promise.resolve();
function watch(track) {
  watching = watching.then(async () => {
    if (details.owner || !socket.connected) return;
    if (!transport) {
      badge("Loading broadcast…");
      await negotiate(false);
    } else if (track) await consume(track);
  }).catch(error => { reset(); badge("Stream unavailable"); report(error); });
}
async function broadcast() {
  if (!local) await preview();
  await send("stream:start");
  publishing = true;
  try {
    await negotiate(true);
  } catch (error) {
    publishing = false;
    reset();
    await send("stream:stop").catch(() => {});
    throw error;
  }
}
click("go", async () => {
  if (!publishing) await broadcast();
});
click("stop", async () => {
  const active = publishing;
  publishing = false;
  reset();
  stopPreview();
  badge("Broadcast stopped");
  if (active) await send("stream:stop");
});
function reconnect() {
  badge("Reconnecting…");
  socket.disconnect();
  socket.connect();
}
click("retry", reconnect);
click("exit", async () => {
  socket.disconnect();
  stopPreview();
  await fetch("/api/v1/auth/logout", { method: "POST", headers: { Authorization: "Bearer " + token } });
  location.reload();
});
click("start", async () => {
  await api("auctions/" + auctionId + "/start", {});
  await join();
});
function update(data) {
  if (data.version < version) return;
  version = data.version;
  deadline = Date.parse(data.endTime);
  clockOffset = Date.parse(data.serverTime) - Date.now();
  $("price").textContent = "₹" + (data.currentPrice / 100).toLocaleString("en-IN");
}
function message(data) {
  const li = document.createElement("li");
  li.id = data.id;
  li.textContent = data.name + " · " + data.text;
  if (details.owner) {
    const remove = document.createElement("button");
    remove.textContent = "Remove";
    remove.onclick = () => send("stream:moderate", { messageId: data.id }).catch(report);
    li.append(remove);
  }
  const list = $("messages");
  list.append(li);
  if (list.children.length > 100) list.firstChild.remove();
  list.scrollTop = list.scrollHeight;
}
$("chat").onsubmit = async event => {
  event.preventDefault();
  try {
    await send("chat:send", { text: $("text").value });
    $("text").value = "";
  } catch (error) { report(error); }
};
function count(data) { $("viewers").textContent = data.viewers + " in room"; }
async function join() {
  details = await api("auctions/" + auctionId + "/stream");
  $("login").hidden = true;
  $("room").hidden = $("exit").hidden = false;
  $("title").textContent = details.title;
  $("watching").textContent = details.viewers + " watching";
  $("seller").hidden = !details.owner;
  $("start").hidden = details.status !== "DRAFT";
  $("go").disabled = !details.canPublish;
  if (details.status === "DRAFT") return badge("Draft");
  const snapshot = await send("auction:join");
  count(snapshot);
  update(snapshot);
  $("messages").replaceChildren();
  snapshot.messages.forEach(message);
  if (snapshot.status !== "LIVE") return badge(snapshot.status);
  if (details.owner) {
    badge("Ready to broadcast");
    if (publishing && local) await broadcast();
  } else {
    badge("Seller offline");
    if ((await api("auctions/" + auctionId + "/stream")).available) watch();
  }
}

function connect() {
  socket = io({ auth: { token }, autoConnect: false });
  socket.on("connect", () => join().catch(error => {
    report(error);
    if ($("room").hidden) socket.disconnect();
  }));
  socket.on("connect_error", report);
  socket.on("disconnect", reason => {
    if (details) reset();
    badge("Reconnecting…");
    if (reason === "io server disconnect") {
      stopPreview();
      location.reload();
    }
  });
  socket.on("auction:presence", count);
  socket.on("viewer:count", data => $("watching").textContent = data.viewers + " watching");
  socket.on("bid:accepted", update);
  socket.on("chat:message", message);
  socket.on("chat:deleted", data => $(data.messageId)?.remove());
  socket.on("stream:available", watch);
  socket.on("stream:unavailable", () => {
    $("watching").textContent = "0 watching";
    reset();
    if (details.owner && publishing) {
      publishing = false;
      badge("Broadcast interrupted. Go live to resume.");
    } else if (!details.owner) badge("Seller offline");
  });
  socket.on("auction:activity", data => {
    if (data.status === "LIVE") join().catch(report);
    else {
      publishing = false;
      reset();
      stopPreview();
      badge(data.status);
      $("go").disabled = true;
      deadline = null;
    }
  });
  socket.connect();
}
$("auction").value = new URLSearchParams(location.search).get("auction") || "";
$("login").onsubmit = async event => {
  event.preventDefault();
  try {
    $("error").textContent = "";
    auctionId = $("auction").value.toLowerCase();
    const result = await api("auth/login", { email: $("email").value, password: $("password").value });
    $("password").value = "";
    token = result.accessToken;
    connect();
  } catch (error) { report(error); }
};
setInterval(async () => {
  if (deadline) $("clock").textContent = Math.max(0, Math.ceil((deadline - Date.now() - clockOffset) / 1000)) + "s left";
  if (transport?.connectionState !== "connected") return;
  const stats = await transport.getStats().catch(() => null);
  stats?.forEach(row => {
    if (row.type === "candidate-pair" && row.state === "succeeded" && row.currentRoundTripTime != null)
      $("health").textContent = "Connected · " + Math.round(row.currentRoundTripTime * 1000) + " ms";
  });
}, 1000);
setInterval(async () => {
  if (!socket?.connected || !details || details.status === "DRAFT") return;
  try { update(await send("auction:sync")); } catch (error) { report(error); }
}, 15000);
setInterval(async () => {
  if (!socket?.connected) return;
  const csrf = document.cookie.split("; ").find(value => value.startsWith("auctraCsrf="));
  if (!csrf) return;
  const response = await fetch("/api/v1/auth/refresh", {
    method: "POST", headers: { "X-CSRF-Token": csrf.split("=")[1] },
  }).catch(() => null);
  if (response?.ok) {
    const next = (await response.json()).accessToken;
    try {
      await send("session:renew", { token: next });
      token = next;
      socket.auth.token = token;
    } catch (error) {
      report(error);
    }
  }
}, 12 * 60 * 1000);
