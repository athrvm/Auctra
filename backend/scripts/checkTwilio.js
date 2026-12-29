const { chromium } = require('playwright-core');
const { iceServers } = require('../services/iceServers');
async function main() {
  const servers = await iceServers();
  if (!servers.length) throw Error();
  console.log('Twilio authentication passed. Temporary ICE configuration received.');
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome' });
  try {
    const page = await browser.newPage();
    const result = await page.evaluate(async servers => {
      async function gather(iceServers) {
        const pc = new RTCPeerConnection({ iceServers });
        const types = new Set();
        try {
          pc.createDataChannel('test');
          const done = new Promise(resolve => {
            const timer = setTimeout(resolve, 12000);
            pc.onicecandidate = e => {
              if (e.candidate) types.add(e.candidate.type);
              else { clearTimeout(timer); resolve(); }
            };
          });
          await pc.setLocalDescription(await pc.createOffer());
          await done;
          return [...types];
        } finally { pc.close(); }
      }
      const probes = [];
      for (const server of servers) for (const url of Array.isArray(server.urls) ? server.urls : [server.urls]) {
        const types = await gather([{ ...server, urls: url }]);
        probes.push({ url, success: types.includes(url.startsWith('stun:') ? 'srflx' : 'relay') });
      }
      return probes;
    }, servers);
    console.log(JSON.stringify(result, null, 2));
    if (result.some(r => !r.success)) process.exitCode = 1;
  } finally { await browser.close(); }
}
main().catch(() => { console.error('Twilio check failed. Verify account credentials, network and Chrome availability.'); process.exitCode = 1; });
