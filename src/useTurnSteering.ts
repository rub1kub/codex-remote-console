import { useRef, useState } from "react";

type Ticket = { id: number; chat: string; thread: string; turn: string; text: string; edited: boolean; ended: boolean };
type Notice = { phase: "sending" | "awaiting" | "accepted" | "failed"; turn: string; text: string };

// Navigation changes the reader, not the owner of the in-flight RPC. A
// terminal turn releases the composer; its eventual reply only settles text.
export function useTurnSteering() {
  const pending = useRef(new Map<string, Ticket>()), seq = useRef(0);
  const [notices, setNotices] = useState<Record<string, Notice>>({});
  function publish(t: Ticket, phase: Notice["phase"], text: string) {
    setNotices(current => ({ ...current, [t.chat]: { phase, turn: t.turn, text } }));
  }
  function begin(chat: string, thread: string, turn: string, text: string) {
    if (pending.current.get(chat)?.turn === turn) return null;
    const ticket = { id: ++seq.current, chat, thread, turn, text, edited: false, ended: false };
    pending.current.set(chat, ticket);
    publish(ticket, "sending", "Передаю уточнение…");
    return ticket.id;
  }
  function finishTurn(chat: string, turn?: string) {
    const ticket = pending.current.get(chat);
    if (!ticket || ticket.turn !== turn || ticket.ended) return;
    ticket.ended = true;
    publish(ticket, "awaiting", "Ход завершён. Ответ на уточнение ещё не получен; можно отправить новое сообщение.");
  }
  function settle(id: number | undefined, reply: { thread: string; turn: string } | { error: string }) {
    for (const ticket of pending.current.values()) {
      if (ticket.id !== id) continue;
      if ("turn" in reply && (ticket.thread !== reply.thread || ticket.turn !== reply.turn)) return null;
      pending.current.delete(ticket.chat);
      if ("error" in reply) publish(ticket, "failed", "Не удалось передать уточнение. Текст остался в поле ввода. " + reply.error);
      else publish(ticket, "accepted", ticket.ended ? "Уточнение завершённого хода было принято." : "Уточнение передано агенту.");
      return ticket;
    }
    return null;
  }
  function edit(chat: string) {
    const ticket = pending.current.get(chat);
    if (ticket) ticket.edited = true;
    else if (notices[chat]) setNotices(current => {
      const { [chat]: _previous, ...rest } = current;
      return rest;
    });
  }
  function reset() { pending.current.clear(); setNotices(current => Object.keys(current).length ? {} : current); }
  return { notices, begin, finishTurn, settle, edit, reset };
}
