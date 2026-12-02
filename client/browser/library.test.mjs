import test from "node:test";
import assert from "node:assert/strict";
import { preview } from "vite";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

test("discovery and synced queue work through production controls on desktop and phone", { timeout: 90000 }, async t => {
  const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
  t.after(() => server.httpServer.close());
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE });
  t.after(() => browser.close());
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const discoveryQueries = [];
    const errors = []; page.on("pageerror", err => errors.push(err.message));
    let queued = []; let saved = 42; const progress = [];
    const video = { video_id: "aaaaaaaaaaa", title: "Queued fixture", channel: "Fixture channel", channel_id: "UCaaaaaaaaaaaaaaaaaaaaaa", published: "2026-12-01", url: "https://www.youtube.com/watch?v=aaaaaaaaaaa", thumbnail: "/wads.png", channel_count: 2, available: true };
    await page.addInitScript(() => {
      window.YT = { Player: class {
        constructor(node, options) { this.options = options; window.fixturePlayer = this; setTimeout(() => options.events.onReady({ target: this }), 0); }
        playVideo() {} pauseVideo() {} destroy() {} getCurrentTime() { return 73; }
      } };
    });
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const method = route.request().method();
      let data = {};
      if (url.pathname === "/api/folders") data = [];
      if (url.pathname === "/api/videos") data = { videos: [video], hasMore: false };
      if (url.pathname === "/api/library/discover") {
        discoveryQueries.push(Object.fromEntries(url.searchParams));
        data = { videos: [video], hasMore: false, asOf: "2026-12-02T00:00:00.000Z" };
      }
      if (url.pathname === "/api/library/queue/aaaaaaaaaaa" && method === "POST") queued = [video];
      if (url.pathname.startsWith("/api/library/queue")) data = { videos: queued.map(v => ({ ...v, position_seconds: saved })) };
      if (url.pathname.endsWith("/play")) data = { token: "session", video, position: saved };
      if (url.pathname.endsWith("/progress")) { const body = route.request().postDataJSON(); progress.push(body); saved = body.position; data = { ok: true }; }
      return route.fulfill({ json: data });
    });
    await page.goto(origin + "/?folder=__all__");
    await page.locator(".card").first().waitFor();
    await page.getByRole("button", { name: "Channel Surf", exact: true }).click();
    let dialog = page.getByRole("dialog", { name: "Channel Surf", exact: true });
    await dialog.getByRole("button", { name: "Deal me five" }).click();
    await dialog.getByText("Queued fixture", { exact: true }).waitFor();
    assert.deepEqual((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations.map(v => v.id), []);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Recent arrivals", exact: true }).click();
    dialog = page.getByRole("dialog", { name: "Recent arrivals", exact: true });
    const period = dialog.getByRole("combobox", { name: "Published in" });
    await period.waitFor();
    assert.equal(await period.inputValue(), "24");
    assert.deepEqual(await period.locator("option").evaluateAll(options => options.map(option => option.value)), ["3", "6", "9", "12", "24", "48"]);
    for (const hours of ["3", "6", "9", "12", "24", "48"]) {
      await period.selectOption(hours);
      await dialog.getByRole("button", { name: "+1 more from Fixture channel" }).waitFor();
      assert.equal(discoveryQueries.at(-1).hours, hours);
    }
    await Promise.all([
      page.waitForResponse(response => response.url().includes("/api/library/discover") && response.url().includes("channel=UC")),
      dialog.getByRole("button", { name: "+1 more from Fixture channel" }).click(),
    ]);
    assert.equal(discoveryQueries.at(-1).hours, "48");
    assert.equal(discoveryQueries.at(-1).asOf, "2026-12-02T00:00:00.000Z");
    await dialog.getByText("Queued fixture", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Add to queue", exact: true }).click();
    await page.getByRole("button", { name: "Your queue", exact: true }).click();
    dialog = page.getByRole("dialog", { name: "Your queue", exact: true });
    await dialog.getByText("Fixture channel · Resume at 0m 42s", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Play", exact: true }).click();
    await page.locator("#queue-player").waitFor();
    assert((await page.locator("#queue-player").getAttribute("src")).includes("start=42"));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await dialog.waitFor({ state: "hidden" });
    assert.equal(progress.at(-1).position, 73);
    await page.getByRole("button", { name: "Your queue", exact: true }).click();
    await dialog.getByText("Fixture channel · Resume at 1m 13s", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    await context.close();
  }
});
