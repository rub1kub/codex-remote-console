export const mcpElicitationMethod = "mcpServer/elicitation/request";

type TextFormat = "email" | "uri" | "date" | "date-time";
type Option = { value: string; label: string };
type Bounds = { min?: number; max?: number };
type Value = string | number | boolean | string[];
export type McpElicitationContent = Record<string, Value>;
// null distinguishes an incomplete number the browser cannot parse from an empty field.
export type McpElicitationDraftValue = string | boolean | string[] | null;
type Draft = ReadonlyMap<string, McpElicitationDraftValue>;

type FieldDetails = { key: string; label: string; description?: string; required: boolean; initial: unknown };
export type McpElicitationField = FieldDetails & (
  | ({ kind: "text"; format?: TextFormat } & Bounds)
  | ({ kind: "number"; integer: boolean } & Bounds)
  | { kind: "boolean" }
  | { kind: "select"; options: Option[] }
  | ({ kind: "multi"; options: Option[] } & Bounds)
);
export type McpElicitation = { serverName?: string; message?: string } & (
  | { kind: "form"; fields: McpElicitationField[] }
  | { kind: "url"; url: string }
  | { kind: "unsupported" }
);

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function onlyKeys(value: Record<string, unknown>, keys: readonly string[]) {
  return Object.keys(value).every(key => keys.includes(key));
}
function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === "string");
}
function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value : undefined;
}
function bounds(min: unknown, max: unknown, count = false): Bounds | null {
  const valid = (value: unknown) => finite(value) && (!count || (Number.isSafeInteger(value) && value >= 0));
  if ((min !== undefined && !valid(min)) || (max !== undefined && !valid(max))) return null;
  if (finite(min) && finite(max) && min > max) return null;
  return { min: finite(min) ? min : undefined, max: finite(max) ? max : undefined };
}

function options(values: unknown, labels?: unknown): Option[] | null {
  if (!strings(values) || !values.length || values.length > 200 || new Set(values).size !== values.length) return null;
  if (labels !== undefined && (!strings(labels) || labels.length !== values.length)) return null;
  return values.map((value, i) => ({ value, label: text(Array.isArray(labels) ? labels[i] : undefined) ?? (value || "Пустая строка") }));
}

function titledOptions(value: unknown): Option[] | null {
  if (!Array.isArray(value) || !value.length || value.length > 200) return null;
  const entries = [];
  for (const item of value) {
    const option = record(item);
    if (!option || !onlyKeys(option, ["const", "title"]) || typeof option.const !== "string" || typeof option.title !== "string") return null;
    entries.push({ value: option.const, label: text(option.title) ?? (option.const || "Пустая строка") });
  }
  return new Set(entries.map(option => option.value)).size === entries.length ? entries : null;
}

function parseField(key: string, value: unknown, required: boolean): McpElicitationField | null {
  const field = record(value);
  if (!field || (field.title !== undefined && typeof field.title !== "string") ||
    (field.description !== undefined && typeof field.description !== "string")) return null;
  const base = { key, label: text(field.title) ?? (key || "Поле без имени"), description: text(field.description), required, initial: field.default };
  const allowed = (...keys: string[]) => onlyKeys(field, ["type", "title", "description", "default", ...keys]);
  if (field.type === "string") {
    if (Object.hasOwn(field, "enum") || Object.hasOwn(field, "oneOf")) {
      const choices = allowed("enum", "enumNames") ? options(field.enum, field.enumNames) :
        allowed("oneOf") ? titledOptions(field.oneOf) : null;
      return choices ? { ...base, kind: "select", options: choices } : null;
    }
    const format = field.format;
    if (!allowed("minLength", "maxLength", "format") ||
      (format !== undefined && format !== "email" && format !== "uri" && format !== "date" && format !== "date-time")) return null;
    const size = bounds(field.minLength, field.maxLength, true);
    return size ? { ...base, ...size, kind: "text", format } : null;
  }
  if (field.type === "integer" || field.type === "number") {
    const sizes = bounds(field.minimum, field.maximum);
    return allowed("minimum", "maximum") && sizes ? { ...base, ...sizes, kind: "number", integer: field.type === "integer" } : null;
  }
  if (field.type === "boolean") return allowed() ? { ...base, kind: "boolean" } : null;
  if (field.type === "array" && allowed("items", "minItems", "maxItems")) {
    const items = record(field.items);
    const size = bounds(field.minItems, field.maxItems, true);
    if (!items || !size) return null;
    const choices = items.type === "string" && onlyKeys(items, ["type", "enum"]) ? options(items.enum) :
      onlyKeys(items, ["anyOf"]) ? titledOptions(items.anyOf) : onlyKeys(items, ["oneOf"]) ? titledOptions(items.oneOf) : null;
    return choices ? { ...base, ...size, kind: "multi", options: choices } : null;
  }
  return null;
}

