import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { realpathSync } from "node:fs";
import type { LocalVoiceConfig } from "../config.js";

const runPython = promisify(execFile);
const TRANSCRIPTION_TIMEOUT_MS = 30 * 60 * 1000;
const TIMEOUT_MESSAGE = "Local transcription exceeded the 30-minute processing limit. Please try again or split the recording into shorter parts.";
type LocalVoiceRunner = (bin: string, args: string[], options: { timeout: number; maxBuffer: number; encoding: "utf8"; killSignal: "SIGKILL" }) => Promise<{ stdout: string }>;
// Arguments are passed directly to Python, never through a shell. PyAV decodes
// Telegram OGG/Opus files; no cloud API or Codex audio model is involved.
const TRANSCRIBE_SCRIPT = `
import json, sys
from faster_whisper import WhisperModel
model = WhisperModel(sys.argv[2], device="cpu", compute_type="int8", cpu_threads=4)
segments, _ = model.transcribe(sys.argv[1], language=sys.argv[3] or None, beam_size=5, vad_filter=True, condition_on_previous_text=False)
print(json.dumps({"text": " ".join(segment.text.strip() for segment in segments).strip()}))
`;

export interface LocalVoiceResult {
  transcript: string;
  source: "parakeet" | "faster-whisper";
  fallbackReason?: string;
}

export async function transcribeLocalVoice(
  audioPath: string, config: LocalVoiceConfig, run: LocalVoiceRunner = runPython,
  onProgress?: (progress: { processedSeconds: number; totalSeconds: number }) => Promise<void>
): Promise<string> {
  return (await transcribeLocalVoiceWithSource(audioPath, config, run, onProgress)).transcript;
}

export async function transcribeLocalVoiceWithSource(
  audioPath: string,
  config: LocalVoiceConfig,
  run: LocalVoiceRunner = runPython,
  onProgress?: (progress: { processedSeconds: number; totalSeconds: number }) => Promise<void>
): Promise<LocalVoiceResult> {
  let canonicalAudioPath = audioPath;
  if (onProgress) {
    try { canonicalAudioPath = realpathSync(audioPath); } catch { /* The runner reports unavailable files. */ }
  }
  let finished = false;
  let polling = false;
  const timer = config.voiceTranscriptionProvider === "parakeet" && onProgress ? setInterval(() => {
    if (polling) return;
    polling = true;
    void run(config.voiceLocalTranscribeBin || "local-transcribe", ["--backend", "parakeet", "--check", "--json"],
      { timeout: 2000, maxBuffer: 1024 * 1024, encoding: "utf8", killSignal: "SIGKILL" })
      .then(async ({ stdout }) => {
        const active = JSON.parse(stdout).active;
        if (!finished && active?.audio === canonicalAudioPath && Number.isFinite(active.processed_seconds) && active.total_seconds > 0) {
          await onProgress({ processedSeconds: active.processed_seconds, totalSeconds: active.total_seconds });
        }
      }).catch(() => {}).finally(() => { polling = false; });
  }, 15_000) : null;
  timer?.unref?.();
  try {
    return await transcribeWithFallback(audioPath, config, run);
  } finally {
    finished = true;
    if (timer) clearInterval(timer);
  }
}

