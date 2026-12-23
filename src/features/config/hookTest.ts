import { mainText, type HookEntry } from "./hooks";
import { momentOf } from "./moments";

export interface Sample {
  label: string;
  input: Record<string, unknown>;
}

export interface Tested {
  end: { how: "exited"; code: number } | { how: "stopped" } | { how: "timedOut" };
  said: { output: string[]; errors: string[] };
  seconds: number;
}

/** Claude Code's own limits, for a hook that doesn't set one. */
export const limitOf = ({ event, hook }: HookEntry): number => {
  if (typeof hook.timeout === "number") return hook.timeout;
  if (event === "SessionEnd") return 1.5;
  return ["UserPromptSubmit", "Interrupt", "PreModelSwitch", "PostModelSwitch"].includes(event) ? 30 : 600;
};

/** Whether Claude Code would run a hook written for `matcher` on this one. */
export function matches(matcher: string | null, name: string): boolean {
  if (!matcher || matcher === "*") return true;
  if (/^[\w\-\s,|]+$/.test(matcher)) return matcher.split(/[|,]/).some((part) => part.trim() === name);
  try {
    return new RegExp(matcher).test(name);
  } catch {
    return false;
  }
}

const TOOLS = (folder: string) => [
  {
    label: "Edit to App.tsx",
    name: "Edit",
    input: { file_path: `${folder}\\src\\App.tsx`, old_string: "Hello", new_string: "Hi" },
    response: { filePath: `${folder}\\src\\App.tsx`, success: true },
  },
  {
    label: "New file notes.md",
    name: "Write",
    input: { file_path: `${folder}\\notes.md`, content: "# Notes\n" },
    response: { filePath: `${folder}\\notes.md`, success: true },
  },
  {
    label: "git push origin main",
    name: "Bash",
    input: { command: "git push origin main", description: "Push to main" },
    response: { stdout: "Everything up-to-date", stderr: "", interrupted: false },
  },
  {
    label: "npm test",
    name: "PowerShell",
    input: { command: "npm test", description: "Run the tests" },
    response: { stdout: "12 passed", stderr: "", interrupted: false },
  },
  {
    label: "Reading README.md",
    name: "Read",
    input: { file_path: `${folder}\\README.md` },
    response: { type: "text", file: { filePath: `${folder}\\README.md`, content: "# Project" } },
  },
  {
    label: "Searching for TODO",
    name: "Grep",
    input: { pattern: "TODO", path: folder },
    response: { numFiles: 0, filenames: [] },
  },
  {
    label: "Searching the web",
    name: "WebSearch",
    input: { query: "tauri window events" },
    response: { results: [] },
  },
];

/** What happened, for each kind of moment. The first word is what a matcher is compared with. */
function details(event: string, folder: string): { label: string; match: string; about: Record<string, unknown> }[] {
  const one = (label: string, about: Record<string, unknown>, match = "") => [{ label, match, about }];
  if (momentOf(event).filter === "tool") {
    return TOOLS(folder).map(({ label, name, input, response }) => ({
      label,
      match: name,
      about: {
        tool_name: name,
        tool_input: input,
        tool_use_id: "toolu_test",
        ...(event === "PostToolUse" && { tool_response: response, duration_ms: 120 }),
        ...(event === "PostToolUseFailure" && { error: "It didn't work", is_interrupt: false }),
        ...(event === "PermissionDenied" && { reason: "Not allowed" }),
      },
    }));
  }
  switch (event) {
    case "SessionStart":
      return ["startup", "resume", "clear", "compact"].map((source, index) => ({
        label: ["A new session", "Going on with one", "After clearing", "After shortening"][index],
        match: source,
        about: { source },
      }));
    case "SessionEnd":
      return one("A closed session", { reason: "prompt_input_exit" }, "prompt_input_exit");
    case "UserPromptSubmit":
      return one("“Fix the login page”", { prompt: "Fix the login page" });
    case "Notification":
      return [
        ...one(
          "It needs permission",
          { message: "Claude needs your permission to use Bash", notification_type: "permission_prompt" },
          "permission_prompt",
        ),
        ...one(
          "It waits for your answer",
          { message: "Claude is waiting for your input", notification_type: "idle_prompt" },
          "idle_prompt",
        ),
      ];
    case "Stop":
      return [
        ...one("Claude is done", { stop_hook_active: false, last_assistant_message: "Done." }),
        ...one("Done again, after a hook", { stop_hook_active: true, last_assistant_message: "Fixed." }),
      ];
    case "SubagentStart":
      return one("Explore", { agent_id: "agent_test", agent_type: "Explore" }, "Explore");
    case "SubagentStop":
      return one(
        "Explore",
        {
          stop_hook_active: false,
          agent_id: "agent_test",
          agent_type: "Explore",
          agent_transcript_path: "",
          last_assistant_message: "Found it.",
        },
        "Explore",
      );
    case "PreCompact":
      return ["auto", "manual"].map((trigger) => ({
        label: trigger === "auto" ? "It got too long" : "You asked for it",
        match: trigger,
        about: { trigger, custom_instructions: null },
      }));
    default:
      return one("Only the basics", {});
  }
}

