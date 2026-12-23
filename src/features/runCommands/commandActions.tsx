import { createEffect, onCleanup } from "solid-js";
import { Spinner } from "../../ui/Spinner";
import type { MenuAction } from "../session";
import type { SessionPlace } from "../session/feature";
import { commandStore } from "./commandStore";
import { PlayIcon } from "./icons";
import { commandRuns, startCommand } from "./runs";

const SHOWN = 22;
const cut = (command: string) => (command.length > SHOWN ? `${command.slice(0, SHOWN - 1)}…` : command);

/** Keeps the commands of a folder's project current while the component is shown. */
export function lookAt(folder: () => string | null | undefined) {
  const look = () => {
    const at = folder();
    if (at) void commandStore.look(at);
  };
  createEffect(look);
  addEventListener("focus", look);
  onCleanup(() => removeEventListener("focus", look));
}

/** The project's commands for a menu. One that runs already goes to its tab. */
export const commandActions = (place: SessionPlace, separated = false): MenuAction[] =>
  commandStore.of(place.cwd ?? "").map(({ name, command }, index) => {
    const live = commandRuns.live().some((run) => run.sessionId === place.sessionId && run.name === name);
    return {
      label: name,
      icon: live ? <Spinner /> : <PlayIcon />,
      shortcut: cut(command),
      separated: separated && index === 0,
      run: () => void startCommand(place, name),
    };
  });
