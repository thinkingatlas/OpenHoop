import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REMINDER_SETTINGS,
  MAX_NAGGED,
  REMINDER_COMMANDS,
  REMINDER_SLOTS,
  bandBuzzes,
  buzzAt,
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
} from '../src/index';
import type { Reminder, SlotFill } from '../src/index';
import { Command, commandClass } from '@openhoop/protocol';

const NOW_S = 1_800_000_000;

function reminder(id: string, inMin: number, extra: Partial<Reminder> = {}): Reminder {
  return { id, at: NOW_S + inMin * 60, text: `thing ${id}`, leadMin: 10, done: false, source: 'manual', snoozeAt: null, ...extra };
}

describe('reminder allow list', () => {
  it('holds only clock set, buzz, alarm set/get/disable and stop', () => {
    expect([...REMINDER_COMMANDS].sort((a, b) => a - b)).toEqual([10, 19, 66, 67, 69, 122, 146]);
  });

  it('never holds RUN_ALARM, firmware, reboot, power or erase commands', () => {
    expect(REMINDER_COMMANDS.has(Command.RUN_ALARM)).toBe(false);
    for (const command of REMINDER_COMMANDS) {
      expect(['read', 'write']).toContain(commandClass(command));
    }
  });

  it('uses slots 2 to 6 and leaves slot 1 for the wake alarm', () => {
    expect(REMINDER_SLOTS).toEqual([2, 3, 4, 5, 6]);
  });
});

describe('planBuzzes', () => {
  const noNag = { ...DEFAULT_REMINDER_SETTINGS, nag: false };

  it('buzzes each reminder its lead time early, soonest first', () => {
    const buzzes = planBuzzes([reminder('b', 60), reminder('a', 30, { leadMin: 5 })], noNag, NOW_S);
    expect(buzzes).toEqual([
      { reminderId: 'a', kind: 'buzz', at: NOW_S + 25 * 60 },
      { reminderId: 'b', kind: 'buzz', at: NOW_S + 50 * 60 },
    ]);
  });

  it('skips done reminders and buzzes closer than a minute', () => {
    const buzzes = planBuzzes([reminder('done', 60, { done: true }), reminder('soon', 10, { leadMin: 10 }), reminder('ok', 20)], noNag, NOW_S);
    expect(buzzes.map((b) => b.reminderId)).toEqual(['ok']);
  });

  it('adds a nag ten minutes after the buzz, for at most two reminders', () => {
    const list = [reminder('a', 30), reminder('b', 60), reminder('c', 90)];
    const buzzes = planBuzzes(list, DEFAULT_REMINDER_SETTINGS, NOW_S);
    const nags = buzzes.filter((b) => b.kind === 'nag');
    expect(nags).toHaveLength(MAX_NAGGED);
    expect(nags).toEqual([
      { reminderId: 'a', kind: 'nag', at: NOW_S + 30 * 60 },
      { reminderId: 'b', kind: 'nag', at: NOW_S + 60 * 60 },
    ]);
  });

  it('still nags a reminder whose first buzz has passed', () => {
    const buzzes = planBuzzes([reminder('late', 5)], DEFAULT_REMINDER_SETTINGS, NOW_S);
    expect(buzzes).toEqual([{ reminderId: 'late', kind: 'nag', at: NOW_S + 5 * 60 }]);
  });

  it('merges two buzzes in the same second', () => {
    const buzzes = planBuzzes([reminder('a', 30), reminder('b', 30)], noNag, NOW_S);
    expect(buzzes).toHaveLength(1);
  });

  it('follows a snooze instead of the lead time', () => {
    const list = snooze([reminder('a', 30)], 'a', NOW_S);
    expect(buzzAt(list[0] as Reminder)).toBe(NOW_S + 600);
    expect(planBuzzes(list, noNag, NOW_S)).toEqual([{ reminderId: 'a', kind: 'buzz', at: NOW_S + 600 }]);
  });

  it('fits five buzzes in the band and keeps the rest waiting', () => {
    const list = Array.from({ length: 8 }, (_, i) => reminder(`r${i}`, 30 + i * 30));
    const buzzes = planBuzzes(list, noNag, NOW_S);
    expect(buzzes).toHaveLength(8);
    expect(bandBuzzes(buzzes).map((b) => b.reminderId)).toEqual(['r0', 'r1', 'r2', 'r3', 'r4']);
  });
});

