// UI/features/appointments/StylistCalendar.organism.tsx
// "Kalendarz" of the stylist, built for a phone and one hand: requests waiting for her first, then
// a month with the number of visits on every day; a day opens as half-hour slots; a free slot opens
// the planning sheet; a visit opens its actions.
//
// DECISION: the month, the day and the sheets are plain React state, and the data is ONE range read
// (the month grid, at most 42 days) shared by all of them, so opening a day or a sheet costs no
// request. Every mutation invalidates the whole appointment list prefix (useAppointmentMutations).

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import { AppHeroOrganism } from '../../components/AppHero/AppHero.organism';
import { ErrorStateMolecule } from '../../components/ErrorState/ErrorState.molecule';
import { PageColumnsMolecule } from '../../components/PageColumns/PageColumns.molecule';
import { AppointmentAwaitingOrganism } from './AppointmentAwaiting.organism';
import { AppointmentDayViewMolecule } from './AppointmentDayView.molecule';
import {
  AppointmentDetailsSheetOrganism,
  type DetailsPanel,
} from './AppointmentDetailsSheet.organism';
import { AppointmentMonthGridMolecule } from './AppointmentMonthGrid.molecule';
import {
  AppointmentPlanSheetOrganism,
  type PlanSheetInitial,
} from './AppointmentPlanSheet.organism';
import {
  dayKeyOfInstant,
  minutesOfDayOf,
  shiftMonth,
  ymdOfInstant,
  type YearMonth,
} from './appointments.zone.helpers';
import {
  buildDaySlots,
  buildMonthGrid,
  countDay,
  DAY_START_MINUTES,
  defaultRequestStart,
  groupAppointmentsByDay,
  isActiveStatus,
  monthGridRange,
  snapUp,
} from './appointments.calendar.helpers';
import { useAppointmentEntryIntent } from './hooks/useAppointmentEntryIntent';
import { useAppointmentsRange } from './hooks/useAppointmentsList';
import { useNow } from './hooks/useNow';
import styles from './Appointments.module.css';

interface PlanState {
  /** Bumped on every open: the sheet remounts with a fresh form. */
  key: number;
  open: boolean;
  initial: PlanSheetInitial;
  pairId: string | null;
}

interface DetailsState {
  key: number;
  open: boolean;
  snapshot: AppointmentDto;
  panel: DetailsPanel;
}

const DEFAULT_DAY_FOCUS_MINUTES = 9 * 60;
const HALF_HOUR = 30;

