import { createRoot, createSignal } from "solid-js";

/** Whether the session list shows the archived ones. */
export const archiveView = createRoot(() => {
  const [open, setOpen] = createSignal(false);
  return { open, set: setOpen };
});
