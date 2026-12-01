import test from "node:test";
import assert from "node:assert/strict";
import { transcribeLocalVoice, transcribeLocalVoiceWithSource } from "./local-voice-transcriber.js";

test("local voice transcription passes paths as arguments and parses only transcript JSON", async () => {
  const transcript = await transcribeLocalVoice("/tmp/voice $(unsafe).ogg", {
    voiceWhisperPythonBin: "/venv/bin/python", voiceWhisperModel: "small", voiceWhisperLanguage: "en"
  }, async (bin, args, options) => {
    assert.equal(bin, "/venv/bin/python");
    assert.deepEqual(args.slice(2), ["/tmp/voice $(unsafe).ogg", "small", "en"]);
    assert.equal(options.timeout, 1_800_000);
    assert.equal(options.killSignal, "SIGKILL");
    return { stdout: '{"text":"  Hello from a voice note.  "}\n' };
  });
  assert.equal(transcript, "Hello from a voice note.");
});

test("local voice transcription rejects silence and malformed output", async () => {
  for (const stdout of ['{"text":""}', '{"text":42}', 'not JSON']) {
    await assert.rejects(transcribeLocalVoice("voice.ogg", {}, async () => ({ stdout })), /No speech|invalid transcription/);
  }
});

test("local voice transcription reports missing Python and timeouts", async () => {
  await assert.rejects(transcribeLocalVoice("voice.ogg", {}, async () => {
    throw Object.assign(new Error("missing"), { code: "ENOENT" });
  }), /Check VOICE_WHISPER_PYTHON_BIN/);
  await assert.rejects(transcribeLocalVoice("voice.ogg", {}, async () => {
    throw Object.assign(new Error("timeout"), { killed: true });
  }), /30-minute processing limit/);
});


test("English voice transcription defaults to English and rejects mixed-script gibberish", async () => {
  await assert.rejects(transcribeLocalVoice("voice.ogg", {}, async (_bin, args) => {
    assert.equal(args[4], "en");
    return { stdout: JSON.stringify({ text: "лиз థసిర్వస ఎపెకంనంరారంచివిలూకాక වවවද්ඛ්ඛ් of time" }) };
  }), /garbled text/);
  assert.equal(await transcribeLocalVoice("voice.ogg", {}, async () => ({ stdout: JSON.stringify({text: "Please review José’s project."}) })), "Please review José’s project.");
});

test("Parakeet uses the local worker and passes model and audio paths as arguments", async () => {
  let calls = 0;
  const text = await transcribeLocalVoice("/tmp/voice $(unsafe).ogg", {
    voiceTranscriptionProvider: "parakeet", voiceLocalTranscribeBin: "/worker/transcribe", voiceParakeetModel: "/models/parakeet"
  }, async (bin, args) => {
    calls++;
    assert.equal(bin, "/worker/transcribe");
    assert.deepEqual(args, ["--backend", "parakeet", "--json", "--timeout-seconds", "1800", "--model-dir", "/models/parakeet", "/tmp/voice $(unsafe).ogg"]);
    return { stdout: '{"text":"Please review the campaign."}' };
  });
  assert.equal(text, "Please review the campaign.");
  assert.equal(calls, 1);
});

test("Parakeet failures and unusable transcripts fall back to the resident faster-whisper model", async () => {
  for (const output of [null, 'not JSON', '{"text":""}']) {
    const calls: string[][] = [];
    const text = await transcribeLocalVoice("voice.ogg", {
      voiceTranscriptionProvider: "parakeet", voiceLocalTranscribeBin: "/worker/transcribe", voiceParakeetModel: "/models/parakeet"
    }, async (bin, args) => {
      assert.equal(bin, "/worker/transcribe");
      calls.push(args);
      if (args[1] === "parakeet") {
        if (output === null) throw new Error("Parakeet unavailable");
        return { stdout: output };
      }
      assert.deepEqual(args.slice(0, 4), ["--backend", "faster-whisper", "--json", "--timeout-seconds"]);
      assert.ok(Number(args[4]) > 0 && Number(args[4]) <= 1800);
      assert.deepEqual(args.slice(5), ["--language", "en", "voice.ogg"]);
      return { stdout: '{"text":"Recovered voice note."}' };
    });
    assert.equal(text, "Recovered voice note.");
    assert.equal(calls.length, 2);
  }
});

