// Entry points (conversation header, session screens) open the planning sheet through the URL:
// `/app/appointments?new=1&pair=<pairId>&session=<sessionId>`. The page is static, so `router.query`
// is empty until `isReady`; this hook reads it once and hands the intent over. `clear` drops the
// three parameters once the screen has acted on them, so a refresh does not open the sheet again.

import { useCallback } from 'react';
import { useRouter } from 'next/router';

interface AppointmentEntryIntent {
  /** The URL asks for the planning sheet. */
  wantsSheet: boolean;
  pairId: string | null;
  sessionId: string | null;
}

const first = (value: string | string[] | undefined): string | null => {
  const single = Array.isArray(value) ? value[0] : value;
  return single !== undefined && single.length > 0 ? single : null;
};

export function useAppointmentEntryIntent(): AppointmentEntryIntent & {
  isReady: boolean;
  clear: () => void;
} {
  const router = useRouter();
  const { query, isReady } = router;
  const clear = useCallback(() => {
    const { new: _new, pair: _pair, session: _session, ...rest } = router.query;
    void router.replace({ pathname: router.pathname, query: rest }, undefined, {
      shallow: true,
    });
  }, [router]);
  return {
    clear,
    isReady,
    wantsSheet: first(query['new']) === '1',
    pairId: first(query['pair']),
    sessionId: first(query['session']),
  };
}
