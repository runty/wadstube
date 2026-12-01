import test from "node:test";
import assert from "node:assert/strict";
import { get } from "svelte/store";

const loc = { pathname: "/", search: "" };
globalThis.location = loc;
globalThis.window = {
  location: loc,
  innerWidth: 1200,
  addEventListener() {},
  removeEventListener() {},
  scrollTo() {},
};
globalThis.history = { pushState() {}, replaceState() {} };

const feed = await import("../src/stores/feed.js");
const channelDisplay = await import("../src/lib/channel-display.js");
const refreshReport = await import("../src/lib/refresh-report.js");

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("starring makes no count reads and consecutive watch changes share count requests", async (t) => {
  const calls = [];
  const channel = { id: "UCaaaaaaaaaaaaaaaaaaaaaa", unreadCount: 5 };
  feed.channelLists.set({ source: [channel], other: [channel] });
  t.after(() => feed.channelLists.set({}));
  let finishCounts;
  const countsRead = new Promise(resolve => { finishCounts = resolve; });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push(url);
    if (options?.method === "PATCH") return json({ state: JSON.parse(options.body) });
    if (url === "/api/folders") return json([]);
    if (url === "/api/videos/counts") {
      return { ok: true, json: async () => {
        setImmediate(finishCounts);
        return { unreadByChannel: { [channel.id]: 3 } };
      } };
    }
    assert.fail(`Unexpected request ${url}`);
  });
  await feed.setVideoState("first", { starred: true });
  assert.deepEqual(calls, ["/api/videos/first/state"]);
  await feed.setVideoState("first", { watched: true });
  await feed.setVideoState("second", { watched: true });
  await countsRead;
  assert.deepEqual(calls.slice(3), ["/api/folders", "/api/videos/counts"]);
  assert.equal(get(feed.channelLists).source[0].unreadCount, 3);
  assert.equal(get(feed.channelLists).other[0].unreadCount, 3);
});

test("return-first sort is restored from the URL", () => {
  loc.search = "?sort=returning&view=returns";
  feed.initializeUrlState();
  assert.equal(get(feed.sortOrder), "returning");
  assert.equal(get(feed.viewFilter), "returns");
  loc.search = "";
  feed.sortOrder.set("newest");
  feed.viewFilter.set("all");
});

test("cleared and superseded channel loads cannot repopulate stale cache", async () => {
  feed.clearChannelLists();
  const pending = [];
  globalThis.fetch = () => new Promise((resolve) => pending.push(resolve));

  const clearedLoad = feed.loadChannels("folder-a", true);
  await Promise.resolve();
  feed.clearChannelLists();
  pending.shift()(json([{ id: "old" }]));
  await clearedLoad;
  assert.deepEqual(get(feed.channelLists), {});

  const older = feed.loadChannels("folder-a", true);
  await Promise.resolve();
  const newer = feed.loadChannels("folder-a", true);
  await Promise.resolve();
  const resolveOlder = pending.shift();
  const resolveNewer = pending.shift();
  resolveNewer(json([{ id: "new" }]));
  await newer;
  resolveOlder(json([{ id: "stale" }]));
  await older;
  assert.equal(get(feed.channelLists)["folder-a"][0].id, "new");
});

