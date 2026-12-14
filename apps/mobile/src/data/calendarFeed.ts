import type { CalendarItem } from '@openhoop/core';
import type * as CalendarApi from 'expo-calendar/legacy';

import { calendarItems, type CalendarChoice, type CalendarPermission } from './reminders';

/**
 * Reads events from the phone's own calendars (Android Calendar Provider, iOS EventKit), read-only.
 * Nothing leaves the phone. The native module loads on first use, so screens and tests that
 * never touch the calendar do not need it.
 */
export interface CalendarFeed {
  permission(ask: boolean): Promise<CalendarPermission>;
  calendars(): Promise<CalendarChoice[]>;
  events(ids: readonly string[], fromS: number, toS: number): Promise<CalendarItem[]>;
}

async function calendarModule(): Promise<typeof CalendarApi> {
  return import('expo-calendar/legacy');
}

function toPermission(status: { granted: boolean; canAskAgain: boolean }): CalendarPermission {
  if (status.granted) return 'granted';
  return status.canAskAgain ? 'undetermined' : 'denied';
}

export const phoneCalendarFeed: CalendarFeed = {
  async permission(ask) {
    const Calendar = await calendarModule();
    return toPermission(ask ? await Calendar.requestCalendarPermissionsAsync() : await Calendar.getCalendarPermissionsAsync());
  },
  async calendars() {
    const Calendar = await calendarModule();
    const list = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
    return list
      .filter((c) => c.isVisible !== false)
      .map((c) => ({ id: c.id, title: c.title, account: c.source?.name ?? null }))
      .sort((a, b) => a.title.localeCompare(b.title));
  },
  async events(ids, fromS, toS) {
    if (ids.length === 0) return [];
    const Calendar = await calendarModule();
    const events = await Calendar.getEventsAsync([...ids], new Date(fromS * 1000), new Date(toS * 1000));
    return calendarItems(events, fromS, toS);
  },
};
