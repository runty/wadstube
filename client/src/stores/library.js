import { writable } from "svelte/store";
import { fetchRequest } from "./request.js";
export const queueOpen = writable(false);
export async function libraryRequest(path, method = "GET", body) {
  const response = await fetchRequest(`/api/library${path}`, { method,
    headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || "Library request failed"), { status: response.status });
  return result;
}
let visit;
export function startVisit() {
  return visit ||= libraryRequest("/visit", "POST").catch(err => { visit = null; throw err; });
}
export async function addToQueue(videoId) {
  return libraryRequest(`/queue/${encodeURIComponent(videoId)}`, "POST");
}
