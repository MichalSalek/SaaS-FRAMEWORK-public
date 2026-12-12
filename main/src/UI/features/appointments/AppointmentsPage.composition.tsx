// UI/features/appointments/AppointmentsPage.composition.tsx
// /app/appointments: "Kalendarz" for a stylist, "Twoje wizyty" for a client. While BOOKING_ENABLED is
// off the route redirects to /app (pages/app/appointments/index.tsx), so this screen never has to
// ask the flag. The role decides which of the two screens mounts, and only a RESOLVED role does:
// before that `role` reads 'client' (useAppRole) and would fire the client's queries for a stylist.
// The title waits for the role too, so a stylist never sees "Twoje wizyty" flash in the app bar.

import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import { AppHeroOrganism } from '../../components/AppHero/AppHero.organism';
import { PageColumnsMolecule } from '../../components/PageColumns/PageColumns.molecule';
import { SkeletonAtom } from '../../components/Skeleton/Skeleton.atom';
import { AppLayoutComposition } from '../../layouts/AppLayout.composition';
import { useAppBarTitle } from '../../layouts/useAppBarTitle.composition';
import { useAppRole } from '../../layouts/useAppRole';
import { useNativeRouter } from '../../layouts/useNativeRouter';
import { ClientAppointmentsOrganism } from './ClientAppointments.organism';
import { StylistCalendarOrganism } from './StylistCalendar.organism';
import styles from './Appointments.module.css';

/** The role's title, or null until the role is resolved. */
function useAppointmentsTitle(): string | null {
  const t = useTranslations('appointments');
  const { role, isRoleResolved } = useAppRole();
  if (!isRoleResolved) {
    return null;
  }
  return role === 'stylist' ? t('titleStylist') : t('titleClient');
}

function AppointmentsPageInner() {
  const { role, isRoleResolved } = useAppRole();
  const router = useNativeRouter();
  useAppBarTitle(useAppointmentsTitle());

  // An admin has no appointments of her own: back to the panel instead of an empty calendar.
  const isAdmin = isRoleResolved && role === 'admin';
  useEffect(() => {
    if (isAdmin) {
      router.replace(ROUTES_FRONT.APP);
    }
  }, [isAdmin, router]);

  if (!isRoleResolved || isAdmin) {
    return (
      <div className={styles.page} aria-busy='true'>
        <AppHeroOrganism
          title={<SkeletonAtom variant='text' width='50%' height={32} />}
        />
        <PageColumnsMolecule
          main={<SkeletonAtom variant='rect' width='100%' height={320} />}
        />
      </div>
    );
  }
  return role === 'stylist' ? (
    <StylistCalendarOrganism />
  ) : (
    <ClientAppointmentsOrganism />
  );
}

export function AppointmentsPageComposition() {
  const title = useAppointmentsTitle();
  return (
    <AppLayoutComposition {...(title === null ? {} : { title })}>
      <AppointmentsPageInner />
    </AppLayoutComposition>
  );
}
