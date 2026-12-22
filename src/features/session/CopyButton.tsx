import { createSignal } from "solid-js";
import "./LinkCard.css";

export function CopyButton(props: { copy(): Promise<void> }) {
  const [label, setLabel] = createSignal("Copy");
  const copy = async () => {
    try {
      await props.copy();
      setLabel("Copied");
    } catch (error) {
      console.error("[session] could not copy", error);
      setLabel("Copy failed");
    }
    setTimeout(() => setLabel("Copy"), 1500);
  };
  return (
    <button type="button" class="link-card-button quiet" onClick={() => void copy()}>
      {label()}
    </button>
  );
}
