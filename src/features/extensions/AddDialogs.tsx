import { invoke } from "@tauri-apps/api/core";
import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import {
  createResource,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  onMount,
  Show,
  type Component,
  type JSX,
} from "solid-js";
import { Dynamic, Portal } from "solid-js/web";
import { executeCommand } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { exitDialog } from "../../ui/motion";
import { trapFocus } from "../config/dialog";
import { repoAccounts } from "../session/repoAccounts";
import {
  accessList,
  compareVersions,
  FILE,
  idFrom,
  initials,
  isId,
  newAccess,
  partsOf,
  type Access,
  type Look,
  type Manifest,
  type Part,
} from "./extensions";
import { extensionStore as store } from "./extensionStore";
import { AccessIcon, CommandIcon, GlobeIcon, MenuIcon, PaneIcon, PromptIcon, SettingIcon } from "./icons";
import { FileIcon, ThemeIcon } from "../../ui/commandIcons";
import "../../ui/Confirm.css";
import "../config/Config.css";
import "./Extensions.css";

const PART_ICONS: Record<Part["kind"], Component> = {
  pane: PaneIcon,
  command: CommandIcon,
  menu: MenuIcon,
  sidebar: MenuIcon,
  setting: SettingIcon,
  theme: ThemeIcon,
  icons: FileIcon,
  messageBox: PromptIcon,
};

export const Tile = (props: { name: string }) => (
  <span class="extension-tile" aria-hidden="true">
    {initials(props.name)}
  </span>
);

export function DialogBox(props: { title: JSX.Element; wide?: boolean; onClose(): void; children: JSX.Element }) {
  let box!: HTMLDivElement;
  const title = createUniqueId();
  const returnTo = document.activeElement as HTMLElement | null;
  onMount(() => (box.querySelector<HTMLElement>("input") ?? box).focus());
  onCleanup(() => returnTo?.focus());
  return (
    <Portal>
      <div class="confirm-layer" ref={exitDialog} onKeyDown={(e) => trapFocus(e, box, props.onClose)}>
        <div class="confirm-scrim" onPointerDown={() => props.onClose()} />
        <div
          class="confirm config-add"
          classList={{ "extension-wide": props.wide }}
          role="dialog"
          aria-modal="true"
          aria-labelledby={title}
          tabIndex={-1}
          ref={box}
        >
          <h2 id={title}>{props.title}</h2>
          {props.children}
        </div>
      </div>
    </Portal>
  );
}

const Rows = (props: { rows: { icon: Component; title: string; note: string }[] }) => (
  <ul class="extension-rows">
    <For each={props.rows}>
      {(row) => (
        <li>
          <Dynamic component={row.icon} />
          <span>
            {row.title}
            <small>{row.note}</small>
          </span>
        </li>
      )}
    </For>
  </ul>
);

const accessRows = (access: Access[]) =>
  access.map(({ host, title, why }) => ({ icon: host ? GlobeIcon : AccessIcon, title, note: `“${why}”` }));

function problemOf(reason: unknown): string {
  if (typeof reason === "string") return reason;
  const { kind, message, until } = (reason ?? {}) as { kind?: string; message?: string; until?: number };
  switch (kind) {
    case "badLink":
      return "That isn't a link to a GitHub repository.";
    case "badFile":
      return "Only a folder or a .zip can be added.";
    case "nothing":
      return `There's no extension here. It needs a ${FILE} file.`;
    case "offline":
      return "GitHub can't be reached. Check your connection.";
    case "rateLimited":
      return `GitHub asks to wait until ${new Date(until ?? Date.now()).toLocaleTimeString([], { timeStyle: "short" })}.`;
    default:
      return message ?? String(reason);
  }
}

/** The repository in a link that couldn't be opened, and whether anyone is signed in to try. */
function hiddenRepo(reason: unknown): Hidden | null {
  const { kind, repo, signedIn } = (reason ?? {}) as { kind?: string } & Partial<Hidden>;
  return kind === "noAccess" && repo ? { repo, signedIn: !!signedIn } : null;
}

interface Hidden {
  repo: string;
  signedIn: boolean;
}

