export interface NoticeCommand {
  command: string;
  args?: unknown;
}

export interface NoticeAction extends NoticeCommand {
  label: string;
}

/** A toast and inbox entry another feature posts; opening it and its buttons run commands. */
export interface Notice {
  /** Null for a card that never got one. */
  sessionId: string | null;
  /** Which notification setting decides how it's delivered. */
  kind: "finished" | "failed" | "permission";
  title: string;
  body: string;
  urgent: boolean;
  silent?: boolean;
  /** News about Tenhand itself, which shows its mark. */
  aboutApp?: boolean;
  /** Only a line in the inbox, without a toast. */
  inboxOnly?: boolean;
  open: NoticeCommand;
  actions: NoticeAction[];
}

export const commandTarget = ({ command, args }: NoticeCommand) => JSON.stringify({ command, args });

export function decodeCommand(raw: string): NoticeCommand | null {
  try {
    const parsed = JSON.parse(raw) as Partial<NoticeCommand>;
    return typeof parsed.command === "string" ? { command: parsed.command, args: parsed.args } : null;
  } catch {
    return null;
  }
}
