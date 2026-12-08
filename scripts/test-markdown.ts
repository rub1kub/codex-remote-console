import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { renderInlineText, renderMarkdownBlock, renderTextBlocks } from "../src/messageMarkdown";
import { markdownSections } from "../src/markdownFences";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function html(node: ReactNode) {
  return renderToStaticMarkup(node as ReactElement);
}

// Headings, lists, blockquote, and paragraphs group correctly from raw
// Codex output, and code spans inside list items still work.
const sample = [
  "## Текущее состояние",
  "",
  "- Все 5 systemd-сервисов активны.",
  "- Сайт отвечает `200`.",
  "",
  "1. Админка нарушает production-модель.",
  "",
  "> Это архитектурная проблема."
].join("\n");

const blocks = renderMarkdownBlock(sample, "t", false);
const rendered = html(blocks as ReactNode);

assert(rendered.includes("<h5") && rendered.includes("Текущее состояние"), "## heading did not render as a heading element");
assert(!rendered.includes("##"), "literal ## leaked into the rendered output");
assert(rendered.includes("<ul") && rendered.includes("<li"), "unordered list did not render as ul/li");
assert((rendered.match(/<li/g) ?? []).length === 3, "total list item count is wrong (2 unordered + 1 ordered)");
assert(rendered.includes("<ol") && rendered.includes("Админка нарушает"), "ordered list did not render as ol/li");
const numbered = html(renderMarkdownBlock("1. Один\n2. Два\n3. Три\n\nПояснение\n\n4. Четыре\n5. Пять\n6. Шесть\n\n0) Ноль\n1) Один\n\n7. Семь\n8. Восемь\n\n- Маркер", "numbers", false));
const starts = [...numbered.matchAll(/<ol\b[^>]*>/g)].map(([tag]) => tag.match(/\bstart="(\d+)"/)?.[1] ?? "1");
assert(starts.join(",") === "1,4,0,7", "initial list markers lost: " + starts);
assert(!/<ul\b[^>]*\bstart=/.test(numbered), "an unordered list received a numeric start");
const plan = (first: string, second: string) => html(renderMarkdownBlock(
  `4. Подготовка\n   ${first} Проверить А\n   ${second} Проверить Б\n5. Итог`, "plan", false));
for (const [first, second, childTag] of [["-", "-", "ul"], ["1.", "2.", "ol"]]) {
  const expected = `<ol class="message-list" start="4"><li>Подготовка<${childTag} class="message-list">` +
    `<li>Проверить А</li><li>Проверить Б</li></${childTag}></li><li>Итог</li></ol>`;
  assert(plan(first, second) === expected, "substeps escaped the parent or changed the main numbering: " + plan(first, second));
}
const multiLevel = html(renderMarkdownBlock("10. Родитель\n\n\t+ **Подшаг**\n      3) `код`\n\n      4) <b>текст</b>\n    + Второй подшаг\n11. Конец", "multi", false));
assert(multiLevel === '<ol class="message-list" start="10"><li>Родитель<ul class="message-list"><li><strong>Подшаг</strong>' +
  '<ol class="message-list" start="3"><li><code class="inline-code">код</code></li><li>&lt;b&gt;текст&lt;/b&gt;</li></ol></li>' +
  '<li>Второй подшаг</li></ul></li><li>Конец</li></ol>', "indent, nested starts, blank lines or escaped text changed: " + multiLevel);
const shallow = html(renderMarkdownBlock("10. Шаг\n   - Отдельно\n11. Конец", "shallow", false));
assert(shallow.includes('Шаг</li></ol><ul class="message-list"><li>Отдельно</li></ul>'),
  "a marker left of the parent text became its child");
const quotedSteps = html(renderMarkdownBlock("4. Подготовка\n   - Подшаг А\n     > Текст **цитаты**\n     > Продолжение\n   - Подшаг Б\n5. Итог", "quoted-steps", false));
assert(quotedSteps === '<ol class="message-list" start="4"><li>Подготовка<ul class="message-list"><li>Подшаг А' +
  '<blockquote class="message-quote">Текст <strong>цитаты</strong> Продолжение</blockquote></li><li>Подшаг Б</li></ul></li><li>Итог</li></ol>',
"a quote split the list instead of staying in its substep: " + quotedSteps);
const outerQuote = html(renderMarkdownBlock("1. Шаг\n   - Подшаг\n   > Цитата шага\n2. Итог\n> Отдельная цитата", "outer-quote", false));
assert(outerQuote === '<ol class="message-list"><li>Шаг<ul class="message-list"><li>Подшаг</li></ul>' +
  '<blockquote class="message-quote">Цитата шага</blockquote></li><li>Итог</li></ol>' +
  '<blockquote class="message-quote">Отдельная цитата</blockquote>', "the quote attached to a list item with the wrong indent");