async function transcribeWithFallback(
  audioPath: string,
  config: LocalVoiceConfig,
  run: LocalVoiceRunner
): Promise<LocalVoiceResult> {
  // Parakeet and its fallback share one processing budget, including worker queue time.
  const deadline = Date.now() + TRANSCRIPTION_TIMEOUT_MS;
  let parakeetFailure: unknown;
  if (config.voiceTranscriptionProvider === "parakeet" && (config.voiceWhisperLanguage ?? "en") === "en") {
    const args = ["--backend", "parakeet", "--json", "--timeout-seconds", String(TRANSCRIPTION_TIMEOUT_MS / 1000)];
    if (config.voiceParakeetModel) args.push("--model-dir", config.voiceParakeetModel);
    args.push(audioPath);
    try {
      const { stdout } = await run(config.voiceLocalTranscribeBin || "local-transcribe", args,
        { timeout: TRANSCRIPTION_TIMEOUT_MS, maxBuffer: 1024 * 1024, encoding: "utf8", killSignal: "SIGKILL" });
      return { transcript: parseTranscript(stdout, config, "Parakeet"), source: "parakeet" };
    } catch (error) {
      const failure = error as { killed?: boolean; code?: string };
      if (failure.killed || failure.code === "ETIMEDOUT" || /timed out|processing deadline/iu.test(String(error))) {
        throw new Error(TIMEOUT_MESSAGE, { cause: error });
      }
      // Retry through the same worker, which keeps faster-whisper loaded too.
      parakeetFailure = error;
    }
  }
  try {
    let transcript: string;
    try {
      transcript = await transcribeWhisper(audioPath, config, run, Math.max(1, deadline - Date.now()));
    } catch (error) {
      // A missing/stopped worker must not disable local voice. Other inference
      // failures and timeouts are reported, rather than starting duplicate work.
      if (config.voiceTranscriptionProvider !== "parakeet"
          || !/ENOENT|ECONNREFUSED|ECONNRESET|No such file|Connection refused/.test(String(error instanceof Error ? error.cause ?? error : error))) throw error;
      transcript = await transcribeWhisper(audioPath, { ...config, voiceTranscriptionProvider: "faster-whisper" }, run,
        Math.max(1, deadline - Date.now()));
    }
    return { transcript, source: "faster-whisper", ...(parakeetFailure ? { fallbackReason: String(parakeetFailure) } : {}) };
  } catch (error) {
    if (parakeetFailure) {
      throw new Error(`Parakeet failed (${parakeetFailure}); faster-whisper fallback failed (${error})`, { cause: error });
    }
    throw error;
  }
}

async function transcribeWhisper(audioPath: string, config: LocalVoiceConfig, run: LocalVoiceRunner, timeoutMs: number): Promise<string> {
  let stdout: string;
  try {
    const workerMode = config.voiceTranscriptionProvider === "parakeet";
    const args = workerMode
      ? ["--backend", "faster-whisper", "--json", "--timeout-seconds", String(timeoutMs / 1000), "--language", config.voiceWhisperLanguage ?? "en",
        ...(config.voiceWhisperModel && config.voiceWhisperModel !== "small" ? ["--model-dir", config.voiceWhisperModel] : []), audioPath]
      : ["-c", TRANSCRIBE_SCRIPT, audioPath, config.voiceWhisperModel || "small", config.voiceWhisperLanguage ?? "en"];
    ({ stdout } = await run(workerMode ? (config.voiceLocalTranscribeBin || "local-transcribe") : (config.voiceWhisperPythonBin || "python3"), args,
      { timeout: timeoutMs, maxBuffer: 1024 * 1024, encoding: "utf8", killSignal: "SIGKILL" }));
  } catch (error) {
    const failure = error as { killed?: boolean; code?: string | number };
    throw new Error(failure.killed || failure.code === "ETIMEDOUT" || /timed out|processing deadline/iu.test(String(error))
      ? TIMEOUT_MESSAGE
      : `faster-whisper could not run (${failure.code ?? "unknown error"}). Check ${config.voiceTranscriptionProvider === "parakeet" ? "VOICE_LOCAL_TRANSCRIBE_BIN and the faster-whisper worker" : "VOICE_WHISPER_PYTHON_BIN and the local model installation"}.`, { cause: error });
  }
  return parseTranscript(stdout, config, "faster-whisper");
}

function parseTranscript(stdout: string, config: LocalVoiceConfig, backend: string): string {
  let result: unknown;
  try {
    result = JSON.parse(stdout.trim());
  } catch {
    throw new Error(`${backend} returned invalid transcription output`);
  }
  const text = result && typeof result === "object" && "text" in result ? result.text : null;
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("No speech was detected in the voice message");
  }
  if ((config.voiceWhisperLanguage ?? "en") === "en") {
    const letters = text.match(/\p{Letter}/gu) ?? [];
    const nonLatin = letters.filter(letter => !/\p{Script=Latin}/u.test(letter));
    if (letters.length > 0 && nonLatin.length / letters.length > 0.2) {
      throw new Error("English transcription returned garbled text. Please resend the voice message.");
    }
  }
  return text.trim();
}
