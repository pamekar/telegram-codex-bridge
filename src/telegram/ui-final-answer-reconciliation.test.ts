import test from "node:test";
import assert from "node:assert/strict";
import { renderFinalAnswerHtmlChunks } from "./ui-final-answer.js";

test("long tables retain headers and every row across answer chunks", () => {
  const rows = Array.from({ length: 30 }, (_, index) => `| row-${index} | Value & <${index}> |`);
  const chunks = renderFinalAnswerHtmlChunks(["| Name | Value |", "| --- | --- |", ...rows].join("\n"), 250, { prefixContinuations: false });
  assert.ok(chunks.length > 1);
  for (const chunk of chunks) {
    assert.ok(chunk.startsWith("| Name | Value |\n| --- | --- |\n"));
    assert.ok(chunk.length <= 250);
  }
  for (let index = 0; index < 30; index++) {
    assert.equal(chunks.join("\n").split(`| row-${index} |`).length - 1, 1);
    assert.ok(chunks.join("\n").includes(`Value &amp; &lt;${index}&gt;`));
  }
});
