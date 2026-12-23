import assert from "node:assert/strict";
import test from "node:test";
import { splitResumeLines } from "../src/resumeDocxDocument.ts";

test("resume docx normalizes mixed line endings", () => {
  assert.deepEqual(splitResumeLines("第一行\n第二行\r\n第三行\r第四行"), [
    "第一行",
    "第二行",
    "第三行",
    "第四行",
  ]);
});

test("resume docx keeps a trailing blank line", () => {
  assert.deepEqual(splitResumeLines("第一行\n第二行\n"), ["第一行", "第二行", ""]);
});
