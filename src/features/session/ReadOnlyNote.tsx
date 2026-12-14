import "./ReadOnlyNote.css";

export function ReadOnlyNote(props: { onContinue(): void }) {
  return (
    <div class="read-only" role="note">
      <p>
        <strong>Imported from Claude Code, so it's read-only.</strong> Continue it here only if no other app still has
        it open, or the two will mix their replies.
      </p>
      <button type="button" class="read-only-continue" onClick={() => props.onContinue()}>
        Continue here
      </button>
    </div>
  );
}

export function WorktreeGoneNote(props: { onNew(): void }) {
  return (
    <div class="read-only" role="note">
      <p>
        <strong>Its worktree was removed, so this session can't continue.</strong> The branch it worked on is kept.
      </p>
      <button type="button" class="read-only-continue" onClick={() => props.onNew()}>
        New session
      </button>
    </div>
  );
}
