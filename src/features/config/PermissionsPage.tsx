import { createMemo, createSignal, For, Show } from "solid-js";
import { executeCommand } from "../../core";
import { askConfirm } from "../../ui/confirm";
import { Strip } from "../../ui/Strip";
import { projectFor, type MenuAction } from "../session";
import { samePath } from "../session/paths";
import { configProject } from "./configProject";
import { MoreMenu, openFile } from "./Editing";
import { CrossIcon, FolderIcon, PlusIcon, SearchIcon } from "./icons";
import { keepFresh } from "./pageHelpers";
import {
  beatenBy,
  describeRule,
  kindLabel,
  KINDS,
  ruleKey,
  ruleMistake,
  tooWide,
  tryOut,
  verdictText,
  type Entry,
  type ExtraFolder,
  type Kind,
  type Rule,
} from "./permissions";
import { permissionStore as store } from "./permissionStore";
import { RuleDialog } from "./RuleDialog";
import { SuggestDialog } from "./SuggestDialog";
import "./Config.css";

export function PermissionsPage() {
  keepFresh(store.refresh);
  let page!: HTMLDivElement;
  const [failed, setFailed] = createSignal("");
  const [trying, setTrying] = createSignal("");
  const [pointed, setPointed] = createSignal<string | null>(null);
  const [dialog, setDialog] = createSignal<{ kind: Kind; change?: Rule } | null>(null);
  const [suggesting, setSuggesting] = createSignal(false);
  const project = () => projectFor(configProject.folder()).name;
  const isWaiting = (rule: Rule) =>
    !store.trusted() && rule.kind === "allow" && rule.origin === "project" && !rule.private;
  const counting = createMemo(() =>
    store.rules().filter((rule) => !isWaiting(rule) && !ruleMistake(rule.rule, rule.kind)),
  );
  const verdict = createMemo(() => tryOut(trying(), counting()));

  const attempt = async (work: () => Promise<unknown>) => {
    setFailed("");
    try {
      await work();
    } catch (reason) {
      setFailed(reason instanceof Error ? reason.message : String(reason));
    }
  };
  const whose = (one: Rule | ExtraFolder) => (one.private ? "Private" : one.origin === "yours" ? "Yours" : project());
  const whoseTip = (one: Rule | ExtraFolder) => store.places().find(({ file }) => samePath(file, one.file))?.note;

  const show = (rule: Rule) => {
    setPointed(ruleKey(rule));
    [...page.querySelectorAll<HTMLElement>("[data-rule]")]
      .find(({ dataset }) => dataset.rule === ruleKey(rule))
      ?.scrollIntoView({ block: "nearest" });
  };
  const remove = async (rule: Rule, sureAlready: boolean) => {
    const after = { deny: "Claude may do it again.", ask: "Claude may stop asking.", allow: "Claude may ask again." };
    const sure =
      sureAlready ||
      (await askConfirm({
        title: `Remove ${rule.rule}?`,
        body: `${after[rule.kind]} ${rule.origin === "project" && !rule.private ? "It's gone for everyone who has the project." : ""}`,
        action: "Remove",
        danger: true,
      }));
    if (sure) await attempt(() => store.change([rule], []));
  };
  const move = async (rule: Rule, kind: Kind) => {
    const wide = kind === "allow" ? tooWide(rule.rule) : null;
    const sure = !wide || (await askConfirm({ title: wide.title, body: wide.body, action: wide.action, danger: true }));
    if (sure) await attempt(() => store.change([rule], [{ ...rule, kind }]));
  };
  const actions = (rule: Rule): MenuAction[] => [
    { label: "Edit…", run: () => setDialog({ kind: rule.kind, change: rule }) },
    ...KINDS.filter(({ kind }) => kind !== rule.kind).map(({ kind, label }) => ({
      label: `Move to ${label}`,
      run: () => void move(rule, kind),
    })),
    { label: "Open the file", run: () => void attempt(() => openFile(rule.file)) },
    { label: "Remove…", danger: true, run: () => void remove(rule, false) },
  ];
  const addFolder = async () => {
    const picked = await executeCommand<string | null>("session.chooseFolder", {
      defaultPath: configProject.folder() || undefined,
    });
    if (!picked) return;
    const entry: Entry = { file: store.places()[0].file, kind: "additionalDirectories", rule: picked };
    await attempt(() => store.change([], [entry]));
  };

  const Row = (row: { rule: Rule }) => {
    const winner = () => beatenBy(row.rule, counting());
    const mistake = () => ruleMistake(row.rule.rule, row.rule.kind);
    const wide = () => (row.rule.kind === "allow" ? tooWide(row.rule.rule) : null);
    const note = () => {
      if (mistake()) return `Never counts: ${mistake()}`;
      if (winner()) return `Never counts: ${kindLabel(winner()!.kind)} has ${winner()!.rule}`;
      if (isWaiting(row.rule)) return "Doesn't count until you trust this project in Claude Code";
      return wide() && `${wide()!.title}. Auto mode leaves it out`;
    };
    const dead = () => !!mistake() || !!winner();
    const decides = () => verdict()?.rule && ruleKey(verdict()!.rule!) === ruleKey(row.rule);
    return (
      <li
        data-rule={ruleKey(row.rule)}
        classList={{ dead: dead(), decides: !!decides() || pointed() === ruleKey(row.rule) }}
      >
        <span class="config-rule-text">
          <span class="config-mono">{row.rule.rule}</span>
          <Show when={note()}>
            <span class="config-hint">
              <Show when={!dead() && wide()}>
                <span class="config-tone bad" aria-hidden="true" />
              </Show>
              {note()}
            </span>
          </Show>
        </span>
        <Show when={!dead()}>
          <span class="config-hint config-rule-about">{describeRule(row.rule)}</span>
        </Show>
        <Show when={winner()}>
          <button type="button" class="strip-button quiet" onClick={() => show(winner()!)}>
            Show
          </button>
        </Show>
        <span class="config-whose" data-tip={whoseTip(row.rule)}>
          {whose(row.rule)}
        </span>
        <Show when={winner() && !mistake()} fallback={<MoreMenu label={row.rule.rule} actions={actions(row.rule)} />}>
          <button
            type="button"
            class="config-icon-button"
            aria-label={`Remove ${row.rule.rule}`}
            data-tip="Remove"
            onClick={() => void remove(row.rule, true)}
          >
            <CrossIcon />
          </button>
        </Show>
      </li>
    );
  };

  return (
    <div class="config-page">
      <section class="config-detail" aria-label="Permissions" ref={page}>
        <header>
          <span class="config-title">
            <b>Permissions</b>
            <span>What Claude may do without asking</span>
          </span>
          <button type="button" class="strip-button quiet" onClick={() => setSuggesting(true)}>
            Suggest rules…
          </button>
          <button type="button" class="strip-button" onClick={() => setDialog({ kind: "allow" })}>
            Add a rule…
          </button>
        </header>
        <div class="config-strips">
          <For each={store.broken()}>
            {({ file, line }) => (
              <Strip
                failed
                title={`Claude can't read ${file.replace(/^.*[\\/]/, "")}`}
                body={`There's a mistake on line ${line}. Hooks and rules in it are off.`}
              >
                <button type="button" class="strip-button" onClick={() => void attempt(() => openFile(file))}>
                  Open the file
                </button>
              </Strip>
            )}
          </For>
          <Show when={failed()}>
            <Strip failed title="That didn't work" body={failed()} onDismiss={() => setFailed("")} />
          </Show>
          <Show when={store.error()}>
            {(error) => (
              <Strip failed title="Couldn't read the rules" body={error()}>
                <button type="button" class="strip-button" onClick={() => void store.refresh()}>
                  Try again
                </button>
              </Strip>
            )}
          </Show>
        </div>
        <div class="config-body config-permissions">
          <div class="config-field">
            <div class="config-test">
              <SearchIcon />
              <input
                type="text"
                class="config-input mono"
                aria-label="Command or web address to try"
                placeholder="Try a command or a web address to see what would happen"
                spellcheck={false}
                value={trying()}
                onInput={(e) => {
                  setPointed(null);
                  setTrying(e.currentTarget.value);
                }}
              />
            </div>
            <div class="config-verdict" role="status">
              <Show when={verdict()}>
                {(found) => (
                  <>
                    <b>{verdictText(found()).title}</b> <span class="config-hint">{verdictText(found()).why}</span>
                  </>
                )}
              </Show>
            </div>
          </div>
          <For each={KINDS}>
            {({ kind, label, order }) => {
              const rules = () => store.rules().filter((rule) => rule.kind === kind);
              return (
                <section class="config-rule-list" aria-label={label}>
                  <h3>
                    {label}
                    <span class="config-hint">{order}</span>
                    <button
                      type="button"
                      class="config-icon-button"
                      aria-label={`Add to ${label}`}
                      data-tip={`Add to ${label}`}
                      onClick={() => setDialog({ kind })}
                    >
                      <PlusIcon />
                    </button>
                  </h3>
                  <Show when={rules().length} fallback={<p class="config-hint">Nothing yet</p>}>
                    <ul>
                      <For each={rules()}>{(rule) => <Row rule={rule} />}</For>
                    </ul>
                  </Show>
                </section>
              );
            }}
          </For>
          <p class="config-note">Anything that isn't listed follows the permission mode in the message box.</p>
          <section class="config-rule-list" aria-label="Also allowed">
            <h3>
              Also allowed
              <span class="config-hint">Folders outside the project</span>
              <button type="button" class="strip-button" onClick={() => void addFolder()}>
                Add a folder…
              </button>
            </h3>
            <Show when={store.folders().length} fallback={<p class="config-hint">Nothing yet</p>}>
              <ul>
                <For each={store.folders()}>
                  {(folder) => (
                    <li>
                      <Show when={folder.exists} fallback={<span class="config-tone bad" aria-hidden="true" />}>
                        <FolderIcon />
                      </Show>
                      <span class="config-rule-text">
                        <span class="config-mono">{folder.rule}</span>
                        <Show when={!folder.exists}>
                          <span class="config-hint">It isn't there</span>
                        </Show>
                      </span>
                      <span class="config-whose" data-tip={whoseTip(folder)}>
                        {whose(folder)}
                      </span>
                      <button
                        type="button"
                        class="config-icon-button"
                        aria-label={`Remove ${folder.rule}`}
                        data-tip="Remove"
                        onClick={() => void attempt(() => store.change([folder], []))}
                      >
                        <CrossIcon />
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </section>
        </div>
      </section>
      <Show when={suggesting()}>
        <SuggestDialog rules={counting()} onClose={() => setSuggesting(false)} />
      </Show>
      <Show when={dialog()}>
        {(open) => <RuleDialog kind={open().kind} change={open().change} onClose={() => setDialog(null)} />}
      </Show>
    </div>
  );
}