const literalQuote = html(renderMarkdownBlock("1. Шаг\n    > не цитата", "literal-quote", false, true));
assert(literalQuote.endsWith('</li></ol><pre class="message-code">    &gt; не цитата</pre>'),
  "an indented input line stopped being literal text");
const literal = html(renderMarkdownBlock("1. Шаг\n    2. pasted_source", "literal", false, true));
assert(literal.includes('Шаг</li></ol><pre class="message-code">    2. pasted_source</pre>'),
  "an indented line from pasted user code was parsed as a step");
const deepSource = Array.from({ length: 20 }, (_, i) => "  ".repeat(i) + "- Уровень " + i).join("\n") + "\n- В конце";
const deep = html(renderMarkdownBlock(deepSource, "deep", false));
assert((deep.match(/<ul\b/g) ?? []).length === 8 && deep.includes("<pre") && deep.includes("- Уровень 19") &&
  deep.endsWith("<li>В конце</li></ul>"), "deep fallback lost text, the final step, or the renderer depth bound");
const longMarker = html(renderMarkdownBlock("1234567890. Это текст", "long-marker", false));
assert(!longMarker.includes("<ol") && longMarker.includes("1234567890."), "oversized marker was converted to a list number");
assert(rendered.includes("<code") && rendered.includes("200"), "inline code inside a list item was lost");
assert(rendered.includes("<blockquote"), "blockquote did not render as a blockquote element");

// Inline formatting: bold, italic (both * and _), code, and [label](path)
// file references, without letting markdown control real HTML.
const inline = html(renderInlineText("**жирный** и *курсив* и _ещё курсив_, `code`, [f.ts](src/f.ts)", "i") as unknown as ReactNode);
assert(inline.includes("<strong>жирный</strong>"), "bold did not render");
assert(inline.includes("<em>курсив</em>"), "*italic* did not render");
assert(inline.includes("<em>ещё курсив</em>"), "_italic_ did not render");
assert(inline.includes("<code") && inline.includes("code</code>"), "inline code did not render");
assert(inline.includes("file-reference") && inline.includes("f.ts"), "[label](path) file reference did not render");

const span = (text: string) => '<code class="inline-code">' + text + '</code>';
const file = (label: string, path: string) => '<span class="file-reference" title="' + path + '">' + label + '</span>';
for (const [source, expected] of [
  ["[Север](src/app/(north)/page.tsx) и [Юг](src/app/(south)/page.tsx).",
    file("Север", "src/app/(north)/page.tsx") + " и " + file("Юг", "src/app/(south)/page.tsx") + "."],
  ["([`x`](a/(b(c))/d))", "(" + file(span("x"), "a/(b(c))/d") + ")"],
  ["[пути](a/part\\)/name) и ` [x](a/(b)) `", file("пути", "a/part)/name") + " и " + span("[x](a/(b))")],
  ["[нет](a/(b) но [да](ok)", "[нет](a/(b) но " + file("да", "ok")]
]) {
  const actual = html(renderInlineText(source, "files"));
  assert(actual === expected, "wrong file reference: " + actual);
}
for (const [source, expected] of [
  ["Пример: ``const s = `текст`;`` и `ok`", "Пример: " + span("const s = `текст`;") + " и " + span("ok")],
  ["``  x  y  `` **дальше**", span(" x  y ") + " <strong>дальше</strong>"],
  ["``` `` ```", span("``")], ["`   `", span("   ")],
  ["до ``без пары, но `код` и *конец*", "до ``без пары, но " + span("код") + " и <em>конец</em>"],
  ["``<b>**текст**</b>``", span("&lt;b&gt;**текст**&lt;/b&gt;")],
  ["`две\r\nстроки`", span("две строки")],
  ["**Внутри ``*`*``**", "<strong>Внутри " + span("*`*") + "</strong>"],
  ["[`x`](src/x) и `y`", '<span class="file-reference" title="src/x">' + span("x") + "</span> и " + span("y")]
]) {
  const actual = html(renderInlineText(source, "ticks"));
  assert(actual === expected, "wrong code span: " + actual);
}
assert(html(renderMarkdownBlock("Текст `две\r\nстроки`.", "crlf", false)).includes(span("две строки")),
  "a CRLF inside a paragraph added extra whitespace to inline code");

