import { useState } from "react";

export function HistoryLimitField({ value, onSave }: { value: number; onSave: (limit: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);

  function commit() {
    if (draft === null) return;
    const number = Number(draft);
    if (!draft.trim() || !Number.isInteger(number) || number < 10 || number > 300) {
      setInvalid(true);
      return;
    }
    if (number !== value) onSave(number);
    setDraft(null);
    setInvalid(false);
  }

  return (
    <label>
      <span id="history-limit-label">Лимит истории</span>
      <input
        type="number" min={10} max={300} autoComplete="off"
        aria-labelledby="history-limit-label" aria-describedby="history-limit-hint" aria-invalid={invalid}
        value={draft ?? value}
        onChange={event => { setDraft(event.target.value); setInvalid(false); }}
        onBlur={commit}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            commit();
          }
        }}
      />
      <small id="history-limit-hint" aria-live="polite">
        {invalid ? "Не сохранено. Введите целое число от 10 до 300." : "От 10 до 300 чатов."}
      </small>
    </label>
  );
}
