// A clock for screens that stay open: "now" as a Date that moves forward once a minute and the moment
// the tab or the app comes back to the foreground (timers are throttled or frozen while it is hidden).
// Past-slot greying, "today" and the day boundary read it instead of a value frozen at mount.

import { useEffect, useState } from 'react';

const TICK_MS = 60_000;

export function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const refresh = () => setNow(new Date());
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        refresh();
      }
    };
    const timer = window.setInterval(refresh, TICK_MS);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);
  return now;
}
