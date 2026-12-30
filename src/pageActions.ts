import type { Mark, MenuAction } from "./features/session";

/** What was right-clicked, as WebView2 tells it. */
export interface Clicked {
  x: number;
  y: number;
  editable: boolean;
  selected: string | null;
  link: string | null;
  spellings: string[];
  canCut: boolean;
  canCopy: boolean;
  canPaste: boolean;
}

export type Edit = "cut" | "copy" | "paste" | "selectAll" | { replace: string };

export interface PageActions {
  edit(edit: Edit): void;
  openLink(url: string): void;
  copyText(text: string): void;
  /** Only when a picture was clicked. */
  copyPicture?(): void;
}

const OUTSIDE = /^(https?|mailto):/i;

/** What an extension offers for the words it underlined. */
export function markActions(
  mark: Mark,
  box: { textarea: { value: string }; replace(start: number, end: number, text: string): void },
): MenuAction[] {
  const { start, end } = mark;
  const words = box.textarea.value.slice(start, end);
  const put = (text: string) => {
    if (box.textarea.value.slice(start, end) === words) box.replace(start, end, text);
  };
  const groups: MenuAction[][] = [mark.choices.map((text) => ({ label: text, run: () => put(text) })), mark.actions];
  const all = joined(groups);
  return all.length && mark.tip ? [{ ...all[0], heading: mark.tip }, ...all.slice(1)] : all;
}

const joined = (groups: MenuAction[][]) =>
  groups
    .filter((group) => group.length)
    .flatMap((group, at) => group.map((action, index) => (at && !index ? { ...action, separated: true } : action)));

/** Empty when nothing useful can be done here, so no menu opens. */
export function pageActions(clicked: Clicked, own: string, act: PageActions): MenuAction[] {
  const groups: MenuAction[][] = [];
  if (clicked.editable) {
    groups.push(clicked.spellings.map((word) => ({ label: word, run: () => act.edit({ replace: word }) })));
  }
  const { link } = clicked;
  if (link && OUTSIDE.test(link) && !link.startsWith(own)) {
    groups.push([
      { label: "Open link", run: () => act.openLink(link) },
      { label: "Copy link", run: () => act.copyText(link.replace(/^mailto:/i, "")) },
    ]);
  }
  if (act.copyPicture) groups.push([{ label: "Copy picture", run: act.copyPicture }]);
  if (clicked.editable) {
    const nothing = "Nothing is selected";
    groups.push([
      {
        label: "Cut",
        shortcut: "Ctrl+X",
        disabledReason: clicked.canCut ? undefined : nothing,
        run: () => act.edit("cut"),
      },
      {
        label: "Copy",
        shortcut: "Ctrl+C",
        disabledReason: clicked.canCopy ? undefined : nothing,
        run: () => act.edit("copy"),
      },
      {
        label: "Paste",
        shortcut: "Ctrl+V",
        disabledReason: clicked.canPaste ? undefined : "There is nothing to paste",
        run: () => act.edit("paste"),
      },
      { label: "Select all", shortcut: "Ctrl+A", run: () => act.edit("selectAll") },
    ]);
  } else if (clicked.selected?.trim()) {
    groups.push([{ label: "Copy", shortcut: "Ctrl+C", run: () => act.edit("copy") }]);
  }
  return joined(groups);
}
