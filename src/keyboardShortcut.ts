// Prefer the printed Latin shortcut (including on Dvorak). A non-ASCII
// letter can instead identify the same command by its physical key position.
export function matchesCommandKey(event: KeyboardEvent, letter: "k" | "j" | "g" | "s", shift = false) {
  if (event.ctrlKey === event.metaKey || event.shiftKey !== shift || event.altKey ||
      event.getModifierState("AltGraph") || event.isComposing || event.keyCode === 229) return false;
  const key = event.key.toLowerCase();
  if (/^[a-z]$/.test(key)) return key === letter;
  return /^\p{L}$/u.test(key) && event.code === "Key" + letter.toUpperCase();
}
