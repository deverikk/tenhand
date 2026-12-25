import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
  type Component,
} from "solid-js";
import { Dynamic } from "solid-js/web";
import {
  commands,
  executeCommand,
  keybindingOf,
  matchesKeybinding,
  shortcutOf,
  type Command,
  type CommandOption,
  type PickRequest,
} from "../../core";
import { exitOnClose } from "../../ui/motion";
import { Spinner } from "../../ui/Spinner";
import {
  hasMatch,
  markedParts,
  sessionPlace,
  sessionStatus,
  sessionTitle,
  type SearchHit,
  type SessionSummary,
} from "../session";
import { keyLabel, parseQuery, rank } from "./match";
import "./CommandPalette.css";

const MIXED_SESSIONS = 5;
const SEARCH_SESSIONS = "search-sessions";
const SETTLE_MS = 150;

interface Item {
  key: string;
  label: string;
  detail?: string;
  // Label and detail carry search match marks.
  marked?: boolean;
  hint?: string;
  current?: boolean;
  kind: "session" | "command" | "option";
  icon?: Component;
  sessionId?: string;
  run(): void;
  /** What Ctrl+Enter does instead. */
  runBeside?(): void;
}

interface Group {
  name: string;
  items: Item[];
}

interface Step {
  command: Command;
  options: CommandOption[];
}

const [open, setOpen] = createSignal(false);
const [request, setRequest] = createSignal<PickRequest | null>(null);
export const palette = {
  open,
  toggle: () => {
    setRequest(null);
    setOpen((shown) => !shown);
  },
  close: () => setOpen(false),
  pick: (next: PickRequest) => {
    setOpen(false);
    setRequest(next);
    setOpen(true);
  },
};

export function CommandPalette() {
  return (
    <Show when={open()}>
      <PaletteDialog />
    </Show>
  );
}