test("manual refresh and channel retry reload unread badges", async () => {
  feed.clearChannelLists();
  feed.channelLists.set({ "folder-a": [{ id: "channel-a", unreadCount: 1 }] });
  feed.activeFolder.set("folder-a");
  feed.activeChannelId.set(null);
  let unread = 4;
  let quotaLoads = 0;
  let historyLoads = 0;
  let returnLoads = 0;
  globalThis.fetch = async (url, options = {}) => {
    const value = String(url);
    if (value === "/api/refresh/folder-a" && options.method === "POST") {
      return new Response('{"type":"init","total":1}\n{"type":"summary","new_videos":1,"errors":0}\n', {
        status: 200, headers: { "Content-Type": "application/x-ndjson" },
      });
    }
    if (value === "/api/channels/channel-a/refresh" && options.method === "POST") {
      unread = 7;
      return json({ ok: true, summary: { errors: 0 } });
    }
    if (value === "/api/folders") return json([{ id: "folder-a", unreadCount: unread, children: [] }]);
    if (value === "/api/folders/folder-a/channels") return json([{ id: "channel-a", unreadCount: unread }]);
    if (value.startsWith("/api/channels?")) return json([]);
    if (value.startsWith("/api/videos/returns?")) { returnLoads++; return json({ count: 0, videoIds: [] }); }
    if (value.startsWith("/api/videos")) return json({ videos: [], hasMore: false });
    if (value === "/api/status/quota") {
      quotaLoads++;
      return json({ buckets: { general: { remaining: 9999 } } });
    }
    if (value.startsWith("/api/status/refresh-runs")) {
      historyLoads++;
      return json([]);
    }
    throw new Error(`Unexpected fetch ${value}`);
  };

  await feed.refreshFolder("folder-a");
  assert.equal(get(feed.folders)[0].unreadCount, 4);
  assert.equal(get(feed.channelLists)["folder-a"][0].unreadCount, 4);
  await feed.retryChannel("channel-a");
  assert.equal(get(feed.folders)[0].unreadCount, 7);
  assert.equal(get(feed.channelLists)["folder-a"][0].unreadCount, 7);
  assert.ok(quotaLoads >= 2, "manual refresh and retry both reload quota status");
  assert.ok(historyLoads >= 2, "manual refresh and retry both reload run history");
  assert.ok(returnLoads >= 1, "manual refresh reloads the exact return count");
});

test("completed manual refresh stays successful when a follow-up folder reload fails", async () => {
  feed.clearChannelLists();
  feed.activeFolder.set("folder-a");
  feed.activeChannelId.set(null);
  globalThis.fetch = async (url, options = {}) => {
    const value = String(url);
    if (value === "/api/refresh/folder-a" && options.method === "POST") {
      return new Response('{"type":"summary","new_videos":1,"checked":1,"errors":0,"api_units":1}\n', {
        status: 200, headers: { "Content-Type": "application/x-ndjson" },
      });
    }
    if (value === "/api/folders") return json({ error: "folders unavailable" }, 503);
    if (value.startsWith("/api/videos/returns?")) return json({ count: 0, videoIds: [] });
    if (value.startsWith("/api/videos")) return json({ videos: [], hasMore: false });
    if (value === "/api/status/quota") return json({ buckets: { general: { remaining: 9998 } } });
    if (value.startsWith("/api/status/refresh-runs")) return json([]);
    throw new Error(`Unexpected fetch ${value}`);
  };
  const result = await feed.refreshFolder("folder-a");
  assert.equal(result.new_videos, 1);
  assert.equal(result.api_units, 1);
  assert.equal(result.reloadFailures, 1);
  assert.equal(get(feed.refreshing), false);
});

test("deleting a folder clears the active channel", async () => {
  feed.activeFolder.set("folder-a");
  feed.activeChannelId.set("channel-a");
  globalThis.fetch = async (url, options = {}) => {
    const value = String(url);
    if (value === "/api/folders/folder-a" && options.method === "DELETE") {
      return json({ folders: [] });
    }
    if (value === "/api/videos") return json({ videos: [], hasMore: false });
    throw new Error(`Unexpected fetch ${value}`);
  };
  await feed.deleteFolderApi("folder-a");
  assert.equal(get(feed.activeFolder), "__all__");
  assert.equal(get(feed.activeChannelId), null);
});

