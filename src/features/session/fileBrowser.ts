import { Channel, invoke } from "@tauri-apps/api/core";
import { batch, createMemo, createRoot, createSignal } from "solid-js";
import { events, executeCommand } from "../../core";
import { current } from "./current";
import type { OpenedSession } from "./feature";
import { currentProject } from "./folderState";
import { buildTree, foldersAbove, treeRows, type Listing } from "./fileTree";
import { findFiles, parseAsked, type FoundPlace, type Searched } from "./goToFile";
import { runs } from "./runs";
import { shownFiles } from "./shownFile";

const TYPED_MS = 200;
const RECENT = 20;
const KEPT = 6;

export type LookFor = "name" | "text";

interface Place {
  cwd: string;
  base: string | null;
  branch: string | null;
}

interface TextOptions {
  sameCase: boolean;
  wholeWord: boolean;
  pattern: boolean;
}

async function placeOf(sessionId: string): Promise<Place | null> {
  if (!current.session().saved) {
    const cwd = runs.get(sessionId)?.workingIn || currentProject.folder();
    return cwd ? { cwd, base: null, branch: null } : null;
  }
  const opened = await executeCommand<OpenedSession>("session.open", { sessionId });
  const { worktree, worktreeGone, worktreeBase, worktreeBranch } = opened;
  if (!worktree) return opened.cwd ? { cwd: opened.cwd, base: null, branch: null } : null;
  // Without its worktree a session's folder is the main copy, which isn't what it worked on.
  return { cwd: worktreeGone ? worktree : opened.cwd, base: worktreeBase, branch: worktreeBranch };
}

