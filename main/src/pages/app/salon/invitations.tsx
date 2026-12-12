import type { GetStaticPropsContext } from 'next';
import { getI18nMessages } from '../../../application/i18n/i18n.loader';
import { SalonInvitationsPageComposition } from '../../../UI/features/salon-staff/SalonInvitationsPage.composition';

export default SalonInvitationsPageComposition;

export async function getStaticProps({ locale }: GetStaticPropsContext) {
  // No SALON_STAFF_ENABLED route gate: the flag is internal, the API guard enforces it
  // (DECISION in pages/app/salon/staff/index.tsx).
  const messages = await getI18nMessages(locale || 'pl', ['salon']);
  return { props: { messages }, revalidate: 300 };
}
