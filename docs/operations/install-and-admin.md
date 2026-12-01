<!-- docmeta
role: leaf
layer: 3
parent: docs/operations/README.md
children: []
summary: current install, config, service-management, pack selection, update, and diagnostics contract for operators
read_when:
  - the request is about install flow, config keys, service management, update, or diagnostics
  - the request is about active-pack selection, operator commands, or bundled skill installation
skip_when:
  - the request is only about current Telegram UX
  - the request is about future repository direction instead of current admin behavior
source_of_truth:
  - docs/operations/install-and-admin.md
  - src/cli.ts
  - src/install.ts
  - src/config.ts
  - src/readiness.ts
  - src/paths.ts
  - src/packs/catalog.ts
  - src/packs/registry.ts
  - scripts
  - pack-manifest.json
-->

# Install And Admin Operations

## Runtime And Tooling Floor

Package manager and build scripts:
- `npm run build`
- `npm run dev`
- `npm run check`
- `npm run test`

Actual admin and runtime surface:
- `ctb ...` is the operator command surface
- `ctb service run` is the long-lived service entrypoint used by `systemd --user`, `launchd`, Windows Task Scheduler, or another supervisor
- `ctb install-skill` installs the bundled Codex skill that matches the active pack, or the explicitly requested `--pack <name>`

Current pack rule:
- `BRIDGE_PACK` defaults to `telegram`
- current install, readiness, and skill-install flows are pack-aware even though the default shipped product truth remains Telegram-first
- Telegram is the default quick-start pack; Feishu is a current pack with separate Feishu Open Platform setup requirements

Pack setup quick reference:
- Telegram direct install can use `--pack telegram --telegram-token <token>`; `--telegram-token` is the compatibility shortcut for the Telegram pack's bot token option
- Feishu direct install can use `--pack feishu --pack-option app-id=<id> --pack-option app-secret=<secret>`; the equivalent persisted env keys are `FEISHU_APP_ID` and `FEISHU_APP_SECRET`
- Feishu operators must also configure the Feishu app side: bot ability, long connection, `im.message.receive_v1`, `card.action.trigger`, upload permissions when file/image delivery is needed, and then publish the latest app version
- for pack-specific setup beyond the options listed here, use the active pack's bundled Codex skill and `ctb doctor` output rather than inventing extra CLI flags

Node requirement:
- Node `>=24.0.0`

Voice-input backend rule:
- `VOICE_TRANSCRIPTION_PROVIDER=parakeet` is the default: the shared local helper tries Parakeet, then Whisper, within one 30-minute queue/transcription/fallback budget
- `VOICE_LOCAL_TRANSCRIBE_BIN` selects the helper wrapper; `VOICE_PARAKEET_MODEL` and `VOICE_WHISPER_MODEL` select local models; `VOICE_WHISPER_LANGUAGE` defaults to `en` (empty enables automatic detection where supported)
- run `python3.11 scripts/setup-local-voice.py --dry-run` to review the portable setup, then use `--install-service` on macOS/Linux to install a shared worker for the current login; see the [fork maintenance guide](../../skills/telegram-codex-linker/references/fork-maintenance.md) for headless accounts and model prerequisites
- `VOICE_TRANSCRIPTION_PROVIDER=faster-whisper` uses the selected `VOICE_WHISPER_PYTHON_BIN` environment; it stays local
- set `VOICE_INPUT_ENABLED=1` in each intended instance's private `bridge.env` and restart after active work ends; voice notes and WhatsApp Opus audio documents show their transcript and submit it to the selected session
- `VOICE_TRANSCRIPTION_PROVIDER=auto` explicitly selects the older cloud/realtime path: OpenAI audio transcription if configured, then app-server realtime audio transcription when supported with local `ffmpeg`

## Config Keys

