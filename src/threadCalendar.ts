import { useSyncExternalStore } from "react";

function localCalendarDay(date: Date) {
  // Two local midnights can be 23 or 25 hours apart.
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

const today = () => localCalendarDay(new Date());

function observeCalendarDay(notify: () => void) {
  let midnightTimer: number | undefined;
  const check = () => {
    window.clearTimeout(midnightTimer);
    midnightTimer = undefined;
    if (document.hidden) return;

    const now = new Date();
    const nextMidnight = new Date(now);
    nextMidnight.setHours(24, 0, 0, 0);
    // Let the local calendar handle 23- and 25-hour days; do not poll.
    midnightTimer = window.setTimeout(check, nextMidnight.getTime() - now.getTime());
    notify();
  };
  window.addEventListener("focus", check);
  window.addEventListener("pageshow", check);
  document.addEventListener("visibilitychange", check);
  check();
  return () => {
    window.clearTimeout(midnightTimer);
    window.removeEventListener("focus", check);
    window.removeEventListener("pageshow", check);
    document.removeEventListener("visibilitychange", check);
  };
}

export function useLocalCalendarDay() {
  return useSyncExternalStore(observeCalendarDay, today);
}

export function threadDateGroup(updatedAt: number, currentDay: number) {
  const days = currentDay - localCalendarDay(new Date(updatedAt * 1000));
  if (days <= 0) return "Сегодня";
  if (days === 1) return "Вчера";
  if (days < 7) return "На этой неделе";
  return "Ранее";
}
