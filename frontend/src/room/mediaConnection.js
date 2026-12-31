export async function openMediaConnection({ request, sending, iceServers, signal, onState }) {
  signal.throwIfAborted();
  const [{ Device }, setup] = await Promise.all([
    import("mediasoup-client"), request("stream:transport"),
  ]);
  signal.throwIfAborted();
  const device = new Device();
  await device.load({ routerRtpCapabilities: setup.routerCapabilities });
  signal.throwIfAborted();

  const options = { ...setup.transport, iceServers };
  const link = sending ? device.createSendTransport(options) : device.createRecvTransport(options);
  const stream = new MediaStream();
  const consumers = new Map();
  const producers = new Map();

  link.on("connect", ({ dtlsParameters }, done, fail) => {
    request("stream:connect", { transportId: link.id, dtlsParameters }).then(done, fail);
  });
  link.on("connectionstatechange", state => {
    if (!link.closed && !signal.aborted) onState(state);
  });
  if (sending) {
    link.on("produce", ({ kind, rtpParameters }, done, fail) => {
      request("stream:produce", { transportId: link.id, kind, rtpParameters }).then(done, fail);
    });
  }

  function remove(producerId) {
    const consumer = consumers.get(producerId);
    if (!consumer) return;
    stream.removeTrack(consumer.track);
    consumer.close();
    consumers.delete(producerId);
  }

  return {
    stream,
    tracks: setup.tracks,
    async publish(track) {
      signal.throwIfAborted();
      const producer = await link.produce({ track, stopTracks: false });
      producers.set(track.kind, producer);
    },
    replace(kind, track) {
      return producers.get(kind)?.replaceTrack({ track });
    },
    async consume(track) {
      if (consumers.has(track.id)) return;
      signal.throwIfAborted();
      const params = await request("stream:consume", {
        transportId: link.id, producerId: track.id, rtpCapabilities: device.rtpCapabilities,
      });
      signal.throwIfAborted();
      const consumer = await link.consume(params);
      try {
        signal.throwIfAborted();
        consumers.set(track.id, consumer);
        stream.addTrack(consumer.track);
        await request("stream:resume", { transportId: link.id, producerId: track.id });
      } catch (error) {
        consumer.close();
        remove(track.id);
        throw error;
      }
    },
    remove,
    close() {
      link.close();
      for (const track of stream.getTracks()) stream.removeTrack(track);
      consumers.clear();
      producers.clear();
    },
  };
}
