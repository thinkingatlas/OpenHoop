import { LEAD_CHOICES_MIN, REMINDER_SLOTS, buzzAt, type FireLogEntry, type Reminder } from '@openhoop/core/reminders';
import { useState } from 'react';
import { View } from 'react-native';

import { useAppData } from '@/data/context';
import type { CalendarPrefs } from '@/data/reminders';
import { useT, type TFunction } from '@/i18n/useT';
import { deviceTzOffsetS, unixToIsoDate } from '@/lib/dates';
import { formatClock, formatShortDay } from '@/lib/format';
import { AppText } from '@/ui/AppText';
import { Card } from '@/ui/Card';
import { Button, CheckRow, Field, Segmented, Toggle } from '@/ui/controls';
import { Screen } from '@/ui/Screen';
import { spacing, useTheme } from '@/ui/theme';
import { TopBar } from '@/ui/TopBar';

type LeadValue = `${number}`;

function clockAt(unixS: number): string {
  return formatClock(unixS, deviceTzOffsetS(new Date(unixS * 1000)));
}

function dayOf(unixS: number): string {
  return unixToIsoDate(unixS, deviceTzOffsetS(new Date(unixS * 1000)));
}

function whenLabel(t: TFunction, language: 'nl' | 'en', unixS: number, nowS: number): string {
  const time = clockAt(unixS);
  const day = dayOf(unixS);
  if (day === dayOf(nowS)) return t('reminders.when.today', { time });
  if (day === dayOf(nowS + 86_400)) return t('reminders.when.tomorrow', { time });
  return t('reminders.when.onDay', { day: formatShortDay(day, language), time });
}

function leadOptions(t: TFunction): { value: LeadValue; label: string }[] {
  return LEAD_CHOICES_MIN.map((min) => ({ value: `${min}`, label: min === 0 ? t('reminders.lead.onTime') : t('reminders.lead.min', { min }) }));
}

function ReminderRow({ reminder, nowS }: { reminder: Reminder; nowS: number }) {
  const { t, language } = useT();
  const { colors } = useTheme();
  const { reminderActions } = useAppData();
  const buzz = buzzAt(reminder);
  return (
    <View testID={`reminder-${reminder.id}`} style={{ gap: spacing.sm, paddingVertical: spacing.sm, opacity: reminder.done ? 0.55 : 1 }}>
      <AppText variant="bodyStrong">{reminder.text}</AppText>
      <AppText variant="label" muted>
        {whenLabel(t, language, reminder.at, nowS)}
        {reminder.source === 'calendar' ? ` · ${t('reminders.fromCalendar')}` : ''}
        {reminder.done ? ` · ${t('reminders.done')}` : ` · ${t('reminders.buzzAt', { time: clockAt(buzz) })}`}
      </AppText>
      {reminder.done ? null : (
        <>
          <Segmented<LeadValue>
            options={leadOptions(t)}
            value={`${reminder.leadMin}`}
            onChange={(value) => void reminderActions.setLead(reminder.id, Number(value))}
            wrap
            testID={`reminder-lead-${reminder.id}`}
          />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            <Button label={t('reminders.action.done')} variant="soft" compact icon="check" onPress={() => void reminderActions.done(reminder.id)} testID={`reminder-done-${reminder.id}`} />
            <Button label={t('reminders.action.snooze')} variant="soft" compact onPress={() => void reminderActions.snooze(reminder.id)} testID={`reminder-snooze-${reminder.id}`} />
            <Button label={t('reminders.action.remove')} variant="tertiary" compact onPress={() => void reminderActions.remove(reminder.id)} testID={`reminder-remove-${reminder.id}`} />
          </View>
        </>
      )}
      {reminder.done ? (
        <Button label={t('reminders.action.remove')} variant="tertiary" compact onPress={() => void reminderActions.remove(reminder.id)} testID={`reminder-remove-${reminder.id}`} />
      ) : null}
      <View style={{ height: 1, backgroundColor: colors.border, marginTop: spacing.xs }} />
    </View>
  );
}

