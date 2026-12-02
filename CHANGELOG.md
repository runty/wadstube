# Changelog

## Unreleased

- Video card actions are icon buttons; each label shows as a tooltip on hover or
  keyboard focus and remains the button's accessible name.

- Add an optional **Play on frame** video action that sends the video to the
  Lenovo Smart Frame over MQTT. It appears only when `FRAME_MQTT_URL` is set.

- Close the group's three-dot menu when opening Manage channels, and return
  focus to the menu button when the manager closes.

- Refresh every eligible channel on each explicit refresh, without cooldowns
  or failure backoff. Add persistent group Mute/Unmute menu actions and a mute
  indicator; parent muting includes nested groups. Shared channels refresh
  through unmuted memberships. Preview, bulk/single retry, quota snapshots, and
  pending Shorts retries respect muting. Operations retains return-highlight
  settings and removes timing controls.

### Personal Chrome companion

- Add Chrome extension to the title menu beside backup/import actions, with a
  downloadable ZIP and desktop installation/update instructions. Package only
  release files at build time; downloads are not cached. Deployed and verified
  on Shrimp September 8 as application `a3facbd`, hosting extension 1.0.1.

- Extension 1.0.1: recover channel IDs from matching player responses when
  `getVideoData()` omits them, so reopening recognizes existing memberships.
  Reject responses for previous videos; add partial-player/reopen regressions.
  Reload the unpacked extension to apply this fix; no server restart is needed.
- Companion backend deployed and verified on Shrimp September 8.

- Add a build-free, unpacked Manifest V3 extension with a compact gold light/dark
  popup, channel preview, searchable nested groups and existing-membership labels.
- Save only on explicit confirmation; preserve in-flight saves when the popup
  closes and reject stale video context. No background refresh or history access.
- Allow explicitly configured Chrome extension origins, expose optional direct
  folder membership flags and accept a bounded name hint for unknown channels.
- Add real worker/API integration, duplicate/navigation safety, accessibility and
  scoped-permission tests. Production activation and manual Chrome installation
  are separate steps; no Web Store publication is needed.

- Add home-screen install metadata, safe-area spacing and reduced-motion support.
- Use native modal dialogs and keep closed sidebars out of keyboard navigation.
- Offer native video sharing when available, retaining Copy link and YouTube links.
- Treat consent/login/unexpected Shorts redirects as unknown, not long-form.
- Update compatible security-affected dependencies and add production-build
  desktop/phone browser regression checks. Deployed on Shrimp September 8.

- Preserve live subscription state on failed restore; compensate failed orphan
  cleanup and block mutations if file recovery also fails.
- Bound complete YouTube API/RSS responses to ten seconds and 2 MiB; cancel
  unused RSS retry bodies while preserving quota/fallback behavior.
- Fix gold text contrast and watched-card readability; retain 44 px phone tap
  targets and 16 px inputs across card densities and landscape layouts.
- Resolve Unicode/encoded YouTube handles and supported channel-tab URLs.
- Store actual video publication dates, correcting re-observed rows without
  losing reader state; omit API entries without valid publication dates.
- Add refresh heartbeats, a 45-second browser idle deadline, read-only
  foreground reconciliation against server run IDs, and 30-second ordinary
  API read deadlines. Refresh completion keeps the user's current feed selection.
- Added migration 12 and 30-day live-video metadata expiry, with per-item RSS/API
  provenance and observation dates. Expiry/count pruning preserve reader state;
  explicit channel deletion still removes it. Legacy rows retain conservative
  original age, and 304/Shorts probes never renew unseen metadata. Backups and
  archives are unchanged; no blanket policy-compliance claim is made.

## 2.2 - 2026-07-19

- Added a shared refresh preview/execution planner, persisted refresh-rule
  editor, quota history and snapshot arithmetic, system health, explicit
  database checks, and backup verification.
- Added scoped Returns acknowledgement and bounded bulk channel refresh,
  favorite, delete, and direct-membership move actions.
- Added whole-run and mid-run RSS fallback for structured API quota/rate-limit
  failures while preserving non-quota errors.
- Hardened frontend deployment caching so stale hashed assets return 404 instead
  of blank-page SPA responses.
- Improved phone and tablet usability: landscape search, dynamic viewport
  sizing, fixed channel-manager controls, and touch-friendly scrolling for
  sidebars, channel lists, health results, modal content, and operations data.

## 2.1 - 2026-07-19

- Added automatic RSS fallback after YouTube API quota exhaustion.
- Documented smart manual refresh behavior and quota-aware reporting.

## 2.0 - 2026-07-19

- Added smart refresh scheduling, return-upload highlighting and ordering,
  favorites, channel health deletion/retry actions, quota reporting, and the
  WadsTube logo.

## Library discovery and playback

- Added Channel Surf, drawing up to five unwatched long-form videos from distinct channels in the selected folder, channel, search, and favorites scope.
- Added Since my last visit with one card per channel, expandable arrivals, and channel pagination. The shared visit baseline starts when the app opens. New arrivals use their first cache observation date.
- Added a shared queue with move-first and remove controls, optional YouTube playback, ten-second progress saves, resume across devices, and automatic next-video playback. Completed playback marks watched. Playback session tokens reject stale device writes.
- Queue positions survive metadata expiry. Expired or hidden videos are unavailable for playback until visible metadata returns. Explicit channel deletion removes its playback state.
- Added Shorts transport error codes, peak concurrent checks, and attempt/failure counts by concurrency at probe start. These reports are collected during manual refreshes.
- Schema 14 adds playback state and probe diagnostics. A verified matching schema-13 backup is required before production activation. Code rollback requires restoring the matching pair.

## Recent arrivals time windows

- Replaced Since my last visit with Recent arrivals and 3, 6, 9, 12, 24, and 48 hour choices. The default is 24 hours, using publication time.
- Group expansion and channel pagination retain the selected time window. Opening the app no longer advances the visit baseline.