test("deleting a channel from health removes every cached membership and clears its filter", async () => {
  feed.clearChannelLists();
  feed.activeFolder.set("folder-a");
  feed.activeChannelId.set("channel-a");
  feed.channelLists.set({
    "folder-a": [{ id: "channel-a" }],
    "folder-b": [{ id: "channel-a" }],
  });
  feed.channelHealth.set([{ id: "channel-a", title: "Channel A" }]);
  globalThis.fetch = async (url, options = {}) => {
    const value = String(url);
    if (value === "/api/channels/channel-a" && options.method === "DELETE") {
      return json({ ok: true, removedMemberships: 2 });
    }
    if (value === "/api/folders") return json([]);
    if (value === "/api/folders/folder-a/channels" || value === "/api/folders/folder-b/channels") return json([]);
    if (value.startsWith("/api/channels?")) return json([]);
    if (value.startsWith("/api/videos")) return json({ videos: [], hasMore: false });
    throw new Error(`Unexpected fetch ${value}`);
  };

  const result = await feed.deleteChannel("channel-a");
  assert.equal(result.removedMemberships, 2);
  assert.equal(result.reloadFailures, 0);
  assert.equal(get(feed.activeChannelId), null);
  assert.deepEqual(get(feed.channelHealth), []);
  assert.deepEqual(get(feed.channelLists), { "folder-a": [], "folder-b": [] });
});

test("subscription import reset clears stale navigation and reloads feed", async () => {
  feed.activeFolder.set("folder-old");
  feed.activeChannelId.set("channel-old");
  feed.searchQuery.set("stale query");
  feed.channelLists.set({ "folder-old": [{ id: "channel-old" }] });
  let folderLoads = 0;
  let videoLoads = 0;
  globalThis.fetch = async (url) => {
    const value = String(url);
    if (value === "/api/folders") { folderLoads++; return json([]); }
    if (value === "/api/videos") { videoLoads++; return json({ videos: [], hasMore: false }); }
    throw new Error(`Unexpected fetch ${value}`);
  };
  await feed.resetAfterSubscriptionImport();
  assert.equal(get(feed.activeFolder), "__all__");
  assert.equal(get(feed.activeChannelId), null);
  assert.equal(get(feed.searchQuery), "");
  assert.deepEqual(get(feed.channelLists), {});
  assert.equal(folderLoads, 1);
  assert.equal(videoLoads, 1);
});

test("successful retry is not reported failed when ancillary reloads fail", async () => {
  feed.clearChannelLists();
  feed.activeFolder.set("__all__");
  globalThis.fetch = async (url, options = {}) => {
    const value = String(url);
    if (value === "/api/channels/channel-a/refresh" && options.method === "POST") {
      return json({ ok: true, summary: { api_units: 1 } });
    }
    if (value === "/api/status/quota") throw new Error("status temporarily unavailable");
    if (value.startsWith("/api/channels?")) return json([]);
    if (value === "/api/folders") return json([]);
    if (value.startsWith("/api/videos")) return json({ videos: [], hasMore: false });
    if (value.startsWith("/api/status/refresh-runs")) return json([]);
    throw new Error(`Unexpected fetch ${value}`);
  };
  assert.deepEqual(await feed.retryChannel("channel-a"), { api_units: 1 });
});

test("failed retry still reloads quota and refresh reports", async () => {
  feed.clearChannelLists();
  let quotaLoads = 0;
  let runLoads = 0;
  globalThis.fetch = async (url, options = {}) => {
    const value = String(url);
    if (value === "/api/channels/channel-a/refresh" && options.method === "POST") {
      return json({ error: "refresh rejected" }, 503);
    }
    if (value === "/api/status/quota") { quotaLoads++; return json({}); }
    if (value.startsWith("/api/status/refresh-runs")) { runLoads++; return json([]); }
    if (value.startsWith("/api/channels?")) return json([]);
    if (value === "/api/folders") return json([]);
    if (value.startsWith("/api/videos")) return json({ videos: [], hasMore: false });
    throw new Error(`Unexpected fetch ${value}`);
  };
  await assert.rejects(() => feed.retryChannel("channel-a"), /refresh rejected/);
  assert.equal(quotaLoads, 1);
  assert.equal(runLoads, 1);
});

