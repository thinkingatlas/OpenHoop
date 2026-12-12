import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REMINDER_SETTINGS,
  ReminderCommandError,
  ReminderError,
  Session,
  armAlarm,
  clearReminderSlots,
  fillReminderSlots,
  planBuzzes,
  reminderSend,
  testReminderBuzz,
} from '@openhoop/core';
import type { Reminder, Transport } from '@openhoop/core';
import { Command, alarmRunBody } from '@openhoop/protocol';
import { SimBand } from '../src/index';

const NOW_S = Date.UTC(2027, 0, 15, 12, 0, 0) / 1000;
const NOW_MS = NOW_S * 1000;
const bandClock = { driftS: 0 };

/** Records the command number of every command frame the phone writes. */
function recording(band: SimBand): { transport: Transport; commands: number[] } {
  const commands: number[] = [];
  const transport: Transport = {
    scan: (ms) => band.scan(ms),
    connect: (id) => band.connect(id),
    disconnect: () => band.disconnect(),
    services: () => band.services(),
    read: (s, c) => band.read(s, c),
    write: async (s, c, data) => {
      // Frame: an 8-byte header, then packet type 35 (command), sequence, command number.
      if (data.length > 10 && data[8] === 35 && data[10] !== undefined) commands.push(data[10]);
      await band.write(s, c, data);
    },
    subscribe: (s, c, fn) => band.subscribe(s, c, fn),
    bond: () => band.bond(),
    onDisconnect: (fn) => band.onDisconnect(fn),
  };
  return { transport, commands };
}

async function openBand(clockOffsetS = 0): Promise<{ band: SimBand; session: Session; commands: number[] }> {
  bandClock.driftS = 0;
  const band = new SimBand({ seed: 11, now: () => NOW_S + bandClock.driftS, historyDays: 1 / 24, clockOffsetS });
  const [found] = await band.scan(1000);
  if (found === undefined) throw new Error('simulated band not found');
  await band.connect(found.id);
  await band.bond();
  const { transport, commands } = recording(band);
  const session = new Session(transport, {
    clock: {
      now: () => NOW_MS,
      schedule: (ms, fn) => {
        const handle = setTimeout(fn, ms);
        return () => clearTimeout(handle);
      },
    },
  });
  await session.open();
  commands.length = 0;
  return { band, session, commands };
}

function reminder(id: string, inMin: number): Reminder {
  return { id, at: NOW_S + inMin * 60, text: id, leadMin: 10, done: false, source: 'manual', snoozeAt: null };
}

const ALLOWED_ON_WIRE = new Set([Command.SET_CLOCK_DEPRECATED, Command.GET_CLOCK_DEPRECATED, Command.GET_HELLO, 19, 66, 67, 69, 122]);

describe('reminder slots on the simulated band', () => {
  it('fills slots 2 to 6 with the next five buzzes and never touches slot 1', async () => {
    const { band, session, commands } = await openBand();
    const wakeAt = NOW_S + 18 * 3600;
    await armAlarm(session, wakeAt, NOW_S);
    commands.length = 0;
    const list = Array.from({ length: 7 }, (_, i) => reminder(`r${i}`, 30 + i * 30));
    const buzzes = planBuzzes(list, { ...DEFAULT_REMINDER_SETTINGS, nag: false }, NOW_S);
    const fill = await fillReminderSlots(session, buzzes, NOW_MS);
    expect(fill.waiting).toBe(2);
    expect(fill.slots.map((s) => [s.slot, s.action, s.reminderId, s.readBackOk])).toEqual([
      [2, 'set', 'r0', true],
      [3, 'set', 'r1', true],
      [4, 'set', 'r2', true],
      [5, 'set', 'r3', true],
      [6, 'set', 'r4', true],
    ]);
    expect(band.alarms.get(1)).toBe(wakeAt);
    expect(band.alarms.get(2)).toBe(NOW_S + 20 * 60);
    expect(band.alarms.get(6)).toBe(NOW_S + 140 * 60);
    expect(commands.every((c) => ALLOWED_ON_WIRE.has(c))).toBe(true);
    expect(commands).not.toContain(Command.RUN_ALARM);
    expect(band.alarmsRun).toBe(0);
    await session.close();
  });

  it('keeps slots that already hold the right time and clears stale ones', async () => {
    const { band, session, commands } = await openBand();
    const settings = { ...DEFAULT_REMINDER_SETTINGS, nag: false };
    await fillReminderSlots(session, planBuzzes([reminder('a', 30), reminder('b', 60), reminder('c', 90)], settings, NOW_S), NOW_MS);
    commands.length = 0;
    const fill = await fillReminderSlots(session, planBuzzes([reminder('b', 60)], settings, NOW_S), NOW_MS);
    expect(fill.slots.map((s) => s.action)).toEqual(['cleared', 'kept', 'cleared', 'empty', 'empty']);
    expect([...band.alarms.keys()]).toEqual([3]);
    expect(commands.filter((c) => c === Command.SET_ALARM_TIME)).toHaveLength(0);
    expect(commands.filter((c) => c === Command.DISABLE_ALARM)).toHaveLength(2);
    await session.close();
  });

  it('converts to the band clock when it runs ahead', async () => {
    const { band, session } = await openBand(90);
    await fillReminderSlots(session, planBuzzes([reminder('a', 30)], { ...DEFAULT_REMINDER_SETTINGS, nag: false }, NOW_S), NOW_MS);
    expect(band.alarms.get(2)).toBe(NOW_S + 20 * 60 + 90);
    await session.close();
  });

  it('arms the nag as its own slot', async () => {
    const { band, session } = await openBand();
    const fill = await fillReminderSlots(session, planBuzzes([reminder('a', 30)], DEFAULT_REMINDER_SETTINGS, NOW_S), NOW_MS);
    expect(fill.slots.slice(0, 2).map((s) => s.kind)).toEqual(['buzz', 'nag']);
    expect(band.alarms.get(3)).toBe(NOW_S + 30 * 60);
    await session.close();
  });

  it('reports a slot the band refuses', async () => {
    const { session } = await openBand();
    bandClock.driftS = 7200;
    const error = await fillReminderSlots(session, planBuzzes([reminder('a', 30)], DEFAULT_REMINDER_SETTINGS, NOW_S), NOW_MS).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReminderError);
    await session.close();
  });

  it('clears every reminder slot but not the wake alarm', async () => {
    const { band, session } = await openBand();
    await armAlarm(session, NOW_S + 3600, NOW_S);
    await fillReminderSlots(session, planBuzzes([reminder('a', 30)], DEFAULT_REMINDER_SETTINGS, NOW_S), NOW_MS);
    await clearReminderSlots(session);
    expect([...band.alarms.keys()]).toEqual([1]);
    await session.close();
  });

  it('buzzes now for a test', async () => {
    const { band, session } = await openBand();
    await testReminderBuzz(session);
    expect(band.hapticsPlayed).toBe(1);
    await session.close();
  });

  it('refuses RUN_ALARM and anything else off the allow list before writing', async () => {
    const { band, session, commands } = await openBand();
    await expect(reminderSend(session, Command.RUN_ALARM, alarmRunBody(2), { confirmWrite: true })).rejects.toBeInstanceOf(ReminderCommandError);
    await expect(reminderSend(session, Command.REBOOT_STRAP, new Uint8Array(0))).rejects.toBeInstanceOf(ReminderCommandError);
    expect(commands).toEqual([]);
    expect(band.alarmsRun).toBe(0);
    await session.close();
  });
});