Supported config keys in `bridge.env`:
- `BRIDGE_PACK`
- `TELEGRAM_BOT_TOKEN`
- `CODEX_BIN`
- `TELEGRAM_API_BASE_URL`
- `TELEGRAM_POLL_TIMEOUT_SECONDS`
- `TELEGRAM_POLL_INTERVAL_MS`
- `FEISHU_APP_ID`
- `FEISHU_APP_SECRET`
- `FEISHU_API_BASE_URL`
- `PROJECT_SCAN_ROOTS`
- `VOICE_INPUT_ENABLED`
- `VOICE_TRANSCRIPTION_PROVIDER`
- `VOICE_LOCAL_TRANSCRIBE_BIN`
- `VOICE_PARAKEET_MODEL`
- `VOICE_WHISPER_PYTHON_BIN`
- `VOICE_WHISPER_MODEL`
- `VOICE_WHISPER_LANGUAGE`
- `VOICE_OPENAI_API_KEY`
- `VOICE_OPENAI_TRANSCRIBE_MODEL`
- `VOICE_FFMPEG_BIN`
- `PERF_MONITOR_ENABLED`
- `PERF_MONITOR_SAMPLE_INTERVAL_MS`
- `PERF_MONITOR_RETENTION_DAYS`
- `APP_SERVER_GUARD_ENABLED`
- `APP_SERVER_GUARD_SAMPLE_INTERVAL_MS`
- `APP_SERVER_GUARD_MCP_WORKER_THRESHOLD`
- `APP_SERVER_GUARD_CONSECUTIVE_WINDOWS`
- `APP_SERVER_GUARD_COOLDOWN_MS`

Current pack-specific env meaning:
- Telegram pack reads `TELEGRAM_*`
- Feishu pack reads `FEISHU_*`
- shared runtime options stay outside pack-specific namespaces

`PROJECT_SCAN_ROOTS` rules:
- path-delimited root list written into `bridge.env`
- on Linux and macOS, use `:`
- on Windows, use `;`
- when set, project discovery scans only those roots
- when empty or unset, runtime falls back to scanning the user's `HOME` as one bounded root
- runtime fallback does not rewrite config; persistence belongs to install or repair flow
- if both `bridge.env` and the caller environment provide the same bridge setting, `bridge.env` is the persisted source of truth for bridge admin flows

macOS note:
- `bridge.env` stays the source of truth for bridge config after install
- the LaunchAgent plist only carries passthrough shell values like `PATH` and proxy env so `ctb start` and `ctb restart` pick up edited `bridge.env` values

## Default Paths

Install root:
- `~/.local/share/codex-telegram-bridge`
- `%LOCALAPPDATA%\codex-telegram-bridge` on Windows

Installed command:
- `~/.local/share/codex-telegram-bridge/bin/ctb`
- `%LOCALAPPDATA%\codex-telegram-bridge\bin\ctb.cmd` on Windows

Service definition paths:
- `~/.config/systemd/user/codex-telegram-bridge.service` on Linux
- `~/Library/LaunchAgents/com.codex.telegram-bridge.plist` on macOS
- Task Scheduler task `CodexTelegramBridge` on Windows

State directory:
- `~/.local/state/codex-telegram-bridge`
- `%LOCALAPPDATA%\codex-telegram-bridge` on Windows

State contents:
- `bridge.db`
- `service-audit-latest.json`
- `state-store-open-failure.json`
- `runtime/`
- `runtime/telegram-offset.json`
- `cache/`

Structured activity debug path:
- `~/.local/state/codex-telegram-bridge/runtime/debug/<threadId>/<turnId>.jsonl`

State-store failure marker:
- `~/.local/state/codex-telegram-bridge/state-store-open-failure.json`
- written only when the bridge cannot safely open the SQLite state store
- removed automatically after a successful state-store open

Log directory:
- `~/.local/state/codex-telegram-bridge/logs`

Log files:
- `bridge.log`
- `bootstrap.log`
- `app-server.log`
- `service-audit.log`
- `perf/YYYY-MM-DD.jsonl`
- `launchd.stdout.log` on macOS when managed by LaunchAgent
- `launchd.stderr.log` on macOS when managed by LaunchAgent
- `telegram-session-flow/status-card.log`
- `telegram-session-flow/plan-card.log`
- `telegram-session-flow/error-card.log`

Config directory:
- `~/.config/codex-telegram-bridge`
- `%APPDATA%\codex-telegram-bridge` on Windows

Config file:
- `bridge.env`

Install manifest:
- `~/.local/share/codex-telegram-bridge/install-manifest.json`

## Service Ownership Model

Use:
- `systemd --user`
- service name `codex-telegram-bridge.service`
- or on macOS, `launchd`
- LaunchAgent label `com.codex.telegram-bridge`
- or on Windows, Task Scheduler
- task name `CodexTelegramBridge`

