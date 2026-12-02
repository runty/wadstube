const express = require("express");
const { randomUUID } = require("node:crypto");
const { getChannelsForFolder, resolveFolderRouteId } = require("../lib/data");

// Local library operations. These routes never contact YouTube.
module.exports = function libraryRoutes(state) {
  const router = express.Router();
  const db = state.db;
  const sql = db.db;
  function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
  function video(id) {
    const row = db.queryVideos({ videoIds: [id], limit: 1 })[0];
    if (!row) fail("Video is unavailable in the current cache", 404);
    return row;
  }
  function queue() {
    const entries = sql.prepare("SELECT * FROM playback WHERE queued_at IS NOT NULL ORDER BY queued_at, video_id").all();
    const videos = db.queryVideos({ videoIds: entries.map(row => row.video_id), limit: 500 });
    const byId = new Map(videos.map(row => [row.video_id, row]));
    return entries.map(row => ({ ...byId.get(row.video_id), video_id: row.video_id,
      position_seconds: row.position_seconds, available: byId.has(row.video_id) }));
  }
  router.post("/visit", (_req, res) => {
    const previous = db.stmts.getSetting.get("last_visit");
    const now = new Date().toISOString();
    db.stmts.setSetting.run("last_visit", JSON.stringify(now), now);
    res.json({ since: previous ? JSON.parse(previous.value_json) : now, firstVisit: !previous });
  });
  router.get("/discover", (req, res) => {
    let channelIds;
    if (req.query.folder && req.query.folder !== "__all__") {
      const folder = resolveFolderRouteId(state.data, req.query.folder);
      channelIds = getChannelsForFolder(state.data, folder.id);
    }
    const mode = req.query.mode;
    if (!["surf", "recent"].includes(mode)) fail("Choose surf or recent");
    let asOf;
    let publishedSince;
    let createdSince;
    if (mode === "recent") {
      if (req.query.hours !== undefined) {
        const hours = Number(req.query.hours);
        if (typeof req.query.hours !== "string" || ![3, 6, 9, 12, 24, 48].includes(hours)) {
          fail("hours must be 3, 6, 9, 12, 24, or 48");
        }
        const end = req.query.asOf === undefined ? Date.now() : Date.parse(req.query.asOf);
        if (!Number.isFinite(end) || end > Date.now() + 60_000) fail("A valid asOf date is required");
        asOf = new Date(end).toISOString();
        publishedSince = new Date(end - hours * 3600_000).toISOString();
      } else {
        // Previously loaded clients still use the visit-based cache cutoff.
        const since = req.query.since;
        if (typeof since !== "string" || !Number.isFinite(Date.parse(since))) fail("A valid since date is required");
        createdSince = new Date(since).toISOString();
      }
    }
    if (channelIds && !channelIds.length) return res.json({ videos: [], hasMore: false, asOf });
    const options = {
      channelIds,
      channelId: req.query.channel,
      q: typeof req.query.q === "string" ? req.query.q.slice(0, 200) : undefined,
      favorites: req.query.favorites === "1",
      view: "unread",
      createdSince,
      publishedSince,
      publishedUntil: asOf,
    };
    if (mode === "recent" && req.query.channel) {
      const videos = db.queryVideos({ ...options, before: req.query.before, beforeId: req.query.before_id, limit: 100 }, { lookAhead: true });
      res.json({ videos: videos.slice(0, 100), hasMore: videos.length > 100, asOf });
      return;
    }
    const { wheres, params } = db._videoWhere(options, { pagination: false });
    const order = mode === "surf" ? "random()" : "v.published DESC, v.video_id DESC";
    const after = typeof req.query.after === "string" ? req.query.after : "";
    const rows = sql.prepare(`WITH ranked AS (
      SELECT v.video_id, v.channel_id, v.published,
        row_number() OVER (PARTITION BY v.channel_id ORDER BY ${order}) AS rank,
        count(*) OVER (PARTITION BY v.channel_id) AS channel_count
      FROM videos v LEFT JOIN channels c ON c.id = v.channel_id
      LEFT JOIN video_state s ON s.video_id = v.video_id WHERE ${wheres.join(" AND ")}
    ) SELECT * FROM ranked WHERE rank = 1 AND channel_id > ?
      ORDER BY ${mode === "surf" ? "random()" : "channel_id"} LIMIT ?`).all(...params, after, mode === "surf" ? 5 : 51);
    const selected = rows.slice(0, mode === "surf" ? 5 : 50);
    const byId = new Map(db.queryVideos({ videoIds: selected.map(row => row.video_id), limit: 50 }).map(row => [row.video_id, row]));
    res.json({ videos: selected.map(row => ({ ...byId.get(row.video_id), channel_count: row.channel_count })),
      hasMore: rows.length > selected.length, after: selected.at(-1)?.channel_id, asOf });
  });
  router.get("/queue", (_req, res) => res.json({ videos: queue() }));
  router.post("/queue/:id", (req, res) => {
    const row = video(req.params.id);
    sql.transaction(() => {
      if (sql.prepare("SELECT count(*) AS n FROM playback WHERE queued_at IS NOT NULL").get().n >= 500 &&
          !sql.prepare("SELECT 1 FROM playback WHERE video_id = ? AND queued_at IS NOT NULL").get(row.video_id)) fail("Queue holds up to 500 videos");
      const last = sql.prepare("SELECT max(queued_at) AS last FROM playback").get().last || 0;
      sql.prepare(`INSERT INTO playback(video_id, channel_id, queued_at, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(video_id) DO UPDATE SET queued_at = COALESCE(playback.queued_at, excluded.queued_at)`)
        .run(row.video_id, row.channel_id, Math.max(Date.now(), last + 1), new Date().toISOString());
    })();
    res.json({ videos: queue() });
  });
  router.delete("/queue/:id", (req, res) => {
    sql.prepare("UPDATE playback SET queued_at = NULL, session_token = NULL WHERE video_id = ?").run(req.params.id);
    res.json({ videos: queue() });
  });
  router.post("/queue/:id/first", (req, res) => {
    const first = sql.prepare("SELECT min(queued_at) AS first FROM playback WHERE queued_at IS NOT NULL").get().first || Date.now();
    sql.prepare("UPDATE playback SET queued_at = ? WHERE video_id = ? AND queued_at IS NOT NULL").run(first - 1, req.params.id);
    res.json({ videos: queue() });
  });
  router.post("/queue/:id/play", (req, res) => {
    const row = video(req.params.id);
    const token = randomUUID();
    const result = sql.prepare("UPDATE playback SET session_token = ? WHERE video_id = ? AND queued_at IS NOT NULL").run(token, row.video_id);
    if (!result.changes) fail("Video is no longer queued", 409);
    const saved = sql.prepare("SELECT position_seconds FROM playback WHERE video_id = ?").get(row.video_id);
    res.json({ token, position: saved.position_seconds, video: row });
  });
  router.patch("/queue/:id/progress", (req, res) => {
    const { token, position, ended = false } = req.body || {};
    if (typeof token !== "string" || !Number.isFinite(position) || position < 0 || position > 604800 || typeof ended !== "boolean") fail("Invalid playback progress");
    sql.transaction(() => {
      const updated = sql.prepare(`UPDATE playback SET position_seconds = ?, updated_at = ?,
        queued_at = CASE WHEN ? THEN NULL ELSE queued_at END,
        session_token = CASE WHEN ? THEN NULL ELSE session_token END
        WHERE video_id = ? AND session_token = ?`).run(ended ? 0 : position, new Date().toISOString(), +ended, +ended, req.params.id, token);
      if (!updated.changes) fail("Playback moved to another session", 409);
      if (ended && sql.prepare("SELECT 1 FROM videos WHERE video_id = ?").get(req.params.id)) db.setVideoState(req.params.id, { watched_at: true });
    })();
    res.json({ ok: true });
  });
  router.use((err, _req, res, _next) => res.status(err.status || (/not found/i.test(err.message) ? 404 : 500)).json({ error: err.message }));
  return router;
};
