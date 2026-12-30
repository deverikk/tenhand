export type Found = "yes" | "no" | "npm" | "broken";

export interface Tool {
  found: Found;
  version: string | null;
}

export interface Readiness {
  claude: Tool;
  signedIn: boolean | null;
  git: Tool;
  gitBash: boolean;
}

export interface Check {
  id: "claude" | "account" | "git" | "bash";
  state: "ok" | "missing" | "optional" | "unknown" | "waiting";
  title: string;
  note?: string;
  command?: string;
  /** Tenhand can start the sign-in itself. */
  signIn?: boolean;
  page?: string;
}

const CLAUDE_PAGE = "https://code.claude.com/docs/en/setup";
const GIT_PAGE = "https://git-scm.com/downloads/win";

export const INSTALL_CLAUDE = 'powershell -c "irm https://claude.ai/install.ps1 | iex"';
export const INSTALL_GIT = "winget install --id Git.Git -e --source winget";

function claudeCheck({ found, version }: Tool): Check {
  const id = "claude";
  const fix = { command: INSTALL_CLAUDE, page: CLAUDE_PAGE };
  switch (found) {
    case "yes":
      return { id, state: "ok", title: `Claude Code ${version ?? ""}`.trim() };
    case "no":
      return { id, state: "missing", title: "Claude Code isn't installed", note: "It runs your agents.", ...fix };
    case "npm":
      return {
        id,
        state: "missing",
        title: "This Claude Code won't work with Tenhand",
        note: "Its npm install has no claude.exe. Update it, or install the Windows version.",
        ...fix,
      };
    case "broken":
      return {
        id,
        state: "missing",
        title: "Claude Code doesn't start",
        note: "It's on this PC, but gave no answer. Installing it again may help.",
        ...fix,
      };
  }
}

function accountCheck({ claude, signedIn }: Readiness): Check {
  const id = "account";
  if (claude.found !== "yes") {
    return { id, state: "waiting", title: "Sign in to Claude", note: "Needs Claude Code first." };
  }
  if (signedIn) return { id, state: "ok", title: "Signed in to Claude" };
  if (signedIn === null) {
    return {
      id,
      state: "unknown",
      title: "Couldn't check if you're signed in",
      note: "Claude Code may be out of date. Update it, then check again.",
      command: "claude update",
    };
  }
  return {
    id,
    state: "missing",
    title: "You're not signed in to Claude",
    note: "This opens your browser. Tenhand never sees your password.",
    signIn: true,
  };
}

function gitCheck({ found, version }: Tool): Check {
  const id = "git";
  const fix = { command: INSTALL_GIT, page: GIT_PAGE };
  switch (found) {
    case "yes":
      return { id, state: "ok", title: `Git ${version ?? ""}`.trim() };
    case "broken":
      return {
        id,
        state: "missing",
        title: "Git doesn't start",
        note: "It's on this PC, but gave no answer. Installing it again may help.",
        ...fix,
      };
    default:
      return {
        id,
        state: "missing",
        title: "Git isn't installed",
        note: "Worktrees, changes and pull requests need it.",
        ...fix,
      };
  }
}

function bashCheck({ git, gitBash }: Readiness): Check {
  const id = "bash";
  if (gitBash) return { id, state: "ok", title: "Git Bash" };
  if (git.found === "no") return { id, state: "waiting", title: "Git Bash", note: "Comes with Git." };
  return {
    id,
    state: "optional",
    title: "Git Bash isn't installed",
    note: "Optional. Claude uses PowerShell without it. It comes with Git for Windows.",
    command: INSTALL_GIT,
    page: GIT_PAGE,
  };
}

export const checksOf = (found: Readiness): Check[] => [
  claudeCheck(found.claude),
  accountCheck(found),
  gitCheck(found.git),
  bashCheck(found),
];

export const isMissing = (checks: Check[]) => checks.some((check) => check.state === "missing");

export function summary(checks: Check[]) {
  if (isMissing(checks)) return "This PC still needs a few things. Fix them, then check again.";
  return checks.some((check) => check.state === "unknown") ? "Nothing else is missing." : "Everything is ready.";
}

/** What the first launch does: "later" looks again next time, as the answer isn't certain yet. */
export function firstRun(checks: Check[]): "ask" | "done" | "later" {
  if (isMissing(checks)) return "ask";
  return checks.some((check) => check.state === "unknown") ? "later" : "done";
}

export interface SetupState {
  done: boolean;
  welcomed: boolean;
}

export function parseSetup(raw: string | null): SetupState {
  let stored: Partial<SetupState> | null = null;
  try {
    stored = JSON.parse(raw ?? "{}");
  } catch {
    // A damaged value counts as a first start.
  }
  const done = stored?.done === true;
  // Whoever set up before the welcome existed knows the app already.
  return { done, welcomed: typeof stored?.welcomed === "boolean" ? stored.welcomed : done };
}
