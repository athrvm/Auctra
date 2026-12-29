// Twilio credentials stay on the server. Only temporary ICE credentials go to browsers.
function createIceProvider(env = process.env, request = fetch) {
  let cached;
  let pending;
  return async function iceServers() {
    const sid = env.TWILIO_ACCOUNT_SID;
    const token = env.TWILIO_AUTH_TOKEN;
    if (!sid && !token) return []; // Loopback development needs no relay.
    if (!/^AC[a-f0-9]{32}$/i.test(sid || "") || !token)
      throw new Error("Configure TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN together.");
    const key = sid + token;
    if (cached?.key === key && cached.until > Date.now()) return cached.servers;
    if (pending?.key === key) return pending.promise;
    const promise = (async () => {
      try {
        const response = await request(
          `https://api.twilio.com/2010-04-01/Accounts/${sid}/Tokens.json`,
          {
            method: "POST",
            redirect: "error",
            headers: {
              Authorization: "Basic " + Buffer.from(sid + ":" + token).toString("base64"),
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: "Ttl=3600",
            signal: AbortSignal.timeout(5000),
          },
        );
        if (!response.ok) throw new Error();
        const data = await response.json();
        const servers = data.ice_servers;
        const ttl = Number(data.ttl);
        if (!Array.isArray(servers) || !servers.length || !Number.isFinite(ttl) || ttl < 120)
          throw new Error();
        const clean = servers.map(server => {
          const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
          if (!urls.length || urls.some(url => typeof url !== "string" || !/^(stun|turn|turns):/.test(url)))
            throw new Error();
          const result = { urls: server.urls };
          if (urls.some(url => /^turns?:/.test(url))) {
            if (typeof server.username !== "string" || typeof server.credential !== "string") throw new Error();
            result.username = server.username;
            result.credential = server.credential;
          }
          return result;
        });
        cached = { key, servers: clean, until: Date.now() + (Math.min(ttl, 3600) - 60) * 1000 };
        return clean;
      } catch {
        throw new Error("Twilio ICE service unavailable. Check credentials and network access.");
      } finally {
        if (pending?.key === key) pending = null;
      }
    })();
    pending = { key, promise };
    return promise;
  };
}
module.exports = { createIceProvider, iceServers: createIceProvider() };
