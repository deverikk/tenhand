import { Registry } from "./registry";

export interface MenuTargets {
  session: { sessionId: string };
  chat: { sessionId: string };
  card: { taskId: number; sessionId: string | null };
}

export interface MenuEntry {
  id: string;
  menu: keyof MenuTargets;
  label: string;
  note: string;
  run(target: unknown): void;
}

export const menus = new Registry<MenuEntry>("menu item");

export const addedItems = <Menu extends keyof MenuTargets>(menu: Menu, target: MenuTargets[Menu]) =>
  menus
    .all()
    .filter((entry) => entry.menu === menu)
    .map(({ label, note, run }, index) => ({ label, note, separated: index === 0, run: () => run(target) }));