describe('reminder list', () => {
  it('marks done and prunes reminders older than a day', () => {
    const list = markDone([reminder('a', 30), reminder('old', -25 * 60)], 'a');
    expect(list[0]?.done).toBe(true);
    expect(pruneReminders(list, NOW_S).map((r) => r.id)).toEqual(['a']);
  });

  it('round-trips through storage and drops damaged rows', () => {
    const list = [reminder('a', 30), reminder('b', 60, { source: 'calendar', snoozeAt: NOW_S + 100 })];
    expect(parseReminders(serializeReminders(list))).toEqual(list);
    expect(parseReminders('[{"id":"x"},{"id":"y","at":5,"text":"t"}]')).toEqual([{ id: 'y', at: 5, text: 't', leadMin: 10, done: false, source: 'manual', snoozeAt: null }]);
    expect(parseReminders('not json')).toEqual([]);
    expect(parseReminders(null)).toEqual([]);
  });

  it('round-trips settings and falls back on odd values', () => {
    expect(parseReminderSettings(serializeReminderSettings({ nag: false, defaultLeadMin: 15 }))).toEqual({ nag: false, defaultLeadMin: 15 });
    expect(parseReminderSettings('{"nag":"yes","defaultLeadMin":7}')).toEqual(DEFAULT_REMINDER_SETTINGS);
  });
});

describe('mergeCalendar', () => {
  it('adds calendar events, keeps manual ones and keeps done flags across reloads', () => {
    const manual = reminder('m', 120);
    const first = mergeCalendar([manual], [{ id: '7', at: NOW_S + 3600, title: 'Standup' }], 10);
    expect(first.map((r) => r.id)).toEqual(['cal:7:1800003600', 'm']);
    const done = markDone(first, 'cal:7:1800003600');
    const again = mergeCalendar(done, [{ id: '7', at: NOW_S + 3600, title: 'Standup (moved room)' }], 10);
    expect(again[0]).toMatchObject({ done: true, text: 'Standup (moved room)', source: 'calendar' });
  });

  it('drops a calendar reminder the calendar no longer has, unless it is done', () => {
    const list = mergeCalendar([], [{ id: '1', at: NOW_S + 60, title: 'A' }, { id: '2', at: NOW_S + 120, title: 'B' }], 10);
    const withDone = markDone(list, 'cal:2:1800000120');
    expect(mergeCalendar(withDone, [], 10).map((r) => r.id)).toEqual(['cal:2:1800000120']);
  });
});

describe('fire log', () => {
  const fill: SlotFill = {
    clockSet: false,
    waiting: 0,
    slots: [
      { slot: 2, action: 'set', at: NOW_S + 600, reminderId: 'a', kind: 'buzz', readBackOk: true },
      { slot: 3, action: 'empty', at: null, reminderId: null, kind: null, readBackOk: null },
    ],
  };

  it('logs what was armed and whether it read back', () => {
    const log = logFill([], fill, [reminder('a', 20)], NOW_S);
    expect(log).toEqual([{ reminderId: 'a', text: 'thing a', kind: 'buzz', slot: 2, buzzAt: NOW_S + 600, armedAt: NOW_S, readBackOk: true, firedAt: null, done: false }]);
    expect(logFill(log, { ...fill, slots: [{ ...fill.slots[0], action: 'kept' } as SlotFill['slots'][number]] }, [reminder('a', 20)], NOW_S + 50)[0]?.armedAt).toBe(NOW_S);
  });

  it('matches a band fired event within two minutes and copies done', () => {
    const log = logFill([], fill, [reminder('a', 20)], NOW_S);
    const events = [
      { t: NOW_S + 600 + 30, kind: 'fired' as const, endedBy: null },
      { t: NOW_S + 5000, kind: 'fired' as const, endedBy: null },
    ];
    const matched = matchFired(log, events, markDone([reminder('a', 20)], 'a'));
    expect(matched[0]).toMatchObject({ firedAt: NOW_S + 630, done: true });
    expect(matchFired(log, [{ t: NOW_S + 900, kind: 'fired', endedBy: null }], [])[0]?.firedAt).toBeNull();
  });

  it('round-trips through storage', () => {
    const log = logFill([], fill, [reminder('a', 20)], NOW_S);
    expect(parseFireLog(serializeFireLog(log))).toEqual(log);
    expect(parseFireLog('[{"bad":1}]')).toEqual([]);
  });
});