function PaletteDialog() {
  const returnTo = document.activeElement as HTMLElement | null;
  const [query, setQuery] = createSignal("");
  const [active, setActive] = createSignal(0);
  const [step, setStep] = createSignal<Step | null>(null);
  const [sessions, setSessions] = createSignal<SessionSummary[]>([]);
  const pick = request();
  const [picking, setPicking] = createSignal(Boolean(pick));
  let released = false;
  let input: HTMLInputElement | undefined;

  executeCommand<SessionSummary[]>("session.list")
    .then((list) =>
      setSessions(list.filter((session) => !session.archivedAt).sort((a, b) => b.updatedAt - a.updatedAt)),
    )
    .catch((error) => console.error("[palette] could not list sessions", error));

  const close = (refocus = true) => {
    palette.close();
    if (refocus && returnTo?.isConnected) returnTo.focus();
  };

  const attempt = (work: () => unknown) => {
    close();
    Promise.resolve()
      .then(work)
      .catch((error) => console.error("[palette] command failed", error));
  };

  const choose = async (command: Command) => {
    if (!command.options) return attempt(() => command.run(undefined));
    try {
      const options = await command.options();
      setStep({ command, options });
      setQuery("");
      setActive(
        Math.max(
          0,
          options.findIndex((option) => option.current),
        ),
      );
      input?.focus();
    } catch (error) {
      console.error("[palette] could not list options", error);
    }
  };

  const commit = () => {
    if (!step()) return;
    const item = items()[active()];
    if (item) item.run();
    else close();
  };
  if (pick) {
    const command = commands.get(pick.id);
    if (!command) queueMicrotask(() => close());
    else
      void choose(command).finally(() => {
        setPicking(false);
        if (!step()) close();
        else if (released) commit();
      });
  }
  if (pick?.held) {
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== pick.held || released) return;
      released = true;
      if (!picking()) commit();
    };
    addEventListener("keyup", onKeyUp, true);
    onCleanup(() => removeEventListener("keyup", onKeyUp, true));
  }

  const commandItems = (text: string): Item[] =>
    rank(
      commands.all().filter((command) => command.palette && (command.enabled?.() ?? true)),
      text,
      (command) => [command.title, command.category],
    ).map((command) => ({
      key: `command:${command.id}`,
      label: command.options ? `${command.title}…` : command.title,
      hint: keybindingOf(command) && keyLabel(keybindingOf(command)!),
      kind: "command",
      icon: command.icon,
      run: () => void choose(command),
    }));

  const searchText = () => {
    const { scope, text } = parseQuery(query());
    return step() || scope === "commands" ? "" : text;
  };
  const [settled, setSettled] = createSignal("");
  let timer: number | undefined;
  createEffect(
    on(searchText, (text) => {
      clearTimeout(timer);
      if (!text) return setSettled("");
      timer = window.setTimeout(() => setSettled(text), SETTLE_MS);
    }),
  );
  onCleanup(() => clearTimeout(timer));
  const [hits] = createResource(
    () => settled() || false,
    (text) => executeCommand<SearchHit[]>("session.search", { query: text }),
  );

  const showSession = (id: string) => () => attempt(() => executeCommand("session.show", { sessionId: id }));

  const showBeside = (id: string) => () => attempt(() => executeCommand("session.showBeside", { sessionId: id }));

  const sessionItems = (text: string, limit: number): Item[] => {
    if (!text) {
      return sessions()
        .slice(0, limit)
        .map((session) => ({
          key: `session:${session.id}`,
          label: sessionTitle(session),
          hint: sessionPlace(session),
          kind: "session",
          sessionId: session.id,
          run: showSession(session.id),
          runBeside: showBeside(session.id),
        }));
    }
    if (hits.error) return [];
    return (hits.latest ?? []).slice(0, limit).map((hit) => ({
      key: `session:${hit.id}`,
      label: hit.title || "Untitled session",
      detail: hasMatch(hit.snippet) ? hit.snippet : undefined,
      marked: true,
      hint: sessionPlace(hit),
      kind: "session",
      sessionId: hit.id,
      run: showSession(hit.id),
      runBeside: showBeside(hit.id),
    }));
  };

  const optionItems = ({ command, options }: Step, text: string): Item[] =>
    rank(options, text, (option) => [option.label]).map((option, index) => ({
      key: `option:${index}:${option.label}`,
      label: option.label,
      detail: option.detail,
      current: option.current,
      kind: "option",
      run: () => attempt(() => command.run(option.args)),
    }));

  const groups = createMemo<Group[]>(() => {
    if (picking()) return [];
    const current = step();
    if (current) return [{ name: current.command.title, items: optionItems(current, query().trim()) }];
    const { scope, text } = parseQuery(query());
    if (scope === "commands" && text && !commandItems(text).length) {
      return [
        {
          name: "Sessions",
          items: [
            {
              key: SEARCH_SESSIONS,
              label: `Search sessions for "${text}"`,
              hint: "Enter",
              kind: "command",
              icon: SessionSearchIcon,
              run: () => {
                setQuery(`# ${text}`);
                setActive(0);
              },
            },
          ],
        },
      ];
    }
    return [
      scope !== "commands" && {
        name: "Sessions",
        items: sessionItems(text, scope === "sessions" ? 50 : MIXED_SESSIONS),
      },
      scope !== "sessions" && { name: "Commands", items: commandItems(text) },
    ].filter((group): group is Group => !!group && group.items.length > 0);
  });

  const items = () => groups().flatMap((group) => group.items);
  const emptyNote = () => {
    if (picking()) return null;
    const typed = step() ? query().trim() : parseQuery(query()).text;
    const quoted = typed ? ` "${typed}"` : "";
    if (items()[0]?.key === SEARCH_SESSIONS) return `No commands match${quoted}.`;
    if (items().length) return null;
    return step() ? `No option matches${quoted}.` : `Nothing matches${quoted}.`;
  };
  const optionId = (index: number) => `palette-option-${index}`;

  const move = (to: number) => {
    const count = items().length;
    if (!count) return;
    const next = (to + count) % count;
    setActive(next);
    document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const toggle = shortcutOf("palette.toggle");
    if (toggle && matchesKeybinding(toggle, e)) close();
    else if (e.key === "Tab" && e.ctrlKey) move(active() + (e.shiftKey ? -1 : 1));
    else if (e.key === "ArrowDown") move(active() + 1);
    else if (e.key === "ArrowUp") move(active() - 1);
    else if (e.key === "Enter") {
      const item = items()[active()];
      if (e.ctrlKey && item?.runBeside) item.runBeside();
      else item?.run();
    } else if (e.key === "Escape") close();
    else if (e.key === "Backspace" && step() && !query()) {
      setStep(null);
      setActive(0);
    } else if (e.key !== "Tab") return;
    e.preventDefault();
  };

  const indexOf = (item: Item) => items().indexOf(item);

  return (
    <>
      <div class="palette-backdrop" onPointerDown={() => close(false)} />
      <div
        class="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        ref={(el) => exitOnClose(el, document.body)}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div class="palette-search">
          <svg class="palette-glyph" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.5 10.5 13.5 13.5" />
          </svg>
          <input
            ref={(el) => {
              input = el;
              queueMicrotask(() => el.focus());
            }}
            type="text"
            role="combobox"
            spellcheck={false}
            autocomplete="off"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={items().length ? optionId(active()) : undefined}
            aria-autocomplete="list"
            aria-label={step() ? step()!.command.title : "Search sessions or run a command"}
            placeholder={step() ? `${step()!.command.title}…` : "Search sessions or run a command"}
            value={query()}
            onInput={(e) => {
              setQuery(e.currentTarget.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
          />
          <kbd class="palette-kbd">Esc</kbd>
        </div>
        <div
          id="palette-list"
          class="palette-list"
          role="listbox"
          aria-label="Results"
          onMouseDown={(e) => e.preventDefault()}
        >
          <Show when={emptyNote()}>
            {(note) => (
              <p class="palette-empty" role="status">
                {note()}
              </p>
            )}
          </Show>
          <For each={groups()}>
            {(group) => (
              <div role="group" aria-label={group.name}>
                <Show when={group.items[0]?.key !== SEARCH_SESSIONS}>
                  <div class="palette-label" aria-hidden="true">
                    {group.name}
                  </div>
                </Show>
                <For each={group.items}>
                  {(item) => (
                    <div
                      id={optionId(indexOf(item))}
                      role="option"
                      class="palette-item"
                      classList={{ active: active() === indexOf(item) }}
                      aria-selected={active() === indexOf(item)}
                      onPointerMove={() => setActive(indexOf(item))}
                      onClick={() => item.run()}
                    >
                      <ItemIcon item={item} />
                      <span class="palette-text">
                        <span class="palette-name">
                          <Text text={item.label} marked={item.marked} />
                        </span>
                        <Show when={item.detail}>
                          {(detail) => (
                            <span class="palette-detail">
                              <Text text={detail()} marked={item.marked} />
                            </span>
                          )}
                        </Show>
                      </span>
                      <Show when={item.hint}>
                        <kbd class="palette-kbd">{item.hint}</kbd>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            )}
          </For>
        </div>
        <div class="palette-foot">
          <span>↑↓ to move</span>
          <span>↵ to {step() ? "choose" : "open"}</span>
          <Show when={items()[active()]?.runBeside}>
            <span>Ctrl ↵ in split</span>
          </Show>
          <Show when={step()} fallback={<span class="palette-scopes">&gt; commands · # sessions</span>}>
            <span class="palette-scopes">Backspace to go back</span>
          </Show>
        </div>
      </div>
    </>
  );
}

function Text(props: { text: string; marked?: boolean }) {
  return (
    <Show when={props.marked} fallback={props.text}>
      <For each={markedParts(props.text)}>{(part) => (part.match ? <mark>{part.text}</mark> : part.text)}</For>
    </Show>
  );
}

function ItemIcon(props: { item: Item }) {
  const status = () => (props.item.sessionId ? sessionStatus(props.item.sessionId) : null);
  return (
    <span class="palette-icon">
      <Switch>
        <Match when={status() === "running"}>
          <Spinner />
        </Match>
        <Match when={status() === "waiting"}>
          <span class="palette-dot" role="img" aria-label="waiting on you" />
        </Match>
        <Match when={props.item.icon}>{(icon) => <Dynamic component={icon()} />}</Match>
        <Match when={props.item.kind === "option" && props.item.current}>
          <svg viewBox="0 0 16 16" role="img" aria-label="current">
            <path d="M3.5 8.5l3 3 6-7" />
          </svg>
        </Match>
      </Switch>
    </span>
  );
}

function SessionSearchIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 4h11M2.5 8h11M2.5 12h7" />
    </svg>
  );
}
