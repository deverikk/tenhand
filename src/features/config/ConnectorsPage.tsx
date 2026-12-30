import { createSignal, For, Match, onMount, Show, Switch } from "solid-js";
import { EmptyState } from "../../ui/EmptyState";
import { Strip } from "../../ui/Strip";
import { projectFor } from "../session";
import { tokensText } from "../session/context";
import { configProject } from "./configProject";
import { adding } from "./adding";
import { ConfigList, type ListRow } from "./ConfigList";
import { ConnectorDetail } from "./ConnectorDetail";
import { ConnectorDialog } from "./ConnectorDialog";
import { aboutConnector, isAddress, mainLine, type Connector } from "./connectors";
import { connectorStore as store } from "./connectorStore";
import { LinkIcon, PlugIcon } from "./icons";
import { keepFresh } from "./pageHelpers";
import "./Config.css";

const [later, setLater] = createSignal<string[]>([]);

/** What a project's own file asks for, once per connector. */
function Asking(props: { connectors: Connector[]; attempt(work: () => Promise<unknown>): Promise<void> }) {
  const [ticked, setTicked] = createSignal<Record<string, boolean>>({});
  // A program can do anything on this computer, so that one takes a click of its own.
  const isOn = ({ name, kept }: Connector) => ticked()[name] ?? isAddress(kept!.config);
  const chosen = () => props.connectors.filter(isOn).map(({ name }) => name);
  const what = ({ kept }: Connector) => {
    const line = mainLine(kept!.config);
    return isAddress(kept!.config) && URL.canParse(line) ? new URL(line).host : `Starts ${line}`;
  };
  return (
    <section class="config-asks" aria-label="Connectors from the project">
      <div>
        <b>
          {projectFor(configProject.folder()).name} wants to use{" "}
          {props.connectors.length === 1 ? "a connector" : `${props.connectors.length} connectors`}
        </b>
        <span class="config-hint"> From .mcp.json in the project. They're off until you say yes.</span>
      </div>
      <For each={props.connectors}>
        {(connector) => (
          <label class="config-tick">
            <input
              type="checkbox"
              checked={isOn(connector)}
              onChange={(e) => setTicked((all) => ({ ...all, [connector.name]: e.currentTarget.checked }))}
            />
            {connector.label}
            <span class="config-fact">{what(connector)}</span>
          </label>
        )}
      </For>
      <div>
        <button
          type="button"
          class="strip-button primary"
          disabled={!chosen().length}
          onClick={() => void props.attempt(() => store.allow(chosen()))}
        >
          Use {chosen().length || ""}
        </button>
        <button
          type="button"
          class="strip-button quiet"
          onClick={() => setLater((keys) => [...keys, ...props.connectors.map(askKey)])}
        >
          Not now
        </button>
      </div>
    </section>
  );
}

const askKey = ({ name }: Connector) => `${configProject.folder()}|${name}`;

export function ConnectorsPage() {
  keepFresh(store.refresh);
  onMount(() => void store.start());
  const [failed, setFailed] = createSignal("");
  const found = () => {
    const now = adding.get();
    return now?.kind === "connector" ? now.pasted : undefined;
  };
  const [dialog, setDialog] = createSignal<{ change?: Connector } | null>(null);
  const attempt = async (work: () => Promise<unknown>) => {
    setFailed("");
    try {
      await work();
    } catch (reason) {
      setFailed(reason instanceof Error ? reason.message : String(reason));
    }
  };
  const project = () => projectFor(configProject.folder()).name;
  const asking = () => store.waiting().filter((connector) => !later().includes(askKey(connector)));
  const rowOf = (connector: Connector): ListRow => ({
    key: connector.name,
    icon: () => (
      <span class="config-tile" aria-hidden="true">
        {connector.label.slice(0, 2).replace(/^./, (letter) => letter.toUpperCase())}
      </span>
    ),
    label: connector.label,
    about: aboutConnector(connector, project()),
    side: connector.phase === "on" && connector.state?.tokens ? tokensText(connector.state.tokens) : undefined,
    unused: connector.phase === "off" || connector.phase === "skipped",
    mark: (
      { waiting: "needs", signIn: "needs", signing: "busy", looking: "busy", failed: "bad" } as Record<
        string,
        ListRow["mark"]
      >
    )[connector.phase],
  });

  return (
    <div class="config-page">
      <ConfigList
        title="Connectors"
        add="Add a connector"
        actions={[
          { label: "New connector…", icon: <PlugIcon />, run: () => setDialog({}) },
          {
            label: "From a link or file…",
            icon: <LinkIcon />,
            run: () => adding.set({ kind: "link", want: "connector" }),
          },
        ]}
        groups={store.groups().map(({ title, connectors }) => ({ title, rows: connectors.map(rowOf) }))}
        current={store.current()?.name}
        onSelect={store.select}
      />
      <div class="config-main">
        <Show when={asking().length}>
          <Asking connectors={asking()} attempt={attempt} />
        </Show>
        <Show when={failed()}>
          <Strip failed title="That didn't work" body={failed()} onDismiss={() => setFailed("")} />
        </Show>
        <Show when={store.error()}>
          {(error) => (
            <Strip failed title="Couldn't read the connectors" body={error()}>
              <button
                type="button"
                class="strip-button"
                onClick={() => void store.refresh().then(() => store.readAll())}
              >
                Try again
              </button>
            </Strip>
          )}
        </Show>
        <Switch
          fallback={
            <Show when={store.loaded()}>
              <section class="config-detail empty">
                <EmptyState
                  icon={<PlugIcon />}
                  title="No connectors yet"
                  body="A connector gives Claude tools from another service, like your issue tracker or a database."
                  action={
                    <button type="button" class="empty-state-button primary" onClick={() => setDialog({})}>
                      Add a connector
                    </button>
                  }
                />
              </section>
            </Show>
          }
        >
          <Match when={store.current()}>
            {(connector) => (
              <ConnectorDetail
                connector={connector()}
                attempt={attempt}
                onEdit={() => setDialog({ change: connector() })}
              />
            )}
          </Match>
        </Switch>
      </div>
      <Show when={found()}>
        {(pasted) => <ConnectorDialog start={pasted()} attempt={attempt} onClose={adding.close} />}
      </Show>
      <Show when={dialog()}>
        {(open) => (
          <ConnectorDialog
            change={open().change?.kept ?? undefined}
            attempt={attempt}
            onClose={() => setDialog(null)}
          />
        )}
      </Show>
    </div>
  );
}
