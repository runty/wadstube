const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const express = require('express');
const { frameConfig, publish, DEFAULT_TOPIC } = require('../lib/frame');

// A broker that accepts one login, records the publish, and acknowledges it.
async function fakeBroker(t, { returnCode = 0 } = {}) {
  const seen = { connects: [], publishes: [] };
  const server = net.createServer(socket => {
    let buffer = Buffer.alloc(0);
    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 2) {
        let length = 0, multiplier = 1, index = 1, byte;
        do { byte = buffer[index++]; length += (byte & 0x7f) * multiplier; multiplier *= 128; } while (byte & 0x80);
        if (buffer.length < index + length) return;
        const header = buffer[0];
        const type = header >> 4;
        const body = buffer.subarray(index, index + length);
        buffer = buffer.subarray(index + length);
        if (type === 1) {
          const str = offset => body.subarray(offset + 2, offset + 2 + body.readUInt16BE(offset)).toString();
          const flags = body[7];
          let offset = 10;
          const clientId = str(offset); offset += 2 + Buffer.byteLength(clientId);
          const username = flags & 0x80 ? str(offset) : ''; if (flags & 0x80) offset += 2 + Buffer.byteLength(username);
          const password = flags & 0x40 ? str(offset) : '';
          seen.connects.push({ clientId, username, password });
          socket.write(Buffer.from([0x20, 2, 0, returnCode]));
        } else if (type === 3) {
          const topicLength = body.readUInt16BE(0);
          const topic = body.subarray(2, 2 + topicLength).toString();
          const id = body.subarray(2 + topicLength, 4 + topicLength);
          seen.publishes.push({ topic, payload: body.subarray(4 + topicLength).toString(), qos: (header >> 1) & 3 });
          socket.write(Buffer.concat([Buffer.from([0x40, 2]), id]));
        }
      }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { seen, port: server.address().port };
}

test('frame config is off without FRAME_MQTT_URL and parses the broker URL', () => {
  assert.equal(frameConfig({}), null);
  assert.deepEqual(frameConfig({ FRAME_MQTT_URL: 'tcp://192.168.22.67:1883', FRAME_MQTT_USER: 'wadstube', FRAME_MQTT_PASSWORD: 'pw' }),
    { host: '192.168.22.67', port: 1883, username: 'wadstube', password: 'pw', topic: DEFAULT_TOPIC });
  assert.throws(() => frameConfig({ FRAME_MQTT_URL: 'https://example.com' }), /mqtt:\/\//);
});

test('publish logs in, sends one QoS 1 message, and waits for PUBACK', async t => {
  const broker = await fakeBroker(t);
  await publish({ host: '127.0.0.1', port: broker.port, username: 'wadstube', password: 'secret', topic: 'a/b', payload: 'https://youtu.be/aqz-KE-bpKQ' });
  assert.equal(broker.seen.connects[0].username, 'wadstube');
  assert.equal(broker.seen.connects[0].password, 'secret');
  assert.deepEqual(broker.seen.publishes, [{ topic: 'a/b', payload: 'https://youtu.be/aqz-KE-bpKQ', qos: 1 }]);
});

test('publish reports a rejected login and an unreachable broker', async t => {
  const broker = await fakeBroker(t, { returnCode: 5 });
  await assert.rejects(publish({ host: '127.0.0.1', port: broker.port, username: 'x', password: 'y', topic: 't', payload: 'p' }), /login rejected/);
  assert.equal(broker.seen.publishes.length, 0);
  const closed = net.createServer();
  await new Promise(resolve => closed.listen(0, '127.0.0.1', resolve));
  const port = closed.address().port;
  await new Promise(resolve => closed.close(resolve));
  await assert.rejects(publish({ host: '127.0.0.1', port, topic: 't', payload: 'p' }), /unreachable/);
});

test('frame routes validate the video ID and report disabled or failed sends', async t => {
  const sent = [];
  const start = async options => {
    const app = express();
    app.use(express.json());
    app.use('/api/frame', require('../routes/frame')(options));
    const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    t.after(() => new Promise(resolve => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}/api/frame`;
  };
  const post = (base, body) => fetch(base + '/play', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  const disabled = await start({ config: null });
  assert.deepEqual(await (await fetch(disabled)).json(), { enabled: false });
  assert.equal((await post(disabled, { videoId: 'aqz-KE-bpKQ' })).status, 404);

  const config = { host: 'h', port: 1, topic: 't' };
  const enabled = await start({ config, send: async message => { sent.push(message); } });
  assert.deepEqual(await (await fetch(enabled)).json(), { enabled: true });
  for (const videoId of [undefined, '', 'short', 'aqz-KE-bpKQ&x', 'https://youtu.be/aqz-KE-bpKQ']) {
    assert.equal((await post(enabled, { videoId })).status, 400, `rejects ${videoId}`);
  }
  assert.equal((await post(enabled, { videoId: 'aqz-KE-bpKQ' })).status, 200);
  assert.equal(sent.at(-1).payload, 'https://youtu.be/aqz-KE-bpKQ');

  const failing = await start({ config, send: async () => { throw new Error('frame broker timed out'); } });
  const failed = await post(failing, { videoId: 'aqz-KE-bpKQ' });
  assert.equal(failed.status, 502);
  assert.match((await failed.json()).error, /timed out/);
});
