// UI/features/appointments/AppointmentPlanSheet.organism.tsx
// "Zaplanuj wizytę" (stylist) and "Poproś o termin" (client): the last step of both flows. The parent
// gives the sheet a fresh `key` every time it opens, so the form always starts from `initial`.
//
// DECISION: an overlap with another confirmed visit WARNS and never blocks (owner: the stylist knows
// her day; two clients at once happen). The kernel rule `findOverlappingAppointments` decides, on the
// range the screen already loaded. A visit that is not in that range cannot warn, by design; a screen
// that has no calendar range (the client card) asks the sheet to read the chosen day itself.
//
// DECISION: a sheet opened for a pair (`presetPairId`) never falls back to a guest visit or to the
// only stylist while that pair is unresolved: saving waits for the paired list, and a pair that is
// missing or inactive is said out loud. She can still choose someone herself: the picker then shows
// even for a single option, because nothing is preselected for her.

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { WarningIcon } from '@phosphor-icons/react';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import { AppSheetAtom } from '../../primitives/AppSheet.atom';
import { ButtonAtom } from '../../components/Button/Button.atom';
import { InputAtom } from '../../components/Input/Input.atom';
import { SelectAtom } from '../../components/Select/Select.atom';
import { AppointmentClientPickerMolecule } from './AppointmentClientPicker.molecule';
import { AppointmentTimeFieldsMolecule } from './AppointmentTimeFields.molecule';
import { appointmentDisplayName } from './AppointmentRow.molecule';
import {
  buildCreatePayload,
  getComposerProblem,
  type ComposerClientChoice,
  type ComposerProblem,
  type ComposerValues,
} from './appointmentComposer.logic';
import { composeStartsAt } from './appointments.zone.helpers';
import { DEFAULT_DURATION_MINUTES } from './appointments.calendar.helpers';
import { findOverlaps } from './appointments.rules.helpers';
import { formatTime } from './appointments.format.helpers';
import { useBookableCounterparts } from './hooks/useBookableCounterparts';
import { useCreateAppointment } from './hooks/useAppointmentMutations';
import { useVisitsForOverlap } from './hooks/useVisitsForOverlap';
import { APPOINTMENT_CONFIG } from '@kernel/domain/appointment/appointment.config';
import styles from './Appointments.module.css';

export interface PlanSheetInitial {
  dayKey: string;
  minutes: number;
}

