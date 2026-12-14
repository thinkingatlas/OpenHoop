import {
  AndroidImportance,
  SchedulableTriggerInputTypes,
  addNotificationReceivedListener,
  addNotificationResponseReceivedListener,
  cancelAllScheduledNotificationsAsync,
  cancelScheduledNotificationAsync,
  clearLastNotificationResponseAsync,
  dismissNotificationAsync,
  getAllScheduledNotificationsAsync,
  getLastNotificationResponseAsync,
  getPermissionsAsync,
  requestPermissionsAsync,
  scheduleNotificationAsync,
  setNotificationCategoryAsync,
  setNotificationChannelAsync,
  setNotificationHandler,
  type NotificationPermissionsStatus,
  type NotificationResponse,
} from 'expo-notifications';
import { Platform } from 'react-native';

import type { AlertKind } from '@/lib/notificationPlan';
import { isAlertKind } from '@/lib/notificationTargets';

import { isReminderNoteId } from './reminderIds';
import type { ReminderNote } from './reminders';

export type PermissionState = 'granted' | 'denied' | 'undetermined';

export interface ScheduledText {
  id: string;
  kind: AlertKind;
  at: number;
  title: string;
  body: string;
  actions?: NotificationActions;
}

export interface NotificationActions {
  open: string;
  later: string;
}

export type ReminderResponse = 'done' | 'snooze' | 'open';

export interface OpenedNotification {
  kind: AlertKind | null;
  id: string | null;
  /** Set only for a reminder notification: which reminder and which button. */
  reminder?: { id: string; action: ReminderResponse };
}

export interface Notifier {
  permission(): Promise<PermissionState>;
  request(channelName: string): Promise<PermissionState>;
  replaceAll(items: readonly ScheduledText[], channelName: string, now: number): Promise<void>;
  cancelAll(): Promise<void>;
  scheduledIds(): Promise<ReadonlySet<string>>;
  onReceived(listener: () => void): () => void;
  onOpened(listener: (opened: OpenedNotification) => void): () => void;
}

const CHANNEL_ID = 'openhoop-alerts';
const ACTION_OPEN = 'open';
const ACTION_LATER = 'later';
const REMINDER_CHANNEL_ID = 'openhoop-reminders';
const REMINDER_CATEGORY = 'openhoop_reminder';
const REMINDER_KIND = 'reminder';
const ACTION_REMINDER_DONE = 'reminder-done';
const ACTION_REMINDER_SNOOZE = 'reminder-snooze';

function categoryId(kind: AlertKind): string {
  return `openhoop_${kind}`;
}

function toState(status: NotificationPermissionsStatus): PermissionState {
  if (status.granted) return 'granted';
  const ios = status.ios?.status;
  if (ios !== undefined && ios >= 2) return 'granted';
  return status.canAskAgain ? 'undetermined' : 'denied';
}

async function ensureChannel(name: string): Promise<void> {
  if (Platform.OS !== 'android') return;
  await setNotificationChannelAsync(CHANNEL_ID, { name, importance: AndroidImportance.DEFAULT, showBadge: true });
}

function openedOf(response: NotificationResponse): OpenedNotification {
  const { identifier, content } = response.notification.request;
  const kind: unknown = content.data?.kind;
  const reminderId: unknown = content.data?.reminderId;
  if (kind === REMINDER_KIND && typeof reminderId === 'string') {
    const action: ReminderResponse =
      response.actionIdentifier === ACTION_REMINDER_DONE ? 'done' : response.actionIdentifier === ACTION_REMINDER_SNOOZE ? 'snooze' : 'open';
    return { kind: null, id: identifier === '' ? null : identifier, reminder: { id: reminderId, action } };
  }
  return { kind: isAlertKind(kind) ? kind : null, id: identifier === '' ? null : identifier };
}

/** Cancels the scheduled alerts and leaves reminder notifications, which have their own plan. */
async function cancelAlerts(): Promise<void> {
  const scheduled = await getAllScheduledNotificationsAsync();
  if (!scheduled.some((request) => isReminderNoteId(request.identifier))) {
    await cancelAllScheduledNotificationsAsync();
    return;
  }
  for (const request of scheduled) {
    if (!isReminderNoteId(request.identifier)) await cancelScheduledNotificationAsync(request.identifier);
  }
}

let handlerSet = false;

