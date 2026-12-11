import { For } from "solid-js";
import type { ModelOption } from "./protocol";
import { formatCost, formatTokens, modelName, modelTokens, totalTokens, type SessionUsage } from "./usage";
import "./UsageMeter.css";

export const usageSummary = (usage: SessionUsage) =>
  `${formatCost(usage.costUSD)} · ${formatTokens(totalTokens(usage))} tokens`;

export function UsageDetails(props: { usage: SessionUsage; models: ModelOption[] }) {
  return (
    <>
      <For each={props.usage.models}>
        {(spend) => (
          <section class="usage-model">
            <h3>
              <span>{modelName(props.models, spend.model)}</span>
              <span>{formatCost(spend.costUSD)}</span>
            </h3>
            <dl>
              <dt>Input</dt>
              <dd>{formatTokens(spend.input)}</dd>
              <dt>Output</dt>
              <dd>{formatTokens(spend.output)}</dd>
              <dt>Cache read</dt>
              <dd>{formatTokens(spend.cacheRead)}</dd>
              <dt>Cache write</dt>
              <dd>{formatTokens(spend.cacheWrite)}</dd>
              <dt>Total</dt>
              <dd>{formatTokens(modelTokens(spend))}</dd>
            </dl>
          </section>
        )}
      </For>
      <p class="usage-note">Estimated at API prices.</p>
    </>
  );
}
