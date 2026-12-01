import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

import numpy as np

spec = importlib.util.spec_from_file_location("local_transcribe", Path(__file__).with_name("local-transcribe.py"))
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class ChunkedTranscriptionTests(unittest.TestCase):
    def test_worker_honours_thirty_minute_budget_and_shorter_fallback_deadline(self):
        with patch.object(worker.time, "time", return_value=1000):
            self.assertEqual(worker.request_deadline({}), 2800)
            self.assertEqual(worker.request_deadline({"deadline": 2800}), 2800)
            self.assertEqual(worker.request_deadline({"deadline": 9000}), 2800)
            self.assertEqual(worker.request_deadline({"deadline": 1120}), 1120)

    def test_client_socket_and_deadline_allow_thirty_minutes(self):
        connection = MagicMock()
        connection.makefile.return_value.__enter__.return_value.readline.return_value = b'{"text":"Long recording."}\n'
        args = SimpleNamespace(audio="voice.opus", check=False, language="en", model_dir=None,
                               whisper_model_dir=None, socket_dir="/tmp/test-transcription", timeout_seconds=1800)
        with patch.object(worker.socket, "socket") as factory, patch.object(worker.time, "time", return_value=1000):
            factory.return_value.__enter__.return_value = connection
            result = worker.run_worker(args, "parakeet")
        connection.settimeout.assert_called_once_with(1805)
        request = worker.json.loads(connection.sendall.call_args.args[0])
        self.assertEqual(request["deadline"], 2800)
        self.assertEqual(request["backend"], "parakeet")
        self.assertEqual(result["text"], "Long recording.")

    def test_chunks_bound_the_encoder_without_losing_audio(self):
        samples = np.ones(16000 * 57 + 123, dtype=np.float32)
        chunks = list(worker.audio_chunks(samples))
        self.assertEqual(len(chunks), 3)
        self.assertTrue(all(len(chunk) <= 20 * 16000 for _, _, chunk in chunks))
        np.testing.assert_array_equal(np.concatenate([chunk for _, _, chunk in chunks]), samples)

    def test_chunk_boundary_prefers_silence(self):
        samples = np.ones(16000 * 40, dtype=np.float32)
        samples[18 * 16000:19 * 16000] = 0
        chunks = list(worker.audio_chunks(samples))
        self.assertGreaterEqual(chunks[0][1], 18 * 16000)
        self.assertLess(chunks[0][1], 19 * 16000)
        np.testing.assert_array_equal(np.concatenate([chunk for _, _, chunk in chunks]), samples)

    def test_parakeet_uses_bounded_streams_and_reports_full_progress(self):
        lengths = []
        progress = []

        class Stream:
            result = SimpleNamespace(text="A transcription chunk.")

            def accept_waveform(self, rate, chunk):
                self.assertion = rate == 16000
                lengths.append(len(chunk))

        recognizer = SimpleNamespace(create_stream=Stream, decode_stream=lambda stream: None)
        args = SimpleNamespace(backend="parakeet", audio="voice.opus", language="en")
        with patch("faster_whisper.audio.decode_audio", return_value=np.ones(16000 * 47, dtype=np.float32)):
            result = worker.transcribe(args, recognizer, progress=lambda completed, total: progress.append((completed, total)))
        self.assertEqual(lengths, [320000, 320000, 112000])
        self.assertEqual(progress[-1], (47, 47))
        self.assertEqual(result["text"], "A transcription chunk. A transcription chunk. A transcription chunk.")

    def test_disconnected_clients_stop_before_another_chunk(self):
        checks = []
        decoded = []

        def cancelled():
            checks.append(True)
            if len(checks) == 2:
                raise ConnectionAbortedError("disconnected")

        stream = SimpleNamespace(accept_waveform=lambda *args: None, result=SimpleNamespace(text="First chunk."))
        recognizer = SimpleNamespace(create_stream=lambda: stream, decode_stream=lambda stream: decoded.append(True))
        args = SimpleNamespace(backend="parakeet", audio="voice.opus", language="en")
        with patch("faster_whisper.audio.decode_audio", return_value=np.ones(16000 * 47, dtype=np.float32)):
            with self.assertRaises(ConnectionAbortedError):
                worker.transcribe(args, recognizer, check_cancelled=cancelled)
        self.assertEqual(len(decoded), 1)

    def test_digital_silence_skips_inference_but_reports_complete_progress(self):
        samples = np.zeros(16000 * 47, dtype=np.float32)
        samples[:16000] = 0.001  # Quiet speech must still reach the recognizer.
        progress = []
        stream = SimpleNamespace(accept_waveform=lambda *args: None, result=SimpleNamespace(text="Quiet speech."))
        recognizer = SimpleNamespace(create_stream=MagicMock(return_value=stream), decode_stream=MagicMock())
        args = SimpleNamespace(backend="parakeet", audio="voice.opus", language="en")
        with patch("faster_whisper.audio.decode_audio", return_value=samples):
            result = worker.transcribe(args, recognizer, progress=lambda completed, total: progress.append((completed, total)))
        recognizer.decode_stream.assert_called_once_with(stream)
        self.assertEqual(progress[0], (0, 47))
        self.assertEqual(progress[-1], (47, 47))
        self.assertEqual(result["text"], "Quiet speech.")


if __name__ == "__main__":
    unittest.main()
