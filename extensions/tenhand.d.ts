/** What an extension can use. `tenhand` is there in every page and script of it, with nothing to import. */
declare const tenhand: Tenhand.Api;

declare namespace Tenhand {
  type Stop = () => void;

  interface Api {
    /**
     * What this page is. `pane` is null in the main script, `messageBox` over the message box and
     * `sidebar.` with the section's id in the sidebar. `data` is what `panes.open` was given.
     */
    ready: Promise<{ id: string; version: string; pane: string | null; data: unknown }>;

    /** Calls `listener` when something happens. Returns a function that stops it. */
    on<Name extends keyof Events>(name: Name, listener: (payload: Events[Name]) => unknown): Stop;

    /** Sends something to the other open pages of this extension, which get it as a "message". */
    send(message: unknown): Promise<void>;

    /**
     * Asks a web address that is under "network" in tenhand-extension.json. Tenhand sends the
     * request, so there is no CORS. `fetch` itself reaches nothing.
     */
    fetch(url: string, options?: FetchOptions): Promise<Reply>;

    /** A notification. Opening it runs `command`, when there is one. Needs "notifications". */
    toast(toast: string | { title: string; body?: string; command?: string; args?: unknown }): Promise<void>;

    commands: {
      /** Runs a command of this extension. Call it in the main script. */
      on(id: string, run: (args: any) => unknown): Stop;
      run(id: string, args?: unknown): Promise<void>;
    };
    panes: {
      /** Opens one of this extension's panes. One that is open gets `data` as an "open" event. */
      open(id: string, data?: unknown): Promise<void>;
      close(id: string): Promise<void>;
    };
    sidebar: {
      /** Fills a section of the sidebar. */
      set(section: string, rows: Row[]): Promise<void>;
      /**
       * Gives a section with a page its height in pixels, up to 240. It starts at 0, which hides it and
       * closes its page, so call it in the main script first.
       */
      resize(section: string, height: number): Promise<void>;
    };
    /** The box you write to Claude in: the one you used last. Nothing here can send what is in it. */
    messageBox: {
      /** What is in it, or null when there is no box. Needs "messageBox.read", as does `mark`. */
      text(): Promise<MessageBoxText | null>;
      /**
       * Underlines words, in place of what this extension underlined before. `version` is that of the
       * text they were found in: false means you wrote on since, and nothing changed.
       */
      mark(marks: Mark[], version: number): Promise<boolean>;
      /** Puts text at the caret, in place of what is selected. Needs "messageBox.write", as does `replace`. */
      insert(text: string): Promise<void>;
      /** False when the text isn't that `version` anymore. */
      replace(change: { start: number; end: number; text: string; version: number }): Promise<boolean>;
      /** Opens or closes the page under "messageBox". Needs "messageBox.draw", as does `shake`. */
      show(on?: boolean): Promise<void>;
      /** Moves the box for a moment, by up to 4 pixels. Does nothing with Reduce motion. */
      shake(strength?: number): Promise<void>;
    };
    badge: {
      /** Marks the extension's icon in the activity bar. */
      set(on: boolean): Promise<void>;
    };
    status: {
      /** A short text in the title bar. Null takes it away. */
      set(status: { text: string; tip?: string; command?: string } | null): Promise<void>;
    };
    dialogs: {
      /**
       * Resolves with what was filled in, or null when it was closed. It only opens after you chose
       * something in this extension.
       */
      show(dialog: Dialog): Promise<Record<string, string | boolean> | null>;
    };
    settings: {
      /** The settings from tenhand-extension.json. For a key, only whether it is set. */
      all(): Promise<Record<string, string | boolean>>;
    };
    /** Kept until the extension is removed. A value can be anything JSON can hold, up to 1 MB. */
    storage: {
      get<Value = unknown>(key: string): Promise<Value | null>;
      set(key: string, value: unknown): Promise<void>;
      remove(key: string): Promise<void>;
      keys(): Promise<string[]>;
    };
    /** Anything that needs a permission asks by itself, so asking beforehand is optional. */
    permissions: {
      has(permission: Permission): Promise<boolean>;
      request(permission: Permission): Promise<boolean>;
    };
    project: {
      /** Needs "project.read". */
      current(): Promise<Project | null>;
    };
    sessions: {
      /** Needs "sessions.read", as do `current` and the session events. */
      list(): Promise<Session[]>;
      current(): Promise<Session | null>;
      /** Needs "chats.read". */
      messages(sessionId: string): Promise<Message[]>;
      /** Shows a session. */
      open(sessionId: string): Promise<void>;
      /** Puts a message in the box of a new session, for you to send. Needs "sessions.start". */
      draft(prompt: string): Promise<void>;
      /** Starts a new session at once, with the project's own settings. Needs "sessions.start". */
      start(prompt: string): Promise<{ sessionId: string }>;
    };
    board: {
      /** Needs "board.read". */
      list(): Promise<Task[]>;
      /** Adds a task to the backlog. Needs "board.write". */
      add(task: { title: string; prompt?: string }): Promise<Task>;
    };
    /** The project's files that git knows. Both need "files.read". */
    files: {
      list(): Promise<string[]>;
      read(path: string): Promise<string>;
    };
    links: {
      /** Opens a web page in your browser. Needs "links.open". */
      open(url: string): Promise<void>;
    };
  }

