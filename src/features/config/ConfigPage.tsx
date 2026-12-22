import { Show } from "solid-js";
import { configView } from "./configView";
import { InstructionsPage } from "./InstructionsPage";
import { SkillsPage } from "./SkillsPage";

export const ConfigPage = () => (
  <Show when={configView.get() === "skills"} fallback={<InstructionsPage />}>
    <SkillsPage />
  </Show>
);
