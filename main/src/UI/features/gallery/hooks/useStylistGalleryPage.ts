// hooks/useStylistGalleryPage.ts
// Consolidates data-fetching and derived state for StylistGalleryPageInner.

import { useMemo } from 'react';
import { useStylistGallery } from '../../shared/gallery/hooks/useStylistGallery';
import { usePairedStylistGallery } from './usePairedStylistGallery';
import { usePairingAccessStatus } from '../../shared/pairing/hooks/usePairingAccessStatus';
import { useCurrentUserAccount } from '../../../shared/hooks/useCurrentUserAccount';
import {
  useAuth,
  useCurrentUser,
} from '../../../contexts/AuthContext.composition';
import { AccountTypeValue } from '@kernel/models/db_models.generated.dto';
import { resolvePairingAudience } from '../../shared/pairing/pairingAudience';
import { useStylistFavoriteIds } from './useStylistFavoriteIds';
import { useNailLengthOptions } from '../../shared/gallery/nailLengthOptions.config';
export function useStylistGalleryPage(stylistId: string, pickMode: boolean) {
  /* ── Viewer ── */
  const { data: currentUser } = useCurrentUserAccount();
  const { user, isLoading: authLoading } = useCurrentUser();
  const { accountType, isLoggedIn } = useAuth();
  const ownProfile = currentUser?.stylist_account?.account_id === stylistId;
  const hasClientAccount = currentUser?.client_account != null;
  const isLoggedInClient =
    user != null && accountType === AccountTypeValue.CLIENT && hasClientAccount;

  /* ── Pairing check ── */
  const {
    isPaired,
    isPendingRequest,
    isChecked: pairingChecked,
    checkFailed: pairingCheckFailed,
    isFetching: isRetryingPairingCheck,
    refetch: refetchPairing,
  } = usePairingAccessStatus(stylistId, isLoggedInClient && !ownProfile);
  const audience = resolvePairingAudience({
    authLoading: authLoading || (!user && isLoggedIn),
    hasUser: user != null,
    accountResolved: currentUser !== undefined,
    accountType,
    ownProfile,
    hasClientAccount,
    accessChecked: pairingChecked,
    accessFetching: isRetryingPairingCheck,
    accessFailed: pairingCheckFailed,
    isPaired,
    isPending: isPendingRequest,
  });
  const retryPairingCheck = () => {
    void refetchPairing();
  };

  /* ── Gallery data + filters ── */
  const usePaired = audience === 'clientPaired';
  const publicGallery = useStylistGallery(stylistId);
  const pairedGallery = usePairedStylistGallery(stylistId, usePaired);
  const gallery = usePaired ? pairedGallery : publicGallery;
  // Eager paired pagination: until every page is in, filters and counts run
  // over a partial set; a failed page is surfaced with its own retry.
  const galleryIncomplete = usePaired && pairedGallery.hasNextPage;
  const galleryPageFailed =
    usePaired &&
    pairedGallery.isFetchNextPageError &&
    pairedGallery.hasNextPage;
  const retryGalleryPage = () => {
    void pairedGallery.fetchNextPage();
  };
  const isRetryingGalleryPage = pairedGallery.isFetchingNextPage;
  const allNailLengths = useNailLengthOptions();

  const {
    allRecords,
    filteredRecords,
    stylistInfo,
    isLoading: galleryLoading,
    isError: galleryIsError,
    hasData: galleryHasData,
    refetch: refetchGallery,
    isFetching: isRetryingGallery,
    filters,
    availableColors,
    availableTraits,
    availableNailLengths: availableNailLengthsRaw,
    totalActiveFilters,
    toggleColor,
    toggleTrait,
    toggleLength,
    setExactMatch,
    clearAll,
    showWatermark,
  } = { ...gallery, showWatermark: publicGallery.showWatermark };
  const favorites = useStylistFavoriteIds({
    viewer:
      isLoggedInClient && currentUser?.id === user?.id
        ? currentUser?.id
        : undefined,
    stylist: stylistId,
    records: allRecords,
    completePortfolio: pickMode || usePaired,
    ready: pickMode || usePaired || (pairingChecked && galleryHasData),
  });
  const availableNailLengths = allNailLengths.filter(o =>
    availableNailLengthsRaw.some(a => a.id === o.id)
  );

  const isLoading = galleryLoading || (isLoggedInClient && !pairingChecked);
  // Full-page error only when there is NOTHING to show. A failed background
  // refetch (or a failed later page) keeps the cached portfolio on screen.
  // An EMPTY cached portfolio under an error is unconfirmed: error with retry,
  // not the "no works yet" empty state.
  const isError =
    galleryIsError && (!galleryHasData || allRecords.length === 0);
  const retryGallery = () => {
    void refetchGallery();
  };

  /* ── Stats ── */
  const { uniqueColors, uniqueStyles } = useMemo(() => {
    const colorIds = new Set<string>();
    const traitIds = new Set<string>();
    for (const r of allRecords) {
      r.colors?.forEach(c => colorIds.add(c.id));
      r.traits?.forEach(tr => traitIds.add(tr.id));
    }
    return { uniqueColors: colorIds.size, uniqueStyles: traitIds.size };
  }, [allRecords]);

  // DECISION: no "N hidden works" teaser under the grid: this page cannot compute that number.
  // `total_count - allRecords.length` from the public endpoint is pinned-and-visible minus
  // pinned-and-visible: the write gate admits no more pins than the plan, and `total_count` is
  // capped by the same plan ceiling as the list, so the difference is ALWAYS zero and the teaser
  // (with the second pairing CTA under the grid) never rendered. The honest source is
  // `cached_gallery_count` (the whole visible gallery) minus what is rendered, as
  // StylistProfileGallery.organism does on the public profile; the public gallery endpoint does not
  // return it, so restoring the teaser HERE first requires adding it to
  // PUBLIC_GET_GALLERY_RECORDS_BY_ACCOUNT in the kernel. The pairing affordance did not disappear:
  // StylistActionPanelOrganism above the grid renders for every unpaired client.
  const displayedRecords = filteredRecords;

  return {
    /* gallery state */
    allRecords,
    filteredRecords,
    displayedRecords,
    stylistInfo,
    isLoading,
    isError,
    retryGallery,
    isRetryingGallery,
    galleryIncomplete,
    galleryPageFailed,
    retryGalleryPage,
    isRetryingGalleryPage,
    usePaired,
    pairingCheckFailed,
    retryPairingCheck,
    isRetryingPairingCheck,
    isLoggedInClient,
    audience,
    /* filters */
    filters,
    availableColors,
    availableTraits,
    availableNailLengths,
    allNailLengths,
    totalActiveFilters,
    toggleColor,
    toggleTrait,
    toggleLength,
    setExactMatch,
    clearAll,
    /* favorites */
    ...favorites,
    showWatermark,
    /* stats */
    uniqueColors,
    uniqueStyles,
  };
}
