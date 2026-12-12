// UI/features/appointments/ClientAppointments.organism.tsx
// "Twoje wizyty" of the client: requests waiting for her answer, then upcoming and past visits, and
// the one filled button of the screen, "Poproś o termin". She has no month grid: the backend answers
// at most 62 days per read, so the lists are read in windows from today forward and backward and
// "show more" adds one window.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CalendarPlusIcon, QrCodeIcon } from '@phosphor-icons/react';
import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import { AppHeroOrganism } from '../../components/AppHero/AppHero.organism';
import { ButtonAtom } from '../../components/Button/Button.atom';
import { LinkButtonAtom } from '../../components/Button/LinkButton.atom';
import { EmptyStateAtom } from '../../components/EmptyState/EmptyState.atom';
import { ErrorStateMolecule } from '../../components/ErrorState/ErrorState.molecule';
import { PageColumnsMolecule } from '../../components/PageColumns/PageColumns.molecule';
import { SkeletonAtom } from '../../components/Skeleton/Skeleton.atom';
import { AppointmentAwaitingOrganism } from './AppointmentAwaiting.organism';
import {
  AppointmentDetailsSheetOrganism,
  type DetailsPanel,
} from './AppointmentDetailsSheet.organism';
import { AppointmentPlanSheetOrganism } from './AppointmentPlanSheet.organism';
import { AppointmentVisitSectionMolecule } from './AppointmentVisitSection.molecule';
import { AppointmentShowMoreMolecule } from './AppointmentShowMore.molecule';
import {
  dayKeyOfInstant,
  parseYmdKey,
  startOfDayInstant,
} from './appointments.zone.helpers';
import {
  defaultRequestStart,
  isActiveStatus,
} from './appointments.calendar.helpers';
import { useAppointmentEntryIntent } from './hooks/useAppointmentEntryIntent';
import { useClientAppointmentWindows } from './hooks/useAppointmentsList';
import { useBookableCounterparts } from './hooks/useBookableCounterparts';
import { useNow } from './hooks/useNow';
import styles from './Appointments.module.css';

const byStartAsc = (a: AppointmentDto, b: AppointmentDto): number =>
  a.starts_at.localeCompare(b.starts_at);

