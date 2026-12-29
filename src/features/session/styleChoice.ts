import { openInEditor } from "../editor";
import { outputStyles, resolveStyle, stylesOf, styleSettings } from "./outputStyles";
import type { followProject } from "./projectChoices";
import type { StyleChoice } from "./StyleMenu";

/** The style menu of a message box, for the folder Claude works in. */
export function styleChoice(from: {
  chosen: string | null;
  folder: string;
  project: ReturnType<typeof followProject>;
  canFollow: boolean;
  later?: boolean;
  onPick(name: string): void;
  onMake(): void;
  onProblem(text: string): void;
}): StyleChoice {
  const { project, folder } = from;
  const styles = outputStyles.of(folder);
  const edit = async (path: string) => {
    const problem = await openInEditor({ path });
    if (problem) from.onProblem(`${problem.title}. ${problem.body}`);
  };
  return {
    name: resolveStyle(from.chosen, styles).name,
    all: stylesOf(styles),
    later: from.later ?? false,
    follow: from.canFollow
      ? {
          on: project.follows("outputStyle"),
          name: resolveStyle(project.defaults().outputStyle ?? styleSettings.value().style, styles).name,
          onPick: () => project.follow("outputStyle"),
        }
      : undefined,
    onOpen: () => void outputStyles.read(folder),
    onPick: from.onPick,
    onEdit: (path) => void edit(path).catch((error) => from.onProblem(String(error))),
    onMake: from.onMake,
  };
}