test("subscription import remains successful when post-import reload fails", async () => {
  globalThis.fetch = async () => { throw new Error("offline"); };
  assert.deepEqual(await feed.resetAfterSubscriptionImport(), { reloadFailures: 2 });
});

test("return count and acknowledgement use exact scoped APIs rather than loaded page length", async () => {
  feed.activeFolder.set("folder-a");
  feed.activeChannelId.set("channel-a");
  feed.searchQuery.set("needle");
  feed.viewFilter.set("returns");
  feed.favoritesOnly.set(true);
  let remaining = 7;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const value = String(url); calls.push({ value, method: options.method || "GET", body: options.body });
    if (value.startsWith("/api/videos/returns?") && (!options.method || options.method === "GET")) {
      return json({ count: remaining, videoIds: remaining ? ["return-1"] : [] });
    }
    if (value === "/api/videos/returns/acknowledge" && options.method === "POST") {
      remaining = 0;
      return json({ ok: true, requested: 1, acknowledged: 1 });
    }
    if (value.startsWith("/api/videos?")) return json({ videos: [], hasMore: false });
    throw new Error(`Unexpected fetch ${value}`);
  };
  assert.equal(await feed.loadReturnCount(), 7);
  assert.equal(get(feed.returnCount), 7);
  const result = await feed.acknowledgeReturnVideos(["return-1"]);
  assert.equal(result.acknowledged, 1);
  assert.equal(get(feed.returnCount), 0);
  assert.match(calls[0].value, /folder=folder-a/);
  assert.match(calls[0].value, /channel=channel-a/);
  assert.match(calls[0].value, /q=needle/);
  assert.equal(JSON.parse(calls.find((call) => call.method === "POST").body).videoIds[0], "return-1");
  feed.viewFilter.set("all"); feed.favoritesOnly.set(false); feed.searchQuery.set(""); feed.activeChannelId.set(null);
});

test("late return-count responses cannot overwrite the current scope", async () => {
  const pending = [];
  globalThis.fetch = () => new Promise((resolve) => pending.push(resolve));
  const oldLoad = feed.loadReturnCount({ folder: "old-folder" });
  await Promise.resolve();
  const currentLoad = feed.loadReturnCount({ folder: "current-folder" });
  await Promise.resolve();
  pending[1](json({ count: 2, videoIds: [] }));
  await currentLoad;
  pending[0](json({ count: 99, videoIds: [] }));
  await oldLoad;
  assert.equal(get(feed.returnCount), 2);
});

test("acknowledgement and resolver mutations remain successful when ancillary reloads fail", async () => {
  globalThis.fetch = async (url, options = {}) => {
    const value = String(url);
    if (value === "/api/videos/returns/acknowledge" && options.method === "POST") {
      return json({ ok: true, acknowledged: 1 });
    }
    if (value.includes("/resolve") && options.method === "POST") {
      return json({ ok: true, channelName: "Resolved channel" });
    }
    throw new Error("reload offline");
  };
  const acknowledged = await feed.acknowledgeReturnVideos(["video-1"]);
  assert.equal(acknowledged.acknowledged, 1);
  assert.equal(acknowledged.reloadFailures, 2);
  const resolved = await feed.resolveUnresolvedSubscription("folder", "legacy", "UCaaaaaaaaaaaaaaaaaaaaaa");
  assert.equal(resolved.channelName, "Resolved channel");
  assert.equal(resolved.reloadFailures, 2);
});

