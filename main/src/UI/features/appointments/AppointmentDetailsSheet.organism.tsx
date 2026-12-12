// UI/features/appointments/AppointmentDetailsSheet.organism.tsx
// One visit opened: what it is, and what the caller may do with it (the stylist confirms, declines,
// cancels or changes the time; the client withdraws her own request or only looks). What is allowed
// comes from the kernel state machine through `getAppointmentActions`; the screen draws buttons, it
// does not decide. A new time is saved at once: the stylist's calendar is authoritative and the
// client is only notified.
//
// Cancel, withdraw and decline are two taps: the first turns the button into a question with the real
// button beside "Wróć" (consequential actions need an explicit confirmation). Every command carries
// the revision this sheet was drawn from; a 409 refetches the list and the sheet redraws the fresh visit.
//
// A request that came with an inspiration session shows the stylist a link to it, only when she can
// still open that session (`useStylistSessionLink` asks the backend once, on open).

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ImagesIcon, WarningIcon } from '@phosphor-icons/react';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import { AppSheetAtom } from '../../primitives/AppSheet.atom';
import { ButtonAtom } from '../../components/Button/Button.atom';
import { LinkButtonAtom } from '../../components/Button/LinkButton.atom';
import { StatusPillAtom } from '../../components/StatusPill/StatusPill.atom';
import { AppointmentTimeFieldsMolecule } from './AppointmentTimeFields.molecule';
import {
  appointmentDisplayName,
  appointmentStatusPill,
} from './AppointmentRow.molecule';
import {
  buildProposePayload,
  nearestDuration,
} from './appointmentComposer.logic';
import {
  CALENDAR_TIME_ZONE,
  composeStartsAt,
  dayKeyOfInstant,
  minutesOfDayOf,
} from './appointments.zone.helpers';
import {
  checkStart,
  findOverlaps,
  getAppointmentActions,
} from './appointments.rules.helpers';
import { formatVisitWhen } from './appointments.format.helpers';
import {
  useProposeAppointmentTime,
  useSetAppointmentStatus,
} from './hooks/useAppointmentMutations';
import { useStylistSessionLink } from './hooks/useStylistSessionLink';
import { useVisitsForOverlap } from './hooks/useVisitsForOverlap';
import styles from './Appointments.module.css';

type Confirming = 'DECLINE' | 'CANCEL' | null;
export type DetailsPanel = 'view' | 'propose';

/** A client leaving her own request is a withdrawal, not the cancelling of a visit. */
const isWithdrawal = (appointment: AppointmentDto): boolean =>
  appointment.my_side === 'CLIENT';

