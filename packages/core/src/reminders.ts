/**
 * Reminders as wrist buzzes: the next reminders go into the band's spare alarm slots (2 to 6),
 * so the band buzzes on time even when the phone is out of range. Slot 1 stays the wake alarm.
 *
 * Own design. Unproven on hardware: that the 5.0/MG honours slots 2 to 6 (see docs/provenance.md).
 *
 * Safety: every command this file sends goes through `reminderSend`, which only lets the
 * commands in REMINDER_COMMANDS through. RUN_ALARM (68) is never sent: on the 5.0/MG it rings
 * the slot and deletes it. Firmware, reboot, power and erase commands are never sent.
 */
import {
  ALARM_SLOT_MAX,
  BAND_ALARM_HAPTICS,
  Command,
  MIN_ALARM_LEAD_S,
  alarmDisableBody,
  alarmGetBody,
  alarmSetBody,
  clockSetDeprecatedBody,
  decodeAlarmReading,
  decodeAlarmStatus,
  hapticPatternBody,
  isAlarmRejection,
  stopHapticsBody,
} from '@openhoop/protocol';
import type { AlarmStatus, CommandGrant } from '@openhoop/protocol';
import type { AlarmEvent } from './alarm';
import { ALARM_SLOT } from './alarm';
import type { CommandResponse, Session } from './session';
import { CommandFailedError } from './session';

export const WAKE_SLOT = ALARM_SLOT;
export const REMINDER_SLOTS: readonly number[] = [2, 3, 4, 5, 6];
export const DEFAULT_LEAD_MIN = 10;
export const LEAD_CHOICES_MIN: readonly number[] = [0, 5, 10, 15, 30];
export const NAG_AFTER_MIN = 10;
export const MAX_NAGGED = 2;
export const SNOOZE_MIN = 10;
const READBACK_TOLERANCE_S = 1;
const FIRED_TOLERANCE_S = 120;
const WRITE = { confirmWrite: true } as const;

/**
 * The only commands reminder code sends. SET_CLOCK is listed twice: the 5.0/MG sets its clock
 * with command 10 (SET_CLOCK_DEPRECATED in the schema), the same one OpenHoop's clock sync uses.
 * Reading the clock (GET_CLOCK_DEPRECATED, GET_HELLO) is done by Session itself and is read-only.
 */
export const REMINDER_COMMANDS: ReadonlySet<number> = new Set<number>([
  Command.SET_CLOCK,
  Command.SET_CLOCK_DEPRECATED,
  Command.RUN_HAPTIC_PATTERN_MAVERICK,
  Command.SET_ALARM_TIME,
  Command.GET_ALARM_TIME,
  Command.DISABLE_ALARM,
  Command.STOP_HAPTICS,
]);

export class ReminderCommandError extends Error {
  constructor(readonly command: number) {
    super(`command ${command} is not on the reminder allow list`);
    this.name = 'ReminderCommandError';
  }
}

export type ReminderFailure = 'clock-unknown' | 'rejected' | 'not-armed';

export class ReminderError extends Error {
  constructor(
    readonly reason: ReminderFailure,
    readonly slot: number | null = null,
    readonly status: AlarmStatus | null = null,
  ) {
    super(`reminder ${reason}${slot === null ? '' : ` in slot ${slot}`}${status === null ? '' : ` (${status})`}`);
    this.name = 'ReminderError';
  }
}

/** Sends a command only when it is on the allow list; anything else throws before a byte is written. */
export function reminderSend(session: Session, command: number, body: Uint8Array, grant: CommandGrant = {}): Promise<CommandResponse> {
  if (!REMINDER_COMMANDS.has(command)) return Promise.reject(new ReminderCommandError(command));
  return session.send(command, body, grant);
}

function checkReminderSlot(slot: number): number {
  if (!REMINDER_SLOTS.includes(slot) || slot > ALARM_SLOT_MAX) throw new RangeError(`reminder slot must be one of ${REMINDER_SLOTS.join(', ')}`);
  return slot;
}

