import { expect, it, vi } from "vitest";

const saved = { name: "Web app", command: "npm run dev", preview: true, stopOnArchive: true };

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string) =>
    command === "run_commands"
      ? [{ ...saved, allowed: false, was: null }]
      : { launch: [{ ...saved, folder: "web" }], others: [saved], problem: null },
}));

const { commandStore } = await import("./commandStore");

it("names the folder of every command, also the project's own", async () => {
  expect((await commandStore.look("C:\\code")).commands[0].folder).toBe("");
  const { launch, others } = await commandStore.suggest("C:\\code");
  expect([launch[0].folder, others[0].folder]).toEqual(["web", ""]);
});
