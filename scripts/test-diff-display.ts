import assert from "node:assert/strict";
import { formatDiffLines, formatDiffStatus } from "../src/diffDisplay";

const octalPath = String.raw`dir/\320\237\320\273\320\260\320\275 \360\237\232\200.md`;
const displayPath = "dir/План 🚀.md";
const literalEscapes = String.raw`literal-\\320\\237-\t-\"-\n`;
const unsafeBytes = String.raw`bad-\377-invisible-\342\200\256.txt`;
const status = `R  "${octalPath}" -> "${literalEscapes}"\n M "${unsafeBytes}"\n?? café.txt\n`;
assert.equal(formatDiffStatus(status), `R  "${displayPath}" -> "${literalEscapes}"\n M "${unsafeBytes}"\n?? café.txt\n`);
assert.equal(formatDiffStatus("not a git repository\n"), "not a git repository\n");

const before = [
  `diff --git "a/${octalPath}" "b/${octalPath}"`,
  `--- "a/${octalPath}"`, `+++ "b/${octalPath}"`, "@@ -1 +1 @@",
  `--- "${octalPath}"`, `+literal "${octalPath}"  `,
  `diff --git "a/${octalPath}" "b/${literalEscapes}"`,
  `rename from "${octalPath}"`, `rename to "${literalEscapes}"`,
  `diff --git "a/${octalPath}" "b/${octalPath}"`,
  `Binary files "a/${octalPath}" and "b/${octalPath}" differ`, ""
];
const after = [
  `diff --git "a/${displayPath}" "b/${displayPath}"`,
  `--- "a/${displayPath}"`, `+++ "b/${displayPath}"`, before[3], before[4], before[5],
  `diff --git "a/${displayPath}" "b/${literalEscapes}"`,
  `rename from "${displayPath}"`, before[8],
  `diff --git "a/${displayPath}" "b/${displayPath}"`,
  `Binary files "a/${displayPath}" and "b/${displayPath}" differ`, ""
];
const display = formatDiffLines(before.join("\n"));
assert.deepEqual(display.map(line => line.text), after);
assert.equal(display[4].tone, "del", "Header-like deletion should be treated as file content");
assert.equal(display[5].tone, "add");
assert.deepEqual(formatDiffLines("diff --git a/café.txt b/café.txt\n").map(line => line.text),
  ["diff --git a/café.txt b/café.txt", ""]);
console.log("diff display: ok");