Selected v1 ownership model:
- `systemd --user` manages only `codex-telegram-bridge.service` on Linux
- `launchd` manages only `com.codex.telegram-bridge` on macOS
- Task Scheduler manages only `CodexTelegramBridge` on Windows
- the bridge process starts, monitors, restarts, and reconnects its own local `codex app-server` child process
- Windows support is intentionally user-session scoped: login keeps the bridge online; logout is not a supported always-on mode

Reason:
- one outer supervisor
- simpler restart semantics
- no cross-service coordination
- readiness and failure attribution stay in one place

## Local Management Commands

Supported subcommands:
- `ctb install [--pack <name>] [--pack-option key=value] [--telegram-token <token>] [--codex-bin <bin>] [--project-scan-roots <path1:path2:...>] [--voice-input <true|false>] [--voice-openai-api-key <key>] [--voice-openai-model <model>] [--voice-ffmpeg-bin <bin>] [--perf-monitor-enabled <true|false>] [--perf-monitor-sample-interval-ms <ms>] [--perf-monitor-retention-days <days>] [--app-server-guard-enabled <true|false>] [--app-server-guard-sample-interval-ms <ms>] [--app-server-guard-mcp-worker-threshold <n>] [--app-server-guard-consecutive-windows <n>] [--app-server-guard-cooldown-ms <ms>]`
- `ctb install-skill [--pack <name>]`
- `ctb perf report [--window <5m|1h|24h|7d>]`
- `ctb status`
- `ctb restart`
- `ctb stop`
- `ctb start`
- `ctb update`
- `ctb uninstall [--purge-state]`
- `ctb doctor`
- `ctb authorize pending [--latest | --select <index> | --user-id <id> | --show-expired]`
- `ctb authorize clear`
- `ctb service run`

Platform note:
- `ctb start`, `ctb stop`, and `ctb restart` use `systemd --user` on Linux
- `ctb start`, `ctb stop`, and `ctb restart` use `launchctl` and a per-user LaunchAgent on macOS
- `ctb start`, `ctb stop`, and `ctb restart` use PowerShell ScheduledTasks commands against the `CodexTelegramBridge` per-user task on Windows
- when neither `systemctl`, `launchctl`, nor `powershell.exe` is available, install still writes release files and validates readiness, but does not enable a long-lived service
- on those hosts, the operator must run `ctb service run` under another supervisor or in a persistent shell

## GitHub Install Shortcuts

Recommended public entry:

```bash
curl -fsSL https://raw.githubusercontent.com/pamekar/telegram-codex-bridge/master/scripts/install-skill-from-github.sh | bash
```

Windows PowerShell entry:

```powershell
$script = Join-Path $env:TEMP "install-skill-from-github.ps1"
Invoke-WebRequest -UseBasicParsing -Uri "https://raw.githubusercontent.com/pamekar/telegram-codex-bridge/master/scripts/install-skill-from-github.ps1" -OutFile $script
powershell -ExecutionPolicy Bypass -File $script
```

Then in Codex for the default Telegram pack:

```text
Use $telegram-codex-linker to set up my Telegram bridge.
```

For Feishu, install the Feishu setup skill instead:

```bash
curl -fsSL https://raw.githubusercontent.com/pamekar/telegram-codex-bridge/master/scripts/install-skill-from-github.sh | bash -s -- --pack feishu
```

Then in Codex:

```text
Use $feishu-codex-linker to set up my Feishu bridge.
```

Pack-aware variants:
- `install-skill-from-github.sh --pack feishu` installs the Feishu setup skill instead of the default Telegram one
- `install-from-github.sh --pack <name>` forwards the selected pack into `ctb install`
- repeated `--pack-option key=value` entries are forwarded into the active pack's install codec
- current Feishu install options are `app-id`, `app-secret`, and `api-base-url`

Reason:
- install the skill once
- let the skill take over bridge install, repair, token collection, authorization, and verification
- interrupt the user only for unavoidable external actions such as providing platform credentials or messaging the bot once

Telegram bridge install from GitHub:

```bash
curl -fsSL https://raw.githubusercontent.com/pamekar/telegram-codex-bridge/master/scripts/install-from-github.sh | bash -s -- --pack telegram --telegram-token "<BOT_TOKEN>" --project-scan-roots "$HOME/projects:$HOME/work"
```

