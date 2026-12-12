import { I18N_CONFIG } from '../i18n/i18n.config';

/**
 * New gallery photos announced in the stylist's conversations (owner).
 * DECISION: one card a day. The day's first photo opens a GalleryUpdate and sends every active
 * paired client one system message and one notification; later photos of the same calendar day
 * (I18N_CONFIG.timezone) only join that card. All paired clients receive it, with no opt-out.
 */
export const GALLERY_UPDATE_POLICY = Object.freeze({
  /** Pairs written per transaction during the fan-out. */
  FANOUT_CHUNK: 25,
  /** Thumbnails a conversation card shows; the rest is "+N". */
  PREVIEW_PHOTOS: 4,
  /** Outbox rounds (50 rows each) one kick may process after the fan-out. */
  MAX_KICK_ROUNDS: 10,
});

/** Calendar day (YYYY-MM-DD) of an instant in the platform time zone. */
export const galleryUpdateDayKey = (at: Date): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: I18N_CONFIG.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
