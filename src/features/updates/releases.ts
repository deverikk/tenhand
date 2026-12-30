export interface ReleaseNote {
  title: string;
  text: string;
  show?: { label: string; command: string; args?: unknown };
}

export interface Release {
  version: string;
  /** What people would notice, most useful first. */
  notes: ReleaseNote[];
  fixes?: string[];
}

/** Newest first. */
export const releases: Release[] = [
  {
    version: "0.1.0",
    notes: [
      {
        title: "Many sessions at once",
        text: "Run Claude Code in several projects, or several times in one, each in a worktree of its own.",
        show: { label: "New session", command: "session.new" },
      },
      {
        title: "A board for tasks",
        text: "Give a task to an agent and follow it through checks and review to a pull request.",
        show: { label: "Open the board", command: "board.show" },
      },
      {
        title: "Loops",
        text: "Let Claude check for work on its own, and start only when there is some.",
        show: { label: "Show loops", command: "loops.show" },
      },
      {
        title: "GitHub in the same window",
        text: "Review, fix and merge pull requests, and start work from an issue.",
        show: { label: "Pull requests", command: "github.pullRequests" },
      },
      {
        title: "Everything Claude is told",
        text: "Read and edit instructions, skills, hooks, permissions and connectors in one place.",
        show: { label: "Agent config", command: "config.open" },
      },
      {
        title: "Extensions",
        text: "Add panes, commands, themes and file icons to Tenhand, or build your own.",
        show: { label: "Open extensions", command: "extensions.open" },
      },
    ],
  },
];