Feishu bridge install from GitHub:

```bash
curl -fsSL https://raw.githubusercontent.com/pamekar/telegram-codex-bridge/master/scripts/install-from-github.sh | bash -s -- --pack feishu --pack-option app-id="<FEISHU_APP_ID>" --pack-option app-secret="<FEISHU_APP_SECRET>" --project-scan-roots "$HOME/projects:$HOME/work"
```

Windows bridge install from GitHub:

```powershell
$script = Join-Path $env:TEMP "install-from-github.ps1"
Invoke-WebRequest -UseBasicParsing -Uri "https://raw.githubusercontent.com/pamekar/telegram-codex-bridge/master/scripts/install-from-github.ps1" -OutFile $script
powershell -ExecutionPolicy Bypass -File $script -TelegramToken "<BOT_TOKEN>" -ProjectScanRoots "$HOME\projects;$HOME\work"
```

Bundled Codex skill install from GitHub:

```bash
curl -fsSL https://raw.githubusercontent.com/pamekar/telegram-codex-bridge/master/scripts/install-skill-from-github.sh | bash
```

Notes:
- the bridge install shortcut downloads a repository archive, runs `npm install`, runs `npm run build`, and then runs `node dist/cli.js install`
- the Windows PowerShell bridge install shortcut downloads a ZIP archive, expands it with `Expand-Archive`, runs `npm install`, runs `npm run build`, and then runs `node dist/cli.js install`
- Node `22` is intentionally not a supported operator baseline even if some local runs appear to work
- GitHub archive installs persist source metadata in the install manifest so later `ctb update` can redownload the same repo/ref instead of depending on a retained temp directory
- the skill install shortcut resolves the skill through `pack-manifest.json` and copies the active pack's bundle into `${CODEX_HOME:-~/.codex}/skills/`
- both scripts accept `--ref <name>` plus `--ref-type branch|tag`; default is `master`
- the bridge install shortcut also accepts `--pack <name>`, repeated `--pack-option key=value`, and `--project-scan-roots <path1:path2:...>` and forwards them into `ctb install`
- the Windows PowerShell bridge install shortcut accepts `-ProjectScanRoots "<path1;path2;...>"`
- after skill install, restart Codex so the new skill is discovered

Authorization intent:
- `ctb authorize pending` lists pending candidates for the active pack by default
- `ctb authorize pending --latest`, `--select <index>`, or `--user-id <id>` confirms one pending candidate
- `--show-expired` includes expired candidates in the listing, but expired rows still need fresh platform contact before confirmation
- `ctb authorize clear` clears the active binding and returns the bridge to `awaiting_authorization`

Operational note:
- `ctb service run` is the service entrypoint and is not the normal admin command surface

## Runtime Ownership Behavior

Bridge start:
- start the local app-server child
- run initialize handshake
- run a non-destructive readiness probe
- mark readiness

App-server child exit:
- log exit
- attempt one automatic child restart
- reconnect on success
- mark readiness degraded on failure

Bridge exit:
- let the active service manager restart the bridge
- recreate the app-server child on the next boot

## Diagnostics

Primary operator diagnostics:
- `ctb status`
- `ctb doctor`
- `ctb perf report --window 1h`
- `journalctl --user -u codex-telegram-bridge.service -n 200`
- `launchctl print gui/$(id -u)/com.codex.telegram-bridge`
- `powershell.exe -NoProfile -Command "Get-ScheduledTask -TaskName CodexTelegramBridge | Format-List *"`
- `sqlite3 ~/.local/state/codex-telegram-bridge/bridge.db`
- inspect the per-turn JSONL files under `~/.local/state/codex-telegram-bridge/runtime/debug/`
- inspect Telegram session-surface trace logs under `~/.local/state/codex-telegram-bridge/logs/telegram-session-flow/`
- inspect perf JSONL logs under `~/.local/state/codex-telegram-bridge/logs/perf/`

Performance-monitor note:
- perf monitoring is Linux-first and default-disabled
- `ctb perf report` summarizes recent bridge and app-server samples plus RPC/API timings from structured perf logs
- use perf logs and `ctb perf report` for lightweight trend tracking, then use `node --cpu-prof`, `--heap-prof`, or Linux `perf` for deeper hotspot analysis

