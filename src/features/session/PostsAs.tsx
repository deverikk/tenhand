import { Show } from "solid-js";
import { repoAccounts } from "./repoAccounts";

/** Whose name goes on what is posted. Says nothing while there is only one account. */
export const PostsAs = (props: { repo: string | null | undefined; before?: string; after?: string }) => (
  <Show when={repoAccounts.of(props.repo)?.login}>
    {(login) => (
      <>
        {props.before}Posts as {login()}
        {props.after}
      </>
    )}
  </Show>
);
