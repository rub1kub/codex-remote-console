import { useSyncExternalStore } from "react";

function localCalendarDay(date: Date) {
  // Two local midnights can be 23 or 25 hours apart.
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

const today = () => localCalendarDay(new Date());

function onReturn(notify: () => void) {
  const check = () => { if (!document.hidden) notify(); };
  window.addEventListener("focus", check);
  window.addEventListener("pageshow", check);
  document.addEventListener("visibilitychange", check);
  return () => {
    window.removeEventListener("focus", check);
    window.removeEventListener("pageshow", check);
    document.removeEventListener("visibilitychange", check);
  };
}

// Reads the current day on render and rechecks on wake, without a ticking clock.
export function useLocalCalendarDay() {
  return useSyncExternalStore(onReturn, today);
}

export function threadDateGroup(updatedAt: number, currentDay: number) {
  const days = currentDay - localCalendarDay(new Date(updatedAt * 1000));
  if (days <= 0) return "Сегодня";
  if (days === 1) return "Вчера";
  if (days < 7) return "На этой неделе";
  return "Ранее";
}
