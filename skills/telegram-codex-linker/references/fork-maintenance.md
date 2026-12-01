# Maintained fork: installation and updates

## Repository policy

Use `https://github.com/pamekar/telegram-codex-bridge` as `origin` and
`https://github.com/InDreamer/telegram-codex-bridge` as `upstream`. Preserve the
upstream MIT license and attribution. The fork's default/release branch is
`master`; `main` is maintained at the same published revision so task branches can
start from freshly fetched `origin/main`. Existing feature branches remain independent.

The fork carries English interface copy, isolated instance state, paginated
`/notes` (newest first, original note numbers descending, Prev/Next/Refresh),
WhatsApp Opus transcription, shared local speech models, restart recovery,
lightweight startup probes, and paginated Codex history recovery.

## Fresh machine

Install Node 24 or later, Git, and Codex. Sign in to Codex as the OS account that
will run the bridge. Use the fork's skill bootstrap from the README for guided
setup. For a retained source checkout:

```bash
git clone https://github.com/pamekar/telegram-codex-bridge.git
cd telegram-codex-bridge
npm ci
npm run check
npm test
npm run build
mkdir -p "$HOME/Projects"
node dist/cli.js install --pack telegram --project-scan-roots "$HOME/Projects"
```

Before running the installer, set `TELEGRAM_BOT_TOKEN` in that account's private
`~/.config/codex-telegram-bridge/bridge.env` (mode 0600), or pass it through the
environment without saving it to shell history. The CLI does not prompt for it.
Use a separate bot
for each polling process. Run `ctb status` and `ctb doctor`, message the intended
bot from the controlling Telegram account, then authorize that numeric Telegram
user ID. Display names are not unique and must not determine authorization.
Never reuse another company's Codex login or Telegram owner implicitly.

`CTB_INSTANCE=session-1` through `session-4` select independent configuration and
state directories under `~/.config/codex-telegram-bridge-<instance>` and
`~/.local/state/codex-telegram-bridge-<instance>`. They share installed code under
`~/.local/share/codex-telegram-bridge`. Pass the same instance value when running
or diagnosing each process. **The stock service installer does not provision four
unique service definitions automatically.** Give each manually managed service a
unique label/unit, instance environment, state directory, and owner. Do not run
two pollers for the same bot. Set each service's working directory and
`PROJECT_SCAN_ROOTS` to that account's `~/Projects`.

## Local speech: macOS and Linux

The repository ships helper code, not models, environments, or credentials. Use
Python 3.11/3.12 to build an environment owned by the destination account. Install
`ffmpeg` for bridge audio conversion where needed. Plan for several gigabytes of
model/environment storage and a first-run download.

```bash
python3.11 scripts/setup-local-voice.py --dry-run
python3.11 scripts/setup-local-voice.py --install-service
```