function ensureHandler(): void {
  if (handlerSet) return;
  handlerSet = true;
  setNotificationHandler({
    handleNotification: async (notification) => {
      const reminder = notification.request.content.data?.kind === REMINDER_KIND;
      return { shouldShowBanner: reminder, shouldShowList: true, shouldPlaySound: reminder, shouldSetBadge: false };
    },
  });
}

export const expoNotifier: Notifier = {
  async permission() {
    return toState(await getPermissionsAsync());
  },
  async request(channelName) {
    await ensureChannel(channelName);
    return toState(await requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: false, allowSound: true } }));
  },
  async replaceAll(items, channelName, now) {
    ensureHandler();
    await ensureChannel(channelName);
    await cancelAlerts();
    for (const item of items) {
      const category = item.actions === undefined ? null : categoryId(item.kind);
      if (category !== null && item.actions !== undefined) {
        await setNotificationCategoryAsync(category, [
          { identifier: ACTION_OPEN, buttonTitle: item.actions.open, options: { opensAppToForeground: true } },
          { identifier: ACTION_LATER, buttonTitle: item.actions.later, options: { opensAppToForeground: false } },
        ]).catch(() => null);
      }
      await scheduleNotificationAsync({
        identifier: item.id,
        content: { title: item.title, body: item.body, data: { kind: item.kind }, ...(category === null ? {} : { categoryIdentifier: category }) },
        trigger: item.at <= now ? (Platform.OS === 'android' ? { channelId: CHANNEL_ID } : null) : { type: SchedulableTriggerInputTypes.DATE, date: item.at, channelId: CHANNEL_ID },
      });
    }
  },
  async cancelAll() {
    await cancelAlerts();
  },
  async scheduledIds() {
    const requests = await getAllScheduledNotificationsAsync();
    return new Set(requests.map((request) => request.identifier).filter((id) => !isReminderNoteId(id)));
  },
  onReceived(listener) {
    ensureHandler();
    const subscription = addNotificationReceivedListener(() => listener());
    return () => subscription.remove();
  },
  onOpened(listener) {
    let active = true;
    const handle = (response: NotificationResponse): void => {
      if (response.actionIdentifier === ACTION_REMINDER_DONE || response.actionIdentifier === ACTION_REMINDER_SNOOZE) {
        void dismissNotificationAsync(response.notification.request.identifier).catch(() => undefined);
      }
      if (response.actionIdentifier === ACTION_LATER) {
        void dismissNotificationAsync(response.notification.request.identifier).catch(() => undefined);
        return;
      }
      listener(openedOf(response));
    };
    void getLastNotificationResponseAsync()
      .then(async (response) => {
        if (response === null || !active) return;
        await clearLastNotificationResponseAsync();
        handle(response);
      })
      .catch(() => undefined);
    const subscription = addNotificationResponseReceivedListener(handle);
    return () => {
      active = false;
      subscription.remove();
    };
  },
};

export interface ReminderNoteLabels {
  channel: string;
  done: string;
  snooze: string;
  body: (note: ReminderNote) => string;
}

/**
 * Replaces the scheduled reminder notifications: one at each buzz time, with Done and +10 min.
 * Both buttons open the app, so the answer is recorded even when Android has stopped it.
 */
export async function replaceReminderNotes(notes: readonly ReminderNote[], labels: ReminderNoteLabels, now: number): Promise<void> {
  ensureHandler();
  if (Platform.OS === 'android') {
    await setNotificationChannelAsync(REMINDER_CHANNEL_ID, { name: labels.channel, importance: AndroidImportance.HIGH, showBadge: false });
  }
  await setNotificationCategoryAsync(REMINDER_CATEGORY, [
    { identifier: ACTION_REMINDER_DONE, buttonTitle: labels.done, options: { opensAppToForeground: true } },
    { identifier: ACTION_REMINDER_SNOOZE, buttonTitle: labels.snooze, options: { opensAppToForeground: true } },
  ]).catch(() => null);
  const scheduled = await getAllScheduledNotificationsAsync();
  for (const request of scheduled) {
    if (isReminderNoteId(request.identifier)) await cancelScheduledNotificationAsync(request.identifier);
  }
  for (const note of notes) {
    if (note.at <= now) continue;
    await scheduleNotificationAsync({
      identifier: note.id,
      content: { title: note.text, body: labels.body(note), data: { kind: REMINDER_KIND, reminderId: note.reminderId }, categoryIdentifier: REMINDER_CATEGORY },
      trigger: { type: SchedulableTriggerInputTypes.DATE, date: note.at, channelId: REMINDER_CHANNEL_ID },
    });
  }
}
