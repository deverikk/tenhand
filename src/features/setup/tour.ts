import { commands, shortcutOf } from "../../core";

export interface TourHint {
  text: string;
  /** The command whose shortcut is shown, as the user has set it. */
  command?: string;
  /** Shown when there is no command, or it isn't there yet because its pane never opened. */
  keys?: string;
}

export type TourStepId =
  | "agents"
  | "message"
  | "needsYou"
  | "worktrees"
  | "beside"
  | "review"
  | "board"
  | "loops"
  | "github"
  | "yours"
  | "keys";

export interface TourStep {
  id: TourStepId;
  name: string;
  title: string;
  text: string;
  hints: TourHint[];
}

export const tourSteps: TourStep[] = [
  {
    id: "agents",
    name: "Many agents",
    title: "Run many agents at once",
    text: "Each session is its own agent. Start one, leave it working and start the next. The list shows who is working, who is done and who needs you.",
    hints: [
      { text: "Start a session", command: "session.new" },
      { text: "Go to another session", command: "session.switch" },
      { text: "Right-click a session to open it in split or in its own window" },
    ],
  },
  {
    id: "message",
    name: "Asking",
    title: "Ask, and keep adding",
    text: "Write what you want done. You don't have to wait for the end: add more while Claude works and it picks that up on the way.",
    hints: [
      { text: "Type @ to mention a file, or / for commands and skills" },
      { text: "Hold a message until Claude finishes", keys: "Alt+Enter" },
      { text: "Rewind takes the files, the chat or both back to an earlier message" },
    ],
  },
  {
    id: "needsYou",
    name: "Needs you",
    title: "It asks, you decide",
    text: "Brass always means the same: something needs you. Try it, and answer the request above.",
    hints: [
      { text: "Approve", command: "session.current.approve", keys: "Alt+A" },
      { text: "Deny", command: "session.current.deny", keys: "Alt+D" },
      { text: "The permission mode sets what Claude may do without asking" },
    ],
  },
  {
    id: "worktrees",
    name: "Worktrees",
    title: "A separate copy for each agent",
    text: "A worktree is a second folder of your project, on its own branch. Agents in their own worktrees can't write over each other's work.",
    hints: [
      { text: "Pick New worktree when you start a session" },
      { text: "See every worktree, then merge or remove it", command: "project.showWorktrees" },
    ],
  },
  {
    id: "beside",
    name: "Beside the chat",
    title: "Everything next to the chat",
    text: "Open a terminal, a file or your running app beside the conversation, and drag the tabs to where you want them.",
    hints: [
      { text: "Terminal", command: "terminal.toggle" },
      { text: "Go to a file", command: "session.goToFile" },
      { text: "In the preview, point at what to change. Claude can also start your app and try it there" },
    ],
  },
  {
    id: "review",
    name: "Review",
    title: "Check the work line by line",
    text: "Review shows everything that changed. Comment on a line and send it back: Claude makes the change and answers the comment.",
    hints: [
      { text: "Commit all of it, or only some parts" },
      { text: "Open a pull request", command: "board.openPullRequest" },
    ],
  },
  {
    id: "board",
    name: "The board",
    title: "Hand over a whole list",
    text: "Write tasks as cards. Each one gets its own agent, your checks run when it finishes, and it waits for you in Review.",
    hints: [
      { text: "Drag a card to Running to start it" },
      { text: "Plan first shows you a plan before any code is written" },
      { text: "Choose how many agents work at once. The rest wait in line" },
    ],
  },
  {
    id: "loops",
    name: "Loops",
    title: "Let Claude look for work",
    text: "A loop checks for work every few minutes, such as new issues, and starts Claude only when it finds some.",
    hints: [
      { text: "Set the hours it may run and what it may spend in a day" },
      { text: "Loops that come with a project wait until you allow them" },
    ],
  },
  {
    id: "github",
    name: "GitHub",
    title: "Pull requests in the same window",
    text: "Read, review and merge pull requests here. Turn on Fix by itself, and Claude repairs what goes wrong and pushes it.",
    hints: [
      { text: "Start an agent on an issue, straight from the issue" },
      { text: "Claude never merges or approves by itself" },
    ],
  },
  {
    id: "yours",
    name: "Make it yours",
    title: "Teach it how you work",
    text: "Agent config holds everything Claude is told: instructions, skills, subagents, hooks, connectors and permissions.",
    hints: [
      { text: "Say it once in the instructions, and every session knows it" },
      { text: "Extensions add panes, commands, themes and file icons to Tenhand itself" },
    ],
  },
  {
    id: "keys",
    name: "Shortcuts",
    title: "Three shortcuts to remember",
    text: "Press one to try it. The first finds everything else, so it's the only one you really need.",
    hints: [
      { text: "Change any shortcut in Settings › Keyboard shortcuts" },
      { text: "Take this tour again from Settings › Setup" },
    ],
  },
];

export const PRACTICE = [
  { command: "palette.toggle", text: "Find anything" },
  { command: "session.new", text: "Start a session" },
  { command: "session.goToFile", text: "Go to a file" },
];

export const stepAt = (index: number) => Math.min(tourSteps.length - 1, Math.max(0, index));

export const bindingOf = ({ command, keys }: Pick<TourHint, "command" | "keys">) =>
  command && commands.known().some(({ id }) => id === command) ? shortcutOf(command) : keys;