function createFileBrowser(sessionId: string) {
  const [place, setPlace] = createSignal<Place | null>(null, {
    equals: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  const [listing, setListing] = createSignal<Listing | null>(null);
  const [settled, setSettled] = createSignal(false);
  const [problem, setProblem] = createSignal<string | null>(null);
  const [open, setOpen] = createSignal<ReadonlySet<string>>(new Set());
  const [opened, setOpened] = createSignal<ReadonlyMap<string, readonly string[]>>(new Map());
  const [selected, setSelected] = createSignal<string | null>(null);
  const [showIgnored, setShowIgnored] = createSignal(false);
  const [onlyChanged, setOnlyChanged] = createSignal(false);
  const [recent, setRecent] = createSignal<readonly string[]>([]);
  /** Counts the changes on disk, so that an open file is read again. */
  const [changed, setChanged] = createSignal(0);

  const [lookFor, setLookFor] = createSignal<LookFor>("name");
  const [typed, setTyped] = createSignal<Record<LookFor, string>>({ name: "", text: "" });
  const [options, setOptions] = createSignal<TextOptions>({ sameCase: false, wholeWord: false, pattern: false });
  const [places, setPlaces] = createSignal<readonly FoundPlace[]>([]);
  const [searched, setSearched] = createSignal<Searched | null>(null);
  const [searchProblem, setSearchProblem] = createSignal<string | null>(null);

  const tree = createMemo(() => {
    const now = listing();
    return now && buildTree(now, opened(), onlyChanged());
  });
  const rows = createMemo(() => {
    const now = tree();
    return now ? treeRows(now, open()) : [];
  });
  const lower = createMemo(() => listing()?.files.map((file) => file.toLowerCase()) ?? []);
  const known = createMemo(() => new Set(listing()?.files));
  const asked = () => parseAsked(typed().name);
  const found = createMemo(() => {
    const { files = [], marks = {} } = listing() ?? {};
    return findFiles(files, lower(), asked().words, { marks, recent: recent() });
  });

  let version: string | undefined;
  let reading: Promise<void> | null = null;
  let again = false;

  const openFolder = async (folder: string) => {
    const cwd = place()?.cwd;
    if (!cwd) return;
    try {
      const inside = await invoke<string[]>("list_session_folder", { cwd, folder });
      setOpened((all) => new Map(all).set(folder, inside));
    } catch (error) {
      setOpened((all) => new Map(all).set(folder, []));
      setProblem(String(error));
    }
  };

  const read = async () => {
    try {
      const now = await placeOf(sessionId);
      const before = place();
      setPlace(now);
      if (place() !== before) version = undefined;
      if (!now) return void setListing(null);
      const asked = { cwd: now.cwd, base: now.base, branch: now.branch, ignored: showIgnored(), known: version };
      const answer = await invoke<{ version: string; listing: Listing | null }>("list_session_files", asked);
      const folders = [...opened().keys()].filter((folder) => open().has(folder));
      const inside = await Promise.all(
        folders.map((folder) =>
          invoke<string[]>("list_session_folder", { cwd: now.cwd, folder }).then(
            (paths) => [folder, paths] as const,
            () => null,
          ),
        ),
      );
      batch(() => {
        version = answer.version;
        if (answer.listing) setListing(answer.listing);
        if (opened().size) setOpened(new Map(inside.filter((one) => one !== null)));
        setProblem(null);
      });
    } catch (error) {
      version = undefined;
      batch(() => {
        setListing(null);
        setProblem(String(error));
      });
    } finally {
      setSettled(true);
    }
  };
  /** One at a time: a change that comes meanwhile is read right after. */
  const refresh = (): Promise<void> => {
    if (reading) {
      again = true;
      return reading;
    }
    reading = (async () => {
      do {
        again = false;
        await read();
      } while (again);
    })().finally(() => (reading = null));
    return reading;
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  let run = 0;
  const search = (wait = TYPED_MS) => {
    clearTimeout(timer);
    const mine = ++run;
    batch(() => {
      setSearched(null);
      setSearchProblem(null);
      if (!typed().text) setPlaces([]);
    });
    if (!typed().text) return void invoke("stop_file_search");
    timer = setTimeout(async () => {
      if (!place()) await refresh();
      const cwd = place()?.cwd;
      if (!cwd || mine !== run) return;
      setPlaces([]);
      const onFound = new Channel<FoundPlace[]>();
      onFound.onmessage = (some) => mine === run && setPlaces((all) => [...all, ...some]);
      invoke<Searched>("search_session_files", { cwd, wanted: { text: typed().text, ...options() }, onFound }).then(
        (result) => mine === run && setSearched(result),
        (error: unknown) => {
          if (mine !== run) return;
          setPlaces([]);
          setSearchProblem(String(error));
        },
      );
    }, wait);
  };

  const setFolder = (folder: string, isOpen: boolean) => {
    if (isOpen && tree()?.unlisted.has(folder)) void openFolder(folder);
    setOpen((all) => {
      const next = new Set(all);
      if (isOpen) next.add(folder);
      else next.delete(folder);
      return next;
    });
  };
  const openAll = (paths: readonly string[]) =>
    setOpen((all) => new Set([...all, ...paths.flatMap((path) => foldersAbove(path))]));

  return {
    sessionId,
    place,
    listing,
    settled,
    problem,
    rows,
    refresh,
    changed,
    selected,
    select: (path: string) => void setSelected(path),
    setFolder,
    foldAll: () => void setOpen(new Set<string>()),
    /** Opens the folders down to a file and selects it. False when the tree doesn't have it. */
    reveal(path: string) {
      if (!known().has(path) && !rows().some((row) => row.path === path)) return false;
      batch(() => {
        openAll([path]);
        setSelected(path);
      });
      return true;
    },
    showIgnored,
    toggleIgnored() {
      setShowIgnored((on) => !on);
      void refresh();
    },
    onlyChanged,
    toggleChanged() {
      batch(() => {
        if (setOnlyChanged((on) => !on)) openAll(Object.keys(listing()?.marks ?? {}));
      });
    },
    changes: () => Object.keys(listing()?.marks ?? {}).length,
    markOf: (path: string) => listing()?.marks[path] ?? null,
    noteOpened: (path: string) => setRecent((all) => [path, ...all.filter((other) => other !== path)].slice(0, RECENT)),

    lookFor,
    setLookFor,
    typed: () => typed()[lookFor()],
    setTyped(text: string) {
      const kind = lookFor();
      setTyped((all) => ({ ...all, [kind]: text }));
      if (kind === "text") search();
    },
    asked,
    found,
    options,
    toggleOption(name: keyof TextOptions) {
      setOptions((all) => ({ ...all, [name]: !all[name] }));
      search(0);
    },
    places,
    searched,
    searchProblem,

    show(path: string, line: number | null, quiet: boolean) {
      const cwd = place()?.cwd;
      if (!cwd) return;
      shownFiles.show(sessionId, {
        path: fullPath(cwd, path),
        shown: path,
        outside: false,
        line,
        endLine: null,
        remembered: null,
        folder: cwd,
        quiet,
      });
    },
    fullPath: (path: string) => fullPath(place()?.cwd ?? "", path),

    /** Keeps up with the disk until it's told to stop. */
    follow() {
      let stopped = false;
      let watched = "";
      const id = crypto.randomUUID();
      const onChange = new Channel<null>();
      onChange.onmessage = () => {
        if (stopped) return;
        void refresh();
        setChanged((times) => times + 1);
      };
      const update = async () => {
        await refresh();
        const cwd = place()?.cwd ?? "";
        if (stopped || cwd === watched || problem()) return;
        watched = cwd;
        if (!cwd) return void invoke("unwatch_session_files", { id });
        await invoke("watch_session_files", { id, cwd, onChange }).catch((error) => {
          watched = "";
          console.error("[files] could not watch the folder", error);
        });
        if (stopped) void invoke("unwatch_session_files", { id });
      };
      const now = () => void update();
      const sub = events.on("sidecar.event", ({ payload: event }) => {
        if (event.type !== "session.started" && event.type !== "session.ended") return;
        if (event.payload.sessionId === sessionId) now();
      });
      addEventListener("focus", now);
      now();
      return () => {
        stopped = true;
        sub.dispose();
        removeEventListener("focus", now);
        void invoke("unwatch_session_files", { id });
        void invoke("stop_file_search");
      };
    },
  };
}

const fullPath = (cwd: string, path: string) =>
  `${cwd.replace(/[\\/]+$/, "")}\\${path.replace(/\/$/, "").replaceAll("/", "\\")}`;

export type FileBrowser = ReturnType<typeof createFileBrowser>;

const kept = new Map<string, { browser: FileBrowser; dispose(): void }>();

/** The browser of a session, with its open folders and search as they were left. */
export function fileBrowserOf(sessionId: string): FileBrowser {
  const known = kept.get(sessionId);
  kept.delete(sessionId);
  const mine = known ?? createRoot((dispose) => ({ browser: createFileBrowser(sessionId), dispose }));
  kept.set(sessionId, mine);
  const [oldest] = kept.keys();
  if (kept.size > KEPT) {
    kept.get(oldest)?.dispose();
    kept.delete(oldest);
  }
  return mine.browser;
}

/** Asks the file pane to take the keyboard for finding a file, or text in one. */
export const fileSearch = createRoot(() => {
  const [wanted, setWanted] = createSignal<LookFor | null>(null, { equals: false });
  return { wanted, request: (what: LookFor) => setWanted(what), clear: () => setWanted(null) };
});
