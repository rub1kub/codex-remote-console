import assert from "node:assert/strict";

export async function testStreamSelection(page, delta, finish) {
  const phrase = "синяя панель", initial = "В центре синяя панель";
  delta(initial);
  const paragraph = page.locator(".message.assistant p").filter({ hasText: phrase });
  await paragraph.waitFor();
  await paragraph.evaluate((p, text) => {
    const node = p.firstChild, offset = node.textContent.indexOf(text);
    window.getSelection().setBaseAndExtent(node, offset + text.length, node, offset);
  }, phrase);
  const selection = () => page.evaluate(() => {
    const s = window.getSelection();
    return [s.toString(), s.anchorNode === s.focusNode && s.anchorOffset > s.focusOffset];
  });
  assert.deepEqual(await selection(), [phrase, true]);
  // Ordinary text updates the same DOM node; inline markup can replace it.
  for (const appendix of [" рядом", " с **кнопкой**"]) {
    delta(appendix);
    await paragraph.filter({ hasText: appendix.replaceAll("*", "") }).waitFor();
    assert.deepEqual(await selection(), [phrase, true], "delta changed the selected phrase or direction");
  }
  finish(initial + " рядом с **кнопкой**.");
  await paragraph.filter({ hasText: /кнопкой\.$/ }).waitFor();
  assert.deepEqual(await selection(), [phrase, true]);
  // An authoritative correction replaced the selected words. Never select
  // unrelated text merely because it now has the same offsets.
  finish("В центре другая фраза.");
  await page.getByText("В центре другая фраза.", { exact: true }).waitFor();
  assert.equal((await selection())[0], "");
}