`/where` operator note:
- `Bridge 会话 ID` maps to `session.session_id` in SQLite
- `Codex 线程 ID` maps to `session.thread_id` and the per-turn debug directory name
- `最近 Turn ID` maps to `session.last_turn_id` and the `<turnId>.jsonl` debug file name
- before the first real task, `/where` may show that the Codex thread has not been created yet

`ctb status` reports:
- install and state roots
- config and service presence
- detected service manager and active state
- latest systemd stop audit fields when a recent audit snapshot exists
- on Windows: task existence, task state, last run result, and resolved `codex` / `ffmpeg` paths

Systemd audit note:
- on Linux, the generated user service writes a stop-post audit snapshot after each stop attempt
- the latest snapshot is stored at `~/.local/state/codex-telegram-bridge/service-audit-latest.json`
- the append-only audit journal is stored at `~/.local/state/codex-telegram-bridge/logs/service-audit.log`
- `ctb status` and `ctb doctor` surface the latest audit summary so operators can distinguish clean stops, stop requests from `systemctl`, signal-driven exits, and likely OOM kills
- audit requester and journal-based OOM attribution are scoped to the current systemd invocation id; when invocation id is unavailable, these fields stay `unknown` to avoid stale-log misattribution
- non-zero `systemctl` or `journalctl` exits are captured in `service_audit_collection_errors` so audit collection failures are visible in diagnostics
- installed version and timestamp
- whether the SQLite state store opened successfully
- active session summary
- pending runtime notice count
- readiness snapshot
- Node version and whether it satisfies the declared engine floor
- Codex version and whether it satisfies the bridge's minimum supported floor
- service-manager health summary
- path writability summary for install/config/state roots
- voice-input enablement plus backend availability summary
- capability-check summary for the required V2 app-server surface

`ctb doctor` behavior:
- reruns the readiness probe
- persists the latest readiness snapshot
- resyncs the active pack control surface when the current pack health says that surface is safe to sync
- uses the same centralized readiness/preflight matrix as install and service startup
- hard-fails for unsupported Node or Codex capability floors instead of entering a degraded run loop
- includes doctor-only archive drift diagnostics based on local sessions versus remote `thread/list` membership
- local `ctb` output remains plain text for terminal and script compatibility; bold field labels are a Telegram-only presentation rule

Readiness / preflight behavior:
- the bridge reads the Node requirement from `package.json` and treats an unsupported runtime as `bridge_unhealthy`
- the bridge requires `codex-cli >= 0.114.0` and checks the current schema surface against the V2 request/notification floor
- the required notification floor includes `thread/started` and `thread/name/updated`; if those subagent naming notifications are missing, startup fails instead of silently degrading to fake agent labels
- current capability-check results are cached under `~/.local/state/codex-telegram-bridge/cache/`
- missing `systemctl` or `launchctl` is reported as a warning, not a hard blocker, because `ctb service run` may still be supervised externally
- non-writable state or config roots are treated as hard failures
- if voice input is enabled but none of the configured local, OpenAI, or realtime transcription backends is usable, readiness is treated as `bridge_unhealthy`

Structured activity visibility:
- the Telegram chat keeps one bridge-owned runtime hub per visible hub
- each live hub owns five stable slots, fills them left to right, and keeps ended sessions in their original slot
- a newly created idle session does not appear in the live hub until its first running turn assigns it a slot
- the hub shows at most one `当前查看中的会话`, then renders hub-local `其他运行中的会话` and `最近结束的会话`
- completed hubs remain visible in chat and render `Hub：x/y · 已完成`
- the bridge exposes current plan state through an inline expand/collapse button on the viewed runtime surface
- the bridge keeps per-command detail out of the main chat flow and still creates separate error cards when needed
- the bridge updates cards only when visible state changes or when a complete progress unit is available
- richer runtime rows such as model, directory, token usage, and plan mode move to Telegram `/status`
- the visible running-state label is reduced from app-server runtime state, while progress text remains commentary-aware user-facing phase text
- the slot selector uses one fixed row of `1..5` plus `·`; the collapsed Chinese plan label is `计划清单` and `Plan`/`Agent` share one row when both are present
- the runtime hub renders bold labels plus Markdown-aware progress text through Telegram HTML
- raw agent-message deltas and reasoning deltas stay out of the default Telegram flow
- completed `agentMessage` items with `phase = commentary` are the authoritative commentary source for user-visible progress
- expanded subagent rows use protocol thread identity for display names, preferring agent nickname over thread title and falling back only when the runtime provides neither
- expanded subagent rows keep commentary as the visible progress text until a new subagent turn starts, instead of replacing it with later command noise
- if Telegram refuses an edit or rate-limits it, the bridge retries the same card later instead of sending replacement-message spam
- `/inspect` shows a compact Chinese activity snapshot for the active session, hides empty sections, and does not expose local debug file paths
- when live inspect state is unavailable for a completed session, `/inspect` can recover best-effort detail from Codex thread history
- raw native notifications stay on disk in the runtime debug journal instead of being streamed to Telegram
- dedicated Telegram session-surface trace logs record per-card state transitions and render lifecycle events in JSONL files for `status` and `error`