export function StylistCalendarOrganism() {
  const t = useTranslations('appointments');
  const tButtons = useTranslations('buttons');
  const now = useNow();
  const todayKey = dayKeyOfInstant(now);
  const nowMinutes = minutesOfDayOf(now);
  const [month, setMonth] = useState<YearMonth>(() => {
    const { year, month: m } = ymdOfInstant(now);
    return { year, month: m };
  });
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [plan, setPlan] = useState<PlanState>({
    key: 0,
    open: false,
    initial: { dayKey: todayKey, minutes: DEFAULT_DAY_FOCUS_MINUTES },
    pairId: null,
  });
  const [details, setDetails] = useState<DetailsState | null>(null);

  const range = monthGridRange(buildMonthGrid(month));
  const {
    appointments,
    awaitingMe,
    isLoading,
    isError,
    hasData,
    refetch,
    isFetching,
    isPlaceholderData,
  } = useAppointmentsRange(range, true);
  const byDay = groupAppointmentsByDay(appointments);

  const openPlan = (initial: PlanSheetInitial, pairId: string | null = null) =>
    setPlan(previous => ({
      key: previous.key + 1,
      open: true,
      initial,
      pairId,
    }));

  // Entry from a conversation: `?new=1&pair=...` opens the sheet once the router knows the query.
  // The URL is acted on once and then dropped: a refresh must not open the sheet again.
  const intent = useAppointmentEntryIntent();
  const intentHandled = useRef(false);
  const clearIntent = intent.clear;
  useEffect(() => {
    if (!intent.isReady || intentHandled.current || !intent.wantsSheet) {
      return;
    }
    intentHandled.current = true;
    openPlan(defaultRequestStart(new Date()), intent.pairId);
    clearIntent();
  }, [intent.isReady, intent.wantsSheet, intent.pairId, clearIntent]);

  const openDetails = (
    appointment: AppointmentDto,
    panel: DetailsPanel = 'view'
  ) =>
    setDetails(previous => ({
      key: (previous?.key ?? 0) + 1,
      open: true,
      snapshot: appointment,
      panel,
    }));

  // The sheet shows the freshest copy of the visit; while a refetch is in flight, the last one it had.
  const listed =
    details === null
      ? undefined
      : [...appointments, ...awaitingMe].find(
          a => a.id === details.snapshot.id
        );
  const freshDetails = details === null ? null : (listed ?? details.snapshot);
  // DECISION: a visit that is gone from settled data (deleted, or moved out of this month by the
  // other side after a 409 refetch) closes its sheet. Keeping it would offer actions on a visit the
  // calendar no longer shows, and each one would only fail again with a stale revision.
  const goneFromList =
    details?.open === true &&
    listed === undefined &&
    hasData &&
    !isFetching &&
    !isPlaceholderData;
  useEffect(() => {
    if (goneFromList) {
      setDetails(previous =>
        previous === null ? null : { ...previous, open: false }
      );
    }
  }, [goneFromList]);

  const planDefaultForDay = (dayKey: string): PlanSheetInitial => {
    if (dayKey === todayKey) {
      const next = Math.ceil((snapUp(nowMinutes) + 1) / HALF_HOUR) * HALF_HOUR;
      // No half-hour left today (the next one is midnight): a default in the past would only show
      // "Ten termin już minął", so the sheet opens on tomorrow's first slot of the grid.
      if (next >= 24 * 60) {
        return {
          dayKey: defaultRequestStart(now).dayKey,
          minutes: DAY_START_MINUTES,
        };
      }
      return { dayKey, minutes: next };
    }
    return { dayKey, minutes: defaultRequestStart(now).minutes };
  };

  const dayAppointments =
    selectedDay === null ? [] : (byDay.get(selectedDay) ?? []);
  const dayHasVisits = countDay(dayAppointments).total > 0;
  const firstVisitMinutes = dayAppointments.find(a => isActiveStatus(a.status));
  const pastUntil =
    selectedDay === null
      ? null
      : selectedDay === todayKey
        ? nowMinutes
        : selectedDay < todayKey
          ? 24 * 60
          : null;

  let main;
  if (!hasData && isError) {
    main = (
      <ErrorStateMolecule
        message={t('loadError')}
        retryLabel={tButtons('retry')}
        onRetry={() => void refetch()}
        isRetrying={isFetching}
      />
    );
  } else if (selectedDay !== null) {
    main = (
      <AppointmentDayViewMolecule
        dayKey={selectedDay}
        slots={buildDaySlots(dayAppointments)}
        pastUntilMinutes={pastUntil}
        scrollToMinutes={
          selectedDay === todayKey
            ? nowMinutes
            : firstVisitMinutes !== undefined
              ? minutesOfDayOf(firstVisitMinutes.starts_at)
              : DEFAULT_DAY_FOCUS_MINUTES
        }
        hasVisits={dayHasVisits}
        onBack={() => setSelectedDay(null)}
        onPlanDefault={() => openPlan(planDefaultForDay(selectedDay))}
        onPickSlot={minutes => openPlan({ dayKey: selectedDay, minutes })}
        onSelectVisit={appointment => openDetails(appointment)}
      />
    );
  } else {
    main = (
      <>
        <AppointmentAwaitingOrganism items={awaitingMe} onOpen={openDetails} />
        <AppointmentMonthGridMolecule
          month={month}
          todayKey={todayKey}
          selectedKey={selectedDay}
          byDay={byDay}
          isLoading={isLoading || isPlaceholderData}
          onPrev={() => setMonth(current => shiftMonth(current, -1))}
          onNext={() => setMonth(current => shiftMonth(current, 1))}
          onToday={() => {
            const { year, month: m } = ymdOfInstant(now);
            setMonth({ year, month: m });
          }}
          onSelectDay={setSelectedDay}
        />
        {hasData && !isPlaceholderData && appointments.length === 0 && (
          <p className={styles.hint}>{t('monthEmpty')}</p>
        )}
      </>
    );
  }

  return (
    <div className={styles.page}>
      <AppHeroOrganism title={t('titleStylist')} />
      <PageColumnsMolecule main={main} />
      <AppointmentPlanSheetOrganism
        key={`plan-${String(plan.key)}`}
        open={plan.open}
        onOpenChange={open => setPlan(previous => ({ ...previous, open }))}
        side='STYLIST'
        initial={plan.initial}
        appointments={appointments}
        presetPairId={plan.pairId}
      />
      {details !== null && freshDetails !== null && (
        <AppointmentDetailsSheetOrganism
          key={`details-${String(details.key)}`}
          open={details.open}
          onOpenChange={open =>
            setDetails(previous =>
              previous === null ? null : { ...previous, open }
            )
          }
          appointment={freshDetails}
          appointments={appointments}
          initialPanel={details.panel}
        />
      )}
    </div>
  );
}
