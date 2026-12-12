import type { GetStaticPropsContext } from 'next';
import { getI18nMessages } from '../../../../application/i18n/i18n.loader';
import { SalonStaffPageComposition } from '../../../../UI/features/salon-staff/SalonStaffPage.composition';

export default SalonStaffPageComposition;

export async function getStaticProps({ locale }: GetStaticPropsContext) {
  // DECISION: no SALON_STAFF_ENABLED route gate here. The flag is internal (not in
  // PUBLIC_FEATURE_FLAG_KEYS, it must not leak to anonymous visitors), so a page cannot read its
  // live value; the old getStaticProps gate only ever saw the default and was dead code with the
  // notFound trap of flag-gated static pages (FeatureFlagGate.controller.tsx). The live
  // enforcement is the back guard requireSalonStaffEnabled in api/v1/salon/**: with the kill
  // switch off the page renders and every staff API call answers 404 (graceful error state).
  // True front hiding needs a narrow public projection of the flag (owner decision).
  // Members see the salon gallery here (SalonMemberTeams): card and filters.
  const messages = await getI18nMessages(locale || 'pl', [
    'salon',
    'galleryFilter',
    'galleryUI',
    'galleryCard',
    // The invite dialog's e-mail error (SalonStaffDialogs).
    'validation',
  ]);
  return { props: { messages }, revalidate: 300 };
}