export function AppointmentDetailsSheetOrganism({
  appointment,
  open,
  onOpenChange,
  appointments,
  initialPanel = 'view',
  loadDayVisits = false,
}: {
  appointment: AppointmentDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The stylist's loaded range, for the overlap warning when she moves a visit. */
  appointments: readonly AppointmentDto[];
  initialPanel?: DetailsPanel;
  /** The caller has no calendar range loaded (the client card): read the chosen day for the overlap warning. */
  loadDayVisits?: boolean;
}) {
  const t = useTranslations('appointments');
  const locale = useLocale();
  const setStatus = useSetAppointmentStatus();
  const propose = useProposeAppointmentTime();
  // A deep link to the new-time panel (from the awaiting list) opens it only when the rules allow it.
  const actions = getAppointmentActions(appointment, new Date());
  const [panel, setPanel] = useState<DetailsPanel>(
    initialPanel === 'propose' && actions.propose ? 'propose' : 'view'
  );
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [dayKey, setDayKey] = useState(() =>
    dayKeyOfInstant(appointment.starts_at, CALENDAR_TIME_ZONE)
  );
  const [minutes, setMinutes] = useState(() =>
    minutesOfDayOf(appointment.starts_at, CALENDAR_TIME_ZONE)
  );
  const [durationMinutes, setDurationMinutes] = useState(() =>
    nearestDuration(appointment.duration_minutes)
  );

  const pill = appointmentStatusPill(appointment, t);
  const name = appointmentDisplayName(appointment, t);
  const busy = setStatus.isPending || propose.isPending;
  const close = () => onOpenChange(false);

  const run = (action: 'CONFIRM' | 'DECLINE' | 'CANCEL') =>
    setStatus.mutate(
      {
        appointment_id: appointment.id,
        revision: appointment.revision,
        action,
      },
      { onSuccess: close, onSettled: () => setConfirming(null) }
    );

  const startsAt = composeStartsAt(dayKey, minutes);
  const refusal = checkStart(dayKey, minutes, new Date());
  const timeProblem =
    refusal === 'IN_PAST'
      ? t('problemPast')
      : refusal === 'TOO_FAR'
        ? t('problemTooFar')
        : refusal === 'INVALID'
          ? t('problemInvalid')
          : null;
  const knownVisits = useVisitsForOverlap({
    appointments,
    dayKey,
    enabled: open && loadDayVisits && panel === 'propose',
  });
  const overlaps =
    startsAt !== null
      ? findOverlaps(startsAt, durationMinutes, knownVisits, appointment.id)
      : [];
  const sessionHref = useStylistSessionLink(appointment, open);

  const sendNewTime = () => {
    const payload = buildProposePayload({
      appointmentId: appointment.id,
      revision: appointment.revision,
      dayKey,
      minutes,
      durationMinutes,
    });
    if (payload === null || refusal !== null || busy) {
      return;
    }
    propose.mutate(payload, { onSuccess: close });
  };

  const withdrawing = isWithdrawal(appointment);
  const cancelLabel = withdrawing ? t('withdrawRequest') : t('cancelVisit');
  const confirmLabel =
    confirming === 'CANCEL'
      ? withdrawing
        ? t('withdrawConfirmTitle')
        : t('cancelConfirmTitle')
      : t('declineConfirmTitle');
  const clientCanOnlyLook =
    appointment.my_side === 'CLIENT' &&
    appointment.status === 'CONFIRMED' &&
    new Date(appointment.starts_at).getTime() > Date.now();

  return (
    <AppSheetAtom
      open={open}
      onOpenChange={onOpenChange}
      side='right'
      title={name}
      description={formatVisitWhen(appointment.starts_at, locale)}
      closeLabel={t('closeSheet')}>
      <div className={styles.sheetForm}>
        {/* The status sits in the body: beside the title it squeezed the date onto two lines. */}
        <div className={styles.statusLine}>
          <StatusPillAtom
            color={pill.color}
            label={pill.label}
            showDot={false}
          />
        </div>
        <dl className={styles.facts}>
          {appointment.duration_minutes !== null && (
            <div className={styles.fact}>
              <dt>{t('detailsDuration')}</dt>
              <dd>
                {t('durationMinutes', {
                  minutes: appointment.duration_minutes,
                })}
              </dd>
            </div>
          )}
          {appointment.note !== null && appointment.note.length > 0 && (
            <div className={styles.fact}>
              <dt>{t('noteLabel')}</dt>
              <dd className={styles.factNote}>{appointment.note}</dd>
            </div>
          )}
        </dl>
        {sessionHref !== null && (
          <LinkButtonAtom
            href={sessionHref}
            variant='outlined'
            size='md'
            icon={<ImagesIcon weight='fill' />}>
            {t('fromSession')}
          </LinkButtonAtom>
        )}

        {panel === 'propose' && actions.propose ? (
          <div className={styles.proposePanel}>
            <p className={styles.panelTitle}>{t('proposeTitle')}</p>
            <AppointmentTimeFieldsMolecule
              dayKey={dayKey}
              minutes={minutes}
              onChange={next => {
                setDayKey(next.dayKey);
                setMinutes(next.minutes);
              }}
              problem={timeProblem}
              durationMinutes={durationMinutes}
              onDurationChange={setDurationMinutes}
            />
            {overlaps.length > 0 && (
              <p className={styles.warning} role='status'>
                <WarningIcon size={20} weight='fill' aria-hidden='true' />
                <span>
                  {t('overlapWarning', {
                    list: overlaps
                      .map(o => appointmentDisplayName(o, t))
                      .join(', '),
                  })}
                </span>
              </p>
            )}
            <p className={styles.hint}>
              {appointment.is_guest ? t('hintGuest') : t('hintPaired')}
            </p>
            <div className={styles.actionStack}>
              <ButtonAtom
                variant='primary'
                size='lg'
                loading={propose.isPending}
                disabled={refusal !== null}
                onClick={sendNewTime}>
                {t('saveMovedTime')}
              </ButtonAtom>
              <ButtonAtom
                variant='ghost'
                size='lg'
                disabled={busy}
                onClick={() => setPanel('view')}>
                {t('keep')}
              </ButtonAtom>
            </div>
          </div>
        ) : confirming !== null ? (
          <div
            className={styles.actionStack}
            role='group'
            aria-label={confirmLabel}>
            <p className={styles.panelTitle}>{confirmLabel}</p>
            <ButtonAtom
              variant='danger'
              size='lg'
              loading={setStatus.isPending}
              onClick={() => run(confirming)}>
              {confirming === 'CANCEL' ? cancelLabel : t('decline')}
            </ButtonAtom>
            <ButtonAtom
              variant='ghost'
              size='lg'
              disabled={busy}
              onClick={() => setConfirming(null)}>
              {t('keep')}
            </ButtonAtom>
          </div>
        ) : (
          <div className={styles.actionStack}>
            {actions.confirm && (
              <ButtonAtom
                variant='primary'
                size='lg'
                loading={setStatus.isPending}
                onClick={() => run('CONFIRM')}>
                {t('confirm')}
              </ButtonAtom>
            )}
            {actions.propose && (
              <ButtonAtom
                variant='outlined'
                size='lg'
                disabled={busy}
                onClick={() => setPanel('propose')}>
                {appointment.status === 'PENDING'
                  ? t('proposeShort')
                  : t('changeTime')}
              </ButtonAtom>
            )}
            {actions.decline && (
              <ButtonAtom
                variant='outlined'
                size='lg'
                disabled={busy}
                onClick={() => setConfirming('DECLINE')}>
                {t('decline')}
              </ButtonAtom>
            )}
            {actions.cancel && (
              <ButtonAtom
                variant='outlined'
                size='lg'
                disabled={busy}
                onClick={() => setConfirming('CANCEL')}>
                {cancelLabel}
              </ButtonAtom>
            )}
            {!actions.confirm &&
              !actions.propose &&
              !actions.decline &&
              !actions.cancel && (
                <p className={styles.hint}>
                  {clientCanOnlyLook
                    ? t('clientConfirmedHint')
                    : t('noActions')}
                </p>
              )}
          </div>
        )}
      </div>
    </AppSheetAtom>
  );
}
