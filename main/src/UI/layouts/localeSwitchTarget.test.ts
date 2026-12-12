import { describe, expect, it } from 'vitest';
import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import { resolveLocaleSwitchPath } from './localeSwitchTarget';

describe('resolveLocaleSwitchPath', () => {
  it('keeps the path of an ordinary page and drops query and hash', () => {
    expect(
      resolveLocaleSwitchPath(
        '/pricing',
        '/pricing/?utm_source=chatgpt.com#faq',
        'pl'
      )
    ).toBe('/pricing/');
  });

  it('sends a blog post to its verified translation or to the blog index', () => {
    expect(
      resolveLocaleSwitchPath(ROUTES_FRONT.BLOG_POST, '/blog/a/', 'en', {
        en: '/blog/b/',
      })
    ).toBe('/blog/b/');
    expect(
      resolveLocaleSwitchPath(ROUTES_FRONT.BLOG_POST, '/blog/a/', 'de', {
        en: '/blog/b/',
      })
    ).toBe(ROUTES_FRONT.BLOG);
  });
});
