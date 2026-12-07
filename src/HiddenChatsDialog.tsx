import { X } from "lucide-react";
import { useRef, useState } from "react";
import { DialogBackdrop } from "./DialogBackdrop";
import type { ThreadVisibilityNotice } from "./useThreadHiding";

type HiddenChat = { id: string; title: string; notice?: ThreadVisibilityNotice };

export function HiddenChatsDialog({ project, chats, close, restore }: {
  project: string;
  chats: HiddenChat[];
  close: () => void;
  restore: (id: string) => Promise<boolean>;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const [success, setSuccess] = useState("");

  async function returnChat(chat: HiddenChat, button: HTMLButtonElement) {
    setSuccess("");
    if (await restore(chat.id)) {
      // The focused row is removed on success. Keep the keyboard in the
      // dialog, but don't move focus if the user has already moved elsewhere.
      if (document.activeElement === button) closeButton.current?.focus();
      setSuccess(`Чат «${chat.title}» больше не скрыт.`);
    }
  }

  return <DialogBackdrop label="Скрытые чаты" dismiss={close}>
    <section className="profile-modal chat-modal">
      <div className="modal-head">
        <div><h2>Скрытые чаты</h2><p>{project}</p></div>
        <button ref={closeButton} type="button" className="icon-button" aria-label="Закрыть скрытые чаты" onClick={close}><X size={16} /></button>
      </div>
      <p className="hidden-chats-note">Скрытие меняет только список в этом приложении. Возврат не меняет архив Codex и не открывает переписку.</p>
      {chats.length ? <ul className="hidden-chats-list">
        {chats.map(chat => {
          const saving = chat.notice?.phase === "saving";
          return <li key={chat.id}>
            <strong>{chat.title}</strong>
            <button type="button" className="secondary-button" aria-label={`Вернуть в список: ${chat.title}`}
              aria-disabled={saving} onClick={event => {
                if (!saving) void returnChat(chat, event.currentTarget);
              }}>{saving ? "Возвращаю…" : "Вернуть в список"}</button>
            {chat.notice?.phase === "failed" && <small role="alert">{chat.notice.message}</small>}
          </li>;
        })}
      </ul> : <p className="hidden-chats-note">В этом проекте нет скрытых чатов.</p>}
      {success && <p className="hidden-chats-note" role="status">{success}</p>}
    </section>
  </DialogBackdrop>;
}
