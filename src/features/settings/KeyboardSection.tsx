import { createMemo, createSignal, For, Show } from "solid-js";
import {
  commands,
  fixedShortcuts,
  keybindingFromEvent,
  keybindingOf,
  keybindingOwner,
  keybindings,
  sameKeybinding,
  type Command,
  type KeybindingOwner,
  type SettingsSectionProps,
} from "../../core";
import { EmptyState } from "../../ui/EmptyState";
import { matchesQuery } from "../../ui/SettingRow";
import { ResetIcon } from "../../ui/commandIcons";
import { KeyboardIcon, SearchIcon } from "./icons";
import "./KeyboardSection.css";

interface Row {
  id: string;
  title: string;
  description?: string;
  category: string;
  command?: Command;
  fixed?: string;
}

const GROUP_ORDER = ["General", "Session", "Message box", "Appearance"];
const ROW_ORDER = [
  "palette.toggle",
  "settings.toggle",
  "session.toggleList",
  "session.new",
  "session.switch",
  "session.current.stop",
  "session.current.approve",
  "session.current.deny",
  "composer.send",
  "composer.newLine",
  "appearance.zoomIn",
  "appearance.zoomOut",
];
const rank = (list: string[], item: string) => (list.includes(item) ? list.indexOf(item) : list.length);

const MODIFIERS = ["Control", "Alt", "Shift", "Meta"];
const plain = (e: KeyboardEvent) => !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey;

function Keys(props: { binding: string; dim?: boolean }) {
  return (
    <For each={props.binding.split(/\+(?!$)/)}>
      {(key) => (
        <kbd class="shortcut-cap" classList={{ dim: props.dim }}>
          {key}
        </kbd>
      )}
    </For>
  );
}

function LockIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </svg>
  );
}

function WarningIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 1.75 14.5 13.5h-13zM8 6.25v3.25M8 11.5h.01" />
    </svg>
  );
}

