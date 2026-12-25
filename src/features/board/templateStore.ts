import { invoke } from "@tauri-apps/api/core";
import { createResource, createRoot } from "solid-js";
import { askConfirm } from "../../ui/confirm";
import { openInEditor } from "../editor";
import type { MenuAction } from "../session";
import { board } from "./cards";
import { readTemplate, writeTemplate, type TemplateContent, type TemplateFile } from "./templates";

/** The templates you saved, for the project on the board and for every project. */
export const templates = createRoot(() => {
  const [files, { refetch }] = createResource(
    () => ({ project: board.project() || null }),
    (of) => invoke<TemplateFile[]>("list_task_templates", of).catch(() => []),
  );
  const listed = () => (files.latest ?? []).map((file) => ({ file, template: readTemplate(file) }));
  return {
    listed,
    refresh: () => void refetch(),
    async save(name: string, inProject: boolean, content: TemplateContent) {
      await invoke("save_task_template", {
        project: inProject ? board.project() : null,
        name,
        text: writeTemplate(name, content),
      });
      void refetch();
    },
    async remove(path: string) {
      await invoke("remove_task_template", { project: board.project() || null, path });
      void refetch();
    },
  };
});

export async function editTemplate({ path, file }: TemplateFile) {
  if (await openInEditor({ path })) throw new Error(`${file} couldn't be opened in your editor.`);
}

/** Your own templates, to do something with one. */
export function ownTemplates(run: (file: TemplateFile, name: string) => void): MenuAction[] {
  return [false, true].flatMap((project) =>
    templates
      .listed()
      .filter(({ file }) => file.project === project)
      .map(({ file, template }, index) => ({
        label: template?.name ?? file.file,
        heading: index ? undefined : project ? "This project" : "Every project",
        run: () => run(file, template?.name ?? file.file),
      })),
  );
}

export async function removeTemplate(file: TemplateFile, name: string) {
  const sure = await askConfirm({
    title: `Remove “${name}”?`,
    body: `${file.file} goes to the Recycle Bin. Tasks made from it stay as they are.`,
    action: "Remove",
    danger: true,
  });
  if (sure) await templates.remove(file.path);
}
