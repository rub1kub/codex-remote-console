// Multiple visible duration labels share one clock. Hidden windows and idle
// chats have no active timer; elapsed time always comes from the wall clock.
export function createVisibleClock(env: {
  now(): number;
  visible(): boolean;
  onVisibility(fn: () => void): () => void;
  everySecond(fn: () => void): () => void;
}) {
  const listeners = new Set<() => void>();
  let snapshot = 0;
  let stop: (() => void) | undefined;
  let unwatch: (() => void) | undefined;
  const tick = () => {
    snapshot = env.now();
    for (const fn of listeners) fn();
  };
  const sync = () => {
    if (env.visible() && listeners.size) {
      tick();
      stop ??= env.everySecond(tick);
    } else {
      stop?.();
      stop = undefined;
    }
  };
  return {
    snapshot: () => snapshot,
    subscribe(fn: () => void) {
      listeners.add(fn);
      if (listeners.size === 1) {
        unwatch = env.onVisibility(sync);
        sync();
      }
      return () => {
        listeners.delete(fn);
        if (!listeners.size) { unwatch?.(); unwatch = undefined; sync(); }
      };
    }
  };
}
