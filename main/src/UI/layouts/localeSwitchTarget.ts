import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import type { LocaleType } from '@kernel/domain/i18n/i18n.config';

/**
 * Path (without locale prefix) of the same page in another locale. SSOT for the header switcher
 * and the footer language links. A blog post exists only in the locales of its verified reciprocal
 * group (`localePaths`); without a group the blog index is the target, never a guessed slug that
 * would 404. Every other public page exists in every locale under the same path.
 */
export function resolveLocaleSwitchPath(
  pathname: string,
  asPath: string,
  targetLocale: LocaleType,
  localePaths?: Partial<Record<LocaleType, string>>
): string {
  if (pathname === ROUTES_FRONT.BLOG_POST) {
    return localePaths?.[targetLocale] ?? ROUTES_FRONT.BLOG;
  }
  return asPath.split(/[?#]/)[0] || '/';
}
