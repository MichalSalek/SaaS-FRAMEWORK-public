// UI/features/appointments/AppointmentVisitSection.molecule.tsx
// One titled card of visits on the client's "Twoje wizyty" ("Nadchodzące", "Minione i odwołane"):
// the rows, an empty line, and the "show more" control of the window below them.

import type { ReactNode } from 'react';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import { AppointmentRowMolecule } from './AppointmentRow.molecule';
import styles from './Appointments.module.css';

export function AppointmentVisitSectionMolecule({
  id,
  title,
  emptyText,
  items,
  onSelect,
  more,
}: {
  id: string;
  title: string;
  emptyText: string;
  items: readonly AppointmentDto[];
  onSelect: (appointment: AppointmentDto) => void;
  more: ReactNode;
}) {
  return (
    <section
      className={styles.listCard}
      data-app-section='plain'
      aria-labelledby={id}>
      <h2 id={id} className={styles.sectionTitle} data-app-section-title=''>
        {title}
      </h2>
      {items.length === 0 ? (
        <p className={styles.hint}>{emptyText}</p>
      ) : (
        <ul className={styles.visitList}>
          {items.map(appointment => (
            <li key={appointment.id}>
              <AppointmentRowMolecule
                appointment={appointment}
                withDate
                onSelect={onSelect}
              />
            </li>
          ))}
        </ul>
      )}
      {more}
    </section>
  );
}