test("local voice reports both failures if Parakeet and faster-whisper cannot transcribe", async () => {
  await assert.rejects(transcribeLocalVoice("voice.ogg", { voiceTranscriptionProvider: "parakeet" }, async () => {
    throw new Error("worker unavailable");
  }), /Parakeet failed.*faster-whisper fallback failed/u);
});

test("Parakeet timeout stops without waiting through a second transcription timeout", async () => {
  let calls = 0;
  await assert.rejects(transcribeLocalVoice("voice.opus", { voiceTranscriptionProvider: "parakeet" }, async () => {
    calls++;
    throw Object.assign(new Error("timeout"), { killed: true });
  }), /30-minute processing limit/u);
  assert.equal(calls, 1);
});

test("fallback shares the original processing deadline", async (t) => {
  let now = 1000;
  t.mock.method(Date, "now", () => now);
  const text = await transcribeLocalVoice("voice.opus", { voiceTranscriptionProvider: "parakeet" }, async (_bin, args, options) => {
    if (args[1] === "parakeet") {
      now += 60_000;
      throw new Error("backend unavailable");
    }
    assert.equal(options.timeout, 1_740_000);
    assert.equal(args[4], "1740");
    return { stdout: '{"text":"Recovered transcript."}' };
  });
  assert.equal(text, "Recovered transcript.");
});

test("Parakeet can finish after the old three-minute cutoff", async (t) => {
  let now = 1000;
  t.mock.method(Date, "now", () => now);
  const text = await transcribeLocalVoice("long-recording.opus", { voiceTranscriptionProvider: "parakeet" }, async (_bin, args, options) => {
    assert.equal(options.timeout, 1_800_000);
    assert.equal(args[4], "1800");
    now += 20 * 60 * 1000;
    return { stdout: '{"text":"The entire long recording was transcribed."}' };
  });
  assert.equal(text, "The entire long recording was transcribed.");
});

test("worker progress is reported only for this recording and polling stops after completion", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let complete!: (value: { stdout: string }) => void;
  const transcription = new Promise<{ stdout: string }>((resolve) => { complete = resolve; });
  const progress: unknown[] = [];
  let polls = 0;
  const result = transcribeLocalVoice("/tmp/voice.opus", { voiceTranscriptionProvider: "parakeet" }, async (_bin, args) => {
    if (!args.includes("--check")) return transcription;
    polls++;
    return { stdout: JSON.stringify({ active: { audio: polls === 1 ? "/tmp/other.opus" : "/tmp/voice.opus", processed_seconds: 60, total_seconds: 240 } }) };
  }, async (value) => { progress.push(value); });
  t.mock.timers.tick(15_000);
  await new Promise(setImmediate);
  assert.deepEqual(progress, []);
  t.mock.timers.tick(15_000);
  await new Promise(setImmediate);
  assert.deepEqual(progress, [{ processedSeconds: 60, totalSeconds: 240 }]);
  complete({ stdout: '{"text":"Finished transcript."}' });
  assert.equal(await result, "Finished transcript.");
  t.mock.timers.tick(30_000);
  await new Promise(setImmediate);
  assert.equal(polls, 2);
});

test("a stopped shared worker falls back to a separate local Whisper process and reports its source", async () => {
 const calls: string[] = [];
 const result = await transcribeLocalVoiceWithSource("voice.ogg", {
   voiceTranscriptionProvider: "parakeet", voiceLocalTranscribeBin: "/worker/helper", voiceWhisperPythonBin: "/venv/python"
 }, async (bin, args) => {
   calls.push(bin);
   if (bin === "/worker/helper") throw Object.assign(new Error("Connection refused"), { code: "ECONNREFUSED" });
   assert.equal(args[0], "-c");
   return { stdout: '{"text":"Emergency local transcript"}' };
 });
 assert.deepEqual(calls, ["/worker/helper", "/worker/helper", "/venv/python"]);
 assert.equal(result.source, "faster-whisper");
 assert.equal(result.transcript, "Emergency local transcript");
 assert.match(result.fallbackReason ?? "", /Connection refused/);
});
