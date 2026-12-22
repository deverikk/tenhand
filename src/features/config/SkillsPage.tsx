import { createSignal, For, Match, Show, Switch } from "solid-js";
import { Dynamic } from "solid-js/web";
import { EmptyState } from "../../ui/EmptyState";
import { Strip } from "../../ui/Strip";
import { drafts } from "./drafts";
import { BoltIcon, BoxIcon, PlusIcon, PromptIcon } from "./icons";
import { NewSkill } from "./NewSkill";
import { keepFresh, moveInList } from "./pageHelpers";
import { SkillEditor } from "./SkillEditor";
import { aboutSkill, hiddenBy, type Skill } from "./skills";
import { skillStore as store } from "./skillStore";
import "./Config.css";

const iconOf = (skill: Skill) => (skill.command ? PromptIcon : skill.plugin ? BoxIcon : BoltIcon);

export function SkillsPage() {
  keepFresh(store.refresh);
  const [adding, setAdding] = createSignal(false);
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
            onClick={() => setAdding(true)}
          >
            <PlusIcon />
          </button>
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
                <button type="button" class="empty-state-button primary" onClick={() => setAdding(true)}>
                  New skill
                </button>
              }
            />
          </section>
        </Match>
      </Switch>
      <Show when={adding()}>
        <NewSkill onClose={() => setAdding(false)} />
      </Show>
    </div>
  );
}
