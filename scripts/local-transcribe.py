#!/usr/bin/env python3
"""Offline Parakeet Unified English INT8 transcription with faster-whisper Small fallback."""
import argparse
import json
import math
import os
from pathlib import Path
import socket
import socketserver
import select
import sys
import threading
import time
from types import SimpleNamespace

PARAKEET_MODEL = "sherpa-onnx-nemo-parakeet-unified-en-0.6b-int8-non-streaming"
PROCESSING_TIMEOUT_SECONDS = 30 * 60


def request_deadline(request):
    """Keep the client's remaining budget, capped at thirty minutes in the worker."""
    maximum = time.time() + PROCESSING_TIMEOUT_SECONDS
    return min(request.get("deadline", maximum), maximum)


def load_backend(args):
    model_root = Path(__file__).resolve().parent / "models"
    threads = min(4, os.cpu_count() or 2)
    if args.backend == "parakeet":
        import sherpa_onnx
        model = Path(args.model_dir or os.environ.get("VOICE_PARAKEET_MODEL") or model_root / PARAKEET_MODEL)
        files = {name: model / name for name in (
            "encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt")}
        for path in files.values():
            if not path.is_file():
                raise FileNotFoundError(f"Parakeet model file missing: {path}")
        recognizer = sherpa_onnx.OfflineRecognizer.from_transducer(
            encoder=str(files["encoder.int8.onnx"]), decoder=str(files["decoder.int8.onnx"]),
            joiner=str(files["joiner.int8.onnx"]), tokens=str(files["tokens.txt"]),
            num_threads=threads, sample_rate=16000, feature_dim=80,
            model_type="nemo_transducer", provider="cpu", decoding_method="greedy_search")
    else:
        from faster_whisper import WhisperModel
        model = args.model_dir or args.whisper_model_dir or os.environ.get("VOICE_WHISPER_MODEL") or str(model_root / "small")
        recognizer = WhisperModel(model, device="cpu", compute_type="int8",
                                 cpu_threads=threads, local_files_only=True)
    return recognizer, str(Path(model).resolve())


CHUNK_SECONDS = 20


def audio_chunks(samples, sample_rate=16000):
    """Bound encoder input and prefer a quiet boundary near each chunk end."""
    import numpy as np
    start = 0
    while start < len(samples):
        end = min(start + CHUNK_SECONDS * sample_rate, len(samples))
        if end < len(samples):
            frame = sample_rate // 50
            search = end - 3 * sample_rate
            count = (end - search) // frame
            energy = np.mean(np.square(samples[search:search + count * frame].reshape(count, frame)), axis=1)
            quietest = int(np.argmin(energy))
            if energy[quietest] < 0.0001:
                end = search + quietest * frame + frame // 2
        yield start, end, samples[start:end]
        start = end


def transcribe(args, recognizer, check_cancelled=lambda: None, progress=lambda *args: None):
    if args.backend == "parakeet":
        from faster_whisper.audio import decode_audio
        samples = decode_audio(args.audio, sampling_rate=16000)
        texts = []
        progress(0, len(samples) / 16000)
        for start, end, chunk in audio_chunks(samples):
            check_cancelled()
            # Digital silence carries no speech; avoid expensive encoder work.
            if not chunk.any():
                progress(end / 16000, len(samples) / 16000)
                continue
            stream = recognizer.create_stream()
            stream.accept_waveform(16000, chunk)
            recognizer.decode_stream(stream)
            texts.append(stream.result.text.strip())
            progress(end / 16000, len(samples) / 16000)
        check_cancelled()
        text = " ".join(part for part in texts if part)
    else:
        segments, info = recognizer.transcribe(args.audio, language=args.language or None,
                                           beam_size=5, vad_filter=True, condition_on_previous_text=False)
        texts = []
        for segment in segments:
            check_cancelled()
            texts.append(segment.text.strip())
            progress(segment.end, info.duration)
        text = " ".join(texts).strip()
    if not text:
        raise RuntimeError("No speech detected in the recording")
    letters = [character for character in text if character.isalpha()]
    if args.language == "en" and letters:
        import unicodedata
        if sum("LATIN" not in unicodedata.name(character, "") for character in letters) / len(letters) > 0.2:
            raise RuntimeError("English transcription returned garbled text")
    return {"text": text, "backend": args.backend}


