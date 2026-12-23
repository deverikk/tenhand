import { createEffect, createMemo, createSignal, on, Show } from "solid-js";
import { commandList } from "./commandList";
import type { MenuGroup } from "./ComposerMenu";
import {
  closestCommand,
  matchCommands,
  ownCommand,
  slashCommands,
  slashWord,
  startedCommand,
  type OwnCommand,
  type SlashCommand,
} from "./slashCommands";

const FRESH_MS = 30_000;

/** The / menu of a message box: what it lists and what choosing does. */
export function createSlashMenu(props: {
  text(): string;
  caret(): number;
  folder(): string;
  own(): readonly OwnCommand[];
  onOwn(command: OwnCommand): void;
  /** Puts text in place of the first `length` characters. */
  replace(length: number, text: string): void;
}) {
  const listed = () => commandList.get(props.folder());
  const commands = createMemo(() => slashCommands(listed().commands ?? [], listed().sources, props.own()));
  const word = createMemo(() => slashWord(props.text(), props.caret()), null, {
    equals: (a, b) => a?.typed === b?.typed && a?.end === b?.end,
  });
  const [shut, setShut] = createSignal(false);
  const [at, setAt] = createSignal(0);
  const open = () => !!word() && !shut() && !!props.folder();
  const waiting = () => !listed().commands && !listed().failed;

  const found = createMemo(() => (word() && listed().commands ? matchCommands(commands(), word()!.typed) : []));
  const guess = createMemo(() =>
    word() && listed().commands && !found().length ? closestCommand(commands(), word()!.typed) : null,
  );
  const rows = () => (guess() ? [guess()!] : found().flatMap((group) => group.commands));

  let loadedAt = 0;
  createEffect(
    on(open, (now) => {
      if (!now || Date.now() - loadedAt < FRESH_MS) return;
      loadedAt = Date.now();
      commandList.load(props.folder());
    }),
  );
  createEffect(on(word, (now) => !now && setShut(false)));
  // A guess is never chosen by Enter alone, which would send something else than what was typed.
  createEffect(on([() => word()?.typed, () => !!guess(), () => rows().length > 0], () => setAt(guess() ? -1 : 0)));

  const row = (command: SlashCommand, detail = command.description) => ({
    id: command.name,
    label: (
      <>
        /{command.name}
        <Show when={command.hint}>
          <span class="composer-menu-hint"> {command.hint}</span>
        </Show>
      </>
    ),
    detail,
    about: command.description,
    tag: command.source,
    tip: command.description.length > 60 ? command.description.slice(0, 300) : undefined,
  });

  const groups = (): MenuGroup[] => {
    if (waiting()) return [{ title: "Commands", rows: [], loading: true }];
    if (!listed().commands) {
      return [
        {
          rows: [],
          note: (
            <>
              Couldn't load the commands. You can still type a name.
              <button type="button" class="strip-button" onClick={() => commandList.load(props.folder())}>
                Try again
              </button>
            </>
          ),
        },
      ];
    }
    const close = guess();
    if (rows().length && !close)
      return found().map(({ title, commands }) => ({ title, rows: commands.map((c) => row(c)) }));
    return [
      { rows: [], note: `No command called /${word()?.typed ?? ""}. Enter sends it as normal text.` },
      ...(close ? [{ rows: [row(close, "Did you mean this one?")] }] : []),
    ];
  };

  const pick = (index: number) => {
    const command = rows()[index];
    const typed = word();
    if (!command || !typed) return;
    const own = command.builtin && ownCommand(`/${command.name}`, props.own());
    if (!own) return props.replace(typed.end, `/${command.name} `);
    props.replace(typed.end, "");
    props.onOwn(own);
  };

  return {
    open,
    groups,
    at,
    setAt,
    pick,
    count: () => rows().length,
    shut: () => setShut(true),
    /** What a message that is only `/name` opens here instead of being sent. */
    ownIn(text: string): OwnCommand | undefined {
      const own = ownCommand(text, props.own());
      return own && commands().find(({ name }) => name === own)?.builtin ? own : undefined;
    },
    started: createMemo(() => startedCommand(commands(), props.text())),
  };
}
