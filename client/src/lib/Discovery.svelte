<script>
  import { onMount } from "svelte";
  import ModalShell from "./ModalShell.svelte";
  import VideoCard from "./VideoCard.svelte";
  import { libraryRequest } from "../stores/library.js";
  export let mode;
  export let scope;
  export let onClose;
  let videos = [];
  let groups = {};
  let after = "";
  let hasMore = false;
  let busy = false;
  let message = "";
  let hours = 24;
  let asOf;
  function params() {
    return new URLSearchParams({ mode, folder: scope.folder || "__all__", channel: scope.channel || "",
      q: scope.q || "", favorites: scope.favorites ? "1" : "0", ...(mode === "recent" ? { hours: String(hours), ...(asOf ? { asOf } : {}) } : {}) });
  }
  async function load(more = false) {
    busy = true;
    message = "";
    if (!more) {
      asOf = undefined;
      videos = [];
      groups = {};
      after = "";
      hasMore = false;
    }
    try {
      const query = params();
      if (more) query.set("after", after);
      const result = await libraryRequest(`/discover?${query}`);
      videos = more ? [...videos, ...result.videos] : result.videos;
      asOf = result.asOf;
      after = result.after;
      hasMore = result.hasMore;
      if (!more) groups = {};
    } catch (err) { message = err.message; }
    finally { busy = false; }
  }
  async function expand(video) {
    busy = true;
    try {
      const group = groups[video.channel_id];
      const query = params();
      query.set("channel", video.channel_id);
      if (group?.videos.length) {
        const last = group.videos.at(-1);
        query.set("before", last.published);
        query.set("before_id", last.video_id);
      }
      const result = await libraryRequest(`/discover?${query}`);
      groups = { ...groups, [video.channel_id]: { videos: [...(group?.videos || []), ...result.videos], hasMore: result.hasMore } };
    } catch (err) { message = err.message; }
    finally { busy = false; }
  }
  onMount(() => { load(); });
</script>
<ModalShell id="discovery" title={mode === "surf" ? "Channel Surf" : "Recent arrivals"} {onClose} wide>
  {#if mode === "surf"}<button disabled={busy} on:click={() => load()}>Deal me five</button>{/if}
  {#if mode === "recent"}
    <label>Published in
      <select aria-label="Published in" bind:value={hours} disabled={busy} on:change={(event) => { hours = Number(event.currentTarget.value); load(); }}>
        {#each [3, 6, 9, 12, 24, 48] as value}<option value={value}>Last {value} hours</option>{/each}
      </select>
    </label>
  {/if}
  {#if message}<p role="alert">{message}</p><button disabled={busy} on:click={() => load()}>Try again</button>{/if}
  {#if busy}<p role="status">Loading…</p>{/if}
  {#if !busy && !videos.length && !message}<p>No unwatched videos in this selection.</p>{/if}
  <div class="discovery-grid">
    {#each videos as video (video.video_id)}
      <section aria-label={video.channel}>
        {#if groups[video.channel_id]}
          {#each groups[video.channel_id].videos as item (item.video_id)}<VideoCard video={item} />{/each}
          {#if groups[video.channel_id].hasMore}<button disabled={busy} on:click={() => expand(video)}>More from {video.channel}</button>{/if}
        {:else}
          <VideoCard {video} />
          {#if mode === "recent" && video.channel_count > 1}<button disabled={busy} on:click={() => expand(video)}>+{video.channel_count - 1} more from {video.channel}</button>{/if}
        {/if}
      </section>
    {/each}
  </div>
  {#if hasMore}<button disabled={busy} on:click={() => load(true)}>More channels</button>{/if}
</ModalShell>
<style>
  .discovery-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(280px, 100%), 1fr)); gap: 16px; margin-top: 16px; }
  section { display: flex; flex-direction: column; gap: 12px; }
  select { min-height: 44px; font: inherit; font-size: 16px; padding: 8px; background: var(--button); color: var(--text); border: 1px solid var(--border); border-radius: 8px; }
  button { min-height: 44px; padding: 8px 12px; border-radius: 8px; background: var(--button); color: var(--accent-text); border: 1px solid var(--border); cursor: pointer; }
</style>