function NoAccess(props: Hidden & { onRetry(): void; onLeave(): void }) {
  const { repo, signedIn } = props;
  const [busy, setBusy] = createSignal(false);
  const [problem, setProblem] = createSignal("");
  const [access] = createResource(async () => {
    if (!signedIn) return { login: null, others: [] };
    const [account, able] = await Promise.all([
      invoke<{ login: string | null }>("github_repo_account", { repo }).catch(() => ({ login: null })),
      invoke<string[]>("github_who_can", { repo }).catch(() => []),
    ]);
    return { login: account.login, others: able.filter((one) => one !== account.login) };
  });
  const text = ({ login, others }: { login: string | null; others: string[] }) => {
    if (!signedIn) return `${repo} is private or doesn't exist. If it's private, sign in to GitHub first.`;
    const cant = `${login ?? "Your GitHub account"} can't see ${repo}`;
    return others.length ? `${cant}. ${others.join(" and ")} can.` : `${cant}, or it doesn't exist.`;
  };
  const use = async (login: string) => {
    setBusy(true);
    try {
      await repoAccounts.use(repo, login);
      props.onRetry();
    } catch (reason) {
      setProblem(String(reason));
      setBusy(false);
    }
  };
  return (
    <Show when={access()}>
      {(found) => (
        <div class="extension-no-access" role="alert">
          <p class="config-hint bad extension-problem">{problem() || text(found())}</p>
          <For
            each={found().others}
            fallback={
              <button
                type="button"
                class="strip-button"
                onClick={() => {
                  props.onLeave();
                  void executeCommand("settings.open", { section: "account" });
                }}
              >
                {signedIn ? "GitHub accounts…" : "Sign in…"}
              </button>
            }
          >
            {(login) => (
              <button type="button" class="strip-button" disabled={busy()} onClick={() => void use(login)}>
                Use {login}
              </button>
            )}
          </For>
        </div>
      )}
    </Show>
  );
}

export type From = { kind: "link" } | { kind: "file"; path: string } | { kind: "folder"; path: string };

export function AddDialog(props: { from: From; onClose(): void; onAdded(): void }) {
  const [link, setLink] = createSignal("");
  const [look, setLook] = createSignal<Look | null>(null);
  const [problem, setProblem] = createSignal("");
  const [hidden, setHidden] = createSignal<Hidden | null>(null);
  const [busy, setBusy] = createSignal(false);
  const find = async (from: string) => {
    if (busy() || !from.trim()) return;
    setBusy(true);
    setProblem("");
    setHidden(null);
    try {
      setLook(
        props.from.kind === "folder"
          ? await invoke<Look>("look_in_extension_folder", { folder: from })
          : await invoke<Look>("look_in_extension", { from }),
      );
    } catch (reason) {
      const repo = hiddenRepo(reason);
      if (repo) setHidden(repo);
      else setProblem(problemOf(reason));
    } finally {
      setBusy(false);
    }
  };
  if (props.from.kind !== "link") void find(props.from.path);

  return (
    <Show
      when={look()}
      fallback={
        <DialogBox
          title={
            props.from.kind === "link"
              ? "Add from a link or file"
              : problem()
                ? "This extension can't be added"
                : "Looking inside…"
          }
          onClose={props.onClose}
        >
          <div class="config-dialog">
            <Show when={props.from.kind === "link"}>
              <label class="config-field">
                <span class="config-label">Link</span>
                <input
                  type="text"
                  class="config-input mono"
                  spellcheck={false}
                  placeholder="github.com/owner/repository"
                  value={link()}
                  onInput={(e) => setLink(e.currentTarget.value)}
                  onKeyDown={(e) => e.key === "Enter" && void find(link())}
                />
                <span class="config-hint">
                  A GitHub repository or a folder in one. Private ones work if your account can see them.
                </span>
              </label>
              <button
                type="button"
                class="strip-button extension-start"
                onClick={async () => {
                  const file = await pickFolder({ filters: [{ name: "Zip", extensions: ["zip"] }] });
                  if (typeof file === "string") void find(file);
                }}
              >
                Choose a .zip…
              </button>
            </Show>
            <Show when={problem()}>
              <p class="config-hint bad extension-problem" role="alert">
                {problem()}
              </p>
            </Show>
            <Show when={hidden()} keyed>
              {(one) => <NoAccess {...one} onRetry={() => void find(link())} onLeave={props.onClose} />}
            </Show>
          </div>
          <div class="confirm-foot">
            <Show when={busy()}>
              <Spinner />
            </Show>
            <button type="button" class="confirm-cancel" onClick={() => props.onClose()}>
              {props.from.kind === "link" ? "Cancel" : "Close"}
            </button>
            <Show when={props.from.kind === "link"}>
              <button
                type="button"
                class="confirm-action"
                disabled={busy() || !link().trim()}
                onClick={() => void find(link())}
              >
                Look inside
              </button>
            </Show>
          </div>
        </DialogBox>
      }
    >
      {(found) => <LookDialog look={found()} onClose={props.onClose} onAdded={props.onAdded} />}
    </Show>
  );
}

