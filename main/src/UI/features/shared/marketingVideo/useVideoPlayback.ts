import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { ResolvedMarketingVideo } from './marketingVideo.config';
import {
  trackMarketingVideo,
  watchedPercentage,
} from './marketingVideo.analytics';

const MILESTONES = [25, 50, 75, 100] as const;

export function useVideoPlayback(media: ResolvedMarketingVideo) {
  const frameRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const started = useRef(false);
  const reportedError = useRef(false);
  const endedReported = useRef(false);
  const pausedByUs = useRef(false);
  const resettingRate = useRef(false);
  const milestones = useRef(new Set<number>());
  const [activated, setActivated] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [inView, setInView] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number | null>(null);

  const syncTime = () => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    setCurrentTime(Number.isFinite(video.currentTime) ? video.currentTime : 0);
    setDuration(
      Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : null
    );
  };

  useEffect(() => {
    const video = videoRef.current;
    const frame = frameRef.current;
    const webkitVideo = video as HTMLVideoElement & {
      webkitDisplayingFullscreen?: boolean;
    };
    let nativeFullscreen = false;
    const isImmersive = () => {
      const pip = (
        document as Document & { pictureInPictureElement?: Element | null }
      ).pictureInPictureElement;
      return (
        document.fullscreenElement === video ||
        document.fullscreenElement === frame ||
        webkitVideo?.webkitDisplayingFullscreen === true ||
        nativeFullscreen ||
        pip === video
      );
    };
    const onBeginFullscreen = () => {
      nativeFullscreen = true;
    };
    const onEndFullscreen = () => {
      nativeFullscreen = false;
    };
    const pauseWhenHidden = () => {
      if (document.visibilityState === 'hidden' && !isImmersive()) {
        pausedByUs.current = true;
        video?.pause();
      }
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        pausedByUs.current = true;
        video?.pause();
      }
    };
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(entries => {
            const entry = entries[0];
            if (entry !== undefined) {
              setInView(entry.isIntersecting);
              if (!entry.isIntersecting && !isImmersive()) {
                pausedByUs.current = true;
                video?.pause();
              }
            }
          });
    if (frame) {
      observer?.observe(frame);
    }
    if (video) {
      video.addEventListener('webkitbeginfullscreen', onBeginFullscreen);
      video.addEventListener('webkitendfullscreen', onEndFullscreen);
    }
    document.addEventListener('visibilitychange', pauseWhenHidden);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', pauseWhenHidden);
      window.removeEventListener('pageshow', onPageShow);
      if (video) {
        video.removeEventListener('webkitbeginfullscreen', onBeginFullscreen);
        video.removeEventListener('webkitendfullscreen', onEndFullscreen);
      }
      pausedByUs.current = true;
      video?.pause();
    };
  }, []);

  const reportError = () => {
    setHasError(true);
    setCurrentTime(0);
    setDuration(null);
    if (!reportedError.current) {
      reportedError.current = true;
      trackMarketingVideo('marketing_video_error', media, {
        error_code: videoRef.current?.error?.code ?? 0,
      });
    }
  };

  const requestPlay = () => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    pausedByUs.current = false;
    reportedError.current = false;
    // Commit the locale <track src> before selecting the media resource. WebKit may never attach a
    // text track whose src appears after resource selection. flushSync keeps the same user gesture.
    flushSync(() => {
      setActivated(true);
      setHasError(false);
    });
    video.removeAttribute('src');
    video.src = media.asset.src;
    void video
      .play()
      .then(() => video.focus({ preventScroll: true }))
      .catch((error: unknown) => {
        // Only our own visibility, intersection or unmount pause may turn a pending play into an
        // AbortError. Any other rejection, including AbortError after a failed load, must keep
        // the retry affordance visible.
        if (
          error instanceof DOMException &&
          error.name === 'AbortError' &&
          pausedByUs.current
        ) {
          pausedByUs.current = false;
          return;
        }
        reportError();
      });
  };

  const onPlay = () => {
    pausedByUs.current = false;
    setHasError(false);
    if (!started.current) {
      started.current = true;
      trackMarketingVideo('marketing_video_started', media);
    }
  };
  const onPause = () => {
    pausedByUs.current = true;
    syncTime();
  };
  const onRateChange = () => {
    const video = videoRef.current;
    if (!video || video.playbackRate === 1 || resettingRate.current) {
      return;
    }
    resettingRate.current = true;
    video.playbackRate = 1;
    resettingRate.current = false;
  };
  const onTimeUpdate = () => {
    const video = videoRef.current;
    syncTime();
    if (!video || video.seeking) {
      return;
    }
    const percent = watchedPercentage(video.played, video.duration);
    for (const milestone of MILESTONES) {
      if (percent >= milestone && !milestones.current.has(milestone)) {
        milestones.current.add(milestone);
        trackMarketingVideo('marketing_video_progress', media, {
          percent: milestone,
        });
      }
    }
  };
  const onEnded = () => {
    const video = videoRef.current;
    onTimeUpdate();
    if (video && !endedReported.current) {
      endedReported.current = true;
      // Reaching the end by seeking is not 100% watched; report the two facts separately.
      trackMarketingVideo('marketing_video_ended', media, {
        watched_percent: Math.round(
          watchedPercentage(video.played, video.duration)
        ),
      });
    }
  };
  const onError = () => {
    if (activated) {
      reportError();
    }
  };

  return {
    frameRef,
    videoRef,
    activated,
    hasError,
    inView,
    currentTime,
    duration,
    syncTime,
    requestPlay,
    onPlay,
    onPause,
    onRateChange,
    onTimeUpdate,
    onEnded,
    onError,
  };
}
