/** Notification ids of reminder notifications start with this, so alert code leaves them alone. */
export const REMINDER_NOTE_PREFIX = 'reminder.';

export function isReminderNoteId(id: string): boolean {
  return id.startsWith(REMINDER_NOTE_PREFIX);
}
