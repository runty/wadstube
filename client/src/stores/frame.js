import { writable } from "svelte/store";
import { fetchRequest } from "./request.js";

// The Smart Frame action exists only when the server has frame settings.
export const frameEnabled = writable(false);

let checked = false;
export function checkFrame() {
  if (checked) return;
  checked = true;
  fetchRequest("/api/frame")
    .then((resp) => (resp.ok ? resp.json() : { enabled: false }))
    .then((data) => frameEnabled.set(Boolean(data.enabled)))
    .catch(() => frameEnabled.set(false));
}

export async function playOnFrame(videoId) {
  const resp = await fetch("/api/frame/play", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ videoId }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || "Could not send the video to the frame");
}
