import { createEffect, createMemo, createSignal, on } from "solid-js";
import { executeCommand } from "../../core";
import { ChatIcon } from "./ChatIcon";
import type { MenuGroup, MenuRow } from "./ComposerMenu";
import { sessionTitle, timeAgo, type SessionSummary } from "./history";
import { iconSvg } from "./linkChips";
import { itemText, mentionData, sessionText } from "./mentionData";
import {
  browse,
  folderPart,
  matchedPart,
  matchItems,
  matchPaths,
  mentionRanges,
  mentionWord,
  nameOf,
  pathMention,
  sessionName,
  writtenAs,
  type GithubItem,
  type MentionKind,
} from "./mentions";
import { samePath } from "./paths";
import { FileIcon, FolderIcon } from "../../ui/commandIcons";
import { FileTypeIcon } from "../../ui/FileTypeIcon";

const EACH = 4;
const MANY = 50;

const LOOK_IN: { kind: MentionKind; label: string }[] = [
  { kind: "files", label: "Files and folders" },
  { kind: "sessions", label: "Sessions" },
  { kind: "pulls", label: "Pull requests" },
  { kind: "issues", label: "Issues" },
];

type Choice =
  | { kind: "path"; path: string }
  | { kind: "look"; look: MentionKind }
  | { kind: "session"; session: SessionSummary }
  | { kind: "item"; item: GithubItem };

interface Part {
  title?: string;
  choices: { choice: Choice; row: MenuRow }[];
  loading?: boolean;
  note?: MenuGroup["note"];
}

const Marked = (props: { text: string; typed: string }) => {
  const [before, match, after] = matchedPart(props.text, props.typed);
  return (
    <>
      {before}
      {match && <mark>{match}</mark>}
      {after}
    </>
  );
};

const GithubIcon = (props: { item: Pick<GithubItem, "kind" | "state"> }) => (
  <span innerHTML={iconSvg(props.item.kind, props.item.state.toLowerCase())} />
);