  interface Events {
    /** Something another page of this extension sent. */
    message: any;
    /** The data `panes.open` was given for a pane that was open already. */
    open: any;
    settings: Record<string, string | boolean>;
    theme: { dark: boolean };
    /** The next four need "sessions.read". */
    "session.started": { sessionId: string };
    "session.finished": { sessionId: string; outcome: "done" | "failed" | "stopped" };
    "session.needsYou": { sessionId: string };
    "session.shown": { sessionId: string };
    /** You wrote something, or went to another box. Needs "messageBox.read". */
    "messageBox.changed": MessageBoxText | null;
    /**
     * You typed. The caret's place is that inside the page over the message box, and the rest is how
     * many letters came and went. Only sent while that page is shown.
     */
    "messageBox.typed": { x: number; y: number; height: number; added: number; removed: number };
    /** Needs "project.read". */
    "project.changed": Project | null;
  }

  type Permission =
    | "sessions.read"
    | "sessions.start"
    | "chats.read"
    | "board.read"
    | "board.write"
    | "project.read"
    | "files.read"
    | "links.open"
    | "notifications"
    | "messageBox.read"
    | "messageBox.write"
    | "messageBox.draw"
    | `network:${string}`;

  interface FetchOptions {
    method?: string;
    /** `{{key:name}}` in a header or a text body becomes that key, which the extension itself never sees. */
    headers?: Record<string, string>;
    /** Anything other than text and bytes is sent as JSON. */
    body?: unknown;
    /** Signs in with a key: as a password when there is a user, or as a bearer token. */
    auth?: { key: string; user?: string };
  }

  interface Reply {
    ok: boolean;
    status: number;
    headers: Headers;
    text(): Promise<string>;
    json(): Promise<any>;
    bytes(): Promise<Uint8Array>;
  }

  interface Row {
    id: string;
    title: string;
    note?: string;
    /** Given to the section's command. */
    args?: unknown;
  }

  interface MessageBoxText {
    text: string;
    caret: number;
    /** Goes up with every change. */
    version: number;
  }

  interface Mark {
    start: number;
    end: number;
    /** A wavy line, or a dotted one. "spelling" when left out. */
    kind?: "spelling" | "hint";
    /** Shown above the choices. */
    tip?: string;
    /** Up to eight. Choosing one puts it in place of the words, without "messageBox.write". */
    choices?: string[];
    /** More to choose from, each running a command of this extension. */
    actions?: { title: string; command: string; args?: unknown }[];
  }

  interface Dialog {
    title: string;
    text?: string;
    /** Up to five. */
    fields?: Field[];
    /** The button that says yes. "OK" when left out. */
    action?: string;
    /** Set to false for a dialog with one button. */
    cancel?: string | false;
  }

  type Field =
    | {
        id: string;
        label: string;
        type?: "text" | "longText";
        value?: string;
        placeholder?: string;
        required?: boolean;
      }
    | { id: string; label: string; type: "choice"; options: string[]; value?: string }
    | { id: string; label: string; type: "tick"; value?: boolean };

  interface Project {
    name: string;
    path: string;
  }

  interface Session {
    id: string;
    title: string;
    project: string | null;
    branch: string | null;
    status: "running" | "waiting" | "idle";
    updatedAt: number;
  }

  interface Message {
    from: "you" | "claude";
    text: string;
  }

  interface Task {
    id: number;
    title: string;
    prompt: string;
    column: string;
    sessionId: string | null;
  }
}
