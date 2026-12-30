import { onCleanup, onMount, Show, type JSX } from "solid-js";
import { EmptyState } from "../../ui/EmptyState";
import { workspace } from "../../core";
import { AccessRequest } from "./AccessRequest";
import { nameOf, paneOf, problemText } from "./extensions";
import { extensionStore as store } from "./extensionStore";
import { ExtensionsIcon } from "./icons";
import { instanceOf, restart, showExtension, type Instance } from "./running";
import "./Extensions.css";

/** One sandboxed page. It has no origin, no network and no frames, and talks only through messages. */
export function Frame(props: { instance: Instance; pane: string | null; page: string; title: string }) {
  let frame!: HTMLIFrameElement;
  onMount(() => {
    onCleanup(props.instance.attach(frame, props.pane));
    frame.src = props.instance.base + props.page;
  });
  return (
    <iframe
      class="extension-frame"
      ref={frame}
      title={props.title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
    />
  );
}

export const urlOf = (page: string) => page.split("/").map(encodeURIComponent).join("/");

/** Takes up its own room, so that it can't cover anything of Tenhand's. */
export function SidebarPage(props: { instance: Instance; id: string; page: string; title: string }) {
  const height = () => props.instance.height(props.id);
  return (
    <Show when={height() > 0}>
      <div class="extension-strip" style={{ height: `${height()}px` }}>
        <Frame instance={props.instance} pane={`sidebar.${props.id}`} page={urlOf(props.page)} title={props.title} />
      </div>
    </Show>
  );
}

export function ExtensionPane(props: { id: string; pane: string }): JSX.Element {
  const instance = () => instanceOf(props.id);
  return (
    <div class="extension-pane">
      <Show when={store.requestsOf(props.id)[0]}>
        {(request) => <AccessRequest request={request()} more={store.requestsOf(props.id).length} />}
      </Show>
      <Show when={store.failure(props.id)}>{(failure) => <Failed id={props.id} failure={failure()} />}</Show>
      <div class="extension-page" hidden={!!store.failure(props.id)}>
        <Show when={instance()} keyed>
          {(running) => {
            const pane = running.extension.manifest.adds.panes.find((one) => one.id === props.pane);
            return (
              <Show when={pane}>
                {(shown) => (
                  <Frame instance={running} pane={shown().id} page={urlOf(shown().page)} title={shown().title} />
                )}
              </Show>
            );
          }}
        </Show>
      </div>
    </div>
  );
}

function Failed(props: { id: string; failure: string }) {
  const name = () => nameOf(store.get(props.id) ?? { id: props.id, manifest: null });
  return (
    <EmptyState
      class="extension-empty failed"
      icon={<ExtensionsIcon />}
      title={`${name()} didn't start`}
      body={props.failure}
      action={
        <>
          <button type="button" class="strip-button primary" onClick={() => void restart(props.id)}>
            Try again
          </button>
          <button type="button" class="strip-button" onClick={() => showExtension(props.id)}>
            Details
          </button>
        </>
      }
    />
  );
}

export function KeptPlace(props: { typeId: string }) {
  const at = paneOf(props.typeId)!;
  const extension = () => store.get(at.extension);
  const name = () => nameOf(extension() ?? { id: at.extension, manifest: null });
  const leave = () => workspace.close(props.typeId);
  const why = (): { title: string; body: string; action: string; run(): void } => {
    const known = extension();
    if (!known) {
      return {
        title: `${name()} isn't here anymore`,
        body: "Its place in this layout is kept in case you add it again.",
        action: "Extensions",
        run: () => showExtension(at.extension),
      };
    }
    if (known.problem) {
      return {
        title: `${name()} can't run`,
        body: problemText(known.problem),
        action: "Details",
        run: () => showExtension(at.extension),
      };
    }
    if (!known.enabled) {
      return {
        title: `${name()} is turned off`,
        body: "Its place in this layout is kept.",
        action: "Turn on",
        run: () => void store.turn(at.extension, true),
      };
    }
    return {
      title: `${name()} has no such pane now`,
      body: "It may have been taken out in a newer version.",
      action: "Details",
      run: () => showExtension(at.extension),
    };
  };
  const starting = () =>
    !store.loaded() || (!!extension()?.enabled && !extension()?.problem && !instanceOf(at.extension));
  return (
    <Show when={!starting()}>
      <EmptyState
        class="extension-empty"
        icon={<ExtensionsIcon />}
        title={why().title}
        body={why().body}
        action={
          <>
            <button type="button" class="strip-button primary" onClick={() => why().run()}>
              {why().action}
            </button>
            <button type="button" class="strip-button" onClick={leave}>
              Remove from layout
            </button>
          </>
        }
      />
    </Show>
  );
}