test("bulk reload repopulates expanded folder caches after success and preserves them after failure", async () => {
  feed.activeFolder.set("__all__");
  feed.activeChannelId.set("UCaaaaaaaaaaaaaaaaaaaaaa");
  feed.channelLists.set({ folder: [{ id: "UCaaaaaaaaaaaaaaaaaaaaaa" }] });
  let channelReloads = 0;
  globalThis.fetch = async (url) => {
    const value = String(url);
    if (value === "/api/folders") return json([]);
    if (value === "/api/folders/folder/channels") {
      channelReloads++;
      return json([{ id: "UCbbbbbbbbbbbbbbbbbbbbbb" }]);
    }
    if (value.startsWith("/api/channels?")) return json([]);
    if (value === "/api/status/quota") return json({ buckets: { general: { remaining: 10 } } });
    if (value.startsWith("/api/status/refresh-runs")) return json([]);
    if (value.startsWith("/api/videos/returns?")) return json({ count: 0, videoIds: [] });
    if (value.startsWith("/api/videos")) return json({ videos: [], hasMore: false });
    throw new Error(`Unexpected fetch ${value}`);
  };
  const result = await feed.reloadAfterBulkAction({ deletedIds: ["UCaaaaaaaaaaaaaaaaaaaaaa"] });
  assert.equal(result.reloadFailures, 0);
  assert.equal(get(feed.activeChannelId), null);
  assert.equal(channelReloads, 1);
  assert.deepEqual(get(feed.channelLists), { folder: [{ id: "UCbbbbbbbbbbbbbbbbbbbbbb" }] });

  const preserved = [{ id: "UCcccccccccccccccccccccc" }];
  feed.channelLists.set({ folder: preserved });
  channelReloads = 0;
  const failedMutationReload = await feed.reloadAfterBulkAction({ mutationSucceeded: false });
  assert.equal(failedMutationReload.reloadFailures, 0);
  assert.equal(channelReloads, 0);
  assert.deepEqual(get(feed.channelLists), { folder: preserved });
});

test("quota polling marks old quota unavailable until a successful reload", async () => {
  feed.quotaStatus.set({ buckets: { general: { remaining: 123 } } });
  globalThis.fetch = async () => { throw new Error("quota offline"); };
  await assert.rejects(() => feed.loadQuotaStatus(), /quota offline/);
  assert.equal(get(feed.quotaStatusStale), true);
  globalThis.fetch = async () => json({ buckets: { general: { remaining: 122 } } });
  await feed.loadQuotaStatus();
  assert.equal(get(feed.quotaStatusStale), false);
  assert.equal(get(feed.quotaStatus).buckets.general.remaining, 122);
});

test("unresolved subscriptions have an explicit non-filterable UI state", () => {
  const unresolved = { id: "https://www.youtube.com/c/legacy", unresolved: true };
  assert.equal(channelDisplay.isUnresolvedChannel(unresolved), true);
  assert.equal(channelDisplay.canUseAsFeedFilter(unresolved), false);
  assert.equal(channelDisplay.UNRESOLVED_CHANNEL_LABEL, "Needs resolution");
  assert.match(channelDisplay.UNRESOLVED_CHANNEL_HELP, /Skipped during refresh/);
  assert.equal(channelDisplay.canUseAsFeedFilter({ id: "UCaaaaaaaaaaaaaaaaaaaaaa" }), true);

  for (const reserved of ["__proto__", "constructor"]) {
    const channel = { id: reserved, unresolved: true };
    assert.deepEqual(channelDisplay.ownValue({}, reserved, []), []);
    assert.equal(channelDisplay.moveDestinationFor(new Map(), channel), "");
    const selections = new Map([[reserved, "destination"]]);
    assert.equal(channelDisplay.moveDestinationFor(selections, channel), "destination");
  }
  assert.equal(Object.prototype.destination, undefined);
});

