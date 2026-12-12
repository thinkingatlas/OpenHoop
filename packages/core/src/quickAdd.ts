/**
 * One-line reminder entry: "18:30 call the bank", "tomorrow 9am dentist", "in 20 min stretch",
 * "call the bank at 6:30pm", "fri 10:00 standup". Own design.
 *
 * A time needs a colon, am/pm, "at" or "in ..." so "3 eggs" stays text. A time that has passed
 * today moves to tomorrow, unless a day was named.
 */

export interface QuickAdd {
  /** Unix seconds. */
  at: number;
  text: string;
}

const MAX_TEXT = 120;
const WEEKDAYS: readonly (readonly string[])[] = [
  ['sun', 'sunday'],
  ['mon', 'monday'],
  ['tue', 'tues', 'tuesday'],
  ['wed', 'wednesday'],
  ['thu', 'thur', 'thurs', 'thursday'],
  ['fri', 'friday'],
  ['sat', 'saturday'],
];

interface Clock {
  hours: number;
  minutes: number;
}

function weekdayOf(word: string): number | null {
  const lower = word.toLowerCase();
  const index = WEEKDAYS.findIndex((names) => names.includes(lower));
  return index === -1 ? null : index;
}

function toClock(hourText: string, minuteText: string | undefined, meridiem: string | undefined): Clock | null {
  let hours = Number(hourText);
  const minutes = minuteText === undefined ? 0 : Number(minuteText);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || minutes < 0 || minutes > 59) return null;
  if (meridiem !== undefined) {
    if (hours < 1 || hours > 12) return null;
    const pm = meridiem.toLowerCase().startsWith('p');
    if (hours === 12) hours = pm ? 12 : 0;
    else if (pm) hours += 12;
  } else if (hours < 0 || hours > 23) {
    return null;
  }
  return { hours, minutes };
}

// 18:30, 18.30, 6:30pm, 6pm, 6 pm
const CLOCK = /^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/i;
const HAS_SEPARATOR = /[:.]\d{2}/;

function clockToken(token: string, allowBare: boolean): Clock | null {
  const match = CLOCK.exec(token);
  if (match === null) return null;
  const [, hour, minute, meridiem] = match;
  if (hour === undefined) return null;
  if (meridiem === undefined && !HAS_SEPARATOR.test(token) && !allowBare) return null;
  return toClock(hour, minute, meridiem);
}

const RELATIVE = /^in\s+(\d{1,3})\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b\s*(.*)$/i;

function cleanText(words: readonly string[]): string {
  return words.join(' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
}

/** Joins "6 pm" into "6pm" so the clock is one token. */
function tokens(line: string): string[] {
  return line
    .trim()
    .replace(/(\d)\s+(am|pm|a\.m\.|p\.m\.)(?=\s|$)/gi, '$1$2')
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

function atClock(now: Date, dayOffset: number, clock: Clock): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, clock.hours, clock.minutes, 0, 0);
}

interface DayWord {
  offset: number | null;
  weekday: number | null;
}

function dayWord(word: string): DayWord | null {
  const lower = word.toLowerCase();
  if (lower === 'today') return { offset: 0, weekday: null };
  if (lower === 'tomorrow' || lower === 'tmrw' || lower === 'tmr') return { offset: 1, weekday: null };
  const weekday = weekdayOf(lower);
  return weekday === null ? null : { offset: null, weekday };
}

function resolve(now: Date, clock: Clock, day: DayWord | null): number {
  if (day !== null && day.offset !== null) return Math.floor(atClock(now, day.offset, clock).getTime() / 1000);
  if (day !== null && day.weekday !== null) {
    let add = (day.weekday - now.getDay() + 7) % 7;
    if (add === 0 && atClock(now, 0, clock).getTime() <= now.getTime()) add = 7;
    return Math.floor(atClock(now, add, clock).getTime() / 1000);
  }
  const today = atClock(now, 0, clock);
  return Math.floor((today.getTime() <= now.getTime() ? atClock(now, 1, clock) : today).getTime() / 1000);
}

export function parseQuickAdd(line: string, now: Date): QuickAdd | null {
  const trimmed = line.trim();
  const relative = RELATIVE.exec(trimmed);
  if (relative !== null) {
    const [, amount, unit, rest] = relative;
    const value = Number(amount);
    if (!Number.isInteger(value) || value <= 0 || unit === undefined) return null;
    const seconds = unit.toLowerCase().startsWith('h') ? value * 3600 : value * 60;
    const text = cleanText(tokens(rest ?? ''));
    return text.length === 0 ? null : { at: Math.floor(now.getTime() / 1000) + seconds, text };
  }

  const words = tokens(trimmed);
  if (words.length < 2) return null;

  // Leading: [day] [at] clock text...
  let i = 0;
  const leadDay = dayWord(words[0] ?? '');
  if (leadDay !== null) i += 1;
  const sawAt = words[i]?.toLowerCase() === 'at';
  if (sawAt) i += 1;
  const leadClock = clockToken(words[i] ?? '', sawAt);
  if (leadClock !== null) {
    const text = cleanText(words.slice(i + 1));
    return text.length === 0 ? null : { at: resolve(now, leadClock, leadDay), text };
  }

  // Trailing: text... [day] [at] clock [day]
  let end = words.length;
  let trailDay = dayWord(words[end - 1] ?? '');
  if (trailDay !== null) end -= 1;
  const lastClockText = words[end - 1] ?? '';
  const beforeIsAt = words[end - 2]?.toLowerCase() === 'at';
  const trailClock = clockToken(lastClockText, beforeIsAt);
  if (trailClock === null) return null;
  end -= 1;
  if (beforeIsAt) end -= 1;
  if (trailDay === null) {
    trailDay = dayWord(words[end - 1] ?? '');
    if (trailDay !== null) end -= 1;
  }
  const text = cleanText(words.slice(leadDay === null ? 0 : 1, end));
  return text.length === 0 ? null : { at: resolve(now, trailClock, trailDay ?? leadDay), text };
}