// ---------------------------------------------------------------------------
// Reminders and the buzz plan (pure)

export type ReminderSource = 'manual' | 'calendar';

export interface Reminder {
  id: string;
  /** When the thing happens, unix seconds. */
  at: number;
  text: string;
  /** Buzz this many minutes before `at`. */
  leadMin: number;
  done: boolean;
  source: ReminderSource;
  /** Set by "+10 min": the buzz moves here instead of `at - lead`. */
  snoozeAt: number | null;
}

export interface ReminderSettings {
  /** Global switch for the second buzz when a reminder is not marked done. */
  nag: boolean;
  defaultLeadMin: number;
}

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = { nag: true, defaultLeadMin: DEFAULT_LEAD_MIN };

export type BuzzKind = 'buzz' | 'nag';

export interface PlannedBuzz {
  reminderId: string;
  kind: BuzzKind;
  /** Unix seconds, phone time. */
  at: number;
}

export function buzzAt(reminder: Reminder): number {
  return reminder.snoozeAt ?? reminder.at - Math.max(0, reminder.leadMin) * 60;
}

/**
 * Every buzz still to come, soonest first: one per open reminder, plus a nag NAG_AFTER_MIN later
 * for the first MAX_NAGGED open reminders when nagging is on. Buzzes closer than the band's
 * minimum lead are left out; two buzzes in the same second become one.
 */
export function planBuzzes(reminders: readonly Reminder[], settings: ReminderSettings, nowS: number): PlannedBuzz[] {
  const earliest = nowS + MIN_ALARM_LEAD_S;
  const open = reminders.filter((r) => !r.done).sort((a, b) => buzzAt(a) - buzzAt(b) || a.id.localeCompare(b.id));
  const out: PlannedBuzz[] = [];
  let nagged = 0;
  for (const reminder of open) {
    const first = buzzAt(reminder);
    const nagAt = first + NAG_AFTER_MIN * 60;
    if (first >= earliest) out.push({ reminderId: reminder.id, kind: 'buzz', at: first });
    if (settings.nag && nagged < MAX_NAGGED && nagAt >= earliest) {
      out.push({ reminderId: reminder.id, kind: 'nag', at: nagAt });
      nagged += 1;
    }
  }
  out.sort((a, b) => a.at - b.at || (a.kind === b.kind ? 0 : a.kind === 'buzz' ? -1 : 1));
  return out.filter((buzz, i) => i === 0 || out[i - 1]?.at !== buzz.at);
}

/** The buzzes that fit in the band now: the first REMINDER_SLOTS.length of the plan. */
export function bandBuzzes(buzzes: readonly PlannedBuzz[]): PlannedBuzz[] {
  return buzzes.slice(0, REMINDER_SLOTS.length);
}

export function markDone(reminders: readonly Reminder[], id: string): Reminder[] {
  return reminders.map((r) => (r.id === id ? { ...r, done: true } : r));
}

export function snooze(reminders: readonly Reminder[], id: string, nowS: number): Reminder[] {
  return reminders.map((r) => (r.id === id ? { ...r, done: false, snoozeAt: nowS + SNOOZE_MIN * 60 } : r));
}

const KEEP_PAST_S = 24 * 3600;

/** Drops reminders whose time is more than a day gone, so the list stays short. */
export function pruneReminders(reminders: readonly Reminder[], nowS: number): Reminder[] {
  return reminders.filter((r) => Math.max(r.at, r.snoozeAt ?? 0) > nowS - KEEP_PAST_S);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseReminder(value: unknown): Reminder | null {
  if (!isRecord(value)) return null;
  const { id, at, text, leadMin, done, source, snoozeAt } = value;
  if (typeof id !== 'string' || id.length === 0 || typeof text !== 'string') return null;
  if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) return null;
  const lead = typeof leadMin === 'number' && Number.isInteger(leadMin) && leadMin >= 0 && leadMin <= 24 * 60 ? leadMin : DEFAULT_LEAD_MIN;
  const snoozed = typeof snoozeAt === 'number' && Number.isFinite(snoozeAt) && snoozeAt > 0 ? snoozeAt : null;
  return { id, at, text, leadMin: lead, done: done === true, source: source === 'calendar' ? 'calendar' : 'manual', snoozeAt: snoozed };
}

