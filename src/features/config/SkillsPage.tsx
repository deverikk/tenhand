import { createSignal, For, Match, Show, Switch } from "solid-js";
import { Dynamic } from "solid-js/web";
import { EmptyState } from "../../ui/EmptyState";
import { Strip } from "../../ui/Strip";
import { SessionMenu } from "../session";
import { AddFromLink } from "./AddFromLink";
import { adding } from "./adding";
import { drafts } from "./drafts";
import { BoltIcon, BoxIcon, LinkIcon, PlusIcon, PromptIcon } from "./icons";
import { NewSkill } from "./NewSkill";
import { keepFresh, moveInList } from "./pageHelpers";
import { SkillEditor } from "./SkillEditor";
import { aboutSkill, hiddenBy, type Skill } from "./skills";
import { skillStore as store } from "./skillStore";
import "./Config.css";

const iconOf = (skill: Skill) => (skill.command ? PromptIcon : skill.plugin ? BoxIcon : BoltIcon);

export function SkillsPage() {
  keepFresh(store.refresh);
  let addButton!: HTMLButtonElement;
  const [menuAt, setMenuAt] = createSignal<{ x: number; y: number } | null>(null);
  const droppedNow = () => {
    const now = adding.get();
    return now?.kind === "link" ? now.dropped : undefined;
  };
  const unused = (skill: Skill) => skill.listing === "off" || !!hiddenBy(skill, store.listed());

  return (
    <div class="config-page">
      <section class="config-list" aria-label="Skills" onKeyDown={moveInList}>
        <div class="config-list-head">
          <h2>Skills</h2>
          <button
            type="button"
            class="config-icon-button"
            aria-label="Add a skill"
            data-tip="Add a skill"
            aria-haspopup="menu"
            ref={addButton}
            onClick={() => {
              const box = addButton.getBoundingClientRect();
              setMenuAt(menuAt() ? null : { x: box.left, y: box.bottom + 4 });
            }}
          >
            <PlusIcon />
          </button>
          <Show when={menuAt()}>
            {(at) => (
              <SessionMenu
                label="Add a skill"
                at={at()}
                trigger={addButton}
                actions={[
                  { label: "New skill…", icon: <BoltIcon />, run: () => adding.set({ kind: "new" }) },
                  { label: "From a link or file…", icon: <LinkIcon />, run: () => adding.set({ kind: "link" }) },
                ]}
                onClose={(refocus) => {
                  setMenuAt(null);
                  if (refocus) addButton.focus();
                }}
              />
            )}
          </Show>
        </div>
        <For each={store.groups()}>
          {(group) => (
            <>
              <h3>
                {group.title}
                <span>{group.skills.length}</span>
              </h3>
              <For each={group.skills}>
                {(skill) => (
                  <button
                    type="button"
                    class="config-item"
                    classList={{ unused: unused(skill) }}
                    aria-current={store.current()?.path === skill.path ? "true" : undefined}
                    onClick={() => store.select(skill.path)}
                  >
                    <Dynamic component={iconOf(skill)} />
                    <span class="config-item-text">
                      <b>{skill.command ? `/${skill.name}` : skill.name}</b>
                      <span>{drafts.get(skill.path) ? "Draft, not saved" : aboutSkill(skill, store.listed())}</span>
                    </span>
                    <Show when={drafts.get(skill.path)}>
                      <span class="config-unsaved" role="img" aria-label="Not saved" />
                    </Show>
                  </button>
                )}
              </For>
            </>
          )}
        </For>
      </section>
      <Switch>
        <Match when={store.error()}>
          {(error) => (
            <section class="config-detail empty">
              <Strip failed title="Couldn't read the skills" body={error()}>
                <button type="button" class="strip-button" onClick={() => void store.refresh()}>
                  Try again
                </button>
              </Strip>
            </section>
          )}
        </Match>
        <Match when={store.current()}>{(skill) => <SkillEditor skill={skill()} />}</Match>
        <Match when={store.loaded()}>
          <section class="config-detail empty">
            <EmptyState
              icon={<BoltIcon />}
              title="No skills yet"
              body="A skill is a short guide that Claude opens when a task calls for it."
              action={
                <button type="button" class="empty-state-button primary" onClick={() => adding.set({ kind: "new" })}>
                  New skill
                </button>
              }
            />
          </section>
        </Match>
      </Switch>
      <Show when={adding.get()?.kind === "new"}>
        <NewSkill onClose={adding.close} />
      </Show>
      <Show when={adding.get()?.kind === "link"}>
        <AddFromLink dropped={droppedNow()} onClose={adding.close} />
      </Show>
    </div>
  );
}
