const express = require("express");
const { frameConfig, publish, VIDEO_ID } = require("../lib/frame");

// Optional: enabled only when FRAME_MQTT_URL is set. The client hides the
// button when GET reports it disabled.
module.exports = function frameRoutes({ config = frameConfig(), send = publish } = {}) {
  const router = express.Router();

  router.get("/", (_req, res) => {
    res.json({ enabled: Boolean(config) });
  });

  router.post("/play", async (req, res) => {
    if (!config) return res.status(404).json({ error: "Smart Frame is not configured" });
    const videoId = req.body?.videoId;
    if (typeof videoId !== "string" || !VIDEO_ID.test(videoId)) {
      return res.status(400).json({ error: "videoId must be an 11-character YouTube video ID" });
    }
    try {
      await send({ ...config, payload: `https://youtu.be/${videoId}` });
      return res.json({ ok: true });
    } catch (err) {
      return res.status(502).json({ error: `Could not reach the frame: ${err.message}` });
    }
  });

  return router;
};