/** The @ menu of a message box: files, folders, sessions, pull requests and issues. */
export function createMentionMenu(props: {
  text(): string;
  caret(): number;
  folder(): string;
  session?: string;
  /** Files the session read or changed, the last one first. */
  touched(): string[];
  /** Names of what goes along with the message. */
  attached(): string[];
  replace(start: number, end: number, text: string): void;
  addNote(name: string, read: () => Promise<string>): void;
}) {
  const place = () => mentionData.get(props.folder());
  const [shut, setShut] = createSignal(false);
  const [at, setAt] = createSignal(0);
  const [only, setOnly] = createSignal<MentionKind | null>(null);

  const ranges = createMemo(() => mentionRanges(props.text(), (path) => place().paths.has(path), props.attached()));
  const word = createMemo(
    () => {
      const found = mentionWord(props.text(), props.caret());
      const finished =
        ranges().some(({ end }) => end === props.caret()) && !/\/"?$/.test(props.text().slice(0, props.caret()));
      return finished ? null : found;
    },
    null,
    { equals: (a, b) => a?.typed === b?.typed && a?.start === b?.start && a?.end === b?.end },
  );
  const open = () => !!word() && !shut() && !!props.folder();
  const typed = () => word()?.typed ?? "";
  const inside = createMemo(() => (word() ? browse(place().files ?? [], place().folders, typed()) : null));

  createEffect(
    on(
      () => /(^|[\s(])@\S/.test(props.text()) || open(),
      (needed) => needed && mentionData.load(props.folder()),
    ),
  );
  createEffect(
    on([open, only, () => typed() !== ""], ([now, kind, some]) => {
      if (now && (some || kind === "pulls" || kind === "issues")) mentionData.loadGithub(props.folder());
    }),
  );
  createEffect(
    on(word, (now, before) => {
      if (now && before && now.start === before.start) return;
      setShut(false);
      setOnly(null);
    }),
  );

  const pathRow = (path: string, plain = false): Part["choices"][number] => {
    const folder = path.endsWith("/");
    const name = nameOf(path) + (folder ? "/" : "");
    return {
      choice: { kind: "path", path },
      row: {
        id: path,
        icon: (
          <FileTypeIcon path={path} folder={folder ? "closed" : undefined}>
            {folder ? <FolderIcon /> : <FileIcon />}
          </FileTypeIcon>
        ),
        label: plain ? name : <Marked text={name} typed={typed()} />,
        detail: plain ? "" : folderPart(path),
        about: folder ? "Folder" : folderPart(path) || undefined,
        tag: folder ? "→" : undefined,
        tip: path.length > 60 ? path : undefined,
      },
    };
  };
  const sessionRow = (session: SessionSummary): Part["choices"][number] => ({
    choice: { kind: "session", session },
    row: {
      id: session.id,
      icon: <ChatIcon />,
      label: <Marked text={sessionTitle(session)} typed={typed()} />,
      detail: timeAgo(session.updatedAt, Date.now()),
    },
  });
  const itemRow = (item: GithubItem): Part["choices"][number] => ({
    choice: { kind: "item", item },
    row: {
      id: `${item.kind}${item.number}`,
      icon: <GithubIcon item={item} />,
      label: `#${item.number}`,
      detail: <Marked text={item.title} typed={typed()} />,
      about: item.title,
      tag: item.state,
    },
  });

  const touched = () => {
    const root = props.folder().replace(/[\\/]+$/, "");
    return props
      .touched()
      .filter((path) => samePath(path.slice(0, root.length), root))
      .map((path) => path.slice(root.length + 1).replaceAll("\\", "/"))
      .filter((path) => place().paths.has(path));
  };
  const sessions = (limit: number) => {
    const wanted = typed().toLowerCase();
    const mine = (session: SessionSummary) => Number(!!session.folder && samePath(session.folder, props.folder()));
    return mentionData
      .sessions()
      .filter(
        (session) =>
          session.id !== props.session && session.title && sessionTitle(session).toLowerCase().includes(wanted),
      )
      .sort((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt) || mine(b) - mine(a) || b.updatedAt - a.updatedAt)
      .slice(0, limit)
      .map(sessionRow);
  };
  const items = (kind: "pulls" | "issues" | null, limit: number) => {
    const all = place().items.filter((item) => !kind || item.kind === (kind === "pulls" ? "pull" : "issue"));
    return matchItems(all, typed(), limit).map(itemRow);
  };
  const paths = (limit: number): Part[] => {
    const { files, folders } = place();
    if (!files) return [{ title: "Files", choices: [], loading: true }];
    return [
      { title: "Files", choices: matchPaths(files, typed(), limit).map((path) => pathRow(path)) },
      { title: "Folders", choices: matchPaths(folders, typed(), limit).map((path) => pathRow(path)) },
    ];
  };

  const githubNote = () => {
    const state = place().github;
    if (state === "none") return "This folder isn't on GitHub.";
    if (state === "failed") return "GitHub couldn't be reached.";
    if (state !== "signedOut") return undefined;
    return (
      <>
        GitHub isn't connected, so these can't be listed.
        <button
          type="button"
          class="strip-button"
          onClick={() => void executeCommand("settings.open", { section: "account" })}
        >
          Connect
        </button>
      </>
    );
  };
  const github = (kind: "pulls" | "issues"): Part => {
    const choices = items(kind, MANY);
    const title = kind === "pulls" ? "Pull requests" : "Issues";
    const state = place().github;
    const loading = state === "unknown" || state === "asking";
    const none = typed() ? `Nothing called "${typed()}"` : `No open ${title.toLowerCase()}`;
    return { choices, loading, note: githubNote() ?? (choices.length || loading ? undefined : none) };
  };

  const filled = (parts: Part[]) => parts.filter(({ choices, loading, note }) => choices.length || loading || note);
  const nothing = () => ({ choices: [], note: `Nothing called "${typed()}"` });

  const parts = createMemo((): Part[] => {
    if (!word()) return [];
    const folder = inside();
    if (folder) {
      const self = pathRow(folder.folder);
      const rows = folder.paths.map((path) => pathRow(path, true));
      const mention = { ...self, row: { ...self.row, label: "Mention this folder", detail: "", tag: undefined } };
      const choices = folder.filtered ? rows : [mention, ...rows];
      return choices.length ? [{ choices }] : [nothing()];
    }
    const kind = only();
    if (kind === "pulls" || kind === "issues") return [github(kind)];
    let found: Part[];
    if (kind === "sessions") found = filled([{ choices: sessions(MANY) }]);
    else if (kind === "files") found = filled(paths(MANY));
    else if (typed()) {
      const number = /^\d+$/.test(typed());
      const waiting = number && ["unknown", "asking"].includes(place().github);
      const linked = { title: "Pull requests and issues", choices: items(null, EACH), loading: waiting };
      found = filled(
        number ? [linked, ...paths(EACH)] : [...paths(EACH), { title: "Sessions", choices: sessions(EACH) }, linked],
      );
    } else {
      const looks = LOOK_IN.map(({ kind, label }) => ({
        choice: { kind: "look" as const, look: kind },
        row: { id: kind, icon: lookIcon(kind), label },
      }));
      const recent = touched().slice(0, EACH);
      return filled([
        { title: "Used in this session", choices: recent.map((path) => pathRow(path)) },
        { title: "Look in", choices: looks },
      ]);
    }
    return found.length ? found : [typed() ? nothing() : { choices: [], note: "Nothing here yet" }];
  });
  const choices = () => parts().flatMap((part) => part.choices.map(({ choice }) => choice));

  createEffect(
    on([typed, only, () => inside()?.folder, () => choices().length > 0], () => {
      const folder = inside();
      setAt(folder && !folder.filtered && folder.paths.length ? 1 : 0);
    }),
  );

  const enter = (path: string) => {
    const now = word();
    if (now) props.replace(now.start, now.end, path ? pathMention(path, true) : "@");
  };
  const put = (text: string) => {
    const now = word();
    if (now) props.replace(now.start, now.end, `${text} `);
  };
  const pick = (index: number) => {
    const choice = choices()[index];
    if (!choice) return;
    if (choice.kind === "path") return put(pathMention(choice.path));
    if (choice.kind === "look") return void setOnly(choice.look);
    if (choice.kind === "session") {
      const title = sessionTitle(choice.session);
      const name = sessionName(title);
      props.addNote(name, () => sessionText(choice.session.id, title));
      return put(writtenAs(name));
    }
    const { item } = choice;
    const { repo } = place();
    if (!repo) return;
    const name = `#${item.number} ${item.title}`;
    props.addNote(name, () => itemText(repo, item));
    put(writtenAs(name));
  };

  const back = () => {
    const folder = inside()?.folder;
    if (!folder) return void setOnly(null);
    const up = folderPart(folder);
    enter(up ? `${up}/` : "");
  };

  return {
    open,
    ranges,
    at,
    setAt,
    pick,
    groups: (): MenuGroup[] =>
      parts().map(({ choices, ...part }) => ({ ...part, rows: choices.map(({ row }) => row) })),
    count: () => choices().length,
    shut: () => setShut(true),
    /** What the menu shows a part of, with a way back out of it. */
    within: () => {
      const folder = inside()?.folder;
      if (folder) return folder.replace(/\/$/, "");
      const kind = only();
      return kind && (LOOK_IN.find((look) => look.kind === kind)?.label ?? null);
    },
    back,
    /** Going into a folder and out of it. */
    key(e: KeyboardEvent): boolean {
      const choice = choices()[at()];
      const folder = choice?.kind === "path" && choice.path.endsWith("/") && choice.path !== inside()?.folder;
      const atEnd = props.caret() === word()?.end;
      if (folder && (e.key === "Tab" || (e.key === "ArrowRight" && atEnd))) return (enter(choice.path), true);
      const out = inside() ? !inside()!.filtered : only() && !typed();
      if (e.key === "ArrowLeft" && out) return (back(), true);
      return false;
    },
  };
}

function lookIcon(kind: MentionKind) {
  if (kind === "files") return <FileIcon />;
  if (kind === "sessions") return <ChatIcon />;
  return <GithubIcon item={{ kind: kind === "pulls" ? "pull" : "issue", state: "Open" }} />;
}
