import type { GetStaticPropsContext } from 'next';
import { FEATURE_FLAG_KEYS } from '@kernel/domain/feature-flags/feature-flags.config';
import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import { getI18nMessages } from '../../../application/i18n/i18n.loader';
import { getFeatureFlagServerSide } from '../../../application/feature-flags/server-feature-flags';
import { FeatureFlagGate } from '../../../application/feature-flags/FeatureFlagGate.controller';
import { AppointmentsPageComposition } from '../../../UI/features/appointments/AppointmentsPage.composition';

interface AppointmentsPageRouteProps {
  bookingEnabled: boolean;
}

export default function AppointmentsPageRoute({
  bookingEnabled,
}: AppointmentsPageRouteProps) {
  // While the flag is off nothing of the calendar mounts (its hooks would call a 404 API): the
  // gate sends the visitor to the app home instead.
  return (
    <FeatureFlagGate
      flag={FEATURE_FLAG_KEYS.BOOKING_ENABLED}
      serverEnabled={bookingEnabled}
      offRedirectTo={ROUTES_FRONT.APP}>
      <AppointmentsPageComposition />
    </FeatureFlagGate>
  );
}

export async function getStaticProps({ locale }: GetStaticPropsContext) {
  // BOOKING_ENABLED (kernel default OFF) only seeds the first render; FeatureFlagGate decides with
  // the live flag, never notFound (DECISION in FeatureFlagGate.controller.tsx). The backend
  // answers 404 on its own while the flag is off.
  const bookingEnabled = await getFeatureFlagServerSide(
    FEATURE_FLAG_KEYS.BOOKING_ENABLED
  );
  const messages = await getI18nMessages(locale || 'pl', ['appointments']);
  return { props: { messages, bookingEnabled }, revalidate: 300 };
}