test("reserved-key folder cache lookups never read or mutate object prototypes", async () => {
  feed.clearChannelLists();
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls++;
    return json([{ id: String(url).includes("constructor") ? "constructor" : "__proto__", unresolved: true }]);
  };
  const prototypeRows = await feed.loadChannels("__proto__");
  const constructorRows = await feed.loadChannels("constructor");
  assert.equal(calls, 2);
  assert.equal(prototypeRows[0].id, "__proto__");
  assert.equal(constructorRows[0].id, "constructor");
  const cache = get(feed.channelLists);
  assert.equal(Object.hasOwn(cache, "__proto__"), true);
  assert.equal(Object.hasOwn(cache, "constructor"), true);
  assert.equal(Object.getPrototypeOf(cache), Object.prototype);
  assert.equal(Object.prototype.unresolved, undefined);
});

test("refresh report mentions RSS fallback only when channels used it", () => {
  assert.equal(refreshReport.rssFallbackSuffix({ rss_fallbacks: 0 }), "");
  assert.equal(refreshReport.rssFallbackSuffix({}), "");
  assert.equal(
    refreshReport.rssFallbackSuffix({ rss_fallbacks: 1 }),
    " · 1 channel used RSS fallback",
  );
  assert.equal(
    refreshReport.rssFallbackSuffix({ rss_fallbacks: 3 }),
    " · 3 channels used RSS fallback",
  );
});

test("refresh completion reloads current navigation, not its original scope", async () => {
  feed.clearChannelLists();
  feed.activeFolder.set("original");
  feed.activeChannelId.set(null);
  const videoRequests = [];
  globalThis.fetch = async (url, options = {}) => {
    const value = String(url);
    if (options.method === "POST") {
      feed.activeFolder.set("current");
      feed.activeChannelId.set("current-channel");
      return new Response('{"type":"summary","errors":0}\n');
    }
    if (value.startsWith("/api/videos/returns")) return json({ count: 0, videoIds: [] });
    if (value.startsWith("/api/videos")) { videoRequests.push(value); return json({ videos: [], hasMore: false }); }
    if (value.startsWith("/api/status/quota")) return json({});
    return json([]);
  };
  await feed.refreshFolder("original");
  assert.equal(videoRequests.length, 1);
  assert.match(videoRequests[0], /folder=current/);
  assert.match(videoRequests[0], /channel=current-channel/);
  feed.activeChannelId.set(null);
});

test("truncated refresh does not claim success; reconciliation is read-only and matches run id", async () => {
  const calls = [];
  let resolveStatus;
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || "GET" });
    if (options.method === "POST") return new Response('{"type":"run","run_id":72}\n');
    if (url === "/api/status/refresh") return new Promise(resolve => { resolveStatus = resolve; });
    if (String(url).startsWith("/api/videos/returns")) return json({ count: 0, videoIds: [] });
    if (String(url).startsWith("/api/videos")) return json({ videos: [], hasMore: false });
    return json([]);
  };
  await assert.rejects(feed.refreshFolder("original"), /ended before completion/);
  assert.equal(get(feed.refreshing), false);
  assert.match(get(feed.refreshRecovery), /interrupted/);
  resolveStatus(json({ running: false, recentRuns: [{ id: 73, status: "complete" }, { id: 72, status: "error", errors: 2 }] }));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.match(get(feed.refreshRecovery), /#72 ended with status error/);
  assert.equal(calls.filter(call => call.method === "POST").length, 1);
  assert.equal(get(feed.serverRefreshing), false);
  const confirmed = get(feed.refreshRecovery);
  globalThis.fetch = async () => json({ running: false, recentRuns: [] });
  await feed.reconcileRefresh();
  assert.equal(get(feed.refreshRecovery), confirmed, "later foreground checks preserve the known outcome");
});

