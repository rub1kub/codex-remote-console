import { useSyncExternalStore } from "react";
import { createVisibleClock } from "./visibleClock";

const clock = createVisibleClock({
  now: Date.now,
  visible: () => document.visibilityState === "visible",
  onVisibility: (fn) => {
    document.addEventListener("visibilitychange", fn);
    return () => document.removeEventListener("visibilitychange", fn);
  },
  everySecond: (fn) => {
    const id = window.setInterval(fn, 1000);
    return () => window.clearInterval(id);
  }
});

type Props = { start: number | null; end: number | null; format: (ms: number) => string };

function RunningTime({ start, format }: { start: number; format: Props["format"] }) {
  const now = useSyncExternalStore(clock.subscribe, clock.snapshot);
  return <>{format(Math.max(0, now - start))}</>;
}

export function ElapsedTime({ start, end, format }: Props) {
  if (start !== null && end === null) return <RunningTime start={start} format={format} />;
  return <>{format(start !== null && end !== null ? Math.max(0, end - start) : 0)}</>;
}
