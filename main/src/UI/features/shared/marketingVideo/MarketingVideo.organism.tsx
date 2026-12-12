import Head from 'next/head';
import { useTranslations } from 'next-intl';
import { PlayIcon } from '@phosphor-icons/react';
import { ButtonAtom } from '../../../components/Button/Button.atom';
import type {
  CaptionLanguage,
  ResolvedMarketingVideo,
} from './marketingVideo.config';
import { useVideoPlayback } from './useVideoPlayback';
import styles from './MarketingVideo.module.css';

function formatTime(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function MarketingVideoOrganism({
  media,
  priority = false,
}: {
  media: ResolvedMarketingVideo;
  /** The video is on the first screen and its poster is the page's LCP element. */
  priority?: boolean;
}) {
  const t = useTranslations('components.marketingVideo');
  const playback = useVideoPlayback(media);
  const duration = playback.duration ?? media.asset.durationSeconds;
  const durationLabel = formatTime(media.asset.durationSeconds);

  return (
    <div className={styles.videoBlock}>
      {priority ? (
        // A `<video poster>` has no fetchpriority, so PageSpeed flagged the LCP poster as
        // discoverable but not prioritised. The head preload requests it first, at high priority.
        <Head>
          <link
            key={`marketing-video-poster-${media.asset.cover.large}`}
            rel='preload'
            as='image'
            type='image/webp'
            href={media.asset.cover.large}
            fetchPriority='high'
          />
        </Head>
      ) : null}
      <div
        ref={playback.frameRef}
        className={styles.frame}
        data-marketing-video=''
        data-active={playback.activated || undefined}
        data-in-view={playback.inView}
        role='group'
        aria-label={t('label')}>
        <div className={styles.stage}>
          <video
            ref={playback.videoRef}
            className={styles.video}
            poster={media.asset.cover.large}
            preload='none'
            playsInline
            controlsList='nodownload noplaybackrate'
            controls={playback.activated && !playback.hasError}
            tabIndex={playback.activated && !playback.hasError ? 0 : -1}
            aria-hidden={!playback.activated || playback.hasError}
            onPlay={playback.onPlay}
            onRateChange={playback.onRateChange}
            onLoadedMetadata={playback.syncTime}
            onDurationChange={playback.syncTime}
            onSeeking={playback.syncTime}
            onSeeked={playback.syncTime}
            onPause={playback.onPause}
            onTimeUpdate={playback.onTimeUpdate}
            onEnded={playback.onEnded}
            onError={playback.onError}
            onContextMenu={event => event.preventDefault()}>
            <track
              kind='captions'
              srcLang={media.captionLanguage}
              label={t(`captions.${media.captionLanguage}`)}
              src={
                playback.activated
                  ? media.asset.captions[media.captionLanguage]
                  : undefined
              }
            />
            {playback.activated &&
              Object.entries(media.asset.captions)
                .filter(
                  ([language, src]) =>
                    language !== media.captionLanguage && src !== undefined
                )
                .map(([language, src]) => (
                  <track
                    key={language}
                    kind='captions'
                    srcLang={language}
                    label={t(`captions.${language as CaptionLanguage}`)}
                    src={src}
                  />
                ))}
          </video>
          {playback.hasError && (
            <div className={styles.error} role='alert'>
              <p>{t('error')}</p>
              <ButtonAtom variant='outlined' onClick={playback.requestPlay}>
                {t('retry')}
              </ButtonAtom>
            </div>
          )}
        </div>
        <div className={styles.footer}>
          {!playback.hasError && (
            <div className={styles.time} aria-hidden='true'>
              <span>
                {formatTime(playback.activated ? playback.currentTime : 0)}
              </span>
              <span>{formatTime(duration)}</span>
            </div>
          )}
        </div>
        {!playback.activated && (
          <button
            type='button'
            className={styles.playOverlay}
            onClick={playback.requestPlay}
            aria-label={`${t('playLabel')} (${durationLabel})`}
            data-marketing-cover-click=''>
            <span className={styles.playButton} aria-hidden='true'>
              <PlayIcon weight='fill' size={32} />
            </span>
            <span className={styles.coverTitle} aria-hidden='true'>
              {t('coverTitle')}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
