<script>
  import { onMount, onDestroy, tick } from "svelte";
  import { reloadCurrentVideosAndReturns, loadFolders } from "../stores/feed.js";
  import ModalShell from "./ModalShell.svelte";
  import { libraryRequest, queueOpen } from "../stores/library.js";
  let videos = [];
  let busy = false;
  let message = "";
  let current;
  let player;
  let timer;
  let poll;
  let disposed = false;
  let saving = false;
  let switching = false;
  let embed;
  let position = 0;
  async function refresh() {
    try { videos = (await libraryRequest("/queue")).videos; }
    catch (err) { message = err.message; }
  }
  async function mutate(path, method) {
    busy = true;
    try {
      if (current && path === `/queue/${current.video.video_id}` && method === "DELETE") await stop();
      videos = (await libraryRequest(path, method)).videos;
    } catch (err) { message = err.message; }
    finally { busy = false; }
  }
  async function save(ended = false) {
    if (!current || saving) return false;
    saving = true;
    const session = current;
    position = player?.getCurrentTime?.() ?? position;
    try {
      await libraryRequest(`/queue/${session.video.video_id}/progress`, "PATCH", { token: session.token, position, ended });
      return true;
    } catch (err) {
      message = err.message;
      if (err.status === 409) { player?.pauseVideo?.(); current = null; }
      return false;
    } finally { saving = false; }
  }
  async function stop() {
    clearInterval(timer);
    // Let an in-flight save finish before persisting the final position.
    while (saving) await new Promise(resolve => setTimeout(resolve, 20));
    await save();
    player?.destroy();
    player = null;
    current = null;
  }
  async function apiReady() {
    if (window.YT?.Player) return;
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const timeout = setTimeout(() => reject(new Error("YouTube player timed out. Use the YouTube link to watch.")), 15000);
      window.onYouTubeIframeAPIReady = () => { clearTimeout(timeout); resolve(); };
      script.src = "https://www.youtube.com/iframe_api";
      script.onerror = () => { clearTimeout(timeout); reject(new Error("Could not load YouTube player")); };
      document.head.appendChild(script);
    });
  }
  async function play(video) {
    if (switching) return;
    switching = true;
    message = "";
    try {
      await stop();
      await tick();
      await apiReady();
      if (disposed) return;
      current = await libraryRequest(`/queue/${video.video_id}/play`, "POST");
      position = current.position;
      await tick();
      player = new window.YT.Player(embed, { events: {
        onReady: event => { event.target.playVideo(); },
        onError: () => { message = "This video could not be embedded. Open it on YouTube using the link below."; },
        onStateChange: async event => {
          if (event.data === 2) await save();
          if (event.data === 0) {
            clearInterval(timer);
            while (saving) await new Promise(resolve => setTimeout(resolve, 20));
            if (await save(true)) {
              current = null;
              player?.destroy(); player = null;
              await refresh();
              const next = videos.find(row => row.available);
              if (next) await play(next);
            }
          }
        },
      } });
      timer = setInterval(() => { save(); }, 10000);
    } catch (err) { message = err.message; }
    finally { switching = false; }
  }
  async function close() {
    await stop(); queueOpen.set(false);
    await Promise.allSettled([reloadCurrentVideosAndReturns(), loadFolders()]);
  }
  onMount(() => {
    refresh(); poll = setInterval(refresh, 15000);
    const persist = () => {
      if (!current || !player) return;
      const body = { token: current.token, position: player.getCurrentTime() };
      fetch(`/api/library/queue/${current.video.video_id}/progress`, { method: "PATCH", keepalive: true,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => {});
    };
    const hidden = () => { if (document.visibilityState === "hidden") persist(); };
    window.addEventListener("pagehide", persist);
    document.addEventListener("visibilitychange", hidden);
    return () => { window.removeEventListener("pagehide", persist); document.removeEventListener("visibilitychange", hidden); };
  });
  onDestroy(() => { disposed = true; clearInterval(timer); clearInterval(poll); player?.destroy(); });
</script>
<ModalShell id="playback-queue" title="Your queue" onClose={close} wide>
  {#if message}<p role="alert">{message}</p>{/if}
  {#if current}
    <h3>{current.video.title}</h3>
    <iframe id="queue-player" bind:this={embed} title={current.video.title}
      src={`https://www.youtube.com/embed/${current.video.video_id}?enablejsapi=1&playsinline=1&origin=${encodeURIComponent(window.location.origin)}&start=${Math.floor(current.position)}`}
      referrerpolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>
    <p><a href={`${current.video.url}&t=${Math.floor(position)}s`} target="_blank" rel="noopener">Open on YouTube</a></p>
  {/if}
  {#if !videos.length}<p>Your queue is empty. Add videos with the Queue button on a card.</p>{/if}
  <ol>
    {#each videos as video (video.video_id)}
      <li>
        <div><strong>{video.title || "Video metadata expired"}</strong><p>{video.channel || video.video_id}{video.position_seconds ? ` · Resume at ${Math.floor(video.position_seconds / 60)}m ${Math.floor(video.position_seconds % 60)}s` : ""}</p></div>
        <button disabled={busy || switching || !video.available} on:click={() => play(video)}>Play</button>
        <button disabled={busy} on:click={() => mutate(`/queue/${video.video_id}/first`, "POST")}>Move first</button>
        <button disabled={busy} on:click={() => mutate(`/queue/${video.video_id}`, "DELETE")}>Remove</button>
      </li>
    {/each}
  </ol>
</ModalShell>
<style>
  iframe { width: 100%; aspect-ratio: 16/9; min-height: 200px; border: 0; }
  ol { padding-left: 24px; }
  li { padding: 12px 0; border-bottom: 1px solid var(--border); display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  li div { flex: 1; min-width: 180px; }
  p { color: var(--text-muted); }
  button { min-height: 44px; padding: 8px 12px; border-radius: 8px; background: var(--button); color: var(--accent-text); border: 1px solid var(--border); cursor: pointer; }
</style>
