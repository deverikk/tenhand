import { For, Show } from "solid-js";
import { Segmented } from "../../ui/Segmented";
import { currentProject, projectFor } from "../session";
import { columns, type Column } from "./columns";
import "./BoardPage.css";

type Scope = "all" | "project";

export function BoardPage() {
  const project = () => projectFor(currentProject.folder());

  return (
    <section class="board" aria-label="Board">
      <header class="board-head">
        <h1>Board</h1>
        <Show when={project().path}>
          <Segmented<Scope>
            label="Show cards from"
            value={currentProject.all() ? "all" : "project"}
            options={[
              { value: "all", label: "All projects" },
              { value: "project", label: project().name },
            ]}
            onChange={(scope) => currentProject.setAll(scope === "all")}
          />
        </Show>
      </header>
      <div class="board-columns">
        <For each={columns}>{(column) => <BoardColumn column={column} />}</For>
      </div>
    </section>
  );
}

function BoardColumn(props: { column: Column }) {
  const count = 0;
  const headingId = `board-column-${props.column.id}`;

  return (
    <section class="board-column" data-column={props.column.id} aria-labelledby={headingId}>
      <header class="board-column-head">
        <h2 id={headingId}>{props.column.title}</h2>
        <span class="board-column-count">{count}</span>
      </header>
      <div class="board-column-cards">
        <p class="board-column-empty">{props.column.empty}</p>
      </div>
    </section>
  );
}
