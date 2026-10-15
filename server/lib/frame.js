// Sends a video to the Lenovo Smart Frame (github.com/runty/smart-frame) by
// publishing its YouTube link over MQTT. A minimal MQTT 3.1.1 client: connect,
// one QoS 1 publish, wait for PUBACK, disconnect. No dependency is needed for that.
const net = require("net");

const DEFAULT_TOPIC = "smartframe/smart_frame/youtube/set";
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/** Frame settings from the environment, or null when the feature is off. */
function frameConfig(env = process.env) {
  if (!env.FRAME_MQTT_URL) return null;
  const url = new URL(env.FRAME_MQTT_URL);
  if (!["mqtt:", "tcp:"].includes(url.protocol)) throw new Error("FRAME_MQTT_URL must be mqtt:// or tcp://");
  return {
    host: url.hostname,
    port: Number(url.port) || 1883,
    username: env.FRAME_MQTT_USER || "",
    password: env.FRAME_MQTT_PASSWORD || "",
    topic: env.FRAME_MQTT_TOPIC || DEFAULT_TOPIC,
  };
}

function remainingLength(n) {
  const bytes = [];
  do {
    let digit = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) digit |= 0x80;
    bytes.push(digit);
  } while (n > 0);
  return Buffer.from(bytes);
}

function mqttString(value) {
  const bytes = Buffer.from(value, "utf8");
  const length = Buffer.alloc(2);
  length.writeUInt16BE(bytes.length);
  return Buffer.concat([length, bytes]);
}

function packet(header, body) {
  return Buffer.concat([Buffer.from([header]), remainingLength(body.length), body]);
}

const CONNACK_ERRORS = {
  1: "unsupported MQTT protocol version",
  2: "client ID rejected",
  3: "broker unavailable",
  4: "MQTT login rejected",
  5: "MQTT login rejected",
};

/** Publishes `payload` to `topic` at QoS 1 and resolves once the broker acknowledges it. */
function publish({ host, port, username, password, topic, payload, timeoutMs = 5000 }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let received = Buffer.alloc(0);
    let stage = "connack";
    const socket = net.connect({ host, port });
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        socket.destroy();
        reject(err);
      } else {
        socket.end(packet(0xe0, Buffer.alloc(0)));
        resolve();
      }
    };
    const timer = setTimeout(() => finish(new Error("frame broker timed out")), timeoutMs);

    socket.on("error", (err) => finish(new Error(`frame broker unreachable: ${err.code || err.message}`)));
    socket.on("close", () => finish(new Error("frame broker closed the connection")));
    socket.on("connect", () => {
      let flags = 0x02; // clean session
      const login = [];
      if (username) { flags |= 0x80; login.push(mqttString(username)); }
      if (password) { flags |= 0x40; login.push(mqttString(password)); }
      const clientId = `wadstube-${process.pid}-${Date.now().toString(36)}`;
      socket.write(packet(0x10, Buffer.concat([
        mqttString("MQTT"), Buffer.from([4, flags, 0, 30]), mqttString(clientId), ...login,
      ])));
    });
    socket.on("data", (chunk) => {
      received = Buffer.concat([received, chunk]);
      if (stage === "connack" && received.length >= 4) {
        if (received[0] !== 0x20) return finish(new Error("unexpected reply from frame broker"));
        if (received[3] !== 0) return finish(new Error(CONNACK_ERRORS[received[3]] || `MQTT connect refused (${received[3]})`));
        received = received.subarray(4);
        stage = "puback";
        socket.write(packet(0x32, Buffer.concat([mqttString(topic), Buffer.from([0, 1]), Buffer.from(payload, "utf8")])));
      }
      if (stage === "puback" && received.length >= 4) {
        if (received[0] !== 0x40) return finish(new Error("unexpected reply from frame broker"));
        finish();
      }
    });
  });
}

module.exports = { frameConfig, publish, VIDEO_ID, DEFAULT_TOPIC };
