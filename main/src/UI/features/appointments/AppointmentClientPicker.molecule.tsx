// UI/features/appointments/AppointmentClientPicker.molecule.tsx
// "Klientka" in the stylist's planning sheet: a search field and the list of her connected clients,
// with "Anonimowa klientka" pinned at the top (always visible, whatever the search says). The choice
// is a radio group; the chosen row is inverted ink, like every other selection in the app. The group
// follows the radio keyboard pattern: one tab stop (the chosen row), arrows move the choice and the
// focus together, Home and End jump to the ends.

import { useRef, useState, type KeyboardEvent } from 'react';
import { useTranslations } from 'next-intl';
import { UserIcon } from '@phosphor-icons/react';
import clsx from 'clsx';
import { AvatarAtom } from '../../components/Avatar/Avatar.atom';
import { InputAtom } from '../../components/Input/Input.atom';
import { APPOINTMENT_CONFIG } from '@kernel/domain/appointment/appointment.config';
import type { BookableCounterpart } from './hooks/useBookableCounterparts';
import {
  matchesSearch,
  type ComposerClientChoice,
} from './appointmentComposer.logic';
import styles from './Appointments.module.css';

export function AppointmentClientPickerMolecule({
  clients,
  isLoading,
  choice,
  onChoice,
  guestName,
  onGuestName,
}: {
  clients: readonly BookableCounterpart[];
  isLoading: boolean;
  choice: ComposerClientChoice;
  onChoice: (choice: ComposerClientChoice) => void;
  guestName: string;
  onGuestName: (name: string) => void;
}) {
  const t = useTranslations('appointments');
  const [query, setQuery] = useState('');
  // A client without a name on her account still gets a row, as "Klientka".
  const named = clients.map(client => ({
    ...client,
    name: client.name.trim() || t('clientFallback'),
  }));
  const visible = named.filter(client => matchesSearch(client.name, query));
  const guestSelected = choice.kind === 'guest';
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const choices: ComposerClientChoice[] = [
    { kind: 'guest' },
    ...visible.map((client): ComposerClientChoice => ({
      kind: 'client',
      counterpartId: client.counterpartId,
    })),
  ];
  const isChosen = (option: ComposerClientChoice): boolean =>
    option.kind === 'guest'
      ? guestSelected
      : choice.kind === 'client' &&
        choice.counterpartId === option.counterpartId;
  // The one tab stop is the chosen row; when a search hides it, the pinned first row takes over.
  const chosenIndex = choices.findIndex(isChosen);
  const tabStop = chosenIndex === -1 ? 0 : chosenIndex;

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const last = choices.length - 1;
    const at = rowRefs.current.indexOf(event.target as HTMLButtonElement);
    const from = at === -1 ? tabStop : at;
    let next: number | null = null;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      next = from >= last ? 0 : from + 1;
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      next = from <= 0 ? last : from - 1;
    } else if (event.key === 'Home') {
      next = 0;
    } else if (event.key === 'End') {
      next = last;
    }
    const target = next === null ? undefined : choices[next];
    if (next === null || target === undefined) {
      return;
    }
    event.preventDefault();
    onChoice(target);
    rowRefs.current[next]?.focus();
  };

  return (
    <fieldset className={styles.pickerGroup}>
      <legend className={styles.fieldLegend}>{t('clientLabel')}</legend>
      <InputAtom
        type='search'
        aria-label={t('clientSearch')}
        placeholder={t('clientSearch')}
        value={query}
        onChange={event => setQuery(event.target.value)}
      />
      <div
        className={styles.pickerList}
        role='radiogroup'
        aria-label={t('clientLabel')}>
        <button
          ref={node => {
            rowRefs.current[0] = node;
          }}
          type='button'
          role='radio'
          aria-checked={guestSelected}
          tabIndex={tabStop === 0 ? 0 : -1}
          onKeyDown={onKeyDown}
          className={clsx(
            styles.pickerRow,
            guestSelected && styles.pickerRowSelected
          )}
          onClick={() => onChoice({ kind: 'guest' })}>
          <span className={styles.pickerGuestMark} aria-hidden='true'>
            <UserIcon size={20} />
          </span>
          <span className={styles.pickerName}>{t('guestName')}</span>
        </button>
        {visible.map((client, index) => {
          const selected =
            choice.kind === 'client' &&
            choice.counterpartId === client.counterpartId;
          return (
            <button
              key={client.pairId}
              ref={node => {
                rowRefs.current[index + 1] = node;
              }}
              type='button'
              role='radio'
              aria-checked={selected}
              tabIndex={tabStop === index + 1 ? 0 : -1}
              onKeyDown={onKeyDown}
              className={clsx(
                styles.pickerRow,
                selected && styles.pickerRowSelected
              )}
              onClick={() =>
                onChoice({
                  kind: 'client',
                  counterpartId: client.counterpartId,
                })
              }>
              <AvatarAtom
                name={client.name}
                src={client.avatarUrl ?? undefined}
                size='sm'
                decorative
              />
              <span className={styles.pickerName}>{client.name}</span>
            </button>
          );
        })}
        {!isLoading && query.trim().length > 0 && visible.length === 0 && (
          <p className={styles.pickerEmpty}>{t('clientSearchEmpty')}</p>
        )}
      </div>
      {guestSelected && (
        <InputAtom
          label={t('guestNameLabel')}
          placeholder={t('guestName')}
          value={guestName}
          maxLength={APPOINTMENT_CONFIG.GUEST_NAME_MAX}
          onChange={event => onGuestName(event.target.value)}
        />
      )}
    </fieldset>
  );
}
