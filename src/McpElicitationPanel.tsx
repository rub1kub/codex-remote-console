import { useId, useState } from "react";
import { Check } from "lucide-react";
import {
  initialMcpDraft, validateMcpDraft, type McpElicitation, type McpElicitationContent,
  type McpElicitationDraftValue, type McpElicitationField,
} from "./mcpElicitation";

type Actions = { onDecline: () => void; onCancel: () => void; onAccept: (content?: McpElicitationContent) => void };

function McpField({ field, initial, value, error, onChange }: {
  field: McpElicitationField;
  initial: McpElicitationDraftValue | undefined;
  value: McpElicitationDraftValue | undefined;
  error?: string;
  onChange: (value: McpElicitationDraftValue | undefined) => void;
}) {
  const id = useId();
  const detailsId = field.description ? `${id}-details` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [detailsId, errorId].filter(Boolean).join(" ") || undefined;
  const label = <><bdi dir="auto">{field.label}</bdi>{field.required && <span className="mcp-field-required" aria-hidden="true"> *</span>}</>;
  const messages = <>
    {field.description && <small id={detailsId}>{field.description}</small>}
    {error && <small className="mcp-field-error" id={errorId} aria-live="polite">{error}</small>}
  </>;

  if (field.kind === "multi") {
    const selected = Array.isArray(value) ? value : [];
    return <fieldset className="mcp-field mcp-field-options" aria-describedby={describedBy} aria-invalid={!!error || undefined}>
      <legend>{label}</legend>
      {field.options.map(option => <label key={option.value} className="mcp-field-option">
        <input type="checkbox" checked={selected.includes(option.value)} onChange={event => {
          onChange(event.currentTarget.checked ? [...selected, option.value] : selected.filter(item => item !== option.value));
        }} />
        <bdi dir="auto">{option.label}</bdi>
      </label>)}
      {messages}
    </fieldset>;
  }

  const control = {
    id, required: field.required, "aria-describedby": describedBy, "aria-invalid": !!error || undefined, autoComplete: "off",
  };
  return <div className="mcp-field">
    <label htmlFor={id}>{label}</label>
    {field.kind === "select" ? (
      <select {...control} value={value === undefined ? "" : String(field.options.findIndex(option => option.value === value))}
        onChange={event => onChange(event.currentTarget.value === "" ? undefined : field.options[Number(event.currentTarget.value)]?.value)}>
        <option value="">Выберите вариант</option>
        {field.options.map((option, index) => <option key={option.value} value={index}>{option.label}</option>)}
      </select>
    ) : field.kind === "boolean" ? (
      <select {...control} value={typeof value === "boolean" ? String(value) : ""}
        onChange={event => onChange(event.currentTarget.value === "" ? undefined : event.currentTarget.value === "true")}>
        <option value="">Не указано</option>
        <option value="true">Да</option>
        <option value="false">Нет</option>
      </select>
    ) : (
      <input {...control} defaultValue={typeof initial === "string" ? initial : undefined}
        type={field.kind === "number" ? "number" : field.format === "date" ? "date" : "text"}
        inputMode={field.kind === "number" ? (field.integer ? "numeric" : "decimal") :
          field.format === "email" ? "email" : field.format === "uri" ? "url" : undefined}
        placeholder={field.kind === "text" && field.format === "date-time" ? "2026-01-15T12:30:00+03:00" : undefined}
        min={field.kind === "number" ? field.min : undefined} max={field.kind === "number" ? field.max : undefined}
        step={field.kind === "number" ? (field.integer ? 1 : "any") : undefined}
        onInput={event => onChange(event.currentTarget.validity.badInput ? null : event.currentTarget.value)} />
    )}
    {messages}
  </div>;
}

function McpForm({ fields, onAccept, onDecline, onCancel }: Actions & { fields: McpElicitationField[] }) {
  const [initial] = useState(() => initialMcpDraft(fields));
  const [draft, setDraft] = useState(initial);
  const [edited, setEdited] = useState(new Set<string>());
  const { content, errors } = validateMcpDraft(fields, draft);
  return <>
    {fields.length > 0 && <div className="mcp-elicitation-fields">
      {fields.some(field => field.required) && <p className="mcp-elicitation-hint">Поля со звёздочкой обязательны.</p>}
      {fields.map(field => <McpField key={field.key} field={field} initial={initial.get(field.key)} value={draft.get(field.key)}
        error={edited.has(field.key) ? errors.get(field.key) : undefined} onChange={value => {
          setDraft(previous => {
            const next = new Map(previous);
            if (value === undefined) next.delete(field.key);
            else next.set(field.key, value);
            return next;
          });
          setEdited(previous => previous.has(field.key) ? previous : new Set(previous).add(field.key));
        }} />)}
    </div>}
    <div className="modal-actions">
      <button type="button" className="secondary-button" onClick={onDecline}>Отклонить</button>
      <button type="button" className="secondary-button" onClick={onCancel}>Отменить запрос</button>
      <button type="button" className="primary-button" disabled={!content} onClick={() => content && onAccept(content)}>
        <Check size={15} aria-hidden="true" /> Отправить ответ
      </button>
    </div>
  </>;
}

export function McpElicitationPanel({ request, ...actions }: Actions & { request: McpElicitation }) {
  return <>
    <p className="mcp-elicitation-question">{request.message || "Сервер не передал описание запроса."}</p>
    {request.kind === "form" ? <McpForm fields={request.fields} {...actions} /> : <>
      {request.kind === "unsupported" ? <p className="mcp-elicitation-hint">Эта форма MCP не поддерживается.</p> :
        <p className="mcp-elicitation-hint">Адрес из запроса: <bdi dir="auto">{request.url}</bdi></p>}
      <div className="modal-actions">
        <button type="button" className="secondary-button" onClick={actions.onDecline}>Отклонить</button>
        <button type="button" className="secondary-button" onClick={actions.onCancel}>Отменить запрос</button>
        {request.kind === "url" && <button type="button" className="primary-button" onClick={() => actions.onAccept()}>Продолжить</button>}
      </div>
    </>}
  </>;
}
