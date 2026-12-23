import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { createEffect, createSignal, on, Show } from "solid-js";
import { Strip } from "../../ui/Strip";
import type { Editing } from "./Editing";
import { BoxIcon, LinkIcon } from "./icons";
import type { Skill } from "./skills";
import { skillStore } from "./skillStore";
import { SkillUpdate } from "./SkillUpdate";
import { filesChanged, folderOf, whenAdded, type SourceInfo, type Update } from "./updates";

const CHECK_AGAIN = 60 * 60 * 1000;
const checked = new Map<string, { at: number; update: Update | null; gone: boolean }>();

/** Where an added skill is from and whether there's a newer one. Shows nothing for your own. */
export function createSource(skill: () => Skill) {
  const folder = () => folderOf(skill().path);
  const [about, setAbout] = createSignal<SourceInfo | null>(null);
  const [update, setUpdate] = createSignal<Update | null>(null);
  const [gone, setGone] = createSignal(false);

  const check = async (at: string) => {
    const last = checked.get(at);
    if (!last || Date.now() - last.at > CHECK_AGAIN) {
      try {
        checked.set(at, {
          at: Date.now(),
          update: await invoke<Update | null>("check_skill", { folder: at }),
          gone: false,
        });
      } catch (reason) {
        const kind = (reason as { kind?: string }).kind;
        if (kind !== "nothing" && kind !== "noSkill") return;
        checked.set(at, { at: Date.now(), update: null, gone: true });
      }
    }
    if (at !== folder()) return;
    setUpdate(checked.get(at)!.update);
    setGone(checked.get(at)!.gone);
  };
  const read = async () => {
    const at = folder();
    const found =
      skill().origin === "plugin" || skill().command
        ? null
        : await invoke<SourceInfo | null>("skill_source", { folder: at });
    if (at !== folder()) return;
    setAbout(found);
    if (found) await check(at);
  };
  createEffect(
    on(folder, () => {
      setAbout(null);
      setUpdate(null);
      setGone(false);
    }),
  );
  createEffect(on([folder, () => skill().text], () => void read().catch(() => setAbout(null))));

  return {
    folder,
    about,
    update,
    gone,
    /** After a version was taken or skipped. */
    async settled() {
      checked.set(folder(), { at: Date.now(), update: null, gone: false });
      setUpdate(null);
      await Promise.all([skillStore.refresh(), read()]);
    },
    /** Looks once more, as the skill isn't what it was when the update was found. */
    async again() {
      checked.delete(folder());
      await check(folder());
    },
  };
}

export type SkillOrigin = ReturnType<typeof createSource>;

export function UpdateStrip(props: { source: SkillOrigin; name: string }) {
  const [looking, setLooking] = createSignal(false);
  return (
    <Show when={props.source.update()}>
      {(update) => (
        <>
          <Strip icon={<BoxIcon />} title="A newer version is out" body={filesChanged(update().changes.length)}>
            <button type="button" class="strip-button" onClick={() => setLooking(true)}>
              See what changed
            </button>
          </Strip>
          <Show when={looking()}>
            <SkillUpdate name={props.name} source={props.source} update={update()} onClose={() => setLooking(false)} />
          </Show>
        </>
      )}
    </Show>
  );
}

export function SourcePanel(props: { source: SkillOrigin; editing: Editing }) {
  return (
    <Show when={props.source.about()}>
      {(about) => (
        <dl class="config-source">
          <dt>From</dt>
          <dd>
            <Show when={about().url} fallback={about().source}>
              {(url) => (
                <button
                  type="button"
                  class="strip-button quiet"
                  onClick={() => void props.editing.attempt(() => openUrl(url()))}
                >
                  <LinkIcon />
                  {about().source}
                </button>
              )}
            </Show>
          </dd>
          <Show when={props.source.gone()}>
            <dt class="wide">It isn't there anymore. Yours keeps working.</dt>
          </Show>
          <Show when={about().version}>
            <dt>Version</dt>
            <dd class="config-mono">{about().version!.slice(0, 7)}</dd>
          </Show>
          <dt>Added</dt>
          <dd>{whenAdded(about().addedAt)}</dd>
          <dt>Your changes</dt>
          <dd>{about().edited.join(", ") || "None"}</dd>
        </dl>
      )}
    </Show>
  );
}