export function LookDialog(props: { look: Look; onClose(): void; onAdded(): void }) {
  const manifest = () => props.look.manifest;
  return (
    <Show when={manifest()} fallback={<Refused look={props.look} onClose={props.onClose} />}>
      {(inside) => <Inside look={props.look} manifest={inside()} onClose={props.onClose} onAdded={props.onAdded} />}
    </Show>
  );
}

function Refused(props: { look: Look; onClose(): void }) {
  const newer = () => props.look.problem?.kind === "newerTenhand";
  const message = () => (props.look.problem?.kind === "broken" ? props.look.problem.message : "");
  return (
    <DialogBox title={newer() ? "It needs a newer Tenhand" : "This extension can't be added"} onClose={props.onClose}>
      <Show
        when={newer()}
        fallback={
          <>
            <p>
              There's a mistake in <span class="config-mono">{FILE}</span>.
            </p>
            <div class="config-dialog">
              <p class="extension-code" role="alert">
                {message()}
              </p>
            </div>
          </>
        }
      >
        <p>It uses things this version doesn't have yet. Update Tenhand, then add it again.</p>
      </Show>
      <div class="confirm-foot">
        <Show when={!newer()}>
          <button
            type="button"
            class="confirm-cancel"
            onClick={() => void navigator.clipboard.writeText(`${FILE}: ${message()}`)}
          >
            Copy message
          </button>
        </Show>
        <button type="button" class="confirm-cancel" onClick={() => props.onClose()}>
          Close
        </button>
        <Show when={newer()}>
          <button
            type="button"
            class="confirm-action"
            onClick={() => {
              props.onClose();
              void executeCommand("updates.check");
            }}
          >
            Check for updates
          </button>
        </Show>
      </div>
    </DialogBox>
  );
}

function Inside(props: { look: Look; manifest: Manifest; onClose(): void; onAdded(): void }) {
  const { look, manifest } = props;
  const [busy, setBusy] = createSignal(false);
  const [problem, setProblem] = createSignal("");
  const mine = store.get(manifest.id);
  const have = look.installed;
  const blocked = look.linked
    ? have !== null && `You have ${manifest.name} already. Remove that one first to work on this folder.`
    : mine?.linked && `You have ${manifest.name} loaded from a folder. Remove that one first.`;
  const order = have === null ? 0 : compareVersions(manifest.version, have);
  const updating = !look.linked && have !== null;
  const more = updating ? newAccess(mine?.manifest ?? null, manifest) : [];
  const action = look.linked
    ? "Load"
    : !updating
      ? "Add"
      : more.length
        ? "Agree and update"
        : order < 0
          ? `Use ${manifest.version} instead`
          : order > 0
            ? "Update"
            : "Add it again";
  const add = async () => {
    setBusy(true);
    setProblem("");
    try {
      await store.add(look);
      props.onAdded();
      props.onClose();
    } catch (reason) {
      setProblem(String(reason));
      setBusy(false);
    }
  };
  return (
    <DialogBox
      wide
      title={
        <span class="extension-head">
          <Tile name={manifest.name} />
          <span>
            {updating && order > 0 ? `Update ${manifest.name}` : manifest.name}
            <small>
              {updating && have
                ? order === 0
                  ? `Version ${have}, which you have already`
                  : `${have} to ${manifest.version}`
                : `Version ${manifest.version}${manifest.author ? ` · by ${manifest.author}` : ""}`}
            </small>
          </span>
        </span>
      }
      onClose={props.onClose}
    >
      <Show when={manifest.description}>
        <p>{manifest.description}</p>
      </Show>
      <p class="config-mono extension-source">{look.linked ? look.source : (look.url ?? look.source)}</p>
      <div class="config-dialog">
        <Show when={more.length}>
          <div class="extension-new">
            <b>It wants {more.length === 1 ? "1 new thing" : `${more.length} new things`}</b>
            <Rows rows={accessRows(more)} />
            <span class="extension-muted">
              Agreeing doesn't allow {more.length === 1 ? "it" : "them"} yet. It still asks the first time.
            </span>
          </div>
        </Show>
        <div class="extension-columns">
          <section>
            <h3>What it adds</h3>
            <Show
              when={partsOf(manifest).length}
              fallback={<p class="extension-muted">Nothing you can see. It runs by itself.</p>}
            >
              <Rows
                rows={partsOf(manifest).map((part) => ({
                  icon: PART_ICONS[part.kind],
                  title: part.title,
                  note: part.about,
                }))}
              />
            </Show>
          </section>
          <section>
            <h3>What it may ask for</h3>
            <Show when={accessList(manifest).length} fallback={<p class="extension-muted">Nothing.</p>}>
              <Rows rows={accessRows(accessList(manifest))} />
            </Show>
          </section>
        </div>
        <p class="config-note extension-note">
          It runs separated from Tenhand and your files. It asks you the first time it needs something from this list,
          and it can't use anything that isn't here.
        </p>
        <Show when={blocked || problem()}>
          <p class="config-hint bad extension-problem" role="alert">
            {blocked || problem()}
          </p>
        </Show>
      </div>
      <div class="confirm-foot">
        <Show when={busy()}>
          <Spinner />
        </Show>
        <button type="button" class="confirm-cancel" onClick={() => props.onClose()}>
          {updating ? "Not now" : "Cancel"}
        </button>
        <button type="button" class="confirm-action" disabled={busy() || !!blocked} onClick={() => void add()}>
          {action}
        </button>
      </div>
    </DialogBox>
  );
}

