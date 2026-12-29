import { createRoot, createSignal } from "solid-js";
import type { UpdateStatus } from "./updates";

export const [updateStatus, setUpdateStatus] = createRoot(() => createSignal<UpdateStatus>({ state: "idle" }));
