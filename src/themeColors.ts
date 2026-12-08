type Rgb = readonly [number, number, number];

function fromHex(hex: string): Rgb {
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance(color: Rgb) {
  const [r, g, b] = color.map(value => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function bubbleInk(hex: string) {
  return luminance(fromHex(hex)) > 0.179 ? "#000000" : "#ffffff";
}

export function readableAccent(hex: string, dark: boolean) {
  const original = fromHex(hex);
  // Use slightly lower contrast than the typical view would see: the
  // light tint behind hovered icons, or a raised surface in dark mode.
  const backdrop = luminance(fromHex(dark ? "#3b3e45" : "#dce4ef"));
  const neutral = dark ? 255 : 0;
  const mix = (weight: number): Rgb => original.map(value =>
    Math.round(value + (neutral - value) * weight)) as [number, number, number];

  function tone(minimum: number) {
    const meets = (color: Rgb) => {
      const ink = luminance(color);
      return dark ? (ink + 0.05) / (backdrop + 0.05) >= minimum
        : (backdrop + 0.05) / (ink + 0.05) >= minimum;
    };
    if (meets(original)) return hex;
    let low = 0, high = 1;
    for (let i = 0; i < 10; i++) {
      const mid = (low + high) / 2;
      if (meets(mix(mid))) high = mid;
      else low = mid;
    }
    return `#${mix(high).map(value => value.toString(16).padStart(2, "0")).join("")}`;
  }

  return { accent: tone(3), ink: tone(4.5) };
}
