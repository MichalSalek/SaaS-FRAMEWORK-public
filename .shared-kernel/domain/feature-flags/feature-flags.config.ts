import type { ValueOf } from '../../application/application.utils';

export const FEATURE_FLAG_KEYS = {
  BLOG_ENABLED: 'blog_enabled',
  EXPLORE_ENABLED: 'explore_enabled',
  SALON_STAFF_ENABLED: 'salon_staff_enabled',
  // SPE: backend-read kill-switch dla embedded Payment Element (default ON).
  STRIPE_EMBEDDED_CHECKOUT_ENABLED: 'stripe_embedded_checkout_enabled',
  // SPE: backend-read fallback na hosted Stripe Checkout (default OFF, swap-able surface).
  STRIPE_HOSTED_FALLBACK_ENABLED: 'stripe_hosted_fallback_enabled',
  INTERNATIONAL_BILLING_ENABLED: 'international_billing_enabled',
  STRIPE_AUTOMATIC_TAX_ENABLED: 'stripe_automatic_tax_enabled',
  CHECKOUT_ATTEMPTS_ENABLED: 'checkout_attempts_enabled',
  PROFILE_MESSAGING_ENABLED: 'profile_messaging_enabled',
  SESSION_ACCEPTANCE_ENABLED: 'session_acceptance_enabled',
  NOTIFICATION_OPEN_ENABLED: 'notification_open_enabled',
  BOOKING_ENABLED: 'booking_enabled',
  GALLERY_UPDATE_MESSAGES_ENABLED: 'gallery_update_messages_enabled',
} as const;

export type FeatureFlagKey = ValueOf<typeof FEATURE_FLAG_KEYS>;

export const FEATURE_FLAG_DEFAULTS: Record<FeatureFlagKey, boolean> = {
  // DECISION: BLOG_ENABLED defaults to true. The blog is public in prod and the DB row stays the
  // runtime switch; the default matters because it is what the server renders before the client
  // fetches flags: with `false` the footer "Blog" link never reached the HTML, so crawlers that do not
  // run JS (ChatGPT, Bing) saw no internal link to the blog.
  [FEATURE_FLAG_KEYS.BLOG_ENABLED]: true,
  [FEATURE_FLAG_KEYS.EXPLORE_ENABLED]: false,
  // DECISION: SALON_STAFF_ENABLED is enforced by the BACK guard only: requireSalonStaffEnabled() in the salon
  // staff/team/invitation handlers (after RBAC, before the operation) reads the live value. Without it
  // flag=false would leave the endpoints open. The flag is not in PUBLIC_FEATURE_FLAG_KEYS (internal flag), so
  // the front cannot read it: the salon pages have no route gate (removed 2026-12-09, it only ever saw this
  // default) and the drawer section reads the default too; front hiding needs a narrow public projection.
  [FEATURE_FLAG_KEYS.SALON_STAFF_ENABLED]: true,
  // Embedded checkout default ON (the point of the migration: native feel). Switching it off at
  // runtime makes the dispatcher fall back to hosted_fallback (if that is ON) or reject the paid flow.
  [FEATURE_FLAG_KEYS.STRIPE_EMBEDDED_CHECKOUT_ENABLED]: true,
  // Hosted fallback default OFF: enabled only when embedded checkout is broken or blocked.
  [FEATURE_FLAG_KEYS.STRIPE_HOSTED_FALLBACK_ENABLED]: false,
  [FEATURE_FLAG_KEYS.INTERNATIONAL_BILLING_ENABLED]: false,
  [FEATURE_FLAG_KEYS.STRIPE_AUTOMATIC_TAX_ENABLED]: false,
  // First rollout stays closed until old checkout writers have drained.
  [FEATURE_FLAG_KEYS.CHECKOUT_ATTEMPTS_ENABLED]: false,
  [FEATURE_FLAG_KEYS.PROFILE_MESSAGING_ENABLED]: false,
  [FEATURE_FLAG_KEYS.SESSION_ACCEPTANCE_ENABLED]: false,
  [FEATURE_FLAG_KEYS.NOTIFICATION_OPEN_ENABLED]: false,
  // DECISION: BOOKING_ENABLED is the runtime switch of visit appointments. Backend: requireBookingEnabled()
  // answers 404 from every appointment handler while it is off. Frontend: the Kalendarz entries read the
  // public flag. Default OFF until the owner enables it after the production trial. Never a build-time flag.
  [FEATURE_FLAG_KEYS.BOOKING_ENABLED]: false,
  // DECISION: GALLERY_UPDATE_MESSAGES_ENABLED gates the "new photos" conversation cards (owner).
  // Backend-only read: off = a new photo joins no daily update and no fan-out runs. Default OFF because a
  // frontend without the GALLERY_UPDATE kind would reject the thread; enable after both apps are deployed.
  [FEATURE_FLAG_KEYS.GALLERY_UPDATE_MESSAGES_ENABLED]: false,
};

