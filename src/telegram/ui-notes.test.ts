import test from "node:test";
import assert from "node:assert/strict";
import {
  buildNotesViewMessage, buildRuntimeHubMessage, encodeNotesPageCallback, encodeNotesCloseCallback, parseCallbackData
} from "./ui.js";
import { buildTelegramCommands, buildHelpText, resolveTelegramCommandHandler } from "./commands.js";

const sessionId = "3d15b978-58f4-4437-b7dc-038ec961504e";

test("notes show newest assistant updates first with descending numbers, safely escaped without mutating history", () => {
  const notes = ["Earlier note <unsafe> & text", "Latest assistant update"];
  const result = buildNotesViewMessage({ sessionId, sessionName: "Task <one>", notes, page: 0 });
  assert.match(result.text, /Additional Notes/);
  assert.match(result.text, /1\. Earlier note/);
  assert.match(result.text, /2\. Latest assistant update/);
  assert.ok(result.text.indexOf("2. Latest assistant update") < result.text.indexOf("1. Earlier note"));
  assert.match(result.text, /Newest notes first/);
  assert.match(result.text, /Task &lt;one&gt;/);
  assert.match(result.text, /Earlier note &lt;unsafe&gt; &amp; text/);
  assert.doesNotMatch(result.text, /Recent Commands|Recent Actions|Token Usage/);
  assert.deepEqual(notes, ["Earlier note <unsafe> & text", "Latest assistant update"]);
  assert.deepEqual((result.replyMarkup.inline_keyboard[0] ?? []).map((button) => button.text), ["Prev", "Next", "Refresh"]);
  for (const button of result.replyMarkup.inline_keyboard.flat()) {
    assert.deepEqual(parseCallbackData(button.callback_data ?? ""), { kind: "notes_page", sessionId, page: 0 });
  }
});

test("notes paginate long updates directly, retaining the end and valid callback sizes", () => {
  const notes = ["Beginning " + "line & <value> 😀 ".repeat(1400) + " END_OF_LONG_NOTE", "Most recent note"];
  const first = buildNotesViewMessage({ sessionId, sessionName: "A task", notes, page: 0 });
  assert.ok(first.totalPages > 1);
  assert.match(first.text, /2\. Most recent note/);
  const pages: string[] = [];
  for (let page = 0; page < first.totalPages; page += 1) {
    const result = buildNotesViewMessage({ sessionId, sessionName: "A task", notes, page });
    assert.ok(result.text.length < 4096);
    assert.doesNotMatch(result.text, /Recent Commands|Inspect page/);
    for (const button of result.replyMarkup.inline_keyboard.flat()) {
      assert.ok(Buffer.byteLength(button.callback_data ?? "") <= 64);
      assert.ok(parseCallbackData(button.callback_data ?? ""));
    }
    pages.push(result.text);
  }
  assert.match(pages.at(-1) ?? "", /END_OF_LONG_NOTE/);
  const combined = pages.join("\n");
  assert.ok(combined.indexOf("2. Most recent note") < combined.indexOf("1. Beginning"));
  assert.equal(buildNotesViewMessage({ sessionId, sessionName: "A task", notes, page: 9999 }).text, pages.at(-1));
});

test("notes page through all statements newest to oldest without a five-note cap or numbering reset", () => {
  const notes = [" ", ...Array.from({ length: 16 }, (_, index) => `Statement ${index + 1}\n${"Detail text ".repeat(35)} END_${index + 1}`), ""];
  const first = buildNotesViewMessage({ sessionId, sessionName: "Task", notes, page: 0 });
  assert.ok(first.totalPages > 1);
  const combined = Array.from({ length: first.totalPages }, (_, page) =>
    buildNotesViewMessage({ sessionId, sessionName: "Task", notes, page }).text).join("\n");
  let previous = -1;
  for (let number = 16; number >= 1; number -= 1) {
    const start = combined.indexOf(`${number}. Statement ${number}\n`);
    assert.ok(start > previous, `Statement ${number} retains its number and reverse chronological position`);
    assert.ok(combined.indexOf(`END_${number}`, start) > start);
    previous = start;
  }
  assert.doesNotMatch(combined, /17\. /);
  for (let page = 0; page < first.totalPages; page += 1) {
    const buttons = buildNotesViewMessage({ sessionId, sessionName: "Task", notes, page }).replyMarkup.inline_keyboard.flat();
    assert.deepEqual(buttons.map((button) => button.text), ["Prev", "Next", "Refresh"]);
    assert.deepEqual(buttons.map((button) => parseCallbackData(button.callback_data ?? "")), [
      { kind: "notes_page", sessionId, page: Math.max(0, page - 1) },
      { kind: "notes_page", sessionId, page: Math.min(first.totalPages - 1, page + 1) },
      { kind: "notes_page", sessionId, page: 0 }
    ]);
  }
});

test("notes have an explicit empty state and distinct, validated page/close callbacks", () => {
  const result = buildNotesViewMessage({ sessionId, sessionName: "Task", notes: ["", " "], page: 0 });
  assert.match(result.text, /No additional notes yet/);
  assert.equal(result.totalPages, 1);
  assert.deepEqual(parseCallbackData(encodeNotesPageCallback(sessionId, 0)), { kind: "notes_page", sessionId, page: 0 });
  assert.deepEqual(parseCallbackData(encodeNotesCloseCallback(sessionId)), { kind: "notes_close", sessionId });
  assert.equal(parseCallbackData("v4:nt:p:" + sessionId + ":-1"), null);
  assert.equal(parseCallbackData("v4:nt:p:" + sessionId + ":0:extra"), null);
  assert.equal(parseCallbackData("v4:nt:x:" + sessionId + ":extra"), null);
});

test("notes are discoverable as a command and help entry while status remains available", () => {
  assert.ok(buildTelegramCommands("en").some((command) => command.command === "notes"));
  assert.match(buildHelpText("en"), /\/notes Show additional notes without command logs/);
  assert.equal(resolveTelegramCommandHandler("notes"), "handleNotes");
  assert.equal(resolveTelegramCommandHandler("status"), "sendStatus");
});

test("the hub advertises notes, inspect and interrupt together", () => {
  const html = buildRuntimeHubMessage({
    language: "en", windowIndex: 0, totalWindows: 1,
    currentViewedSession: {
      sessionId, sessionName: "Task", projectName: "Project", state: "Running",
      progressText: "Working", slot: 1, isFocused: true, isActiveInputTarget: true
    }
  });
  assert.match(html, /\/notes \| \/inspect \| \/interrupt/);
  assert.doesNotMatch(html, /\/status \| \/inspect/);
});
