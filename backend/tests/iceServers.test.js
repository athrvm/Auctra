const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createIceProvider } = require('../services/iceServers');
const env = { TWILIO_ACCOUNT_SID: 'AC' + 'a'.repeat(32), TWILIO_AUTH_TOKEN: 'private-token' };
const servers = [{ urls: 'stun:global.stun.twilio.com:3478' },
  { urls: 'turn:global.turn.twilio.com:3478', username: 'temporary', credential: 'temporary-password' }];
test('blank configuration supports local use and partial configuration fails', async () => {
  assert.deepEqual(await createIceProvider({})(), []);
  await assert.rejects(createIceProvider({ TWILIO_ACCOUNT_SID: env.TWILIO_ACCOUNT_SID })(), /Configure/);
});
test('requests temporary credentials, shares concurrent calls and caches the result', async () => {
  let calls = 0;
  const get = createIceProvider(env, async (url, options) => {
    calls++;
    assert.match(url, /Tokens.json$/);
    assert.equal(options.body, 'Ttl=3600');
    assert.equal(options.headers.Authorization, 'Basic ' + Buffer.from(env.TWILIO_ACCOUNT_SID + ':' + env.TWILIO_AUTH_TOKEN).toString('base64'));
    return { ok: true, json: async () => ({ ttl: '3600', ice_servers: servers, password: 'extra-secret' }) };
  });
  const results = await Promise.all([get(), get()]);
  assert.deepEqual(results, [servers, servers]);
  assert.deepEqual(await get(), servers);
  assert.equal(calls, 1);
});
test('provider failure and malformed payload expose no secrets and permit retries', async () => {
  for (const response of [{ ok: false }, { ok: true, json: async () => ({ ttl: 3600, ice_servers: [{ urls: 'https://bad' }] }) }]) {
    let calls = 0;
    const get = createIceProvider(env, async () => { calls++; return response; });
    for (let i = 0; i < 2; i++) await assert.rejects(get(), error => {
      assert.equal(error.message.includes(env.TWILIO_AUTH_TOKEN), false);
      return /Twilio ICE service unavailable/.test(error.message);
    });
    assert.equal(calls, 2);
  }
});