export type FeatureFlagCategory = 'ui' | 'backend' | 'experimental';

// SSOT kategorii flag dla admin UI (AdminFeatureFlagsPage) — zastepuje dawna
// substring-heurystyke po nazwie klucza. Nowa flaga bez wpisu tutaj = blad TS
// (Record<FeatureFlagKey, ...> wymusza kompletnosc); UI ma dodatkowo runtime
// fallback 'experimental' dla kluczy spoza kernela (np. stale wiersze w DB).
export const FEATURE_FLAG_CATEGORIES: Record<
  FeatureFlagKey,
  FeatureFlagCategory
> = {
  [FEATURE_FLAG_KEYS.BLOG_ENABLED]: 'ui',
  [FEATURE_FLAG_KEYS.EXPLORE_ENABLED]: 'experimental',
  [FEATURE_FLAG_KEYS.SALON_STAFF_ENABLED]: 'backend',
  [FEATURE_FLAG_KEYS.STRIPE_EMBEDDED_CHECKOUT_ENABLED]: 'backend',
  [FEATURE_FLAG_KEYS.STRIPE_HOSTED_FALLBACK_ENABLED]: 'backend',
  [FEATURE_FLAG_KEYS.INTERNATIONAL_BILLING_ENABLED]: 'backend',
  [FEATURE_FLAG_KEYS.STRIPE_AUTOMATIC_TAX_ENABLED]: 'backend',
  [FEATURE_FLAG_KEYS.CHECKOUT_ATTEMPTS_ENABLED]: 'backend',
  [FEATURE_FLAG_KEYS.PROFILE_MESSAGING_ENABLED]: 'ui',
  [FEATURE_FLAG_KEYS.SESSION_ACCEPTANCE_ENABLED]: 'ui',
  [FEATURE_FLAG_KEYS.NOTIFICATION_OPEN_ENABLED]: 'backend',
  [FEATURE_FLAG_KEYS.BOOKING_ENABLED]: 'ui',
  [FEATURE_FLAG_KEYS.GALLERY_UPDATE_MESSAGES_ENABLED]: 'backend',
};