export function ClientAppointmentsOrganism() {
  const t = useTranslations('appointments');
  const tButtons = useTranslations('buttons');
  const now = useNow();
  // The windows hang on the start of today, so the anchor only moves when the day changes.
  const todayKey = dayKeyOfInstant(now);
  const anchor = useMemo(() => {
    const today = parseYmdKey(todayKey);
    return today === null ? null : startOfDayInstant(today);
  }, [todayKey]);
  const [futureWindows, setFutureWindows] = useState(1);
  const [pastWindows, setPastWindows] = useState(1);
  const [planKey, setPlanKey] = useState(0);
  const [planOpen, setPlanOpen] = useState(false);
  const [planPair, setPlanPair] = useState<{
    pairId: string | null;
    sessionId: string | null;
  }>({
    pairId: null,
    sessionId: null,
  });
  const [details, setDetails] = useState<{
    key: number;
    open: boolean;
    snapshot: AppointmentDto;
    panel: DetailsPanel;
  } | null>(null);

  const future = useClientAppointmentWindows({
    anchor,
    direction: 'future',
    count: futureWindows,
    enabled: true,
  });
  const past = useClientAppointmentWindows({
    anchor,
    direction: 'past',
    count: pastWindows,
    enabled: true,
  });
  const {
    options,
    isLoading: optionsLoading,
    isError: optionsFailed,
    refetch: refetchOptions,
  } = useBookableCounterparts('CLIENT');

  const openPlan = (pairId: string | null, sessionId: string | null) => {
    setPlanPair({ pairId, sessionId });
    setPlanKey(key => key + 1);
    setPlanOpen(true);
  };

  // Entry from a conversation or a session: act on the URL once, then drop it (a refresh must not
  // open the sheet again).
  const intent = useAppointmentEntryIntent();
  const intentHandled = useRef(false);
  const clearIntent = intent.clear;
  useEffect(() => {
    if (!intent.isReady || intentHandled.current || !intent.wantsSheet) {
      return;
    }
    intentHandled.current = true;
    openPlan(intent.pairId, intent.sessionId);
    clearIntent();
  }, [
    intent.isReady,
    intent.wantsSheet,
    intent.pairId,
    intent.sessionId,
    clearIntent,
  ]);

  const all = new Map<string, AppointmentDto>();
  for (const item of [...past.appointments, ...future.appointments]) {
    all.set(item.id, item);
  }
  const nowMs = now.getTime();
  const upcoming = [...all.values()]
    .filter(
      a => isActiveStatus(a.status) && new Date(a.starts_at).getTime() >= nowMs
    )
    .sort(byStartAsc);
  const earlier = [...all.values()]
    .filter(
      a => !isActiveStatus(a.status) || new Date(a.starts_at).getTime() < nowMs
    )
    .sort((a, b) => byStartAsc(b, a));
  const awaiting = future.awaitingMe;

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
  const freshDetails =
    details === null
      ? null
      : (all.get(details.snapshot.id) ??
        awaiting.find(a => a.id === details.snapshot.id) ??
        details.snapshot);

  const isLoading = future.isLoading || past.isLoading;
  const failedWithoutData =
    (future.isError || past.isError) && !future.hasData && !past.hasData;
  const canRequest = options.length > 0;

  let body;
  if (failedWithoutData) {
    body = (
      <ErrorStateMolecule
        message={t('loadError')}
        retryLabel={tButtons('retry')}
        onRetry={() => {
          void future.refetch();
          void past.refetch();
        }}
      />
    );
  } else if (isLoading) {
    body = (
      <div className={styles.skeletonList} aria-busy='true'>
        <SkeletonAtom variant='rect' width='100%' height={72} />
        <SkeletonAtom variant='rect' width='100%' height={72} />
      </div>
    );
  } else {
    body = (
      <>
        <AppointmentAwaitingOrganism items={awaiting} onOpen={openDetails} />

        <AppointmentVisitSectionMolecule
          id='appointments-upcoming'
          title={t('upcoming')}
          emptyText={t('upcomingEmpty')}
          items={upcoming}
          onSelect={openDetails}
          more={
            future.canLoadMore && (
              <AppointmentShowMoreMolecule
                label={t('showLater')}
                isLoading={future.isLoadingMore}
                isError={future.isErrorMore}
                onMore={() => setFutureWindows(count => count + 1)}
                onRetry={() => void future.retryMore()}
              />
            )
          }
        />

        <AppointmentVisitSectionMolecule
          id='appointments-earlier'
          title={t('earlier')}
          emptyText={t('earlierEmpty')}
          items={earlier}
          onSelect={openDetails}
          more={
            past.canLoadMore && (
              <AppointmentShowMoreMolecule
                label={t('showOlder')}
                isLoading={past.isLoadingMore}
                isError={past.isErrorMore}
                onMore={() => setPastWindows(count => count + 1)}
                onRetry={() => void past.retryMore()}
              />
            )
          }
        />
      </>
    );
  }

  return (
    <div className={styles.page}>
      <AppHeroOrganism title={t('titleClient')} />
      <PageColumnsMolecule
        main={
          <>
            {canRequest ? (
              <ButtonAtom
                variant='primary'
                size='lg'
                icon={<CalendarPlusIcon size={18} />}
                onClick={() => openPlan(null, null)}>
                {t('requestTitle')}
              </ButtonAtom>
            ) : optionsFailed ? (
              <ErrorStateMolecule
                message={t('stylistsLoadError')}
                retryLabel={tButtons('retry')}
                onRetry={() => void refetchOptions()}
              />
            ) : (
              !optionsLoading && (
                <EmptyStateAtom
                  size='panel'
                  titleAs='h2'
                  title={t('noStylistsTitle')}
                  description={t('noStylists')}
                  action={
                    <LinkButtonAtom
                      href={ROUTES_FRONT.PAIRING}
                      variant='outlined'
                      size='md'
                      icon={<QrCodeIcon size={18} />}>
                      {t('noStylistsAction')}
                    </LinkButtonAtom>
                  }
                />
              )
            )}
            {body}
          </>
        }
      />
      <AppointmentPlanSheetOrganism
        key={`plan-${String(planKey)}`}
        open={planOpen}
        onOpenChange={setPlanOpen}
        side='CLIENT'
        initial={defaultRequestStart(now)}
        appointments={[]}
        presetPairId={planPair.pairId}
        sessionId={planPair.sessionId}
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
          appointments={[]}
          initialPanel={details.panel}
        />
      )}
    </div>
  );
}
