import { Match, Show, Switch } from "solid-js";
import { EmptyState } from "../../ui/EmptyState";
import { Strip } from "../../ui/Strip";
import { AddFromLink } from "./AddFromLink";
import { adding } from "./adding";
import { ConfigList, type ListRow } from "./ConfigList";
import { drafts } from "./drafts";
import { BoltIcon, BoxIcon, LinkIcon, PromptIcon } from "./icons";
import { NewSkill } from "./NewSkill";
import { keepFresh } from "./pageHelpers";
import { SkillEditor } from "./SkillEditor";
import { aboutSkill, hiddenBy, type Skill } from "./skills";
import { skillStore as store } from "./skillStore";
import "./Config.css";

const iconOf = (skill: Skill) => (skill.command ? PromptIcon : skill.plugin ? BoxIcon : BoltIcon);

export function SkillsPage() {
  keepFresh(store.refresh);
  const droppedNow = () => {
    const now = adding.get();
    return now?.kind === "link" ? now.dropped : undefined;
  };
  const rowOf = (skill: Skill): ListRow => ({
    key: skill.path,
    icon: iconOf(skill),
    label: skill.command ? `/${skill.name}` : skill.name,
    about: aboutSkill(skill, store.listed()),
    unused: skill.listing === "off" || !!hiddenBy(skill, store.listed()),
    unsaved: !!drafts.get(skill.path),
    note: store.note(skill.path),
  });

  return (
    <div class="config-page">
      <ConfigList
        title="Skills"
        add="Add a skill"
        actions={[
          { label: "New skill…", icon: <BoltIcon />, run: () => adding.set({ kind: "new" }) },
          { label: "From a link or file…", icon: <LinkIcon />, run: () => adding.set({ kind: "link" }) },
        ]}
        groups={store.groups().map(({ title, skills }) => ({ title, rows: skills.map(rowOf) }))}
        current={store.current()?.path}
        onSelect={store.select}
      />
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