function parseJson(raw: string | null): unknown {
  if (raw === null || raw === '') return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function parseReminders(raw: string | null): Reminder[] {
  const value = parseJson(raw);
  if (!Array.isArray(value)) return [];
  return value.map(parseReminder).filter((r): r is Reminder => r !== null);
}

export function serializeReminders(reminders: readonly Reminder[]): string {
  return JSON.stringify(reminders.map((r) => ({ id: r.id, at: r.at, text: r.text, leadMin: r.leadMin, done: r.done, source: r.source, snoozeAt: r.snoozeAt })));
}

export function parseReminderSettings(raw: string | null): ReminderSettings {
  const value = parseJson(raw);
  if (!isRecord(value)) return DEFAULT_REMINDER_SETTINGS;
  const nag = typeof value.nag === 'boolean' ? value.nag : DEFAULT_REMINDER_SETTINGS.nag;
  const lead = value.defaultLeadMin;
  const defaultLeadMin = typeof lead === 'number' && LEAD_CHOICES_MIN.includes(lead) ? lead : DEFAULT_LEAD_MIN;
  return { nag, defaultLeadMin };
}

export function serializeReminderSettings(settings: ReminderSettings): string {
  return JSON.stringify({ nag: settings.nag, defaultLeadMin: settings.defaultLeadMin });
}

/**
 * Calendar events become reminders. A calendar reminder keeps its id across reloads, so its done
 * flag, lead and snooze survive; one the calendar no longer has is dropped unless done.
 */
export interface CalendarItem {
  id: string;
  at: number;
  title: string;
}

export function mergeCalendar(reminders: readonly Reminder[], items: readonly CalendarItem[], defaultLeadMin: number): Reminder[] {
  const byId = new Map(reminders.filter((r) => r.source === 'calendar').map((r) => [r.id, r]));
  const fresh = new Set<string>();
  const out: Reminder[] = reminders.filter((r) => r.source === 'manual');
  for (const item of items) {
    const id = `cal:${item.id}:${item.at}`;
    if (fresh.has(id)) continue;
    fresh.add(id);
    const before = byId.get(id);
    out.push(before === undefined ? { id, at: item.at, text: item.title, leadMin: defaultLeadMin, done: false, source: 'calendar', snoozeAt: null } : { ...before, text: item.title });
  }
  for (const r of byId.values()) if (!fresh.has(r.id) && r.done) out.push(r);
  return out.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

// ---------------------------------------------------------------------------
// Filling the band's slots

export type SlotAction = 'kept' | 'set' | 'cleared' | 'empty';

export interface SlotResult {
  slot: number;
  action: SlotAction;
  /** Phone time the slot buzzes at, null when empty. */
  at: number | null;
  reminderId: string | null;
  kind: BuzzKind | null;
  /** True when GET read back the time just written (or kept), null when nothing was written. */
  readBackOk: boolean | null;
}

export interface SlotFill {
  clockSet: boolean;
  slots: SlotResult[];
  /** Buzzes that did not fit and wait for the next sync. */
  waiting: number;
}

interface BandSlot {
  active: boolean;
  /** Phone time. */
  at: number;
}

async function readSlot(session: Session, slot: number, offset: number): Promise<BandSlot | null> {
  const reply = await reminderSend(session, Command.GET_ALARM_TIME, alarmGetBody(checkReminderSlot(slot)));
  const reading = decodeAlarmReading(reply.body);
  return reading === null ? null : { active: reading.active, at: reading.bandUnixS - offset };
}

async function writeSlot(session: Session, slot: number, at: number, offset: number): Promise<void> {
  let status: AlarmStatus | null;
  try {
    const reply = await reminderSend(session, Command.SET_ALARM_TIME, alarmSetBody(checkReminderSlot(slot), at + offset, BAND_ALARM_HAPTICS), WRITE);
    status = decodeAlarmStatus(reply.body);
  } catch (error) {
    if (error instanceof CommandFailedError && error.command === Command.SET_ALARM_TIME) {
      throw new ReminderError('rejected', slot, decodeAlarmStatus(error.body));
    }
    throw error;
  }
  if (isAlarmRejection(status)) throw new ReminderError('rejected', slot, status);
}

async function clearSlot(session: Session, slot: number): Promise<void> {
  await reminderSend(session, Command.DISABLE_ALARM, alarmDisableBody(checkReminderSlot(slot)), WRITE);
}

async function ensureClock(session: Session, nowMs: number): Promise<{ offset: number; set: boolean }> {
  const known = session.clockOffsetS();
  if (known !== null) return { offset: known, set: false };
  await reminderSend(session, Command.SET_CLOCK_DEPRECATED, clockSetDeprecatedBody(nowMs), WRITE);
  const after = await session.readClockOffset();
  if (after === null) throw new ReminderError('clock-unknown');
  return { offset: after, set: true };
}

function sameTime(a: number, b: number): boolean {
  return Math.abs(a - b) <= READBACK_TOLERANCE_S;
}

/**
 * Puts the next buzzes into slots 2 to 6 and clears the rest. A slot that already holds a wanted
 * time is kept as it is; every write is read back. Slot 1 (the wake alarm) is never read or written.
 * Stops at the first rejected or unconfirmed write and throws, after the slots before it are done.
 */
export async function fillReminderSlots(session: Session, buzzes: readonly PlannedBuzz[], nowMs: number): Promise<SlotFill> {
  const { offset, set } = await ensureClock(session, nowMs);
  const wanted = bandBuzzes(buzzes);
  const current = new Map<number, BandSlot | null>();
  for (const slot of REMINDER_SLOTS) current.set(slot, await readSlot(session, slot, offset));

  const assigned = new Map<number, PlannedBuzz>();
  const placed = new Set<PlannedBuzz>();
  for (const buzz of wanted) {
    for (const slot of REMINDER_SLOTS) {
      const band = current.get(slot);
      if (assigned.has(slot) || band === null || band === undefined || !band.active || !sameTime(band.at, buzz.at)) continue;
      assigned.set(slot, buzz);
      placed.add(buzz);
      break;
    }
  }
  const kept = new Set(assigned.keys());
  const free = REMINDER_SLOTS.filter((slot) => !assigned.has(slot));
  for (const buzz of wanted) {
    if (placed.has(buzz)) continue;
    const slot = free.shift();
    if (slot === undefined) break;
    assigned.set(slot, buzz);
  }

  const results: SlotResult[] = [];
  for (const slot of REMINDER_SLOTS) {
    const buzz = assigned.get(slot);
    const band = current.get(slot) ?? null;
    if (buzz === undefined) {
      if (band !== null && band.active) {
        await clearSlot(session, slot);
        results.push({ slot, action: 'cleared', at: null, reminderId: null, kind: null, readBackOk: null });
      } else {
        results.push({ slot, action: 'empty', at: null, reminderId: null, kind: null, readBackOk: null });
      }
      continue;
    }
    const base = { slot, at: buzz.at, reminderId: buzz.reminderId, kind: buzz.kind };
    if (kept.has(slot)) {
      results.push({ ...base, action: 'kept', readBackOk: true });
      continue;
    }
    await writeSlot(session, slot, buzz.at, offset);
    const after = await readSlot(session, slot, offset);
    const ok = after !== null && after.active && sameTime(after.at, buzz.at);
    results.push({ ...base, action: 'set', readBackOk: ok });
    if (!ok) throw new ReminderError('not-armed', slot);
  }
  return { clockSet: set, slots: results, waiting: Math.max(0, buzzes.length - wanted.length) };
}

/** Clears every reminder slot (2 to 6), one at a time; slot 1 is left alone. */
export async function clearReminderSlots(session: Session): Promise<void> {
  for (const slot of REMINDER_SLOTS) await clearSlot(session, slot);
}

/** A short buzz now, to feel what a reminder will feel like. Needs the band in range. */
export async function testReminderBuzz(session: Session, loops = 1): Promise<void> {
  await reminderSend(session, Command.RUN_HAPTIC_PATTERN_MAVERICK, hapticPatternBody(loops), WRITE);
}

export async function stopReminderBuzz(session: Session): Promise<void> {
  try {
    await reminderSend(session, Command.STOP_HAPTICS, stopHapticsBody(), WRITE);
  } catch (error) {
    if (!(error instanceof CommandFailedError)) throw error;
  }
}

// ---------------------------------------------------------------------------
// "Did it fire?" log (pure)

export interface FireLogEntry {
  reminderId: string;
  text: string;
  kind: BuzzKind;
  slot: number;
  /** Phone time the band should buzz. */
  buzzAt: number;
  armedAt: number;
  readBackOk: boolean;
  /** Time of a band "alarm fired" event (57) near buzzAt, null while none is seen. */
  firedAt: number | null;
  done: boolean;
}

export const FIRE_LOG_MAX = 60;

/** Adds what a fill wrote or kept to the log; one row per reminder, kind and time. */
export function logFill(log: readonly FireLogEntry[], fill: SlotFill, reminders: readonly Reminder[], nowS: number): FireLogEntry[] {
  const out = [...log];
  for (const slot of fill.slots) {
    if (slot.at === null || slot.reminderId === null || slot.kind === null) continue;
    const reminder = reminders.find((r) => r.id === slot.reminderId);
    const index = out.findIndex((e) => e.reminderId === slot.reminderId && e.kind === slot.kind && e.buzzAt === slot.at);
    const entry: FireLogEntry = {
      reminderId: slot.reminderId,
      text: reminder?.text ?? '',
      kind: slot.kind,
      slot: slot.slot,
      buzzAt: slot.at,
      armedAt: index === -1 || slot.action === 'set' ? nowS : (out[index]?.armedAt ?? nowS),
      readBackOk: slot.readBackOk === true,
      firedAt: index === -1 ? null : (out[index]?.firedAt ?? null),
      done: reminder?.done ?? false,
    };
    if (index === -1) out.push(entry);
    else out[index] = entry;
  }
  return out.sort((a, b) => b.buzzAt - a.buzzAt).slice(0, FIRE_LOG_MAX);
}

/** Marks entries whose buzz time has a band "fired" event (57) within two minutes, and copies done flags. */
export function matchFired(log: readonly FireLogEntry[], events: readonly AlarmEvent[], reminders: readonly Reminder[]): FireLogEntry[] {
  const fired = events.filter((e) => e.kind === 'fired').map((e) => e.t);
  return log.map((entry) => {
    const reminder = reminders.find((r) => r.id === entry.reminderId);
    const done = reminder?.done ?? entry.done;
    if (entry.firedAt !== null) return { ...entry, done };
    const hit = fired.find((t) => Math.abs(t - entry.buzzAt) <= FIRED_TOLERANCE_S);
    return { ...entry, firedAt: hit ?? null, done };
  });
}

export function parseFireLog(raw: string | null): FireLogEntry[] {
  const value = parseJson(raw);
  if (!Array.isArray(value)) return [];
  const out: FireLogEntry[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const { reminderId, text, kind, slot, buzzAt: at, armedAt, readBackOk, firedAt, done } = item;
    if (typeof reminderId !== 'string' || typeof text !== 'string' || (kind !== 'buzz' && kind !== 'nag')) continue;
    if (typeof slot !== 'number' || typeof at !== 'number' || typeof armedAt !== 'number') continue;
    out.push({ reminderId, text, kind, slot, buzzAt: at, armedAt, readBackOk: readBackOk === true, firedAt: typeof firedAt === 'number' ? firedAt : null, done: done === true });
  }
  return out.slice(0, FIRE_LOG_MAX);
}

export function serializeFireLog(log: readonly FireLogEntry[]): string {
  return JSON.stringify(log.slice(0, FIRE_LOG_MAX));
}
