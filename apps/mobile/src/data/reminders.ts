import {
  DEFAULT_REMINDER_SETTINGS,
  ReminderError,
  buzzAt,
  type CalendarItem,
  type FireLogEntry,
  type Reminder,
  type ReminderSettings,
  type SlotResult,
} from '@openhoop/core/reminders';

import { REMINDER_NOTE_PREFIX } from './reminderIds';
import type { Notice } from './types';

export { REMINDER_NOTE_PREFIX, isReminderNoteId } from './reminderIds';

export const REMINDERS_KEY = 'reminders.list';
export const REMINDER_SETTINGS_KEY = 'reminders.settings';
export const REMINDER_LOG_KEY = 'reminders.log';
export const REMINDER_CALENDARS_KEY = 'reminders.calendars';
export const REMINDER_FILL_KEY = 'reminders.lastFill';

/** How far ahead calendar events become reminders. */
export const CALENDAR_AHEAD_S = 2 * 86_400;
/** How far ahead the phone schedules reminder notifications, and how many at most. */
export const NOTIFY_AHEAD_S = 7 * 86_400;
export const NOTIFY_MAX = 30;

export interface CalendarPrefs {
  enabled: boolean;
  ids: string[];
}

export interface CalendarChoice {
  id: string;
  title: string;
  account: string | null;
}

export type CalendarPermission = 'granted' | 'denied' | 'undetermined';

export interface LastFill {
  at: number;
  slots: SlotResult[];
  waiting: number;
  clockSet: boolean;
}

export interface RemindersView {
  list: Reminder[];
  settings: ReminderSettings;
  log: FireLogEntry[];
  lastFill: LastFill | null;
  problem: Notice | null;
  calendar: CalendarPrefs;
  calendars: CalendarChoice[];
  calendarPermission: CalendarPermission | null;
}

export type AddOutcome = 'added' | 'unparsed';

export interface ReminderActions {
  add(line: string): Promise<AddOutcome>;
  remove(id: string): Promise<void>;
  done(id: string): Promise<void>;
  snooze(id: string): Promise<void>;
  setLead(id: string, leadMin: number): Promise<void>;
  setSettings(settings: ReminderSettings): Promise<void>;
  /** Puts the next buzzes on the band now; false when the band could not be reached. */
  loadToBand(): Promise<boolean>;
  clearBand(): Promise<boolean>;
  testBuzz(): Promise<boolean>;
  /** Asks for calendar access and lists the phone's calendars. */
  findCalendars(): Promise<void>;
  setCalendar(prefs: CalendarPrefs): Promise<void>;
}

export const DEFAULT_CALENDAR_PREFS: CalendarPrefs = { enabled: false, ids: [] };

export const EMPTY_REMINDERS: RemindersView = {
  list: [],
  settings: DEFAULT_REMINDER_SETTINGS,
  log: [],
  lastFill: null,
  problem: null,
  calendar: DEFAULT_CALENDAR_PREFS,
  calendars: [],
  calendarPermission: null,
};

function parseJson(raw: string | null): unknown {
  if (raw === null || raw === '') return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function parseCalendarPrefs(raw: string | null): CalendarPrefs {
  const value = parseJson(raw);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return DEFAULT_CALENDAR_PREFS;
  const { enabled, ids } = value as Record<string, unknown>;
  return { enabled: enabled === true, ids: Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [] };
}

export function serializeCalendarPrefs(prefs: CalendarPrefs): string {
  return JSON.stringify({ enabled: prefs.enabled, ids: prefs.ids });
}

export function parseLastFill(raw: string | null): LastFill | null {
  const value = parseJson(raw);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { at, slots, waiting, clockSet } = value as Record<string, unknown>;
  if (typeof at !== 'number' || !Array.isArray(slots) || typeof waiting !== 'number') return null;
  return { at, slots: slots as SlotResult[], waiting, clockSet: clockSet === true };
}

export function serializeLastFill(fill: LastFill): string {
  return JSON.stringify(fill);
}

export function newReminderId(nowMs: number, random: number = Math.random()): string {
  return `r${nowMs.toString(36)}${Math.floor(random * 1e6).toString(36)}`;
}

export interface ReminderNote {
  /** Notification id: REMINDER_NOTE_PREFIX + reminder id. */
  id: string;
  reminderId: string;
  /** Milliseconds. */
  at: number;
  text: string;
  /** When the thing itself happens, unix seconds. */
  eventAt: number;
}

/** One phone notification per open reminder, at its buzz time, for the coming week. */
export function reminderNotes(list: readonly Reminder[], nowS: number): ReminderNote[] {
  return list
    .filter((r) => !r.done)
    .map((r) => ({ reminder: r, at: buzzAt(r) }))
    .filter(({ at }) => at > nowS && at <= nowS + NOTIFY_AHEAD_S)
    .sort((a, b) => a.at - b.at)
    .slice(0, NOTIFY_MAX)
    .map(({ reminder, at }) => ({ id: `${REMINDER_NOTE_PREFIX}${reminder.id}`, reminderId: reminder.id, at: at * 1000, text: reminder.text, eventAt: reminder.at }));
}

/** Calendar events with a start time in the window; all-day events have no time to buzz at. */
export function calendarItems(events: readonly { id: string; title?: string | null; startDate: string | Date; allDay?: boolean }[], fromS: number, toS: number): CalendarItem[] {
  const out: CalendarItem[] = [];
  for (const event of events) {
    if (event.allDay === true) continue;
    const at = Math.floor(new Date(event.startDate).getTime() / 1000);
    if (!Number.isFinite(at) || at < fromS || at > toS) continue;
    const title = (event.title ?? '').trim();
    out.push({ id: event.id, at, title: title.length === 0 ? '…' : title.slice(0, 120) });
  }
  return out;
}

export function reminderProblem(error: unknown): Notice {
  if (error instanceof ReminderError) {
    if (error.reason === 'clock-unknown') return { key: 'reminders.problem.clock' };
    if (error.reason === 'rejected') return { key: 'reminders.problem.rejected', params: { slot: error.slot ?? '?', status: error.status ?? '?' } };
    return { key: 'reminders.problem.notArmed', params: { slot: error.slot ?? '?' } };
  }
  return { key: 'reminders.problem.unreachable' };
}