export function AppointmentPlanSheetOrganism({
  open,
  onOpenChange,
  side,
  initial,
  appointments,
  presetPairId = null,
  sessionId = null,
  loadDayVisits = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  side: 'STYLIST' | 'CLIENT';
  initial: PlanSheetInitial;
  /** The loaded range of the stylist's calendar: what the overlap warning looks at. */
  appointments: readonly AppointmentDto[];
  /** Pre-selects the counterpart of this pair (entry from a conversation or a session). */
  presetPairId?: string | null;
  /** Links the request to an inspiration session. */
  sessionId?: string | null;
  /** The caller has no calendar range loaded: read the visits of the chosen day for the overlap warning. */
  loadDayVisits?: boolean;
}) {
  const t = useTranslations('appointments');
  const locale = useLocale();
  const create = useCreateAppointment();
  const { options, isLoading } = useBookableCounterparts(side);

  const [dayKey, setDayKey] = useState(initial.dayKey);
  const [minutes, setMinutes] = useState(initial.minutes);
  const [durationMinutes, setDurationMinutes] = useState(
    DEFAULT_DURATION_MINUTES
  );
  const [note, setNote] = useState('');
  const [guestName, setGuestName] = useState('');
  const [pickedClient, setPickedClient] = useState<ComposerClientChoice | null>(
    null
  );
  const [pickedStylist, setPickedStylist] = useState<string | null>(null);

  const presetRequested = presetPairId !== null;
  const preset = presetRequested
    ? options.find(o => o.pairId === presetPairId)
    : undefined;
  // Her own pick replaces the preset; until then an unresolved preset blocks saving.
  const choseOwn =
    side === 'CLIENT' ? pickedStylist !== null : pickedClient !== null;
  const presetUnresolved = presetRequested && preset === undefined && !choseOwn;
  const presetPending = presetUnresolved && isLoading;
  const presetMissing = presetUnresolved && !isLoading;
  const client: ComposerClientChoice =
    pickedClient ??
    (preset !== undefined
      ? { kind: 'client', counterpartId: preset.counterpartId }
      : { kind: 'guest' });
  const stylistCounterpartId =
    pickedStylist ??
    preset?.counterpartId ??
    (!presetRequested && options.length === 1
      ? (options[0]?.counterpartId ?? null)
      : null);

  // DECISION: a request linked to an inspiration session is locked to that session's stylist (the
  // preset pair): another stylist cannot read the session. If the preset pair is gone and she picks
  // someone else, the request is sent without the session link.
  const sessionLinked =
    sessionId !== null &&
    preset !== undefined &&
    stylistCounterpartId === preset.counterpartId;
  const stylistLocked = sessionId !== null && preset !== undefined;

  const values: ComposerValues = {
    side,
    dayKey,
    minutes,
    durationMinutes,
    note,
    client,
    guestName,
    stylistCounterpartId,
    sessionId: sessionLinked ? sessionId : null,
  };
  // Rendered per frame: `now` only gates "in the past", so a stale second changes nothing.
  const problem = getComposerProblem(values, new Date());
  const timeProblem = problemText(problem, t);

  const startsAt = composeStartsAt(dayKey, minutes);
  const knownVisits = useVisitsForOverlap({
    appointments,
    dayKey,
    enabled: open && loadDayVisits && side === 'STYLIST',
  });
  const overlaps =
    side === 'STYLIST' && startsAt !== null
      ? findOverlaps(startsAt, durationMinutes, knownVisits)
      : [];

  const presetBlocked = presetPending || presetMissing;
  const submit = () => {
    const payload = buildCreatePayload(values);
    if (
      payload === null ||
      problem !== null ||
      presetBlocked ||
      create.isPending
    ) {
      return;
    }
    create.mutate(payload, { onSuccess: () => onOpenChange(false) });
  };

  const isClient = side === 'CLIENT';
  const hint = isClient
    ? t('requestHint')
    : presetBlocked
      ? null
      : client.kind === 'client'
        ? t('hintPaired')
        : t('hintGuest');

  return (
    <AppSheetAtom
      open={open}
      onOpenChange={onOpenChange}
      side='right'
      title={isClient ? t('requestTitle') : t('planTitle')}
      closeLabel={t('closeSheet')}
      footer={
        <ButtonAtom
          variant='primary'
          size='lg'
          className={styles.sheetSubmit}
          loading={create.isPending}
          disabled={problem !== null || presetBlocked}
          onClick={submit}>
          {isClient ? t('sendRequest') : t('saveVisit')}
        </ButtonAtom>
      }>
      <form
        className={styles.sheetForm}
        onSubmit={event => {
          event.preventDefault();
          submit();
        }}>
        <AppointmentTimeFieldsMolecule
          heading={!isClient}
          dayKey={dayKey}
          minutes={minutes}
          onChange={next => {
            setDayKey(next.dayKey);
            setMinutes(next.minutes);
          }}
          problem={timeProblem}
          {...(isClient
            ? {}
            : { durationMinutes, onDurationChange: setDurationMinutes })}
        />

        {overlaps.length > 0 && (
          <p className={styles.warning} role='status'>
            <WarningIcon size={20} weight='fill' aria-hidden='true' />
            <span>
              {t('overlapWarning', {
                list: overlaps
                  .map(
                    other =>
                      `${formatTime(other.starts_at, locale)} ${appointmentDisplayName(other, t)}`
                  )
                  .join(', '),
              })}
            </span>
          </p>
        )}

        {presetMissing && (
          <p className={styles.problem} role='alert'>
            {t('presetUnavailable')}
          </p>
        )}

        {isClient ? (
          <StylistChoice
            options={options}
            isLoading={isLoading}
            value={stylistCounterpartId}
            onChange={setPickedStylist}
            showReason={problem === 'NO_COUNTERPART' && !presetMissing}
            locked={stylistLocked}
            forcePicker={presetRequested && preset === undefined}
          />
        ) : (
          <AppointmentClientPickerMolecule
            clients={options}
            isLoading={isLoading}
            choice={client}
            onChoice={setPickedClient}
            guestName={guestName}
            onGuestName={setGuestName}
          />
        )}

        <InputAtom
          multiline
          label={t('noteLabel')}
          placeholder={t('notePlaceholder')}
          rows={3}
          value={note}
          maxLength={APPOINTMENT_CONFIG.NOTE_MAX}
          onChange={event => setNote(event.target.value)}
        />

        {hint !== null && <p className={styles.hint}>{hint}</p>}
        {isClient && sessionLinked && (
          <p className={styles.hint}>{t('requestSessionHint')}</p>
        )}
      </form>
    </AppSheetAtom>
  );
}

function StylistChoice({
  options,
  isLoading,
  value,
  onChange,
  showReason,
  locked,
  forcePicker,
}: {
  options: ReturnType<typeof useBookableCounterparts>['options'];
  isLoading: boolean;
  value: string | null;
  onChange: (counterpartId: string) => void;
  /** No stylist chosen yet: say why the button is off. */
  showReason: boolean;
  /** The request belongs to a session of this stylist: no other choice. */
  locked: boolean;
  /** The preset pair is gone: she picks herself, even from a single option. */
  forcePicker: boolean;
}) {
  const t = useTranslations('appointments');
  if (!isLoading && options.length === 0) {
    return <p className={styles.hint}>{t('noStylists')}</p>;
  }
  const fixed = locked
    ? options.find(option => option.counterpartId === value)
    : !forcePicker && options.length === 1
      ? options[0]
      : undefined;
  if (fixed !== undefined) {
    return (
      <div className={styles.fixedChoice}>
        <span className={styles.fieldLegend}>{t('stylistLabel')}</span>
        <span className={styles.pickerName}>
          {fixed.name || t('stylistFallback')}
        </span>
      </div>
    );
  }
  return (
    <>
      <SelectAtom
        label={t('stylistLabel')}
        value={value ?? ''}
        placeholder={t('stylistPlaceholder')}
        onValueChange={onChange}
        options={options.map(option => ({
          value: option.counterpartId,
          label: option.name || t('stylistFallback'),
        }))}
      />
      {showReason && <p className={styles.hint}>{t('chooseStylist')}</p>}
    </>
  );
}

function problemText(
  problem: ComposerProblem | null,
  t: ReturnType<typeof useTranslations<'appointments'>>
): string | null {
  switch (problem) {
    case 'IN_PAST':
      return t('problemPast');
    case 'TOO_FAR':
      return t('problemTooFar');
    case 'INVALID_TIME':
      return t('problemInvalid');
    case 'NOTE_TOO_LONG':
      return t('problemNoteLong');
    // Shown at the stylist select, not under the time (see StylistChoice `showReason`).
    case 'NO_COUNTERPART':
    case null:
    default:
      return null;
  }
}
