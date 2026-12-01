#!/usr/bin/env python3
"""Update one shared Linux installation from its retained, maintained GitHub fork.

Private configuration, databases, models, and custom service definitions are
preserved. Every selected instance switches to the same immutable release.
"""
import argparse
import fcntl
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import time


def run(args, cwd=None, capture=False):
    return subprocess.run([str(value) for value in args], cwd=cwd, check=True,
                          text=True, stdout=subprocess.PIPE if capture else None).stdout


def atomic_link(target, link):
    temporary = link.with_name(link.name + '.next')
    temporary.unlink(missing_ok=True)
    temporary.symlink_to(target, target_is_directory=target.is_dir())
    if link.exists() and not link.is_symlink() and link.is_dir():
        # First migration from a conventional install; retain the previous tree.
        previous = link.with_name(link.name + '.before-shared-update')
        if previous.exists():
            raise RuntimeError('Previous migration backup already exists: ' + str(previous))
        link.rename(previous)
    temporary.replace(link)


def is_idle(database):
    if not database.exists():
        return True
    try:
        with sqlite3.connect(database.as_uri() + '?mode=ro', uri=True, timeout=2) as connection:
            return connection.execute("SELECT count(*) FROM session WHERE status = 'running'").fetchone()[0] == 0
    except sqlite3.Error:
        return False


