import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { AlarmEvent } from '@openhoop/core';
import { DEFAULT_REMINDER_SETTINGS, ReminderError, type Reminder } from '@openhoop/core/reminders';
import { Session } from '@openhoop/core/session';
import { SimBand } from '@openhoop/sim';
import type { ReactNode } from 'react';

import type { CalendarFeed } from '@/data/calendarFeed';
import { ReminderRunner, type ReminderHost } from '@/data/reminderRunner';
import { EMPTY_REMINDERS, calendarItems, parseCalendarPrefs, reminderNotes, reminderProblem, serializeCalendarPrefs, type RemindersView } from '@/data/reminders';

import { fixtureReminderActions, withAppData } from './support/appData';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({}),
  Stack: { Screen: () => null },
  Link: ({ children }: { children: ReactNode }) => children,
}));

jest.mock('expo-notifications', () => ({}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

import RemindersScreen from '@/app/reminders/index';

const NOW_S = 1_800_000_000;

function reminder(id: string, inMin: number, extra: Partial<Reminder> = {}): Reminder {
  return { id, at: NOW_S + inMin * 60, text: `thing ${id}`, leadMin: 10, done: false, source: 'manual', snoozeAt: null, ...extra };
}

describe('reminder helpers', () => {
  it('plans one notification per open reminder at its buzz time', () => {
    const notes = reminderNotes([reminder('a', 30), reminder('b', 60, { done: true }), reminder('c', -5), reminder('far', 8 * 24 * 60)], NOW_S);
    expect(notes).toEqual([{ id: 'reminder.a', reminderId: 'a', at: (NOW_S + 20 * 60) * 1000, text: 'thing a', eventAt: NOW_S + 30 * 60 }]);
  });

  it('keeps timed calendar events in the window and skips all-day ones', () => {
    const items = calendarItems(
      [
        { id: '1', title: ' Standup ', startDate: new Date((NOW_S + 600) * 1000).toISOString() },
        { id: '2', title: 'Holiday', startDate: new Date((NOW_S + 600) * 1000), allDay: true },
        { id: '3', title: 'Past', startDate: new Date((NOW_S - 600) * 1000) },
        { id: '4', title: null, startDate: new Date((NOW_S + 900) * 1000) },
      ],
      NOW_S,
      NOW_S + 3600,
    );
    expect(items).toEqual([
      { id: '1', at: NOW_S + 600, title: 'Standup' },
      { id: '4', at: NOW_S + 900, title: '…' },
    ]);
  });

  it('round-trips calendar choices', () => {
    expect(parseCalendarPrefs(serializeCalendarPrefs({ enabled: true, ids: ['a', 'b'] }))).toEqual({ enabled: true, ids: ['a', 'b'] });
    expect(parseCalendarPrefs('nope')).toEqual({ enabled: false, ids: [] });
  });

  it('names what went wrong on the band', () => {
    expect(reminderProblem(new ReminderError('rejected', 3, 'invalid-alarm-time'))).toEqual({ key: 'reminders.problem.rejected', params: { slot: 3, status: 'invalid-alarm-time' } });
    expect(reminderProblem(new ReminderError('clock-unknown')).key).toBe('reminders.problem.clock');
    expect(reminderProblem(new Error('gone')).key).toBe('reminders.problem.unreachable');
  });
});

async function simSession(): Promise<{ band: SimBand; session: Session }> {
  const nowS = Math.floor(Date.now() / 1000);
  const band = new SimBand({ seed: 3, now: () => nowS, historyDays: 1 / 24 });
  const [found] = await band.scan(1000);
  if (found === undefined) throw new Error('no simulated band');
  await band.connect(found.id);
  await band.bond();
  const session = new Session(band);
  await session.open();
  return { band, session };
}

function memoryHost(session: Session | null, events: AlarmEvent[] = []): { host: ReminderHost; settings: Map<string, string>; view: () => RemindersView; ready: { value: boolean } } {
  const settings = new Map<string, string>();
  let view: RemindersView = EMPTY_REMINDERS;
  const ready = { value: true };
  const host: ReminderHost = {
    ready: () => ready.value,
    getSetting: async (key) => settings.get(key) ?? null,
    setSetting: async (key, value) => void settings.set(key, value),
    onBand: async (task) => {
      if (session === null) throw new Error('no band');
      await task(session, 1);
    },
    alarmEvents: async () => events,
    language: () => 'en',
    view: () => view,
    patch: (next) => {
      view = next;
    },
  };
  return { host, settings, view: () => view, ready };
}

const noCalendar: CalendarFeed = { permission: async () => 'granted', calendars: async () => [], events: async () => [] };

describe('ReminderRunner', () => {
  it('adds a quick reminder, schedules its notification and puts it on the band', async () => {
    const { band, session } = await simSession();
    const { host, view } = memoryHost(session);
    const scheduled = jest.fn(async () => undefined);
    const runner = new ReminderRunner(host, noCalendar, scheduled);
    await runner.load();
    expect(await runner.actions.add('in 30 min call the bank')).toBe('added');
    expect(await runner.actions.add('buy 3 eggs')).toBe('unparsed');
    const [added] = view().list;
    expect(added).toMatchObject({ text: 'call the bank', leadMin: 10, source: 'manual' });
    expect(scheduled).toHaveBeenLastCalledWith([expect.objectContaining({ id: `reminder.${added?.id ?? ''}`, text: 'call the bank' })], expect.anything(), expect.any(Number));
    expect(band.alarms.size).toBe(2);
    expect(band.alarms.has(1)).toBe(false);
    expect(view().lastFill?.slots.map((s) => s.kind)).toEqual(['buzz', 'nag', null, null, null]);
    expect(view().log).toHaveLength(2);
    expect(view().problem).toBeNull();
    await session.close();
  });

  it('drops the nag from the band once the reminder is done', async () => {
    const { band, session } = await simSession();
    const { host, view } = memoryHost(session);
    const runner = new ReminderRunner(host, noCalendar, async () => undefined);
    await runner.load();
    await runner.actions.add('in 30 min call the bank');
    const id = view().list[0]?.id ?? '';
    await runner.actions.done(id);
    expect(band.alarms.size).toBe(0);
    expect(view().log.every((entry) => entry.done)).toBe(true);
    await session.close();
  });

  it('keeps a change for the next sync when the band is away', async () => {
    const { host, view } = memoryHost(null);
    const runner = new ReminderRunner(host, noCalendar, async () => undefined);
    await runner.load();
    await runner.actions.add('in 30 min call the bank');
    expect(view().list).toHaveLength(1);
    expect(view().problem).toEqual({ key: 'reminders.problem.later' });
    expect(await runner.actions.loadToBand()).toBe(false);
    expect(view().problem?.key).toBe('reminders.problem.unreachable');
  });

  it('holds a Done tapped before the app is ready and applies it on load', async () => {
    const { host, settings, view, ready } = memoryHost(null);
    settings.set('reminders.list', JSON.stringify([{ ...reminder('a', 30), at: Math.floor(Date.now() / 1000) + 1800 }]));
    ready.value = false;
    const runner = new ReminderRunner(host, noCalendar, async () => undefined);
    await runner.actions.done('a');
    ready.value = true;
    await runner.load();
    expect(view().list[0]?.done).toBe(true);
  });

  it('turns calendar events into reminders with the default lead', async () => {
    const { host, view } = memoryHost(null);
    const startS = Math.floor(Date.now() / 1000) + 3600;
    const feed: CalendarFeed = { permission: async () => 'granted', calendars: async () => [{ id: 'work', title: 'Work', account: null }], events: async () => [{ id: 'e1', at: startS, title: 'Standup' }] };
    const runner = new ReminderRunner(host, feed, async () => undefined);
    await runner.load();
    await runner.actions.setSettings({ ...DEFAULT_REMINDER_SETTINGS, defaultLeadMin: 15 });
    await runner.actions.findCalendars();
    expect(view().calendars).toEqual([{ id: 'work', title: 'Work', account: null }]);
    await runner.actions.setCalendar({ enabled: true, ids: ['work'] });
    expect(view().list).toEqual([{ id: `cal:e1:${startS}`, at: startS, text: 'Standup', leadMin: 15, done: false, source: 'calendar', snoozeAt: null }]);
  });
});

describe('Reminders screen', () => {
  it('adds a reminder from the quick-add line and says when it cannot read a time', async () => {
    const add = jest.fn(async (line: string) => (line.includes('18:30') ? ('added' as const) : ('unparsed' as const)));
    await render(withAppData(<RemindersScreen />, 'en', { reminderActions: { ...fixtureReminderActions(), add } }));
    await fireEvent.changeText(screen.getByTestId('reminders-add-field'), 'buy 3 eggs');
    await fireEvent.press(screen.getByTestId('reminders-add'));
    await waitFor(() => expect(screen.getByText(/No time found/)).toBeTruthy());
    await fireEvent.changeText(screen.getByTestId('reminders-add-field'), '18:30 call the bank');
    await fireEvent.press(screen.getByTestId('reminders-add'));
    await waitFor(() => expect(add).toHaveBeenLastCalledWith('18:30 call the bank'));
    expect(screen.getByTestId('reminders-empty')).toBeTruthy();
  });

  it('lists reminders with Done and shows the fire log', async () => {
    const at = Math.floor(Date.now() / 1000) + 3600;
    const done = jest.fn(async () => undefined);
    const reminders: RemindersView = {
      ...EMPTY_REMINDERS,
      list: [{ id: 'x', at, text: 'call the bank', leadMin: 10, done: false, source: 'manual', snoozeAt: null }],
      log: [{ reminderId: 'x', text: 'call the bank', kind: 'buzz', slot: 2, buzzAt: at - 600, armedAt: at - 3600, readBackOk: true, firedAt: null, done: false }],
    };
    await render(withAppData(<RemindersScreen />, 'en', { reminders, reminderActions: { ...fixtureReminderActions(), done } }));
    expect(screen.getAllByText('call the bank').length).toBeGreaterThan(0);
    await fireEvent.press(screen.getByTestId('reminder-done-x'));
    expect(done).toHaveBeenCalledWith('x');
    expect(screen.getByText(/set in slot 2/)).toBeTruthy();
  });
});
