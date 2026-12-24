import { createEffect, createResource, createSignal, onCleanup, Show, type JSX } from "solid-js";
import { LoadNote, Skeleton } from "../../ui/Loading";
import { Segmented } from "../../ui/Segmented";
import { pictureText, pictureType, sharedFrame, type PictureMode, type PictureSize } from "./comparePictures";
import type { FileStatus } from "./review";
import "./PictureDiff.css";

export type PictureSide = "before" | "after";

interface Picture extends PictureSize {
  url: string;
}

async function draw(bytes: ArrayBuffer, type: string): Promise<Picture> {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw "This picture can't be shown here. The file may be damaged.";
  }
  return { url, width: image.naturalWidth, height: image.naturalHeight, bytes: bytes.byteLength };
}

const MODES = [
  { value: "side", label: "Side by side" },
  { value: "slider", label: "Slider" },
  { value: "overlay", label: "Overlay" },
] satisfies { value: PictureMode; label: string }[];

export function PictureDiff(props: {
  path: string;
  status: FileStatus;
  read(side: PictureSide): Promise<ArrayBuffer>;
  mode: PictureMode;
  onMode(mode: PictureMode): void;
  /** Sits beside the ways to compare, such as the switch between an SVG's picture and its code. */
  extra?: JSX.Element;
}) {
  const [position, setPosition] = createSignal(50);
  const [pictures, { refetch }] = createResource(async () => {
    const type = pictureType(props.path)!;
    const side = async (side: PictureSide, missing: FileStatus) =>
      props.status === missing ? null : draw(await props.read(side), type);
    const [before, after] = await Promise.all([side("before", "A"), side("after", "D")]);
    return { before, after };
  });
  createEffect(() => {
    if (pictures.error) return;
    const shown = pictures();
    onCleanup(() => {
      for (const picture of [shown?.before, shown?.after]) if (picture) URL.revokeObjectURL(picture.url);
    });
  });
  const both = () => {
    const shown = pictures.error ? undefined : pictures();
    return shown?.before && shown.after ? { before: shown.before, after: shown.after } : null;
  };
  const single = () => {
    const shown = pictures.error ? undefined : pictures();
    return shown && !both() ? (shown.after ?? shown.before) : null;
  };
  const slider = () => props.mode === "slider";

  return (
    <div class="picture-diff">
      <div class="picture-head">
        <span class="review-muted">
          <Show when={!pictures.error && pictures()}>{(shown) => pictureText(shown().before, shown().after)}</Show>
        </span>
        <span class="review-gap" />
        {props.extra}
        <Show when={both()}>
          <Segmented label="How to compare" value={props.mode} options={MODES} onChange={props.onMode} />
        </Show>
      </div>
      <Show when={pictures.error}>
        <LoadNote
          failed
          title="Couldn't show this picture"
          body={(pictures.error as Error).message}
          onRetry={() => void refetch()}
        />
      </Show>
      <Show when={pictures.loading}>
        <Skeleton width="60%" />
      </Show>
      <Show when={single()}>
        {(picture) => (
          <img class="picture" src={picture().url} alt={props.status === "D" ? "The deleted picture" : "The picture"} />
        )}
      </Show>
      <Show when={both()}>
        {(shown) => {
          const frame = () => sharedFrame(shown().before, shown().after);
          return (
            <Show
              when={props.mode !== "side"}
              fallback={
                <div class="picture-sides">
                  <figure>
                    <img class="picture" src={shown().before.url} alt="Before" />
                    <figcaption>Before</figcaption>
                  </figure>
                  <figure>
                    <img class="picture" src={shown().after.url} alt="After" />
                    <figcaption>After</figcaption>
                  </figure>
                </div>
              }
            >
              <div
                class="picture picture-stack"
                style={{
                  width: `min(100%, ${frame().width}px)`,
                  "aspect-ratio": `${frame().width} / ${frame().height}`,
                }}
              >
                <div
                  style={
                    slider() ? { "clip-path": `inset(0 ${100 - position()}% 0 0)` } : { opacity: 1 - position() / 100 }
                  }
                >
                  <img src={shown().before.url} alt="Before" style={{ width: frame().before }} />
                </div>
                <div style={slider() ? { "clip-path": `inset(0 0 0 ${position()}%)` } : { opacity: position() / 100 }}>
                  <img src={shown().after.url} alt="After" style={{ width: frame().after }} />
                </div>
                <Show when={slider()}>
                  <span class="picture-line" style={{ left: `${position()}%` }} />
                </Show>
              </div>
              <label class="picture-range">
                Before
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={position()}
                  aria-label={slider() ? "Where the line is" : "How much of the new picture shows"}
                  onInput={(e) => setPosition(e.currentTarget.valueAsNumber)}
                />
                After
              </label>
            </Show>
          );
        }}
      </Show>
    </div>
  );
}