State-store safety rule:
- the bridge now fails closed if the SQLite state store cannot be opened safely
- it must not rotate the database away or create a fresh empty state database for transient or uncertain startup errors
- operator diagnostics should come from the bootstrap log plus `state-store-open-failure.json`

## Update Behavior

`ctb update` currently:
1. reads `install-manifest.json`
2. if the install came from a GitHub archive, redownloads the same repo/ref from the saved archive metadata
3. otherwise uses the retained `sourceRoot` checkout and fails if that checkout is missing
4. runs `npm install`
5. runs `npm run build`
6. reruns `dist/cli.js install` with the saved bridge config

Operational effect:
- state, database, and logs remain in place
- the reinstall path rewrites the local release files and the active service definition
- the reinstall path reruns readiness checks and active-pack control-surface sync
- Windows GitHub archive updates prefer `curl` for download when available and fall back to PowerShell download only when `curl` is unavailable
- when `systemd --user` or `launchd` is managing the bridge, the reinstall path reloads or restarts that managed service automatically
- when no supported local service manager exists, the operator must restart the external supervisor or rerun `ctb service run`
- the CLI prints `update complete`, not a full status summary

## Uninstall Behavior

`ctb uninstall` currently:
1. stop and disable the service
2. remove installed bridge files
3. remove the config directory
4. keep the state directory by default
5. support `--purge-state` for full removal

## Operational Failure Notes

`pack_unhealthy`:
- installer should fail fast
- readiness becomes `pack_unhealthy`
- the service must not enter the normal run loop

`codex_not_authenticated`:
- installer or doctor output should guide the local admin to complete Codex login or initialization on the host machine

`state_store_open_failed`:
- the bridge should stop before entering the normal run loop
- `ctb status` and `ctb doctor` should still surface the failure marker fields
- operator should inspect the bootstrap log, read `state-store-open-failure.json`, and preserve the existing `bridge.db` for offline inspection

## Shared checkout updates (Linux)

An installation explicitly configured with `sharedCheckout: true` and a retained
`sourceRoot` in its install manifest uses `scripts/update-shared-install.py` for
`ctb update`. Its `origin` must point at the maintained fork. The updater pulls
`origin/master` with fast-forward only, rejects dirty or unpublished source,
installs locked dependencies, checks/tests/builds the published revision, and
switches a shared `current` symlink to an immutable release. Source, runtime,
helpers and dependencies all follow that same release. Private instance configs,
SQLite databases, models and custom service definitions remain in place.

All active systemd bridge services using that installation are discovered. A
separate user service restarts each instance only when its sessions are idle,
allowing the requesting bot to deliver its answer first. A configured shared
voice worker is refreshed between recordings. `source_revision` in `ctb status`
and `restart-status.json` distinguish the installed revision from pending process
restarts. The shared updater is opt-in; ordinary archive installs continue to use
their recorded repository/ref and standard installation flow.

Local voice retains an emergency direct faster-whisper fallback when the shared
worker is unreachable. The shared worker exits at its processing deadline if a
native inference call stalls, allowing its supervisor to restart it. Transcription
logs report the actual backend, duration and fallback reason without transcripts.
The model picker queries the current Codex model catalog on each request; the
bridge does not exclude model families using hardcoded version filters.
