# WadsTube Deployment

WadsTube has two supported release paths: portable Docker Compose and the
maintainer's native NixOS service on `shrimp`. Both preserve application state
outside the immutable application build.

## Startup recovery and schema 14

If startup reports a damaged or missing `tube.json` in an existing library,
preserve the data directory and recover the subscription file from a verified
backup before restarting. Startup checks the file before opening SQLite. If
`tube.json.pending-recovery` exists, it contains the subscriptions from before
an interrupted edit. Compare it with the live file and database or recover a
verified pair before clearing the marker.

Schema 14 adds shared queue/playback state and detailed Shorts probe diagnostics.
Take a verified matching backup before upgrading. A schema-13 binary requires
its matching pre-upgrade pair for rollback. Trial-migrate an extracted copy of
the backup and verify integrity and reader-state counts before activation.

## Migration 12: first-upgrade and rollback warning

This version expires live cached video metadata after 30 days without an actual
RSS/API observation. Startup can delete many legacy rows, using their original
storage dates conservatively. Reader state is retained; cards disappear until
re-observed. Obtain a verified matching pre-upgrade `tube.json`/SQLite backup
before activation. Do not run this checkout against production data merely to
evaluate it. Migration 12 is already active on Shrimp (September 7, 2026);
these warnings still apply to older standalone installations. The subsequent
browser/Shorts maintenance release does not introduce another schema migration.

An older schema-11 binary cannot open the upgraded schema-12 database. Rolling
back code alone is not sufficient: use a controlled, approved offline restore
of the matching pre-upgrade pair, preserving the newer pair first. Such a
restore loses post-backup changes unless reconciled separately. Existing
backups/archives are not deleted by the expiry worker.

After activation, check the logged expiry count, retained reader-state count,
and schema version; do not require the cached-video count to remain unchanged.
For Shrimp, disclose affected services and obtain downtime approval separately.

## Docker Compose

1. Back up the bind-mounted `data/` directory.
2. Pull the desired source revision.
3. Build and start the service:

   ```bash
   docker compose up --build -d
   ```

4. Verify the container and local endpoint:

   ```bash
   docker compose ps
   curl -fsS http://127.0.0.1:3000/api/status/system
   ```

Database schema migrations are additive and run automatically at startup.
Keep `tube.json`, `wadstube.db`, and `backups/` in the mounted `data/`
directory.

## Native NixOS on Shrimp

Shrimp packages WadsTube from `vendor/wadstube` in the sibling `homelab`
repository. The old `~/wadstube-redeploy.sh` Docker workflow is obsolete.

1. Validate, commit, and push this repository on `main`; record the seven-digit
   source commit.
2. Export the committed source with `git archive`, review its diff, and refresh
   `homelab/vendor/wadstube` per `homelab/vendor/README.md`. Include no runtime
   data, credentials, dependencies, or build output.
3. Update every source-version reference in
   `nixos/hosts/shrimp/wadstube.nix`: server, client, combined package, and
   `WADSTUBE_VERSION`.
4. In `homelab`, run `nix flake check --no-build`, commit the scoped deployment
   files, and push `main`.
5. Before touching live state, confirm the host is `shrimp`, the checkout is
   clean, `wadstube.service` is active, and `/api/status/refresh` reports that no
   refresh is running. Capture `/api/status/system` database counts.
6. Shrimp uses `/home/phobus/work/homelab` following the September 27 repository
   consolidation. The old `nixstuff` and pinned rollout checkouts are retired. Inspect and
   fast-forward the regular checkout, then evaluate without switching:

   ```bash
   cd /home/phobus/work/homelab
   git status --short # stop if there are unexpected changes
   git pull --ff-only
   nix flake check --no-build
   ```

   Follow `homelab/AGENTS.md` for platform evaluation requirements. A separate
   dry build is not part of the default workflow unless explicitly requested.

7. Determine all affected units, disclose expected downtime, and obtain explicit
   approval. Check `hostname` is `shrimp` immediately before activation:

   ```bash
   hostname
   sudo nixos-rebuild switch --flake .#shrimp
   ```

8. Verify `wadstube.service`, the new store path and reported source version,
   local and public HTTP responses, expected database counts after expiry, idle refresh and
   backup state, and the intended frontend asset or API behavior.

The switch restarts only `wadstube.service` when WadsTube is the sole changed
unit. It does not require a host reboot.

## Personal Chrome companion

Set `ALLOWED_ORIGINS` to include the exact origin
`chrome-extension://mhjagbgfpcefdmidgmbmfkfoabephnbm`; preserve any other explicitly
allowed origins. The Nix module owns this non-secret setting on Shrimp. Do not
weaken the LAN/Tailscale ingress policy. The companion introduces no schema or
state-format changes. Follow the same verified full-backup and restart-approval
workflow as other releases, then test its OPTIONS preflight and read-only folder
membership flags before the operator tests a real save.

Shrimp is running application `a3facbd`, with hosted extension 1.0.1, as verified
September 8, 2026. The title menu's **Chrome extension** entry provides the ZIP
and installation/update instructions. Installing on another computer does not
require restarting Shrimp. See `extension/README.md`.

Client builds require `zip` and the sibling `extension/` sources; Docker and the
native Nix module supply both. Keep the release-file allowlist in
`client/vite.config.js` in sync when adding extension files. After deployment,
verify `/downloads/wadstube-chrome-extension.zip` returns 200, application/zip and
no-store, check archive integrity and manifest version, and confirm missing
downloads return 404. The ZIP tracks the deployed release, not repository HEAD.
