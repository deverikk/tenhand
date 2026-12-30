import { createMemo } from "solid-js";
import { setFileIcons, setFileIconSets, type FileIconSet } from "../../ui/fileIcons";
import { appearance } from "../settings/appearance";
import { nameOf, type FileIcons } from "./extensions";
import { allInstances, type Instance } from "./running";

const small = (icons: Record<string, string>) =>
  Object.fromEntries(Object.entries(icons).map(([name, picture]) => [name.toLowerCase(), picture]));

const setOf = ({ extension, base }: Instance, icons: FileIcons): FileIconSet => ({
  key: `${extension.id}/${icons.id}`,
  title: icons.title,
  from: nameOf(extension),
  base,
  file: icons.file,
  folder: icons.folder,
  folderOpen: icons.folderOpen,
  names: small(icons.names),
  extensions: small(icons.extensions),
  folders: small(icons.folders),
});

export function syncFileIcons() {
  const sets = createMemo(() =>
    allInstances().flatMap((instance) =>
      instance.extension.manifest.adds.fileIcons.map((icons) => setOf(instance, icons)),
    ),
  );
  return () => {
    setFileIconSets(sets());
    setFileIcons(sets().find(({ key }) => key === appearance.value().fileIcons) ?? null);
  };
}
