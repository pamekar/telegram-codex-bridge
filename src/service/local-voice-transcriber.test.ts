import test from "node:test";
import assert from "node:assert/strict";
import { transcribeLocalVoice } from "./local-voice-transcriber.js";

test("local voice transcription passes paths as arguments and parses only transcript JSON", async () => {
  const transcript = await transcribeLocalVoice("/tmp/voice $(unsafe).ogg", {
    voiceWhisperPythonBin: "/venv/bin/python", voiceWhisperModel: "small", voiceWhisperLanguage: "en"
  }, async (bin, args, options) => {
    assert.equal(bin, "/venv/bin/python");
    assert.deepEqual(args.slice(2), ["/tmp/voice $(unsafe).ogg", "small", "en"]);
    assert.equal(options.timeout, 180_000);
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
  }), /180-second/);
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
    assert.deepEqual(args, ["--backend", "parakeet", "--json", "--model-dir", "/models/parakeet", "/tmp/voice $(unsafe).ogg"]);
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
      assert.deepEqual(args, ["--backend", "faster-whisper", "--json", "--language", "en", "voice.ogg"]);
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
