import { useSyncExternalStore } from 'react';
import { Loader2 } from 'lucide-react';
import { subscribeSlowRequest, isRequestSlow } from '../lib/api';

/**
 * Banner shown whenever a request has been in flight long enough to look
 * broken.
 *
 * The backend runs on Render's free tier, which spins the service down after
 * about 15 minutes idle. The first request after that takes over a minute
 * while the container boots. Without this the app gives no sign of life at
 * all, and a visitor reasonably concludes it is broken and leaves.
 *
 * useSyncExternalStore rather than useState + useEffect: it is the correct
 * API for subscribing to a store outside React, and it avoids the
 * set-state-in-effect pattern.
 */
export default function WakingNotice() {
  const slow = useSyncExternalStore(subscribeSlowRequest, isRequestSlow);

  if (!slow) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-0 inset-x-0 z-50 flex justify-center px-4 pt-3 pointer-events-none"
    >
      <div className="flex items-center gap-2.5 rounded-lg border border-zinc-800 bg-zinc-900/95 px-4 py-2.5 shadow-lg backdrop-blur">
        <Loader2 size={15} className="animate-spin shrink-0 text-violet-400" />
        <p className="text-xs leading-relaxed text-zinc-300">
          <span className="font-medium text-zinc-100">Waking the server</span>
          <span className="mx-1.5 text-zinc-600">·</span>
          free hosting sleeps when idle, so this first request can take up to a
          minute
        </p>
      </div>
    </div>
  );
}
