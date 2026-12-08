import { memo } from "react";

const tailLength = 18;
let graphemes: Intl.Segmenter | undefined;

function splitPoint(value: string) {
  if (value.length <= tailLength) return value.length;
  if (/^[\x20-\x7e]+$/.test(value)) return value.length - tailLength;
  graphemes ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const segments = Array.from(graphemes.segment(value));
  return segments.length > tailLength ? segments[segments.length - tailLength].index : value.length;
}

export const FileRowLabel = memo(function FileRowLabel({ value }: { value: string }) {
  const split = splitPoint(value);
  return (
    <span className="file-row-label" dir="auto">
      <span className="file-row-start">{value.slice(0, split)}</span>
      {split < value.length && (
        <span className="file-row-end" dir="rtl"><bdi>{value.slice(split)}</bdi></span>
      )}
    </span>
  );
});
