import { router } from 'expo-router';
import { useEffect, useRef } from 'react';

import { openTab } from '@/lib/openTab';

import { useAppData } from './context';
import { expoNotifier } from './notifier';
import { useOpenAlert } from './useOpenAlert';

export function useNotificationOpen(): void {
  const { refreshNotifications, markInboxRead, reminderActions } = useAppData();
  const openAlert = useOpenAlert();
  const openRef = useRef(openAlert);
  openRef.current = openAlert;
  useEffect(
    () =>
      expoNotifier.onOpened(({ kind, id, reminder }) => {
        if (reminder !== undefined) {
          if (reminder.action === 'done') void reminderActions.done(reminder.id);
          else if (reminder.action === 'snooze') void reminderActions.snooze(reminder.id);
          else router.push('/reminders');
          return;
        }
        if (kind === null) {
          openTab('/notifications');
          return;
        }
        openRef.current(kind);
        if (id !== null) void refreshNotifications().then(() => markInboxRead([id]));
      }),
    [refreshNotifications, markInboxRead, reminderActions],
  );
}