After a release install, the script is also available at
`~/.local/share/codex-telegram-bridge/scripts/setup-local-voice.py`.
It creates a fresh virtual environment, installs the pinned speech packages,
checks the Parakeet archive's SHA-256, downloads the Whisper small model, and
writes a wrapper for one shared worker. Model sources are the
[k2-fsa Parakeet release](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models)
and [Systran faster-whisper-small](https://huggingface.co/Systran/faster-whisper-small).

Copy the emitted `VOICE_*` settings into each intended instance's private
`bridge.env` (mode 0600), then restart only those instances after active work ends.
All four can use the same worker and models. Parakeet is the default local
backend; Whisper is its local fallback. One 30-minute budget covers queueing,
transcription, and fallback. Recordings are chunked without dropping their tail.
Use `--skip-install --skip-download` only with existing complete dependencies and
models; use `--start-worker` instead of `--install-service` for a temporary worker.
`--runtime-dir`, `--venv-dir`, model-directory flags, and `--socket-dir` support
explicit locations. Never copy another user's virtual environment: its interpreter
and native library paths may still point into the old account.

The voice setup's macOS service uses the logged-in user's GUI LaunchAgent domain;
Linux uses `systemd --user`. macOS accounts running without a GUI login require an
operator-managed LaunchDaemon or user-domain supervisor instead. Preserve that
service arrangement: the ordinary `ctb install/restart` commands manage the stock
user service, not custom machine-wide daemons. Keep private Unix sockets and state
under the owning account. Verify worker readiness before enabling voice input.

## Bring changes from upstream into the fork

An update means reviewing upstream changes and integrating useful ones while
preserving the fork's customizations. It does not mean replacing the fork with
upstream files. Keep unrelated live checkouts and active bot processes untouched.

```bash
git remote add upstream https://github.com/InDreamer/telegram-codex-bridge.git # once
git fetch origin main master
git fetch upstream master
git rev-parse origin/main # record the implementation base
# Use a unique branch and worktree for each maintenance task.
git worktree add -b maintenance/<task> ../bridge-<task> origin/main
cd ../bridge-<task>
git log --oneline HEAD..upstream/master
git diff HEAD...upstream/master
# Review before merging; resolve conflicts while retaining local behavior.
git merge --no-commit upstream/master
```

If upstream is already an ancestor, no integration commit is needed. Otherwise,
review the merge, run verification, and commit it with a clear description.
Group subsequent changes by behavior (notes, voice, history recovery, packaging,
translation), with a concise subject and explanatory body. Do not combine
unrelated fixes in one commit. Verify `npm ci`, `npm run check`, `npm test`,
`npm run build`, and applicable Python worker tests. Audit the final diff against
both the recorded `origin/main` base and the publication branch. Record any
pre-existing ancestry rather than presenting it as newly authored changes.

With publication authorized, fetch again, confirm fast-forward ancestry, then
push the reviewed revision to `master` and its `main` mirror together. Do not
force-push. A PR, history rewrite, or service migration needs its own authorization.
Publish changes to the fork before deploying them so installations remain
reproducible. Check the fork's CI and verify the running revision after deployment.

## Update an installation from this fork

For a retained clone, use `git pull --ff-only origin master`, review its changes,
run the checks/build, and then run that checkout's installer during an idle window.
The ordinary retained-checkout `ctb update` path rebuilds its retained source.
For Linux installations opted into `sharedCheckout: true`, `ctb update` pulls
`origin/master` with fast-forward only and installs one immutable release for all
active instances using that installation. It rejects dirty or unpublished source,
preserves private instance state and service definitions, and schedules restarts
when each instance is idle. Inspect `restart-status.json` for pending restarts.
The manifest records `sourceRoot` and `sourceRevision`; all installed source,
runtime, helpers and dependencies follow one shared `current` release symlink.

GitHub archive installs remember the repository owner, name, ref, and ref type in
`install-manifest.json`. The fork's bootstrap defaults to `pamekar`, this repository,
and branch `master`, so subsequent `ctb update` downloads from this fork. Inspect
that metadata on older installations before updating: older upstream installs may
still point upstream. `CTB_REPO_OWNER` / `CTB_REPO_NAME` override bootstrap source;
`--ref` / `--ref-type` select another branch or tag. Neither setting silently
migrates an already installed manifest.

Before deploying, back up code plus private config/state with restricted access,
check all bot tasks are idle, and preserve the existing service definitions and
ownership. On custom macOS LaunchDaemons with `KeepAlive`, signal/restart only the
intended owner's process using the existing supervisor. Do not unregister a
service just to refresh code. Recheck startup, authorization, `/notes`, history,
and voice where enabled. Never interrupt the bot handling the current task until
its response is delivered or a deferred restart is arranged.

## Publication boundary

Commit reusable source, tests, docs, and helper scripts. Do not commit `.env`,
`bridge.env`, Codex auth files, Telegram tokens, API/SSH/Git credentials, chat DBs,
logs, private account-provisioning scripts, model files, virtual environments, or
QA snapshots containing private runtime data. Transfer credentials separately only
when explicitly authorized. Each company account keeps its own private home,
projects, authentication, authorization, and bot state.
