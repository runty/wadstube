export function rssFallbackSuffix(summary) {
  const count = Number(summary?.rss_fallbacks) || 0;
  if (count <= 0) return "";
  return ` · ${count} channel${count === 1 ? "" : "s"} used RSS fallback`;
}

export function shortsStatusSuffix(summary) {
  const pending = Number(summary?.pending_unknown_total) || 0;
  const failures = Object.entries(summary?.shorts_probe_failures || {})
    .map(([reason, count]) => `${count} ${reason}`).join(", ");
  return (pending ? ` · ${pending} awaiting format check` : "") +
    (failures ? ` · Inconclusive format checks (${failures})` : "");
}