def restart_when_idle(root, revision, instances, expected_pids):
    pending = set(instances)
    results = {}
    deadline = time.monotonic() + 24 * 60 * 60
    # Let an updating bot deliver its current answer before its idle state appears.
    time.sleep(10)
    manifest = json.loads((root / 'install-manifest.json').read_text())
    voice_service = manifest.get('sharedVoiceService')
    voice_command = manifest.get('voiceHealthCommand')
    if voice_service and voice_command:
        # A shared voice worker also loads source once; refresh it without cutting off inference.
        while time.monotonic() < deadline:
            health = json.loads(run(voice_command, capture=True))
            backends = [health.get('default', {}), health.get('fallback', {})]
            if not any(backend.get('active') for backend in backends):
                run(['systemctl', '--user', 'restart', voice_service])
                for _ in range(60):
                    try:
                        health = json.loads(run(voice_command, capture=True))
                        if health.get('default', {}).get('ready') or health.get('fallback', {}).get('ready'):
                            break
                    except (subprocess.CalledProcessError, ValueError):
                        pass
                    time.sleep(1)
                break
            time.sleep(5)
    while pending and time.monotonic() < deadline:
        manifest = json.loads((root / 'install-manifest.json').read_text())
        if manifest.get('sourceRevision') != revision:
            return  # A newer deployment owns subsequent restarts.
        for unit in list(pending):
            instance = unit.removesuffix('.service').removeprefix('codex-telegram-bridge').lstrip('-')
            state = Path.home() / '.local/state' / ('codex-telegram-bridge' + ('-' + instance if instance else ''))
            if not is_idle(state / 'bridge.db'):
                continue
            try:
                current = run(['systemctl', '--user', 'show', unit, '-p', 'MainPID', '--value'], capture=True).strip()
                if current == expected_pids[unit]:
                    run(['systemctl', '--user', 'restart', unit])
                for _ in range(30):
                    pid = run(['systemctl', '--user', 'show', unit, '-p', 'MainPID', '--value'], capture=True).strip()
                    active = run(['systemctl', '--user', 'is-active', unit], capture=True).strip()
                    if active == 'active' and pid != '0' and pid != expected_pids[unit]:
                        results[unit] = {'revision': revision, 'pid': int(pid), 'state': active}
                        pending.remove(unit)
                        break
                    time.sleep(1)
            except subprocess.CalledProcessError:
                pass
        (root / 'restart-status.json').write_text(json.dumps({'revision': revision, 'restarted': results, 'pending': sorted(pending)}, indent=2) + '\n')
        if pending:
            time.sleep(5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--install-root', type=Path, default=Path.home() / '.local/share/codex-telegram-bridge')
    parser.add_argument('--checkout', type=Path)
    parser.add_argument('--restart-worker', action='store_true', help=argparse.SUPPRESS)
    parser.add_argument('--verified', action='store_true', help='Skip tests already run on this exact clean commit')
    parser.add_argument('--stage-only', action='store_true', help='Stage a verified release; an operator will arrange idle restarts')
    args = parser.parse_args()
    root = args.install_root.expanduser().resolve()
    manifest = json.loads((root / 'install-manifest.json').read_text())
    if args.restart_worker:
        restart_when_idle(root, manifest['sourceRevision'], manifest['sharedServices'], manifest['previousPids'])
        return
    if sys.platform != 'linux':
        parser.error('Shared service updates currently require Linux/systemd; use the standard installer on other platforms')
    checkout = (args.checkout or Path(manifest['sourceRoot'])).expanduser().resolve()
    with (root / 'update.lock').open('w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if run(['git', 'status', '--porcelain'], cwd=checkout, capture=True).strip():
            raise RuntimeError('Commit or stash local changes before updating; GitHub is the source of truth')
        owner = manifest.get('installSource', {}).get('repoOwner', 'pamekar')
        expected = 'https://github.com/' + owner + '/telegram-codex-bridge.git'
        actual = run(['git', 'remote', 'get-url', 'origin'], cwd=checkout, capture=True).strip()
        if actual != expected:
            raise RuntimeError('origin must reference the maintained fork: ' + expected)
        run(['git', 'pull', '--ff-only', 'origin', 'master'], cwd=checkout)
        revision = run(['git', 'rev-parse', 'HEAD'], cwd=checkout, capture=True).strip()
        published = run(['git', 'rev-parse', 'origin/master'], cwd=checkout, capture=True).strip()
        if revision != published:
            raise RuntimeError('Local HEAD must equal published origin/master; publish local commits before deploying')
        if manifest.get('sourceRevision') == revision and (root / 'current').is_symlink():
            print('Already installed from published revision ' + revision)
            return
        run(['npm', 'ci'], cwd=checkout)
        run(['npm', 'run', 'check'], cwd=checkout)
        if not args.verified:
            run(['npm', 'test'], cwd=checkout)
        run(['npm', 'run', 'build'], cwd=checkout)
        release = root / 'releases' / revision
        if not release.exists():
            stage = root / 'releases' / (revision + '.building')
            if stage.exists():
                shutil.rmtree(stage)
            stage.mkdir(parents=True)
            for name in ['dist', 'src', 'scripts', 'skills', 'docs']:
                shutil.copytree(checkout / name, stage / name, ignore=shutil.ignore_patterns('__pycache__'))
            for name in ['package.json', 'package-lock.json']:
                shutil.copy2(checkout / name, stage / name)
            run(['npm', 'ci', '--omit=dev'], cwd=stage)
            stage.rename(release)
        units = run(['systemctl', '--user', 'list-units', '--type=service', '--all', '--plain', '--no-legend', 'codex-telegram-bridge*.service'], capture=True)
        services = []
        pids = {}
        for line in units.splitlines():
            unit = line.split()[0]
            command = run(['systemctl', '--user', 'show', unit, '-p', 'ExecStart', '--value'], capture=True)
            if str(root / 'dist/cli.js') not in command:
                continue
            state = run(['systemctl', '--user', 'show', unit, '-p', 'ActiveState', '--value'], capture=True).strip()
            if state not in ('active', 'activating'):
                continue
            services.append(unit)
            pids[unit] = run(['systemctl', '--user', 'show', unit, '-p', 'MainPID', '--value'], capture=True).strip()
        # One atomic release pointer changes every code/source/helper path together.
        atomic_link(release, root / 'current')
        for name in ['dist', 'src', 'scripts', 'skills', 'docs', 'node_modules', 'package.json', 'package-lock.json']:
            atomic_link(root / 'current' / name, root / name)
        atomic_link(root / 'scripts/local-transcribe.py', root / 'local-transcribe.py')
        manifest.update(sourceRoot=str(checkout), sharedCheckout=True, sourceRevision=revision,
                        installedAt=time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
                        sharedServices=services, previousPids=pids)
        manifest['installSource'] = {'kind': 'github-archive', 'repoOwner': owner, 'repoName': 'telegram-codex-bridge', 'ref': 'master', 'refType': 'branch'}
        (root / 'install-manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
        (root / 'restart-status.json').write_text(json.dumps({'revision': revision, 'restarted': {}, 'pending': services}, indent=2) + '\n')
        # A separate user service survives restarting the bot that requested this update.
        if not args.stage_only:
            run(['systemd-run', '--user', '--collect', '--unit=ctb-update-' + revision[:12],
                 sys.executable, str(release / 'scripts/update-shared-install.py'), '--install-root', str(root), '--restart-worker'])
        print('Installed revision ' + revision + '; all active shared instances will restart as their tasks become idle.')


if __name__ == '__main__':
    main()
