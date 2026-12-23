import { invoke } from "@tauri-apps/api/core";
import { createEffect, createRoot } from "solid-js";
import { toDisposable, type Feature } from "../../core";
import { awakeSettings } from "./settings";

export const awakeFeature: Feature = {
  id: "awake",
  activate(ctx) {
    const stop = createRoot((dispose) => {
      createEffect(() => {
        invoke("set_keep_awake", { setting: awakeSettings.value() }).catch((error) =>
          console.error("[awake] could not apply the setting", error),
        );
      });
      return dispose;
    });
    ctx.track(toDisposable(stop));
  },
};