// DECISION: flag descriptions are always Polish (owner). The seed copies them into the
// FeatureFlag rows (and updates rows whose text differs). The admin panel shows the fuller help from
// `admin.featureFlags.flagHelp` in the locale files (what it does, when to switch it on or off);
// keep both in step when a flag changes meaning.
export const FEATURE_FLAG_DESCRIPTIONS: Record<FeatureFlagKey, string> = {
  [FEATURE_FLAG_KEYS.BLOG_ENABLED]:
    'Publiczny blog: artykuły, link w stopce, mapa strony i RSS. Włączona to zwykły stan; wyłącz tylko, żeby szybko ukryć wszystkie artykuły.',
  [FEATURE_FLAG_KEYS.EXPLORE_ENABLED]:
    'Zakładka Odkrywaj dla klientek z pracami wielu stylistek. Włącz, gdy przegląd nie będzie pusty; do tego czasu wyłączona.',
  [FEATURE_FLAG_KEYS.SALON_STAFF_ENABLED]:
    'Zespół salonu: pracowniczki, zaproszenia, dołączanie i wyjście z zespołu. Włączona to zwykły stan; wyłącz tylko przy luce w zabezpieczeniach.',
  [FEATURE_FLAG_KEYS.STRIPE_EMBEDDED_CHECKOUT_ENABLED]:
    'Płatność za plan w formularzu Stripe w aplikacji. Włączona to zwykły stan; wyłącz tylko razem z włączeniem płatności na stronie Stripe.',
  [FEATURE_FLAG_KEYS.STRIPE_HOSTED_FALLBACK_ENABLED]:
    'Zapasowa płatność na stronie Stripe. Włącz, gdy formularz w aplikacji nie działa (działa tylko przy wyłączonej płatności w aplikacji).',
  [FEATURE_FLAG_KEYS.INTERNATIONAL_BILLING_ENABLED]:
    'Sprzedaż planów poza Polskę: inne waluty i zagraniczny adres do faktury. Włącz po dodaniu rejestracji podatkowych w Stripe i razem z naliczaniem podatku.',
  [FEATURE_FLAG_KEYS.STRIPE_AUTOMATIC_TAX_ENABLED]:
    'Stripe nalicza podatek przy nowych zakupach. Włącz po dodaniu rejestracji podatkowych firmy w Stripe; wyłączona blokuje też sprzedaż za granicę.',
  [FEATURE_FLAG_KEYS.CHECKOUT_ATTEMPTS_ENABLED]:
    'Rejestr prób płatności, który chroni przed podwójną płatnością. Włączona od 6.11.2026; wyłączenie blokuje wszystkie nowe zakupy planów.',
  [FEATURE_FLAG_KEYS.PROFILE_MESSAGING_ENABLED]:
    'Przycisk wiadomości na publicznym profilu stylistki dla nowych klientek. Wyłącz przy spamie; rozpoczęte rozmowy działają dalej.',
  [FEATURE_FLAG_KEYS.SESSION_ACCEPTANCE_ENABLED]:
    'Stylistka potwierdza sesję inspiracji od klientki. Wyłącz tylko awaryjnie; oczekujących sesji nie da się wtedy zaakceptować.',
  [FEATURE_FLAG_KEYS.NOTIFICATION_OPEN_ENABLED]:
    'Push otwiera od razu rozmowę, sesję albo wizytę. Wyłączona: push otwiera listę powiadomień. Wyłącz, gdy push otwiera nie to miejsce.',
  [FEATURE_FLAG_KEYS.BOOKING_ENABLED]:
    'Zapisy na wizytę, kalendarz stylistki i przypomnienia. Włączona od 7.12.2026; wyłącz tylko awaryjnie (zaplanowane e-maile o wizytach przepadają).',
  [FEATURE_FLAG_KEYS.GALLERY_UPDATE_MESSAGES_ENABLED]:
    'Karta z nowymi zdjęciami w rozmowie z każdą połączoną klientką, raz dziennie, z powiadomieniem. Włączona to zwykły stan; wyłączona wstrzymuje nowe karty i pushe.',
};

// DECISION: whitelist of flags exposed by the UNAUTHENTICATED public endpoint
// (GET_FEATURE_FLAGS_PUBLIC); only flags read by client UI belong here: BLOG_ENABLED (PublicFooter,
// blog pages), EXPLORE_ENABLED (/app/explore), BOOKING_ENABLED (Kalendarz), PROFILE_MESSAGING_ENABLED
// and SESSION_ACCEPTANCE_ENABLED. Static pages gate on them through FeatureFlagGate (ADR-017).
// SALON_STAFF_ENABLED is deliberately absent: it is read backend-side and stays admin-only via
// ADMIN_GET_FEATURE_FLAGS, the front has no gate for it, and it must not leak to anonymous visitors. getFeatureFlagsPublic_IO filters to exactly these keys; usePublicFeatureFlag
// falls back to FEATURE_FLAG_DEFAULTS for absent keys.
export const PUBLIC_FEATURE_FLAG_KEYS: readonly FeatureFlagKey[] = [
  FEATURE_FLAG_KEYS.BLOG_ENABLED,
  FEATURE_FLAG_KEYS.EXPLORE_ENABLED,
  FEATURE_FLAG_KEYS.PROFILE_MESSAGING_ENABLED,
  FEATURE_FLAG_KEYS.SESSION_ACCEPTANCE_ENABLED,
  FEATURE_FLAG_KEYS.BOOKING_ENABLED,
] as const;
