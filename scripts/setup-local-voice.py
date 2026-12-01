#!/usr/bin/env python3
"""Install the fork's independent, shared local transcription worker on macOS/Linux."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import shlex
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request

MODEL = "sherpa-onnx-nemo-parakeet-unified-en-0.6b-int8-non-streaming"
MODEL_URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/" + MODEL + ".tar.bz2"
MODEL_SHA256 = "99f63605b3a85a54c250c0869670a687b7d6598a47bf2421515e1f839a76e150"


def run(arguments):
    subprocess.run([str(value) for value in arguments], check=True)


def download_parakeet(target):
    if all((target / name).is_file() for name in ("encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt")):
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="parakeet-", dir=target.parent) as temporary:
        root = Path(temporary)
        archive = root / "model.tar.bz2"
        digest = hashlib.sha256()
        with urllib.request.urlopen(MODEL_URL, timeout=60) as response, archive.open("wb") as output:
            while True:
                chunk = response.read(1024 * 1024)
                if not chunk:
                    break
                output.write(chunk)
                digest.update(chunk)
        if digest.hexdigest() != MODEL_SHA256:
            raise RuntimeError("Parakeet model archive checksum does not match the pinned release")
        with tarfile.open(archive) as package:
            # Accept only regular files/directories confined to the temporary directory.
            for member in package.getmembers():
                resolved = (root / member.name).resolve()
                if not resolved.is_relative_to(root.resolve()) or not (member.isfile() or member.isdir()):
                    raise RuntimeError("Unsafe entry in the model archive")
            package.extractall(root, filter="data")
        extracted = root / MODEL
        if target.exists():
            raise RuntimeError("Incomplete model directory exists; preserve or rename it before retrying: " + str(target))
        extracted.rename(target)


def worker_alive(path):
    try:
        with socket.socket(socket.AF_UNIX) as connection:
            connection.settimeout(1)
            connection.connect(str(path))
        return True
    except (OSError, TimeoutError):
        return False


def install_service(command, state):
    """Install a current-user service; machine-wide LaunchDaemons remain an operator choice."""
    if sys.platform == "darwin":
        label = "com.codex.telegram-transcription"
        path = Path.home() / "Library/LaunchAgents" / (label + ".plist")
        path.parent.mkdir(parents=True, exist_ok=True)
        data = {"Label": label, "ProgramArguments": [str(value) for value in command],
                "RunAtLoad": True, "KeepAlive": True, "ThrottleInterval": 10, "Umask": 0o077,
                "StandardOutPath": str(state / "worker.log"), "StandardErrorPath": str(state / "worker.log")}
        path.write_bytes(plistlib.dumps(data))
        path.chmod(0o600)
        domain = "gui/" + str(os.getuid())
        loaded = subprocess.run(["launchctl", "print", domain + "/" + label], capture_output=True)
        if loaded.returncode:
            run(["launchctl", "bootstrap", domain, path])
        # Do not interrupt a running transcription during an idempotent setup.
        run(["launchctl", "kickstart", domain + "/" + label])
    else:
        path = Path.home() / ".config/systemd/user/codex-telegram-transcription.service"
        path.parent.mkdir(parents=True, exist_ok=True)
        arguments = " ".join(json.dumps(str(value).replace("%", "%%")) for value in command)
        path.write_text("[Unit]\nDescription=Shared Codex bridge transcription\n\n[Service]\n"
                        "ExecStart=" + arguments + "\nRestart=on-failure\nUMask=0077\n\n[Install]\nWantedBy=default.target\n")
        run(["systemctl", "--user", "daemon-reload"])
        run(["systemctl", "--user", "enable", "--now", path.name])
    return str(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runtime-dir", type=Path, default=Path.home() / ".local/share/codex-telegram-bridge")
    parser.add_argument("--python", default=sys.executable, help="Interpreter used to create a fresh venv; Python 3.11/3.12 are recommended")
    parser.add_argument("--venv-dir", type=Path)
    parser.add_argument("--parakeet-model-dir", type=Path)
    parser.add_argument("--whisper-model-dir", type=Path)
    parser.add_argument("--socket-dir", type=Path, default=Path.home() / ".local/state/codex-telegram-bridge/transcription")
    parser.add_argument("--skip-install", action="store_true", help="Use an existing environment without changing its packages")
    parser.add_argument("--skip-download", action="store_true", help="Require existing model files; make no model-download requests")
    parser.add_argument("--start-worker", action="store_true", help="Start a worker for this login session")
    parser.add_argument("--install-service", action="store_true", help="Keep the worker running through launchd or systemd --user")
    parser.add_argument("--dry-run", action="store_true", help="Show the plan without writing files, installing packages, or starting services")
    args = parser.parse_args()
    if sys.platform not in ("darwin", "linux"):
        parser.error("This shared Unix-socket worker setup supports macOS and Linux")
    runtime = args.runtime_dir.expanduser().resolve()
    environment = (args.venv_dir or runtime / "voice-transcription-venv").expanduser().resolve()
    python = environment / "bin/python"
    parakeet = (args.parakeet_model_dir or runtime / "models" / MODEL).expanduser().resolve()
    whisper = (args.whisper_model_dir or runtime / "models/small").expanduser().resolve()
    state = args.socket_dir.expanduser().resolve()
    source = Path(__file__).resolve().parent
    helper = source / "local-transcribe.py"
    if not helper.exists():
        helper = source.parent / "local-transcribe.py"
    command = [python, runtime / "local-transcribe.py", "--worker", "--socket-dir", state,
               "--model-dir", parakeet, "--whisper-model-dir", whisper]
    if args.dry_run:
        print(json.dumps({"runtime": str(runtime), "venv": str(environment), "parakeet_release": MODEL_URL,
                          "parakeet_sha256": MODEL_SHA256, "worker": [str(value) for value in command],
                          "install_packages": not args.skip_install, "download_models": not args.skip_download,
                          "start_worker": args.start_worker, "install_service": args.install_service}, indent=2))
        return
    runtime.mkdir(parents=True, exist_ok=True)
    if not args.skip_install:
        if not python.exists():
            run([args.python, "-m", "venv", environment])
        run([python, "-m", "pip", "install", "-r", source / "requirements-voice.txt"])
    if not python.exists():
        raise RuntimeError("Voice environment is missing; select an installed interpreter or run without --skip-install")
    if not args.skip_download:
        download_parakeet(parakeet)
        run([python, "-c", "from faster_whisper.utils import download_model; import sys; download_model('small', output_dir=sys.argv[1])", whisper])
    for path in [parakeet / name for name in ("encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt")] + [whisper / "model.bin", whisper / "config.json"]:
        if not path.is_file():
            raise RuntimeError("Required model file is missing: " + str(path))
    target = runtime / "local-transcribe.py"
    if helper.resolve() != target.resolve():
        shutil.copy2(helper, target)
    wrapper = runtime / "bin/local-transcribe"
    wrapper.parent.mkdir(parents=True, exist_ok=True)
    wrapper.write_text("#!/usr/bin/env bash\nset -euo pipefail\nexec " + shlex.join([str(python), str(target), "--socket-dir", str(state)]) + ' "$@"\n')
    wrapper.chmod(0o700)
    state.mkdir(parents=True, exist_ok=True, mode=0o700)
    service = install_service(command, state) if args.install_service else None
    if args.start_worker and not args.install_service and not worker_alive(state / "transcriber.sock"):
        with (state / "worker.log").open("ab") as log:
            subprocess.Popen([str(value) for value in command], stdin=subprocess.DEVNULL, stdout=log,
                             stderr=log, start_new_session=True)
    if args.start_worker or args.install_service:
        deadline = time.monotonic() + 120
        while not worker_alive(state / "transcriber.sock"):
            if time.monotonic() >= deadline:
                raise RuntimeError("Worker startup timed out; check " + str(state / "worker.log"))
            time.sleep(1)
        run([wrapper, "--backend", "auto", "--check", "--json"])
    print("Add these values to each intended instance's private bridge.env:")
    for key, value in {"VOICE_INPUT_ENABLED": "1", "VOICE_TRANSCRIPTION_PROVIDER": "parakeet",
                       "VOICE_LOCAL_TRANSCRIBE_BIN": str(wrapper), "VOICE_PARAKEET_MODEL": str(parakeet),
                       "VOICE_WHISPER_MODEL": str(whisper), "VOICE_WHISPER_LANGUAGE": "en"}.items():
        print(key + "=" + shlex.quote(value))
    if service:
        print("Worker service: " + service)
    elif not args.start_worker:
        print("Start worker: " + shlex.join([str(value) for value in command]))


if __name__ == "__main__":
    main()
