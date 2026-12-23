import { createSignal } from "solid-js";
import { pickDue, type ArchiveSettings, type Picked } from "./archive";
import type { SessionSummary } from "./history";
import type { SessionPull } from "./pullMarks";

export interface AutoArchiveHost {
  settings(): ArchiveSettings;
  update(changes: Partial<ArchiveSettings>): void;
  sessions(): Promise<SessionSummary[]>;
  pullsOf(sessionId: string): SessionPull[];
  /** Working, waiting for you, on screen, or with something you wrote and didn't send. */
  inUse(sessionId: string): boolean;
  /** Leaves out the ones with a draft, a waiting message or changes that aren't committed. */
  archivable(sessionIds: string[]): Promise<string[]>;
  archive(sessionIds: string[]): Promise<string[]>;
  tell(archived: SessionSummary[], why: Picked): void;
  now(): number;
}

export function createAutoArchive(host: AutoArchiveHost) {
  const [asking, setAsking] = createSignal<string[]>([]);
  let working: Promise<void> = Promise.resolve();

  const sweep = async () => {
    const settings = host.settings();
    const sessions = await host.sessions();
    const due = pickDue(sessions, settings, host.now(), host.pullsOf, host.inUse);
    const ids = [...due.merged, ...due.quiet];
    const free = new Set(ids.length ? await host.archivable(ids) : []);
    // One may have been picked up while git was looking.
    const ready = (id: string) => free.has(id) && !host.inUse(id);
    const quiet = due.quiet.filter(ready);
    const agreed = host.settings().agreed;
    setAsking(agreed ? [] : quiet);
    const going = [...due.merged.filter(ready), ...(agreed ? quiet : [])];
    if (!going.length) return;
    const archived = new Set(await host.archive(going));
    if (!archived.size) return;
    host.tell(
      sessions.filter((session) => archived.has(session.id)),
      { merged: due.merged.filter((id) => archived.has(id)), quiet: due.quiet.filter((id) => archived.has(id)) },
    );
  };

  const run = () =>
    (working = working
      .then(sweep)
      .catch((error: unknown) => console.error("[archive] could not archive by itself", error)));

  return {
    /** Quiet sessions that wait for a yes, because this would be the first time. */
    asking,
    run,
    agree() {
      host.update({ agreed: true });
      setAsking([]);
      return run();
    },
    decline() {
      host.update({ quietDays: 0 });
      setAsking([]);
    },
  };
}