export function parseMcpElicitation(params: unknown): McpElicitation {
  const request = record(params);
  const base = { serverName: text(request?.serverName), message: text(request?.message) };
  const unsupported = { ...base, kind: "unsupported" } as const;
  if (request?.mode === "url" && typeof request.url === "string" && request.url.trim()) return { ...base, kind: "url", url: request.url };
  // openai/form is a distinct, experimental schema. This client does not opt into it.
  if (request?.mode !== "form") return unsupported;
  const schema = record(request.requestedSchema);
  const properties = record(schema?.properties);
  if (schema?.type !== "object" || !properties || !onlyKeys(schema, ["$schema", "type", "properties", "required"]) ||
    (schema.required !== undefined && !strings(schema.required))) return unsupported;
  const fields: McpElicitationField[] = [];
  const required = new Set(schema.required ?? []);
  const entries = Object.entries(properties);
  if (entries.length > 128 || [...required].some(name => !Object.hasOwn(properties, name))) return unsupported;
  for (const [name, definition] of entries) {
    const field = parseField(name, definition, required.has(name));
    if (!field) return unsupported;
    fields.push(field);
  }
  return { ...base, kind: "form", fields };
}

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function formatMatches(format: TextFormat | undefined, value: string) {
  if (format === "email") return /^[^\s@]+@[^\s@]+$/u.test(value);
  if (format === "uri") return !/\s/u.test(value) && URL.canParse(value);
  if (format === "date") return validDate(value);
  if (format === "date-time") return validDate(value.slice(0, 10)) &&
    /^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
  return true;
}

function fieldValue(field: McpElicitationField, raw: McpElicitationDraftValue | undefined): { value?: Value; error?: string } {
  if (field.kind === "multi" && field.required && raw === undefined) raw = [];
  if (raw === undefined || ((field.kind === "text" || field.kind === "number") && typeof raw === "string" && !raw.trim())) {
    return field.required ? { error: "Заполните это поле." } : {};
  }
  if (field.kind === "text" && typeof raw === "string") {
    const length = [...raw].length;
    if (field.min !== undefined && length < field.min) return { error: `Символов должно быть не меньше ${field.min}.` };
    if (field.max !== undefined && length > field.max) return { error: `Символов должно быть не больше ${field.max}.` };
    return formatMatches(field.format, raw) ? { value: raw } : { error: "Проверьте формат значения." };
  }
  if (field.kind === "number") {
    const value = typeof raw === "string" && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) ? Number(raw) : NaN;
    if (!Number.isFinite(value) || (field.integer && !Number.isSafeInteger(value))) return { error: field.integer ? "Введите целое число." : "Введите число." };
    if (field.min !== undefined && value < field.min) return { error: `Минимум — ${field.min}.` };
    if (field.max !== undefined && value > field.max) return { error: `Максимум — ${field.max}.` };
    return { value };
  }
  if (field.kind === "boolean" && typeof raw === "boolean") return { value: raw };
  if (field.kind === "select" && typeof raw === "string" && field.options.some(option => option.value === raw)) return { value: raw };
  if (field.kind === "multi" && Array.isArray(raw) && raw.length === new Set(raw).size &&
    raw.every(value => field.options.some(option => option.value === value))) {
    if (field.min !== undefined && raw.length < field.min) return { error: `Выберите не меньше ${field.min}.` };
    if (field.max !== undefined && raw.length > field.max) return { error: `Выберите не больше ${field.max}.` };
    return { value: raw };
  }
  return { error: "Проверьте выбранное значение." };
}

export function initialMcpDraft(fields: McpElicitationField[]) {
  const draft = new Map<string, McpElicitationDraftValue>();
  for (const field of fields) {
    const seed = field.kind === "number" && finite(field.initial) ? String(field.initial) : field.initial;
    if (typeof seed !== "string" && typeof seed !== "boolean" && !strings(seed)) continue;
    if (fieldValue(field, seed).value !== undefined) draft.set(field.key, seed);
  }
  return draft;
}

export function validateMcpDraft(fields: McpElicitationField[], draft: Draft) {
  const errors = new Map<string, string>();
  const entries: [string, Value][] = [];
  for (const field of fields) {
    const result = fieldValue(field, draft.get(field.key));
    if (result.error) errors.set(field.key, result.error);
    if (result.value !== undefined) entries.push([field.key, result.value]);
  }
  return { errors, content: errors.size ? null : Object.fromEntries(entries) as McpElicitationContent };
}