export function KeyboardSection(props: SettingsSectionProps) {
  const [search, setSearch] = createSignal("");
  const [searchedKeys, setSearchedKeys] = createSignal(false);
  const [findingKeys, setFindingKeys] = createSignal(false);
  const [changedOnly, setChangedOnly] = createSignal(false);
  const [recording, setRecording] = createSignal<string | null>(null);
  const [pending, setPending] = createSignal<string | null>(null);
  const [conflict, setConflict] = createSignal<KeybindingOwner | null>(null);

  const rows = createMemo<Row[]>(() => [
    ...commands
      .known()
      .filter((command) => command.keybinding || keybindings.overridden(command.id))
      .map((command) => ({
        id: command.id,
        title: command.title,
        description: command.description,
        category: command.category ?? "Other",
        command,
      })),
    ...fixedShortcuts
      .all()
      .filter((shortcut) => !shortcut.unlisted)
      .map((shortcut) => ({
        id: shortcut.id,
        title: shortcut.title,
        category: shortcut.category,
        fixed: shortcut.bindings[0],
      })),
  ]);

  const bindingOf = (row: Row) => (row.command ? keybindingOf(row.command) : row.fixed);
  const changed = (row: Row) => !!row.command && keybindings.overridden(row.id);

  const searched = (row: Row) => {
    const text = search().trim();
    if (!text) return true;
    const binding = bindingOf(row);
    if (binding && (sameKeybinding(binding, text) || binding.toLowerCase().includes(text.toLowerCase()))) return true;
    return matchesQuery(text, row.title, row.description, row.category);
  };

  const shown = (row: Row) =>
    matchesQuery(props.query, row.title, row.description, row.category, bindingOf(row)) &&
    searched(row) &&
    (!changedOnly() || changed(row));

  const groups = createMemo(() => {
    const byCategory = new Map<string, Row[]>();
    for (const row of rows().filter(shown)) {
      byCategory.set(row.category, [...(byCategory.get(row.category) ?? []), row]);
    }
    return [...byCategory]
      .sort(([a], [b]) => rank(GROUP_ORDER, a) - rank(GROUP_ORDER, b) || a.localeCompare(b))
      .map(([category, items]) => ({
        category,
        items: items.sort((a, b) => rank(ROW_ORDER, a.id) - rank(ROW_ORDER, b.id)),
      }));
  });

  const focusBinding = (id: string) =>
    queueMicrotask(() => document.querySelector<HTMLElement>(`[data-shortcut="${id}"]`)?.focus());

  const finish = (id: string, refocus = true) => {
    setRecording(null);
    setPending(null);
    setConflict(null);
    if (refocus) focusBinding(id);
  };

  const record = (row: Row, e: KeyboardEvent) => {
    if (plain(e) && e.key === "Tab") return finish(row.id, false);
    e.preventDefault();
    e.stopPropagation();
    if (plain(e) && e.key === "Escape") return finish(row.id);
    if (plain(e) && (e.key === "Backspace" || e.key === "Delete")) {
      keybindings.set(row.id, null);
      return finish(row.id);
    }
    const binding = keybindingFromEvent(e);
    if (!binding) return;
    setPending(binding);
    const owner = keybindingOwner(binding, row.id);
    if (owner) return setConflict(owner);
    keybindings.set(row.id, binding);
    finish(row.id);
  };

  const useAnyway = (row: Row) => {
    const owner = conflict();
    const binding = pending();
    if (!owner || !binding || !("commandId" in owner)) return;
    keybindings.take(row.id, binding, owner.commandId);
    finish(row.id);
  };

  const findKeys = (e: KeyboardEvent) => {
    if (!findingKeys()) return;
    if (plain(e) && e.key === "Tab") return setFindingKeys(false);
    e.preventDefault();
    e.stopPropagation();
    if (plain(e) && e.key === "Escape") return setFindingKeys(false);
    if (MODIFIERS.includes(e.key)) return;
    setSearch(keybindingFromEvent(e) ?? e.key);
    setSearchedKeys(true);
    setFindingKeys(false);
  };

  const emptyText = () => {
    const text = search().trim() || props.query.trim();
    if (!text) return { title: "No shortcut has been changed", body: "Shortcuts you change show up here." };
    if (searchedKeys()) {
      return { title: `Nothing uses ${text}`, body: "These keys are free. Click any shortcut to give it them." };
    }
    return { title: `No shortcut matches "${text}"`, body: "Try other words, or search by pressing the keys." };
  };

  const clearButton = () =>
    search().trim() ? (
      <button
        type="button"
        class="empty-state-button"
        onClick={() => {
          setSearch("");
          setSearchedKeys(false);
        }}
      >
        Clear search
      </button>
    ) : undefined;

  const conflictText = (owner: KeybindingOwner) =>
    "fixed" in owner
      ? ` is fixed for ${owner.title}.`
      : ` already belongs to ${owner.title}. Use it here and ${owner.title} is left without a shortcut.`;

  return (
    <>
      <div class="shortcut-tools">
        <div class="shortcut-search" classList={{ finding: findingKeys() }}>
          <SearchIcon />
          <input
            type="search"
            aria-label="Search shortcuts"
            placeholder={findingKeys() ? "Press the keys to find" : "Search by name or key"}
            value={search()}
            onInput={(e) => {
              setSearch(e.currentTarget.value);
              setSearchedKeys(false);
            }}
          />
          <button
            type="button"
            class="shortcut-find"
            aria-label="Search by pressing keys"
            aria-pressed={findingKeys()}
            onClick={() => setFindingKeys(!findingKeys())}
            onKeyDown={findKeys}
            onBlur={() => setFindingKeys(false)}
          >
            <KeyboardIcon />
            Press keys
          </button>
        </div>
        <div class="shortcut-filter" role="group" aria-label="Show">
          <button type="button" aria-pressed={!changedOnly()} onClick={() => setChangedOnly(false)}>
            All<span class="shortcut-count">{rows().length}</span>
          </button>
          <button type="button" aria-pressed={changedOnly()} onClick={() => setChangedOnly(true)}>
            Changed<span class="shortcut-count">{rows().filter(changed).length}</span>
          </button>
        </div>
      </div>
      <For each={groups()}>
        {(group) => (
          <section class="shortcut-group" aria-label={group.category}>
            <h2 class="settings-cap">{group.category}</h2>
            <ul class="shortcut-rows">
              <For each={group.items}>
                {(row) => {
                  let item!: HTMLLIElement;
                  const live = () => recording() === row.id;
                  return (
                    <li class="shortcut-row" classList={{ live: live() }} ref={item}>
                      <span class="shortcut-name">
                        <b>{row.title}</b>
                        <Show when={row.description}>
                          <span>{row.description}</span>
                        </Show>
                      </span>
                      <Show
                        when={!row.fixed}
                        fallback={
                          <>
                            <span class="shortcut-fixed">
                              <span class="shortcut-lock">
                                <LockIcon />
                                Fixed
                              </span>
                              <Keys binding={row.fixed!} dim />
                            </span>
                            <span class="shortcut-slot" />
                          </>
                        }
                      >
                        <Show when={changed(row) && !live()}>
                          <span class="shortcut-default">
                            {row.command?.keybinding ? `Default ${row.command.keybinding}` : "No default"}
                          </span>
                        </Show>
                        <Show
                          when={live()}
                          fallback={
                            <button
                              type="button"
                              class="shortcut-bind"
                              data-shortcut={row.id}
                              aria-label={`Change shortcut for ${row.title}, now ${bindingOf(row) ?? "not set"}`}
                              onClick={() => {
                                setFindingKeys(false);
                                setRecording(row.id);
                              }}
                            >
                              <Show when={bindingOf(row)} fallback={<span class="shortcut-none">Not set</span>}>
                                {(binding) => <Keys binding={binding()} />}
                              </Show>
                            </button>
                          }
                        >
                          <span
                            class="shortcut-recording"
                            role="status"
                            aria-live="polite"
                            aria-label={`Press the new shortcut for ${row.title}`}
                            tabIndex={0}
                            ref={(el) => queueMicrotask(() => el.focus())}
                            onKeyDown={(e) => record(row, e)}
                            onBlur={(e) => {
                              if (!item.contains(e.relatedTarget as Node | null)) finish(row.id, false);
                            }}
                          >
                            <span class="shortcut-hint">Esc to cancel</span>
                            <Show when={pending()}>{(binding) => <Keys binding={binding()} />}</Show>
                            <span class="shortcut-caret" />
                          </span>
                        </Show>
                        <Show when={changed(row) && !live()} fallback={<span class="shortcut-slot" />}>
                          <button
                            type="button"
                            class="shortcut-reset"
                            data-tip={row.command?.keybinding ? `Reset to ${row.command.keybinding}` : "Reset"}
                            aria-label={`Reset ${row.title}${row.command?.keybinding ? ` to ${row.command.keybinding}` : ""}`}
                            onClick={() => keybindings.reset(row.id)}
                          >
                            <ResetIcon />
                          </button>
                        </Show>
                        <Show when={live() && conflict()}>
                          {(owner) => (
                            <div class="shortcut-conflict" role="alert">
                              <WarningIcon />
                              <p>
                                <b>{pending()}</b>
                                {conflictText(owner())}
                              </p>
                              <button type="button" class="shortcut-button ghost" onClick={() => finish(row.id)}>
                                Cancel
                              </button>
                              <Show when={"commandId" in owner()}>
                                <button type="button" class="shortcut-button primary" onClick={() => useAnyway(row)}>
                                  Use anyway
                                </button>
                              </Show>
                            </div>
                          )}
                        </Show>
                      </Show>
                    </li>
                  );
                }}
              </For>
            </ul>
          </section>
        )}
      </For>
      <Show when={!groups().length}>
        <EmptyState class="shortcut-empty" icon={<KeyboardIcon />} {...emptyText()} action={clearButton()} />
      </Show>
      <div class="shortcut-foot">
        <p>Shortcuts are saved on this device.</p>
        <button
          type="button"
          class="shortcut-button ghost"
          disabled={keybindings.changedCount() === 0}
          onClick={() => keybindings.resetAll()}
        >
          Reset all to defaults
        </button>
      </div>
    </>
  );
}
