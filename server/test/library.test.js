const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const Db = require("../lib/db");
const { checkIsShort } = require("../lib/youtube");

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wadstube-library-"));
  const db = new Db(path.join(dir, "test.db"));
  const channels = Array.from({ length: 55 }, (_, i) => `UC${String(i).padStart(22, "0")}`);
  channels.forEach((id, i) => {
    db.upsertChannel(id, `Channel ${i}`);
    db.upsertVideos(Array.from({ length: 3 }, (_, j) => ({ video_id: `${String(i).padStart(9, "0")}${j}x`,
      channel_id: id, title: `Video ${i} ${j}`, published: `2026-12-01T0${j}:00:00.000Z`, short_status: "long" })));
  });
  const state = { db, data: { version: 1, folders: [{ id: "small", name: "Small", children: [], channels: channels.slice(0, 2).map(id => ({ id, name: id })) },
    { id: "empty", name: "Empty", children: [], channels: [] }] } };
  const app = express(); app.use(express.json()); app.use(require("../routes/library")(state));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => { server.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  async function request(url, method = "GET", body) {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method,
      headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, ...await res.json() };
  }
  return { db, channels, request };
}

test("discovery samples distinct channels and honors scope, reader state, and confirmed format", async t => {
  const { request, db, channels } = await fixture(t);
  const sample = await request("/discover?mode=surf");
  assert.equal(sample.videos.length, 5);
  assert.equal(new Set(sample.videos.map(v => v.channel_id)).size, 5);
  assert.equal((await request("/discover?mode=surf&folder=empty")).videos.length, 0);
  assert.equal((await request("/discover?mode=surf&folder=small")).videos.length, 2);
  db.db.prepare("UPDATE videos SET short_status = 'unknown' WHERE channel_id = ?").run(channels[0]);
  for (const v of db.queryVideos({ channelId: channels[1] })) db.setVideoState(v.video_id, { watched_at: true });
  assert.equal((await request("/discover?mode=surf&folder=small")).videos.length, 0);
});

test("catch-up groups and pages channels, expands exact unread arrivals, and initializes visit baseline", async t => {
  const { request } = await fixture(t);
  const firstVisit = await request("/visit", "POST");
  assert.equal(firstVisit.firstVisit, true);
  assert.equal((await request("/visit", "POST")).since, firstVisit.since);
  const first = await request("/discover?mode=recent&since=2000-01-01");
  assert.equal(first.videos.length, 50); assert.equal(first.hasMore, true);
  assert.equal(first.videos[0].channel_count, 3);
  const rest = await request(`/discover?mode=recent&since=2000-01-01&after=${first.after}`);
  assert.equal(rest.videos.length, 5);
  assert.equal((await request(`/discover?mode=recent&since=2000-01-01&channel=${first.videos[0].channel_id}`)).videos.length, 3);
  assert.equal((await request("/discover?mode=recent&since=bad")).status, 400);
});

test("queue is idempotent, sessions prevent stale writes, and completion is transactional", async t => {
  const { request, db } = await fixture(t);
  const id = db.queryVideos({ limit: 1 })[0].video_id;
  await request(`/queue/${id}`, "POST");
  assert.equal((await request(`/queue/${id}`, "POST")).videos.length, 1);
  const a = await request(`/queue/${id}/play`, "POST");
  await request(`/queue/${id}/progress`, "PATCH", { token: a.token, position: 88 });
  const b = await request(`/queue/${id}/play`, "POST"); assert.equal(b.position, 88);
  assert.equal((await request(`/queue/${id}/progress`, "PATCH", { token: a.token, position: 2 })).status, 409);
  assert.equal((await request(`/queue/${id}/progress`, "PATCH", { token: b.token, position: -1 })).status, 400);
  db.db.exec("CREATE TRIGGER fail_watched BEFORE INSERT ON video_state BEGIN SELECT RAISE(ABORT, 'failure'); END;");
  assert.equal((await request(`/queue/${id}/progress`, "PATCH", { token: b.token, position: 100, ended: true })).status, 500);
  assert.equal((await request("/queue")).videos.length, 1);
  db.db.exec("DROP TRIGGER fail_watched");
  assert.equal((await request(`/queue/${id}/progress`, "PATCH", { token: b.token, position: 100, ended: true })).status, 200);
  assert.equal((await request("/queue")).videos.length, 0);
  assert.equal(db.queryVideos({ videoIds: [id] })[0].watched, true);
});

