import { describe, expect, it } from 'vitest';
import { parseQuickAdd } from '../src/index';

// Friday 15 January 2027, 14:00 local time.
const NOW = new Date(2027, 0, 15, 14, 0, 0);

function local(day: number, hours: number, minutes = 0): number {
  return Math.floor(new Date(2027, 0, day, hours, minutes, 0).getTime() / 1000);
}

describe('parseQuickAdd', () => {
  it('reads a leading 24-hour time today', () => {
    expect(parseQuickAdd('18:30 call the bank', NOW)).toEqual({ at: local(15, 18, 30), text: 'call the bank' });
  });

  it('moves a time that has passed today to tomorrow', () => {
    expect(parseQuickAdd('09:15 water the plants', NOW)).toEqual({ at: local(16, 9, 15), text: 'water the plants' });
  });

  it('reads am and pm, with or without a space', () => {
    expect(parseQuickAdd('6:30pm call the bank', NOW)).toEqual({ at: local(15, 18, 30), text: 'call the bank' });
    expect(parseQuickAdd('6 pm call the bank', NOW)).toEqual({ at: local(15, 18, 0), text: 'call the bank' });
    expect(parseQuickAdd('12am pills', NOW)).toEqual({ at: local(16, 0, 0), text: 'pills' });
    expect(parseQuickAdd('12pm lunch', NOW)).toEqual({ at: local(16, 12, 0), text: 'lunch' });
  });

  it('accepts a dot as the separator', () => {
    expect(parseQuickAdd('18.30 call the bank', NOW)).toEqual({ at: local(15, 18, 30), text: 'call the bank' });
  });

  it('reads a trailing time, with or without "at"', () => {
    expect(parseQuickAdd('call the bank at 18:30', NOW)).toEqual({ at: local(15, 18, 30), text: 'call the bank' });
    expect(parseQuickAdd('call the bank 6pm', NOW)).toEqual({ at: local(15, 18, 0), text: 'call the bank' });
    expect(parseQuickAdd('call the bank at 6', NOW)).toEqual({ at: local(16, 6, 0), text: 'call the bank' });
  });

  it('reads tomorrow and weekdays before or after the time', () => {
    expect(parseQuickAdd('tomorrow 9am dentist', NOW)).toEqual({ at: local(16, 9, 0), text: 'dentist' });
    expect(parseQuickAdd('dentist tomorrow at 9:00', NOW)).toEqual({ at: local(16, 9, 0), text: 'dentist' });
    expect(parseQuickAdd('dentist 9:00 tomorrow', NOW)).toEqual({ at: local(16, 9, 0), text: 'dentist' });
    expect(parseQuickAdd('mon 10:00 standup', NOW)).toEqual({ at: local(18, 10, 0), text: 'standup' });
    expect(parseQuickAdd('today 20:00 gym', NOW)).toEqual({ at: local(15, 20, 0), text: 'gym' });
  });

  it('takes the same weekday a week on when its time has passed', () => {
    expect(parseQuickAdd('fri 10:00 review', NOW)).toEqual({ at: local(22, 10, 0), text: 'review' });
    expect(parseQuickAdd('fri 16:00 review', NOW)).toEqual({ at: local(15, 16, 0), text: 'review' });
  });

  it('reads "in" minutes and hours', () => {
    const nowS = NOW.getTime() / 1000;
    expect(parseQuickAdd('in 20 min stretch', NOW)).toEqual({ at: nowS + 1200, text: 'stretch' });
    expect(parseQuickAdd('in 2h leave for the station', NOW)).toEqual({ at: nowS + 7200, text: 'leave for the station' });
    expect(parseQuickAdd('in 1 hour tea', NOW)).toEqual({ at: nowS + 3600, text: 'tea' });
  });

  it('leaves a bare number as text', () => {
    expect(parseQuickAdd('buy 3 eggs', NOW)).toBeNull();
    expect(parseQuickAdd('9 call the bank', NOW)).toBeNull();
  });

  it('refuses lines without text or with impossible times', () => {
    expect(parseQuickAdd('18:30', NOW)).toBeNull();
    expect(parseQuickAdd('in 20 min', NOW)).toBeNull();
    expect(parseQuickAdd('25:00 nothing', NOW)).toBeNull();
    expect(parseQuickAdd('10:75 nothing', NOW)).toBeNull();
    expect(parseQuickAdd('13pm nothing', NOW)).toBeNull();
    expect(parseQuickAdd('', NOW)).toBeNull();
  });

  it('squeezes spaces and caps the text length', () => {
    expect(parseQuickAdd('  18:30   call    the bank  ', NOW)?.text).toBe('call the bank');
    expect(parseQuickAdd(`18:30 ${'a'.repeat(200)}`, NOW)?.text).toHaveLength(120);
  });
});
