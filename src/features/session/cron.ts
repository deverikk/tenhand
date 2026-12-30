const MINUTE = 60_000;
const DAYS_AHEAD = 366 * 5;
// Claude Code starts repeating jobs a little late, so they don't all come at once.
const LATEST = 30;

const RANGES = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
] as const;

type Fields = { sets: Set<number>[]; anyDay: boolean; anyWeekday: boolean };

function fieldSet(field: string, [low, high]: readonly [number, number]): Set<number> | null {
  const found = new Set<number>();
  for (const part of field.split(",")) {
    const [, range, first, last, step] = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part) ?? [];
    if (!range || step === "0") return null;
    const from = range === "*" ? low : Number(first);
    const to = range === "*" || (step && !last) ? high : Number(last ?? first);
    if (from < low || to > high || from > to) return null;
    for (let at = from; at <= to; at += Number(step ?? 1)) found.add(at);
  }
  return found;
}

function parse(cron: string): Fields | null {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const sets = fields.map((field, index) => fieldSet(field, RANGES[index]));
  if (!sets.every((set) => set !== null)) return null;
  if (sets[4].has(7)) sets[4].add(0);
  return { sets, anyDay: fields[2] === "*", anyWeekday: fields[4] === "*" };
}

function onDay({ sets, anyDay, anyWeekday }: Fields, at: Date) {
  if (!sets[3].has(at.getMonth() + 1)) return false;
  const day = sets[2].has(at.getDate());
  const weekday = sets[4].has(at.getDay());
  return anyDay || anyWeekday ? day && weekday : day || weekday;
}

const matches = (fields: Fields, at: Date) =>
  fields.sets[0].has(at.getMinutes()) && fields.sets[1].has(at.getHours()) && onDay(fields, at);

/** When a job with these five fields comes next, in local time. */
export function nextTime(cron: string, after: number): number | null {
  const fields = parse(cron);
  if (!fields) return null;
  const at = new Date(after);
  at.setSeconds(0, 0);
  at.setMinutes(at.getMinutes() + 1);
  for (let days = 0; days < DAYS_AHEAD;) {
    if (!onDay(fields, at)) {
      at.setHours(24, 0, 0, 0);
      days++;
    } else if (!fields.sets[1].has(at.getHours())) {
      at.setHours(at.getHours() + 1, 0, 0, 0);
      if (!at.getHours()) days++;
    } else if (fields.sets[0].has(at.getMinutes())) return at.getTime();
    else at.setMinutes(at.getMinutes() + 1);
  }
  return null;
}

/** The run after `now`, as late after its minute as the one at `last` was. */
export function repeat(cron: string, last: number, now: number): number | null {
  const fields = parse(cron);
  if (!fields) return null;
  const minute = Math.floor(last / MINUTE) * MINUTE;
  const back = Array.from({ length: LATEST }, (_, late) => minute - late * MINUTE);
  const late = last - (back.find((at) => matches(fields, new Date(at))) ?? last);
  const next = nextTime(cron, now - late);
  return next === null ? null : next + late;
}
