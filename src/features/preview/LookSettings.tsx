import { Segmented } from "../../ui/Segmented";
import { Switch } from "../../ui/SettingRow";
import { COLOURS, SPEEDS } from "./look";
import type { SessionPreview } from "./previews";

export function LookSettings(props: { preview: SessionPreview }) {
  const look = () => props.preview.look();
  return (
    <div class="preview-look" role="group" aria-label="Show the page">
      <p class="menu-label">Show the page</p>
      <div class="preview-look-row">
        <span>Colours</span>
        <Segmented
          label="Colours"
          value={look().colours}
          options={COLOURS}
          onChange={(colours) => props.preview.setLook({ colours })}
        />
      </div>
      <div class="preview-look-row stacked">
        <span>Network</span>
        <Segmented
          label="Network"
          value={look().speed}
          options={SPEEDS}
          onChange={(speed) => props.preview.setLook({ speed })}
        />
      </div>
      <div class="preview-look-row">
        <span>Less motion</span>
        <Switch
          label="Less motion"
          checked={look().lessMotion}
          onChange={(lessMotion) => props.preview.setLook({ lessMotion })}
        />
      </div>
    </div>
  );
}
