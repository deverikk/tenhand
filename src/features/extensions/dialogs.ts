import { createRoot, createSignal } from "solid-js";
import { nameOf, type Extension } from "./extensions";

export type Field =
  | { id: string; label: string; type: "text" | "longText"; value: string; placeholder: string; required: boolean }
  | { id: string; label: string; type: "choice"; options: string[]; value: string }
  | { id: string; label: string; type: "tick"; value: boolean };

export interface Dialog {
  title: string;
  text: string;
  fields: Field[];
  action: string;
  cancel: string | null;
}

export type Values = Record<string, string | boolean>;

interface Open {
  extension: string;
  name: string;
  dialog: Dialog;
  answer(values: Values | null): void;
}

const MOST_FIELDS = 5;
const record = (value: unknown) => (value && typeof value === "object" ? (value as Record<string, unknown>) : {});
const text = (value: unknown, most = 200) =>
  typeof value === "string" || typeof value === "number" ? String(value).slice(0, most) : "";

export function readDialog(given: unknown): Dialog {
  const { title, text: body, fields, action, cancel } = record(given);
  if (!text(title).trim()) throw new Error("A dialog needs a title.");
  const all = Array.isArray(fields) ? fields.map(record) : [];
  if (all.length > MOST_FIELDS) throw new Error(`A dialog has up to ${MOST_FIELDS} fields.`);
  const read = (field: Record<string, unknown>): Field => {
    const base = { id: text(field.id), label: text(field.label) };
    if (!base.id || !base.label) throw new Error("A field needs an id and a label.");
    if (field.type === "tick") return { ...base, type: "tick", value: field.value === true };
    if (field.type === "choice") {
      const options = Array.isArray(field.options) ? field.options.map((option) => text(option)).filter(Boolean) : [];
      if (!options.length) throw new Error(`"${base.label}" needs options.`);
      const value = text(field.value);
      return { ...base, type: "choice", options, value: options.includes(value) ? value : options[0] };
    }
    if (field.type !== undefined && field.type !== "text" && field.type !== "longText") {
      throw new Error(`There is no field of the type "${text(field.type)}".`);
    }
    return {
      ...base,
      type: field.type === "longText" ? "longText" : "text",
      value: text(field.value, 20_000),
      placeholder: text(field.placeholder),
      required: field.required === true,
    };
  };
  return {
    title: text(title),
    text: text(body, 2000),
    fields: all.map(read),
    action: text(action, 30) || "OK",
    cancel: cancel === false ? null : text(cancel, 30) || "Cancel",
  };
}

const [open, setOpen] = createRoot(() => createSignal<Open | null>(null));
export const openDialog = open;

/** One at a time, drawn by Tenhand with the extension's name on it. */
export function showDialog(extension: Extension, given: unknown): Promise<Values | null> {
  const dialog = readDialog(given);
  if (open()) throw new Error("Another dialog is open.");
  return new Promise((resolve) =>
    setOpen({
      extension: extension.id,
      name: nameOf(extension),
      dialog,
      answer(values) {
        setOpen(null);
        resolve(values);
      },
    }),
  );
}

export function closeDialogOf(extension: string) {
  if (open()?.extension === extension) open()!.answer(null);
}
