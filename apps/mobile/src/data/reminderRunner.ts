import {
  LEAD_CHOICES_MIN,
  clearReminderSlots,
  fillReminderSlots,
  logFill,
  markDone,
  matchFired,
  mergeCalendar,
  parseFireLog,
  parseReminderSettings,
  parseReminders,
  planBuzzes,
  pruneReminders,
  serializeFireLog,
  serializeReminderSettings,
  serializeReminders,
  snooze,
  testReminderBuzz,
  type Reminder,
  type ReminderSettings,
} from '@openhoop/core/reminders';
import { parseQuickAdd } from '@openhoop/core/quick-add';
import type { AlarmEvent, Session } from '@openhoop/core';

import { translate } from '@/i18n';
import { deviceTzOffsetS } from '@/lib/dates';
import { formatClock } from '@/lib/format';

import { phoneCalendarFeed, type CalendarFeed } from './calendarFeed';
import { replaceReminderNotes } from './notifier';
import {
  CALENDAR_AHEAD_S,
  EMPTY_REMINDERS,
  REMINDERS_KEY,
  REMINDER_CALENDARS_KEY,
  REMINDER_FILL_KEY,
  REMINDER_LOG_KEY,
  REMINDER_SETTINGS_KEY,
  newReminderId,
  parseCalendarPrefs,
  parseLastFill,
  reminderNotes,
  reminderProblem,
  serializeCalendarPrefs,
  serializeLastFill,
  type AddOutcome,
  type CalendarPrefs,
  type ReminderActions,
  type RemindersView,
} from './reminders';
import type { Language } from './types';

export { EMPTY_REMINDERS };

export type BandTask = (session: Session, deviceId: number) => Promise<void>;

/** What the reminder runner needs from the app controller. */
export interface ReminderHost {
  ready(): boolean;
  getSetting(key: string): Promise<string | null>;
  setSetting(key: string, value: string): Promise<void>;
  /** Runs a task on the band, connecting if needed. Throws when the band cannot be reached or is busy. */
  onBand(task: BandTask): Promise<void>;
  alarmEvents(deviceId: number): Promise<AlarmEvent[]>;
  language(): Language;
  view(): RemindersView;
  patch(view: RemindersView): void;
}

export type NoteScheduler = typeof replaceReminderNotes;

function nowS(): number {
  return Math.floor(Date.now() / 1000);
}

function clockAt(unixS: number): string {
  return formatClock(unixS, deviceTzOffsetS(new Date(unixS * 1000)));
}

/**
 * Keeps the reminder list, the phone notifications and the band's slots 2 to 6 in step.
 * The band is filled on every sync (the controller calls `onSync`) and after each change.
 */