const STARTS = [
  { value: "pane", label: "A pane", note: "A page of its own, next to your chat" },
  { value: "command", label: "A command", note: "Something to run from the command palette" },
  { value: "both", label: "Both", note: "A pane, and a command that opens it" },
] as const;

export function MakeDialog(props: { onClose(): void; onMade(): void }) {
  const [name, setName] = createSignal("");
  const [ownId, setOwnId] = createSignal<string | null>(null);
  const [parent, setParent] = createSignal("");
  const [start, setStart] = createSignal<(typeof STARTS)[number]["value"]>("both");
  const [problem, setProblem] = createSignal<{ at: "id" | "folder"; text: string } | null>(null);
  const [busy, setBusy] = createSignal(false);
  const id = () => ownId() ?? idFrom(name());
  const folder = () => (parent() ? `${parent().replace(/[\\/]+$/, "")}\\${id()}` : "");
  const make = async () => {
    if (!isId(id())) {
      return setProblem({ at: "id", text: "Use small letters, numbers, dashes and dots." });
    }
    if (store.get(id())) return setProblem({ at: "id", text: "You already have an extension with this ID." });
    setBusy(true);
    setProblem(null);
    try {
      const made = await invoke<string>("make_extension", {
        new: {
          id: id(),
          name: name().trim(),
          folder: folder(),
          pane: start() !== "command",
          command: start() !== "pane",
        },
      });
      await store.refresh();
      store.select(made);
      props.onMade();
      props.onClose();
    } catch (reason) {
      setProblem({ at: "folder", text: String(reason) });
      setBusy(false);
    }
  };
  const Wrong = (own: { at: "id" | "folder" }) => (
    <Show when={problem()?.at === own.at && problem()}>
      {(shown) => (
        <span class="config-hint bad" role="alert">
          {shown().text}
        </span>
      )}
    </Show>
  );
  return (
    <DialogBox title="Make a new extension" onClose={props.onClose}>
      <div class="config-dialog config-form">
        <label class="config-field">
          <span class="config-label">Name</span>
          <input
            type="text"
            class="config-input"
            maxLength={60}
            value={name()}
            onInput={(e) => setName(e.currentTarget.value)}
          />
        </label>
        <label class="config-field">
          <span class="config-label">ID</span>
          <input
            type="text"
            class="config-input mono"
            maxLength={64}
            spellcheck={false}
            value={id()}
            aria-invalid={problem()?.at === "id"}
            onInput={(e) => setOwnId(e.currentTarget.value || null)}
          />
          <Show when={problem()?.at === "id"} fallback={<span class="config-hint">It can't be changed later</span>}>
            <Wrong at="id" />
          </Show>
        </label>
        <div class="config-field">
          <span class="config-label">Folder</span>
          <div class="extension-browse">
            <span class="config-input mono" title={folder()}>
              {folder() || "Choose where to put it"}
            </span>
            <button
              type="button"
              class="strip-button"
              onClick={async () => {
                const picked = await pickFolder({ directory: true });
                if (typeof picked === "string") setParent(picked);
              }}
            >
              Browse…
            </button>
          </div>
          <Wrong at="folder" />
        </div>
        <div class="config-field" role="radiogroup" aria-label="Start with">
          <span class="config-label">Start with</span>
          <For each={STARTS}>
            {(option) => (
              <label class="config-pick">
                <input
                  type="radio"
                  name="extension-start"
                  checked={start() === option.value}
                  onChange={() => setStart(option.value)}
                />
                <span>
                  {option.label} <span class="config-hint">{option.note}</span>
                </span>
              </label>
            )}
          </For>
        </div>
      </div>
      <div class="confirm-foot">
        <button type="button" class="confirm-cancel" onClick={() => props.onClose()}>
          Cancel
        </button>
        <button
          type="button"
          class="confirm-action"
          disabled={busy() || !name().trim() || !id() || !parent()}
          onClick={() => void make()}
        >
          Make it
        </button>
      </div>
    </DialogBox>
  );
}