/** Made-up events this hook would run on. When none fits, all that could happen at its moment. */
export function samples({ event, matcher }: HookEntry, folder: string): Sample[] {
  const all = details(event, folder);
  const fitting = all.filter(({ match }) => !match || matches(matcher, match));
  return (fitting.length ? fitting : all).map(({ label, about }) => ({
    label,
    input: {
      session_id: "test",
      transcript_path: "",
      cwd: folder,
      permission_mode: "default",
      hook_event_name: event,
      ...about,
    },
  }));
}

/** What to run, or null for the kinds that aren't commands. */
export const testOf = (entry: HookEntry, plugin: string | null, folder: string, input: string) => ({
  command: mainText(entry),
  args: Array.isArray(entry.hook.args) ? entry.hook.args.map(String) : null,
  shell: typeof entry.hook.shell === "string" ? entry.hook.shell : null,
  seconds: limitOf(entry),
  input,
  folder: folder || null,
  plugin,
});

interface AnswerJson {
  continue?: boolean;
  decision?: unknown;
  hookSpecificOutput?: { permissionDecision?: string; decision?: { behavior?: string }; additionalContext?: string };
}

function answerIn(output: string[]): AnswerJson | null {
  try {
    const answer: unknown = JSON.parse(output.join("\n"));
    return typeof answer === "object" && answer !== null ? (answer as AnswerJson) : null;
  } catch {
    return null;
  }
}

function stopped(event: string, why: boolean): string {
  const told = why ? "is told why" : "isn't told why, as it wrote no reason";
  switch (momentOf(event).answer) {
    case "goes on":
      return `Claude would go on instead of finishing, and ${told}.`;
    case "stops":
      return event === "UserPromptSubmit"
        ? "Stops your message, so Claude never sees it."
        : `Stops ${event === "PreToolUse" ? "the tool" : "it"}. Claude ${told}.`;
    case "answers":
      return `It already happened, so nothing is stopped. Claude ${told}.`;
    default:
      return "Nothing can be stopped at this moment. Claude carries on.";
  }
}

export type Verdict = { tone: "good" | "stops" | "bad"; text: string };

/** What Claude would do with how it ended. */
export function verdict(tested: Tested, entry: HookEntry): Verdict {
  const { end, said } = tested;
  const { event, hook } = entry;
  const anyway =
    hook.onFailure === "block" ? "That stops it, as this hook is set to." : "Claude would carry on anyway.";
  if (end.how === "stopped") return { tone: "bad", text: "You stopped it." };
  if (end.how === "timedOut") return { tone: "bad", text: `Took over ${limitOf(entry)} s, so it was ended. ${anyway}` };
  if (end.code === 2) {
    if (event === "PermissionRequest") {
      return { tone: "bad", text: "This doesn't count as an answer here. You'd still be asked." };
    }
    return {
      tone: "stops",
      text: stopped(
        event,
        said.errors.some((line) => line.trim()),
      ),
    };
  }
  if (end.code !== 0) return { tone: "bad", text: `Broke with code ${end.code}. ${anyway}` };

  const worked = `Worked in ${tested.seconds.toFixed(1)} s.`;
  const answer = answerIn(said.output);
  const permission = answer?.hookSpecificOutput?.permissionDecision ?? answer?.hookSpecificOutput?.decision?.behavior;
  if (answer?.continue === false) return { tone: "stops", text: `${worked} It tells Claude to stop altogether.` };
  if (permission === "deny") return { tone: "stops", text: `${worked} It says no, so this is stopped.` };
  if (answer?.decision === "block") return { tone: "stops", text: `${worked} ${stopped(event, true)}` };
  if (permission === "allow") return { tone: "good", text: `${worked} It lets this run without asking you.` };
  if (permission === "ask") return { tone: "good", text: `${worked} You'd be asked first.` };
  const plain =
    ["SessionStart", "UserPromptSubmit"].includes(event) && !answer && said.output.some((line) => line.trim());
  const read = plain || !!answer?.hookSpecificOutput?.additionalContext;
  return { tone: "good", text: `${worked} Claude would carry on${read ? ", and reads what it wrote" : ""}.` };
}