export class ReminderRunner {
  private queued: { id: string; action: 'done' | 'snooze' }[] = [];
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly host: ReminderHost,
    private readonly calendar: CalendarFeed = phoneCalendarFeed,
    private readonly scheduleNotes: NoteScheduler = replaceReminderNotes,
  ) {}

  private patch(change: Partial<RemindersView>): void {
    this.host.patch({ ...this.host.view(), ...change });
  }

  /** Runs changes one after another so two quick taps cannot overwrite each other. */
  private serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(task, task);
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async load(): Promise<void> {
    const list = pruneReminders(parseReminders(await this.host.getSetting(REMINDERS_KEY)), nowS());
    this.patch({
      list,
      settings: parseReminderSettings(await this.host.getSetting(REMINDER_SETTINGS_KEY)),
      log: parseFireLog(await this.host.getSetting(REMINDER_LOG_KEY)),
      lastFill: parseLastFill(await this.host.getSetting(REMINDER_FILL_KEY)),
      calendar: parseCalendarPrefs(await this.host.getSetting(REMINDER_CALENDARS_KEY)),
    });
    const queued = this.queued;
    this.queued = [];
    for (const item of queued) await (item.action === 'done' ? this.actions.done(item.id) : this.actions.snooze(item.id));
    await this.refreshCalendar().catch(() => undefined);
    await this.saveList(this.host.view().list);
  }

  /** Called inside a band sync, with the band connected. Never throws: a sync must not fail on reminders. */
  async onSync(session: Session, deviceId: number): Promise<void> {
    await this.refreshCalendar().catch(() => undefined);
    await this.fill(session, deviceId);
  }

  private async fill(session: Session, deviceId: number): Promise<void> {
    const { list, settings } = this.host.view();
    const at = nowS();
    let { log } = this.host.view();
    try {
      const fill = await fillReminderSlots(session, planBuzzes(list, settings, at), Date.now());
      log = logFill(log, fill, list, at);
      const lastFill = { at, slots: fill.slots, waiting: fill.waiting, clockSet: fill.clockSet };
      await this.host.setSetting(REMINDER_FILL_KEY, serializeLastFill(lastFill));
      this.patch({ lastFill, problem: null });
    } catch (error) {
      this.patch({ problem: reminderProblem(error) });
    }
    try {
      log = matchFired(log, await this.host.alarmEvents(deviceId), list);
    } catch {
      // The log keeps what it had.
    }
    await this.host.setSetting(REMINDER_LOG_KEY, serializeFireLog(log));
    this.patch({ log });
  }

  private async refreshCalendar(): Promise<void> {
    const { calendar, list, settings } = this.host.view();
    if (!calendar.enabled || calendar.ids.length === 0) return;
    if ((await this.calendar.permission(false)) !== 'granted') {
      this.patch({ calendarPermission: 'denied' });
      return;
    }
    const from = nowS();
    const items = await this.calendar.events(calendar.ids, from, from + CALENDAR_AHEAD_S);
    await this.saveList(mergeCalendar(list, items, settings.defaultLeadMin));
  }

  private async saveList(list: Reminder[]): Promise<void> {
    await this.host.setSetting(REMINDERS_KEY, serializeReminders(list));
    this.patch({ list });
    await this.notify(list);
  }

  private async notify(list: readonly Reminder[]): Promise<void> {
    const language = this.host.language();
    await this.scheduleNotes(
      reminderNotes(list, nowS()),
      {
        channel: translate(language, 'reminders.channel'),
        done: translate(language, 'reminders.action.done'),
        snooze: translate(language, 'reminders.action.snooze'),
        body: (note) => translate(language, 'reminders.note.body', { time: clockAt(note.eventAt) }),
      },
      Date.now(),
    ).catch(() => undefined);
  }

  /** Saves a change, then tries to put it on the band at once; a missing band waits for the next sync. */
  private async change(next: Reminder[]): Promise<void> {
    await this.saveList(pruneReminders(next, nowS()));
    await this.push(true);
  }

  private async push(auto: boolean): Promise<boolean> {
    try {
      await this.host.onBand((session, deviceId) => this.fill(session, deviceId));
      return true;
    } catch (error) {
      this.patch({ problem: auto ? { key: 'reminders.problem.later' } : reminderProblem(error) });
      return false;
    }
  }

  readonly actions: ReminderActions = {
    add: (line: string): Promise<AddOutcome> =>
      this.serial(async () => {
        const parsed = parseQuickAdd(line, new Date());
        if (parsed === null) return 'unparsed';
        const { list, settings } = this.host.view();
        const reminder: Reminder = { id: newReminderId(Date.now()), at: parsed.at, text: parsed.text, leadMin: settings.defaultLeadMin, done: false, source: 'manual', snoozeAt: null };
        await this.change([...list, reminder].sort((a, b) => a.at - b.at));
        return 'added';
      }),
    remove: (id: string) => this.serial(() => this.change(this.host.view().list.filter((r) => r.id !== id))),
    done: (id: string) =>
      this.serial(async () => {
        if (!this.host.ready()) {
          this.queued.push({ id, action: 'done' });
          return;
        }
        await this.change(markDone(this.host.view().list, id));
      }),
    snooze: (id: string) =>
      this.serial(async () => {
        if (!this.host.ready()) {
          this.queued.push({ id, action: 'snooze' });
          return;
        }
        await this.change(snooze(this.host.view().list, id, nowS()));
      }),
    setLead: (id: string, leadMin: number) =>
      this.serial(async () => {
        if (!LEAD_CHOICES_MIN.includes(leadMin)) return;
        await this.change(this.host.view().list.map((r) => (r.id === id ? { ...r, leadMin, snoozeAt: null } : r)));
      }),
    setSettings: (settings: ReminderSettings) =>
      this.serial(async () => {
        await this.host.setSetting(REMINDER_SETTINGS_KEY, serializeReminderSettings(settings));
        this.patch({ settings });
        await this.push(true);
      }),
    loadToBand: () => this.serial(() => this.push(false)),
    clearBand: () =>
      this.serial(async () => {
        try {
          await this.host.onBand((session) => clearReminderSlots(session));
          this.patch({ problem: null, lastFill: null });
          await this.host.setSetting(REMINDER_FILL_KEY, '');
          return true;
        } catch (error) {
          this.patch({ problem: reminderProblem(error) });
          return false;
        }
      }),
    testBuzz: async () => {
      try {
        await this.host.onBand((session) => testReminderBuzz(session));
        return true;
      } catch (error) {
        this.patch({ problem: reminderProblem(error) });
        return false;
      }
    },
    findCalendars: () =>
      this.serial(async () => {
        const permission = await this.calendar.permission(true).catch((): 'denied' => 'denied');
        this.patch({ calendarPermission: permission });
        if (permission !== 'granted') return;
        this.patch({ calendars: await this.calendar.calendars().catch(() => []) });
      }),
    setCalendar: (prefs: CalendarPrefs) =>
      this.serial(async () => {
        await this.host.setSetting(REMINDER_CALENDARS_KEY, serializeCalendarPrefs(prefs));
        const list = prefs.enabled ? this.host.view().list : this.host.view().list.filter((r) => r.source === 'manual' || r.done);
        this.patch({ calendar: prefs });
        await this.saveList(list);
        if (prefs.enabled) await this.refreshCalendar().catch(() => undefined);
        await this.push(true);
      }),
  };
}
