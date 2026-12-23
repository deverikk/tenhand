/** What Claude does with a hook's answer. */
export type Answer = "runs" | "adds" | "stops" | "answers" | "goes on";
/** What a hook can be narrowed to at that moment. */
export type Filter = "tool" | "source" | "trigger" | "notice" | "agent" | "compact" | "reason" | "other";

export interface Moment {
  event: string;
  label: string;
  answer: Answer;
  filter?: Filter;
}

/** In the order they come in a session. */
export const MOMENTS: Moment[] = [
  { event: "Setup", label: "Claude Code sets up", answer: "runs", filter: "trigger" },
  { event: "SessionStart", label: "A session starts", answer: "adds", filter: "source" },
  { event: "InstructionsLoaded", label: "Instructions are read", answer: "runs", filter: "other" },
  { event: "UserPromptSubmit", label: "You send a message", answer: "stops" },
  { event: "UserPromptExpansion", label: "You use a command", answer: "stops", filter: "other" },
  { event: "PreSkillShellCommand", label: "Before a skill runs a command", answer: "stops", filter: "other" },
  { event: "PreToolUse", label: "Before a tool runs", answer: "stops", filter: "tool" },
  { event: "PermissionRequest", label: "Claude asks for permission", answer: "answers", filter: "tool" },
  { event: "PermissionDenied", label: "Permission is refused", answer: "runs", filter: "tool" },
  { event: "PostToolUse", label: "After a tool ran", answer: "answers", filter: "tool" },
  { event: "PostToolUseFailure", label: "After a tool failed", answer: "answers", filter: "tool" },
  { event: "PostToolBatch", label: "After several tools ran together", answer: "stops" },
  { event: "Notification", label: "Claude needs you", answer: "runs", filter: "notice" },
  { event: "SubagentStart", label: "A subagent starts", answer: "runs", filter: "agent" },
  { event: "SubagentStop", label: "A subagent finishes", answer: "goes on", filter: "agent" },
  { event: "TaskCreated", label: "A task is added", answer: "stops" },
  { event: "TaskCompleted", label: "A task is done", answer: "stops" },
  { event: "TeammateIdle", label: "A teammate has nothing to do", answer: "goes on" },
  { event: "Elicitation", label: "A connector asks you something", answer: "stops", filter: "other" },
  { event: "ElicitationResult", label: "You answer a connector", answer: "stops", filter: "other" },
  { event: "MessageDisplay", label: "A message is shown", answer: "runs" },
  { event: "PreCompact", label: "Before the conversation is shortened", answer: "stops", filter: "compact" },
  { event: "PostCompact", label: "After the conversation was shortened", answer: "runs", filter: "compact" },
  { event: "PreModelSwitch", label: "Before the model changes", answer: "stops", filter: "other" },
  { event: "PostModelSwitch", label: "After the model changed", answer: "adds", filter: "other" },
  { event: "ConfigChange", label: "Settings change", answer: "stops", filter: "other" },
  { event: "CwdChanged", label: "Claude moves to another folder", answer: "runs" },
  { event: "FileChanged", label: "A watched file changes", answer: "runs", filter: "other" },
  { event: "DirectoryAdded", label: "A folder is added", answer: "runs", filter: "other" },
  { event: "WorktreeCreate", label: "A worktree is made", answer: "stops" },
  { event: "WorktreeRemove", label: "A worktree is removed", answer: "stops" },
  { event: "Interrupt", label: "You interrupt Claude", answer: "runs", filter: "other" },
  { event: "Stop", label: "Claude finishes", answer: "goes on" },
  { event: "StopFailure", label: "Claude stops on an error", answer: "runs", filter: "other" },
  { event: "SessionEnd", label: "A session ends", answer: "runs", filter: "reason" },
];

export const COMMON = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Notification", "Stop"];

export const ANSWERS: Record<Answer, string> = {
  runs: "Only runs",
  adds: "Can add text",
  stops: "Can stop it",
  answers: "Can answer",
  "goes on": "Can make it go on",
};

/** One Claude Code added after this list was written still gets shown. */
export const momentOf = (event: string): Moment =>
  MOMENTS.find((moment) => moment.event === event) ?? { event, label: event, answer: "runs", filter: "other" };

export const momentTitle = (event: string): string => {
  const { label } = momentOf(event);
  if (/^(Before|After) /.test(label) || label === event) return label;
  return `When ${/^Claude/.test(label) ? label : label[0].toLowerCase() + label.slice(1)}`;
};

export const FILTER_CHOICES: Partial<Record<Filter, { value: string; label: string }[]>> = {
  tool: [
    { value: "Edit|Write", label: "Edits" },
    { value: "Bash|PowerShell", label: "Commands" },
    { value: "Read|Grep|Glob", label: "Reading files" },
    { value: "WebSearch|WebFetch", label: "The web" },
  ],
  source: [
    { value: "startup", label: "A new session" },
    { value: "resume", label: "Going on with one" },
    { value: "clear", label: "After clearing" },
    { value: "compact", label: "After shortening" },
  ],
  trigger: [
    { value: "init", label: "The first time" },
    { value: "maintenance", label: "Maintenance" },
  ],
  notice: [
    { value: "permission_prompt", label: "It needs permission" },
    { value: "idle_prompt", label: "It waits for your answer" },
  ],
  compact: [
    { value: "manual", label: "You asked for it" },
    { value: "auto", label: "It got too long" },
  ],
  reason: [
    { value: "clear", label: "Cleared" },
    { value: "logout", label: "Signed out" },
    { value: "prompt_input_exit", label: "Closed" },
  ],
};
