export interface AwakeSettings {
  enabled: boolean;
  onBattery: boolean;
  whileWaiting: boolean;
}

const DEFAULTS: AwakeSettings = { enabled: true, onBattery: false, whileWaiting: false };

export function parseAwake(raw: string | null): AwakeSettings {
  let stored: Partial<AwakeSettings> = {};
  try {
    stored = JSON.parse(raw ?? "{}") ?? {};
  } catch {
    // A damaged value falls back to the defaults.
  }
  return {
    enabled: typeof stored.enabled === "boolean" ? stored.enabled : DEFAULTS.enabled,
    onBattery: typeof stored.onBattery === "boolean" ? stored.onBattery : DEFAULTS.onBattery,
    whileWaiting: typeof stored.whileWaiting === "boolean" ? stored.whileWaiting : DEFAULTS.whileWaiting,
  };
}