def socket_path(args):
    root = args.socket_dir or os.environ.get("VOICE_TRANSCRIBE_SOCKET_DIR")
    if not root:
        root = Path.home() / ".local/state/codex-telegram-bridge/transcription"
    return Path(root) / "transcriber.sock"


def run_worker(args, backend):
    request = {"audio": str(Path(args.audio).resolve()) if args.audio else None,
               "check": args.check, "language": args.language, "backend": backend,
               "model_dir": args.model_dir, "whisper_model_dir": args.whisper_model_dir,
               "deadline": time.time() + args.timeout_seconds}
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
        connection.settimeout(args.timeout_seconds + 5)
        connection.connect(str(socket_path(args)))
        connection.sendall((json.dumps(request) + "\n").encode())
        with connection.makefile("rb") as reader:
            response = json.loads(reader.readline(1024 * 1024))
    if "error" in response:
        raise RuntimeError(response["error"])
    return response


def serve_worker(args):
    if args.backend != "auto":
        raise ValueError("--worker loads both backends; use --backend auto")
    path = socket_path(args)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    # Refuse to replace a live worker's socket; recover a stale socket after a crash.
    if path.exists():
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as probe:
            probe.settimeout(1)
            try:
                probe.connect(str(path))
            except (ConnectionRefusedError, FileNotFoundError):
                path.unlink(missing_ok=True)
            else:
                raise RuntimeError(f"A transcription worker already owns {path}")
    recognizers = {}
    health = {}
    for backend in ("parakeet", "faster-whisper"):
        started = time.monotonic()
        model_args = SimpleNamespace(backend=backend,
                                     model_dir=args.model_dir if backend == "parakeet" else args.whisper_model_dir,
                                     whisper_model_dir=args.whisper_model_dir)
        try:
            recognizers[backend], model = load_backend(model_args)
            health[backend] = {"ready": True, "backend": backend, "model": model,
                               "pid": os.getpid(), "requests": 0, "model_loads": 1,
                               "processing_timeout_seconds": PROCESSING_TIMEOUT_SECONDS,
                               "load_seconds": round(time.monotonic() - started, 3)}
            print(f"{backend} loaded once; pid={os.getpid()}", file=sys.stderr, flush=True)
        except Exception as error:
            health[backend] = {"ready": False, "backend": backend, "error": str(error),
                               "pid": os.getpid(), "requests": 0, "model_loads": 0}
            print(f"{backend} unavailable: {error}", file=sys.stderr, flush=True)
    if not recognizers:
        raise RuntimeError("Neither local transcription model could be loaded")

    inference_lock = threading.Lock()

    def transcribe_request(request, backend, connection):
        if backend not in recognizers:
            raise RuntimeError(health[backend]["error"])
        requested_model = request.get("whisper_model_dir") if backend == "faster-whisper" and request["backend"] == "auto" else request.get("model_dir")
        if requested_model and str(Path(requested_model).resolve()) != health[backend]["model"]:
            raise ValueError(f"Worker has model {health[backend]['model']}, not {requested_model}")
        deadline = request_deadline(request)

        def check_cancelled():
            if time.time() >= deadline:
                raise TimeoutError("Local transcription exceeded its processing deadline")
            if select.select([connection], [], [], 0)[0] and not connection.recv(1, socket.MSG_PEEK):
                raise ConnectionAbortedError("Transcription client disconnected")

        started = time.monotonic()

        def progress(completed, total):
            health[backend]["active"] = {"processed_seconds": round(completed, 2),
                                         "total_seconds": round(total, 2),
                                         "elapsed_seconds": round(time.monotonic() - started, 2),
                                         "audio": request["audio"]}
            print(json.dumps({"event": "transcription_progress", "backend": backend,
                              "processed_seconds": round(completed, 2), "total_seconds": round(total, 2),
                              "elapsed_seconds": round(time.monotonic() - started, 2)}), file=sys.stderr, flush=True)

        check_cancelled()
        if not inference_lock.acquire(timeout=max(0, deadline - time.time())):
            raise TimeoutError("Local transcription timed out waiting for the worker")
        try:
            check_cancelled()
            health[backend]["requests"] += 1
            watchdog = threading.Timer(max(1, deadline - time.time()) + 1, lambda: os._exit(1))
            watchdog.daemon = True
            watchdog.start()
            try:
                result = transcribe(SimpleNamespace(audio=request["audio"], backend=backend,
                                               language=request.get("language", "en")), recognizers[backend],
                                    check_cancelled, progress)
            finally:
                watchdog.cancel()
        finally:
            health[backend]["active"] = None
            inference_lock.release()
        result.update(pid=os.getpid(), model_loads=1)
        return result

    class Handler(socketserver.StreamRequestHandler):
        def handle(self):
            self.connection.settimeout(PROCESSING_TIMEOUT_SECONDS + 5)
            try:
                raw = self.rfile.readline(64 * 1024)
                if not raw:
                    return
                request = json.loads(raw)
                backend = request.get("backend", "auto")
                if backend not in ("auto", "parakeet", "faster-whisper"):
                    raise ValueError("Unknown transcription backend")
                if request.get("check"):
                    result = {"default": health["parakeet"], "fallback": health["faster-whisper"]} if backend == "auto" else health[backend]
                else:
                    audio = request.get("audio")
                    if not isinstance(audio, str) or not Path(audio).is_file():
                        raise ValueError("an existing audio file is required")
                    if backend == "auto":
                        try:
                            result = transcribe_request(request, "parakeet", self.connection)
                        except (TimeoutError, ConnectionAbortedError):
                            raise
                        except Exception as error:
                            result = transcribe_request(request, "faster-whisper", self.connection)
                            result["fallback_reason"] = str(error)
                    else:
                        result = transcribe_request(request, backend, self.connection)
            except Exception as error:
                result = {"error": str(error)}
            try:
                self.wfile.write((json.dumps(result) + "\n").encode())
            except (BrokenPipeError, ConnectionResetError):
                pass

    old_umask = os.umask(0o077)
    try:
        class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
            daemon_threads = True

        with Server(str(path), Handler) as server:
            os.chmod(path, 0o600)
            print(f"Shared transcription worker ready; pid={os.getpid()}; socket={path}",
                  file=sys.stderr, flush=True)
            server.serve_forever()
    finally:
        os.umask(old_umask)
        path.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("audio", nargs="?")
    parser.add_argument("--backend", choices=("auto", "parakeet", "faster-whisper"), default="auto")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--model-dir")
    parser.add_argument("--whisper-model-dir")
    parser.add_argument("--language", default="en")
    parser.add_argument("--worker", action="store_true", help="keep both models loaded and serve one private Unix socket")
    parser.add_argument("--socket-dir", help="directory containing the shared persistent worker sockets")
    parser.add_argument("--timeout-seconds", type=float, default=PROCESSING_TIMEOUT_SECONDS,
                        help="total processing budget, including queue time (default: 1800 seconds)")
    args = parser.parse_args()
    if not math.isfinite(args.timeout_seconds) or not 0 < args.timeout_seconds <= PROCESSING_TIMEOUT_SECONDS:
        parser.error("--timeout-seconds must be greater than zero and at most 1800")
    if args.worker:
        serve_worker(args)
        return
    if not args.check and not args.audio:
        parser.error("an audio file is required")
    result = run_worker(args, args.backend)
    print(json.dumps(result) if args.json or args.check else result["text"])


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