function LogRow({ entry }: { entry: FireLogEntry }) {
  const { t, language } = useT();
  const nowS = Math.floor(Date.now() / 1000);
  const parts = [
    t(entry.readBackOk ? 'reminders.log.armed' : 'reminders.log.notConfirmed', { slot: entry.slot }),
    entry.firedAt !== null ? t('reminders.log.fired', { time: clockAt(entry.firedAt) }) : entry.buzzAt > nowS ? t('reminders.log.waiting') : t('reminders.log.notSeen'),
    t(entry.done ? 'reminders.log.done' : 'reminders.log.open'),
  ];
  return (
    <View style={{ gap: 2, paddingVertical: spacing.xs }} testID={`reminder-log-${entry.reminderId}-${entry.kind}`}>
      <AppText variant="bodyStrong">
        {entry.text}
        {entry.kind === 'nag' ? ` · ${t('reminders.log.nag')}` : ''}
      </AppText>
      <AppText variant="label" muted>
        {whenLabel(t, language, entry.buzzAt, nowS)}
      </AppText>
      <AppText variant="label" soft>
        {parts.join(' · ')}
      </AppText>
    </View>
  );
}

function CalendarCard() {
  const { t } = useT();
  const { reminders, reminderActions } = useAppData();
  const { calendar, calendars, calendarPermission } = reminders;
  const save = (next: CalendarPrefs): void => void reminderActions.setCalendar(next);
  return (
    <Card style={{ gap: spacing.md }} testID="reminders-calendar">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        <AppText variant="cardTitle" style={{ flex: 1, minWidth: 0 }}>
          {t('reminders.calendar.title')}
        </AppText>
        <Toggle label={t('reminders.calendar.title')} value={calendar.enabled} onChange={(enabled) => save({ ...calendar, enabled })} testID="reminders-calendar-enabled" />
      </View>
      <AppText variant="body" soft>
        {t('reminders.calendar.body')}
      </AppText>
      {calendar.enabled ? (
        <>
          <Button label={t('reminders.calendar.find')} variant="soft" onPress={() => void reminderActions.findCalendars()} testID="reminders-calendar-find" />
          {calendarPermission === 'denied' ? (
            <AppText variant="label" muted testID="reminders-calendar-denied">
              {t('reminders.calendar.denied')}
            </AppText>
          ) : null}
          {calendars.map((c) => (
            <CheckRow
              key={c.id}
              label={c.title}
              subtitle={c.account ?? undefined}
              checked={calendar.ids.includes(c.id)}
              onChange={(on) => save({ ...calendar, ids: on ? [...calendar.ids, c.id] : calendar.ids.filter((id) => id !== c.id) })}
              testID={`reminders-calendar-${c.id}`}
            />
          ))}
          {calendars.length === 0 && calendar.ids.length > 0 ? (
            <AppText variant="label" muted>
              {t('reminders.calendar.chosen', { count: calendar.ids.length })}
            </AppText>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

export default function RemindersScreen() {
  const { t } = useT();
  const { colors } = useTheme();
  const { reminders, reminderActions, device, notificationPermission, requestNotificationPermission } = useAppData();
  const [line, setLine] = useState('');
  const [unparsed, setUnparsed] = useState(false);
  const [busy, setBusy] = useState(false);
  const nowS = Math.floor(Date.now() / 1000);
  const { list, settings, lastFill, problem, log } = reminders;
  const open = list.filter((r) => !r.done);
  const done = list.filter((r) => r.done);
  const onBand = lastFill === null ? 0 : lastFill.slots.filter((s) => s.at !== null && s.at > nowS).length;
  const bandBusy = busy || device.connection === 'syncing' || device.connection === 'connecting';

  const add = async (): Promise<void> => {
    if (line.trim().length === 0) return;
    const outcome = await reminderActions.add(line);
    setUnparsed(outcome === 'unparsed');
    if (outcome === 'added') setLine('');
  };
  const onBandTask = async (task: () => Promise<boolean>): Promise<void> => {
    setBusy(true);
    try {
      await task();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen header={<TopBar title={t('reminders.title')} />} tint="neutral" testID="reminders-screen">
      <Card style={{ gap: spacing.md }}>
        <Field
          label={t('reminders.add.label')}
          placeholder={t('reminders.add.placeholder')}
          value={line}
          onChangeText={(text) => {
            setLine(text);
            if (unparsed) setUnparsed(false);
          }}
          onSubmitEditing={() => void add()}
          returnKeyType="done"
          error={unparsed}
          hint={unparsed ? t('reminders.add.unparsed') : t('reminders.add.hint')}
          testID="reminders-add-field"
        />
        <Button label={t('reminders.add.button')} icon="plus" onPress={() => void add()} disabled={line.trim().length === 0} testID="reminders-add" />
      </Card>

      <Card style={{ gap: spacing.sm }} testID="reminders-band">
        <AppText variant="cardTitle">{t('reminders.band.title')}</AppText>
        <AppText variant="body" soft testID="reminders-band-status">
          {lastFill === null ? t('reminders.band.never') : t('reminders.band.loaded', { count: onBand, slots: REMINDER_SLOTS.length, time: clockAt(lastFill.at) })}
          {lastFill !== null && lastFill.waiting > 0 ? ` ${t('reminders.band.waiting', { count: lastFill.waiting })}` : ''}
        </AppText>
        {problem === null ? null : (
          <AppText variant="label" color={colors.negative} testID="reminders-problem">
            {t(problem.key, problem.params)}
          </AppText>
        )}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          <Button label={t('reminders.band.load')} variant="soft" disabled={bandBusy} onPress={() => void onBandTask(reminderActions.loadToBand)} testID="reminders-load" />
          <Button label={t('reminders.band.test')} variant="soft" disabled={bandBusy} onPress={() => void onBandTask(reminderActions.testBuzz)} testID="reminders-test-buzz" />
          <Button label={t('reminders.band.clear')} variant="tertiary" disabled={bandBusy} onPress={() => void onBandTask(reminderActions.clearBand)} testID="reminders-clear" />
        </View>
        {notificationPermission === 'granted' ? null : (
          <Button label={t('reminders.notify.allow')} variant="soft" onPress={() => void requestNotificationPermission()} testID="reminders-allow-notifications" />
        )}
      </Card>

      <Card style={{ gap: spacing.xs }} testID="reminders-list">
        <AppText variant="cardTitle">{t('reminders.list.title')}</AppText>
        {open.length === 0 ? (
          <AppText variant="body" muted testID="reminders-empty">
            {t('reminders.list.empty')}
          </AppText>
        ) : (
          open.map((r) => <ReminderRow key={r.id} reminder={r} nowS={nowS} />)
        )}
        {done.map((r) => (
          <ReminderRow key={r.id} reminder={r} nowS={nowS} />
        ))}
      </Card>

      <Card style={{ gap: spacing.md }} testID="reminders-settings">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <AppText variant="cardTitle">{t('reminders.nag.title')}</AppText>
            <AppText variant="label" muted>
              {t('reminders.nag.body')}
            </AppText>
          </View>
          <Toggle label={t('reminders.nag.title')} value={settings.nag} onChange={(nag) => void reminderActions.setSettings({ ...settings, nag })} testID="reminders-nag" />
        </View>
        <AppText variant="bodyStrong">{t('reminders.lead.default')}</AppText>
        <Segmented<LeadValue>
          options={leadOptions(t)}
          value={`${settings.defaultLeadMin}`}
          onChange={(value) => void reminderActions.setSettings({ ...settings, defaultLeadMin: Number(value) })}
          wrap
          testID="reminders-default-lead"
        />
      </Card>

      <CalendarCard />

      <Card style={{ gap: spacing.xs }} testID="reminders-log">
        <AppText variant="cardTitle">{t('reminders.log.title')}</AppText>
        {log.length === 0 ? (
          <AppText variant="body" muted>
            {t('reminders.log.empty')}
          </AppText>
        ) : (
          log.slice(0, 20).map((entry) => <LogRow key={`${entry.reminderId}-${entry.kind}-${entry.buzzAt}`} entry={entry} />)
        )}
      </Card>

      <Card style={{ gap: spacing.sm }}>
        <AppText variant="cardTitle">{t('reminders.how.title')}</AppText>
        <AppText variant="body" soft>
          {t('reminders.how.body')}
        </AppText>
      </Card>
    </Screen>
  );
}