// snake_case identifiers must not be misread as _italic_.
const snakeCase = html(renderInlineText("значение task_queue_id внутри текста", "s") as unknown as ReactNode);
assert(!snakeCase.includes("<em>"), "underscore inside an identifier was misparsed as italic");
assert(snakeCase.includes("task_queue_id"), "identifier text was altered");

// A markdown special character with no matching pair renders as plain text,
// not as broken markup or a dropped character.
const unmatched = html(renderInlineText("цена * 2 = X", "u") as unknown as ReactNode);
assert(unmatched.includes("цена * 2 = X"), "unmatched * corrupted plain text");

// Fenced code blocks: language hint is captured (not shown as literal text),
// known languages get token spans, and the copy button is present. Everything
// is still React elements — no raw HTML passthrough.
const codeMessage = {
  id: "m1",
  role: "assistant" as const,
  text: "До\n```python\ndef foo():\n    return 1\n```\nПосле"
};
const codeRendered = html(renderTextBlocks(codeMessage) as unknown as ReactNode);
assert(codeRendered.includes("code-block-lang") && codeRendered.includes("python"), "language hint badge missing");
assert(!codeRendered.includes("python\ndef"), "language hint leaked into code text");
assert(codeRendered.includes("hljs-keyword"), "known language did not get syntax token spans");
assert(codeRendered.includes("code-block-copy"), "copy button missing on code block");

// Unknown language stays plain text and must not throw.
const plainMessage = {
  id: "m2",
  role: "assistant" as const,
  text: "```notalanguage\nsome text <b>not html</b>\n```"
};
const plainRendered = html(renderTextBlocks(plainMessage) as unknown as ReactNode);
assert(plainRendered.includes("some text"), "unknown-language code block lost its text");
assert(!plainRendered.includes("<b>"), "code content was interpreted as HTML");

const original = "\r\n    first()  \r\n\r\n\tsecond()\r\n ";
const wrapped = "Before\r\n````python\r\n" + original + "\r\n````\r\nAfter";
const sections = markdownSections(wrapped);
assert(sections.length === 3 && sections[1].kind === "code" && sections[1].language === "python" &&
  sections[1].text === original && sections[2].text === "After", "fences changed original code whitespace");
for (const body of ["", "\n", "   ", "a\n```\nb", "  const x = '```';  "]) {
  const parts = markdownSections("````\n" + body + "\n````");
  assert(parts.length === 1 && parts[0].kind === "code" && parts[0].text === body, "lost literal or whitespace-only code");
}
assert(markdownSections("~~~txt\n  partial\n")[0].text === "  partial\n", "trimmed a streaming block");
assert(!markdownSections("Literal ``` in prose").some(part => part.kind === "code"), "inline fence split the reply");

const renderTable = (text: string) => html(renderMarkdownBlock(text, "table", false));
const tabular = renderTable("Intro\nName | Amount\n:-- | --:\n**Item** | `a\\|b`\nshort\n\nAfter");
assert(tabular.includes("<p") && tabular.includes("Intro</p>") && tabular.includes("After</p>"), "swallowed adjacent paragraph");
assert(tabular.includes("<table>") && tabular.includes('<th scope="col"') && tabular.includes("text-align:right"), "missing table headers/alignment");
assert(tabular.includes("<strong>Item</strong>") && tabular.includes("a|b</code>") && tabular.includes("short</td>"),
  "inline cell text or a short row was lost");
assert((tabular.match(/<td /g) ?? []).length === 4, "short row must keep its empty column");
assert(!renderTable("| A | B |\n| --- |\n| one |").includes("<table"), "mismatched columns became a table");
assert(!renderTable("echo abc | cat\nNo separator").includes("<table"), "ordinary pipes became a table");
const cells = renderTable("| A | B |\n| :-: | --- |\n| <i>raw</i> | 2 | ignored |\n> end");
assert(cells.includes("&lt;i&gt;raw&lt;/i&gt;") && !cells.includes("ignored") && cells.includes("<blockquote"), "invalid row or raw HTML handling");
const fenced = html(renderTextBlocks({ id: "fence", role: "assistant", text: "```\n| A |\n| --- |\n```" }));
assert(!fenced.includes("<table"), "parsed a table inside fenced code");
const many = Array(128).fill("a").join("|") + "\n" + Array(128).fill("---").join("|") + "\n" + "value\n".repeat(75);
const bounded = renderTable(many);
assert(!bounded.includes("<table") && bounded.includes("<pre") && bounded.includes("value"), "ragged table expanded or lost its source");

console.log("markdown rendering: ok");