test("foreground status observes running, unavailable, and idle without restarting a refresh", async () => {
  const calls = [];
  let state = "running";
  globalThis.fetch = async (url, options = {}) => {
    calls.push(options.method || "GET");
    if (url === "/api/status/refresh") {
      if (state === "offline") throw new Error("offline");
      return json({ running: state === "running", recentRuns: [] });
    }
    if (String(url).startsWith("/api/videos/returns")) return json({ count: 0, videoIds: [] });
    if (String(url).startsWith("/api/videos")) return json({ videos: [], hasMore: false });
    return json([]);
  };
  await feed.reconcileRefresh();
  assert.equal(get(feed.serverRefreshing), true);
  assert.match(get(feed.refreshRecovery), /still running/);
  state = "offline";
  await feed.reconcileRefresh();
  assert.match(get(feed.refreshRecovery), /unavailable/);
  state = "idle";
  await feed.reconcileRefresh();
  assert.equal(get(feed.serverRefreshing), false);
  assert.match(get(feed.refreshRecovery), /could not be confirmed/);
  assert.ok(calls.every(method => method === "GET"));
});

test("a stalled refresh body times out and clears its local busy state", async t => {
  const timeout = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (callback, ms, ...args) => timeout(callback, ms === 45000 ? 20 : ms, ...args));
  globalThis.fetch = async (url, options = {}) => {
    if (options.method !== "POST") throw new Error("offline");
    return new Response(new ReadableStream({
      start(controller) {
        options.signal.addEventListener("abort", () => controller.error(options.signal.reason), { once: true });
      },
    }));
  };
  await assert.rejects(feed.refreshFolder("original"), /timed out/);
  assert.equal(get(feed.refreshing), false);
  assert.equal(get(feed.refreshProgress).active, false);
  await new Promise(resolve => timeout(resolve, 0));
  assert.match(get(feed.refreshRecovery), /unavailable/);
});

test("ordinary request deadlines stay attached to the response body and retain caller cancellation", async t => {
  const { fetchRequest } = await import("../src/stores/request.js");
  const timeout = AbortSignal.timeout;
  t.mock.method(AbortSignal, "timeout", ms => { assert.equal(ms, 30000); return timeout(20); });
  let receivedSignal;
  globalThis.fetch = async (_url, options) => {
    receivedSignal = options.signal;
    return new Response(new ReadableStream({ start(controller) {
      options.signal.addEventListener("abort", () => controller.error(options.signal.reason), { once: true });
    } }));
  };
  // timeout signals do not keep Node's event loop alive by themselves.
  const keepAlive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(keepAlive));
  const response = await fetchRequest("/api/folders");
  await assert.rejects(response.json(), err => err.name === "TimeoutError");
  assert.equal(receivedSignal.aborted, true);
  const caller = new AbortController();
  const second = await fetchRequest("/api/videos", { signal: caller.signal });
  caller.abort();
  await assert.rejects(second.json(), err => err.name === "AbortError");
});

test("long-running JSON mutations are not cut off by the ordinary read deadline or retried", async () => {
  const { fetchRequest } = await import("../src/stores/request.js");
  let calls = 0;
  globalThis.fetch = async (_url, options) => {
    calls++;
    assert.equal(options.signal, undefined);
    return json({ ok: true });
  };
  await fetchRequest("/api/channels/bulk/refresh", { method: "POST" });
  assert.equal(calls, 1);
});


test("group mute updates the shared tree only after a successful save", async () => {
  const before = [{ id: "group one", name: "Group", muted: false }];
  const after = [{ ...before[0], muted: true, refreshMuted: true }];
  feed.folders.set(before);
  let sent;
  globalThis.fetch = async (url, options) => {
    sent = { url, method: options.method, body: JSON.parse(options.body) };
    return json({ folders: after });
  };
  await feed.setFolderMuted("group one", true);
  assert.deepEqual(sent, { url: "/api/folders/group%20one/mute", method: "PATCH", body: { muted: true } });
  assert.deepEqual(get(feed.folders), after);
  globalThis.fetch = async () => json({ error: "Save failed" }, 500);
  await assert.rejects(feed.setFolderMuted("group one", false), /Save failed/);
  assert.deepEqual(get(feed.folders), after);
});
