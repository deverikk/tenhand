type Input = Record<string, unknown>;

export type InputEditor =
  { kind: "field"; field: string; label: string; required: boolean } | { kind: "json"; label: string };

const JSON_EDITOR: InputEditor = { kind: "json", label: "Input (JSON)" };

export function inputEditor(toolName: string, input: Input): InputEditor {
  const field = (name: string, label: string, required = false): InputEditor =>
    typeof input[name] === "string" ? { kind: "field", field: name, label, required } : JSON_EDITOR;
  switch (toolName) {
    case "Bash":
    case "PowerShell":
      return field("command", "Command", true);
    case "Write":
      return field("content", "File content");
    case "Edit":
      return field("new_string", "Replace with");
    case "ExitPlanMode":
      return field("plan", "Plan");
    default:
      return JSON_EDITOR;
  }
}

export function editorText(editor: InputEditor, input: Input): string {
  return editor.kind === "field" ? String(input[editor.field]) : JSON.stringify(input, null, 2);
}

export function applyEditorText(
  editor: InputEditor,
  input: Input,
  text: string,
): { input: Input; error?: never } | { error: string; input?: never } {
  if (editor.kind === "field") {
    if (editor.required && !text.trim()) return { error: `${editor.label} can't be empty.` };
    return { input: { ...input, [editor.field]: text } };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { error: `Not valid JSON: ${(error as Error).message}` };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { error: "The input must be a JSON object." };
  }
  return { input: value as Input };
}
