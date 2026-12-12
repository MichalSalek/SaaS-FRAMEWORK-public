// The bottom tab bar of the current role. Its shape depends on the role and on two runtime flags
// (the stylist's calendar tab, the client's Explore tab).
//
// DECISION: while the role is unknown OR the first read of the public flags is in flight the bar
// stays neutral (UNRESOLVED_TABS). Drawn for the flag defaults it would be redrawn a moment later,
// and a tap in between could land on a tab that is about to be replaced. The flags are cached for
// five minutes, so this is the cold start only. The admin bar does not depend on the flags.

import { useMemo } from 'react';
import { FEATURE_FLAG_KEYS } from '@kernel/domain/feature-flags/feature-flags.config';
import {
  usePublicFeatureFlag,
  usePublicFeatureFlagsPending,
} from '../../application/feature-flags/client-feature-flags';
import { getTabsForRole, type BottomTabConfigKeyed } from './appTabs.config';
import type { AppRole } from './useAppRole';

export function useRoleTabsConfig(
  role: AppRole,
  roleUnknown: boolean
): ReadonlyArray<BottomTabConfigKeyed> {
  const exploreEnabled = usePublicFeatureFlag(
    FEATURE_FLAG_KEYS.EXPLORE_ENABLED
  );
  const bookingEnabled = usePublicFeatureFlag(
    FEATURE_FLAG_KEYS.BOOKING_ENABLED
  );
  const flagsPending = usePublicFeatureFlagsPending();
  const neutral = roleUnknown || (flagsPending && role !== 'admin');
  return useMemo(
    () => getTabsForRole(neutral ? null : role, exploreEnabled, bookingEnabled),
    [role, neutral, exploreEnabled, bookingEnabled]
  );
}