test("queue survives metadata expiry and channel deletion removes retained playback state", async t => {
  const { request, db, channels } = await fixture(t);
  const id = db.queryVideos({ channelId: channels[0], limit: 1 })[0].video_id;
  await request(`/queue/${id}`, "POST");
  db.expireVideoMetadata(new Date("2030-01-01"));
  assert.equal((await request("/queue")).videos[0].available, false);
  db.removeChannel(channels[0]);
  assert.equal((await request("/queue")).videos.length, 0);
});

test("probe diagnostics preserve transport codes and measure concurrent attempts", async t => {
  t.mock.method(globalThis, "fetch", async () => { await new Promise(resolve => setTimeout(resolve, 10)); throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }); });
  const metrics = {};
  assert.deepEqual(await Promise.all([checkIsShort("aaaaaaaaaaa", metrics), checkIsShort("bbbbbbbbbbb", metrics)]), ["unknown", "unknown"]);
  assert.equal(metrics.shorts_probe_diagnostics.peak, 2);
  assert.equal(metrics.shorts_probe_failures.ECONNRESET, 2);
  assert.equal(metrics.shorts_active, 0);
});

test("schema-13 upgrade preserves library state and persists diagnostics in reports", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wadstube-upgrade-"));
  const file = path.join(dir, "test.db");
  let db = new Db(file);
  const id = "UCaaaaaaaaaaaaaaaaaaaaaa";
  db.upsertChannel(id, "Saved channel");
  db.upsertVideos([{ video_id: "aaaaaaaaaaa", channel_id: id, title: "Saved", published: "2026-12-01", short_status: "long" }]);
  db.setVideoState("aaaaaaaaaaa", { starred_at: true, watched_at: true });
  db.db.exec("DROP TABLE playback; ALTER TABLE refresh_runs DROP COLUMN shorts_probe_diagnostics; PRAGMA user_version = 13;");
  db.close();
  db = new Db(file);
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  assert.equal(db.db.pragma("user_version", { simple: true }), 14);
  assert.equal(db.queryVideos()[0].starred, true);
  assert.equal(db.db.pragma("quick_check", { simple: true }), "ok");
  const metrics = { started_at: new Date().toISOString(), trigger: "manual", mode: "rss", scope: "all", requested_channels: 1,
    shorts_probe_diagnostics: { peak: 2, attempts: { "1–5": 2 }, failures: { "ECONNRESET · 1–5 active at start": 1 } } };
  const run = db.startRefreshRun(metrics);
  db.finishRefreshRun(run, { checked: 1 }, metrics);
  assert.deepEqual(db.listRefreshRuns()[0].shorts_probe_diagnostics, metrics.shorts_probe_diagnostics);
});

test("recent hour windows filter publication time with stable inclusive boundaries and scoped expansion", async t => {
  const { request, db, channels } = await fixture(t);
  db.db.exec("UPDATE videos SET published = '2000-01-01T00:00:00.000Z'");
  const end = Date.parse("2026-12-02T00:00:00.000Z");
  const ages = [0, 3, 6, 9, 12, 24, 48, 49, -1];
  for (const [i, hours] of ages.entries()) {
    db.upsertVideos([{ video_id: `window${i}`, channel_id: channels[i], title: `Window ${hours}`,
      published: new Date(end - hours * 3600000).toISOString(), short_status: "long",
      created_at: "2000-01-01T00:00:00.000Z" }]);
  }
  for (const hours of [3, 6, 9, 12, 24, 48]) {
    const query = `mode=recent&hours=${hours}&asOf=${new Date(end).toISOString()}`;
    const result = await request(`/discover?${query}`);
    assert.deepEqual(result.videos.map(v => v.title).sort(), ages.filter(age => age >= 0 && age <= hours).map(age => `Window ${age}`).sort());
    assert.equal(result.asOf, new Date(end).toISOString());
    const scoped = await request(`/discover?${query}&folder=small`);
    assert.equal(scoped.videos.length, 2);
    const expanded = await request(`/discover?${query}&channel=${channels[0]}`);
    assert.equal(expanded.videos.length, 1);
    assert.equal(expanded.asOf, result.asOf);
  }
  assert.equal((await request("/discover?mode=recent&hours=5")).status, 400);
  assert.equal((await request("/discover?mode=recent&hours=24&asOf=bad")).status, 400);
  assert.equal((await request("/discover?mode=recent&hours=24&asOf=2100-01-01")).status, 400);
  const fresh = await request("/discover?mode=recent&hours=24");
  assert(Number.isFinite(Date.parse(fresh.asOf)));
});
