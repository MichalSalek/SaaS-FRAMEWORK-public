import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchStylistOgSource, ogCacheControl } from './ogCard.source';

const account = {
  display_name: 'Anna',
  address_city: 'Kraków',
  avatar_url: null,
  brand_accent_color: '#aa3366',
};

const answer = (status: number, body: unknown = {}): void => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status }))
  );
};

describe('OG card source: a backend that did not answer is not a missing profile', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns the profile when the backend has it', async () => {
    answer(200, { data: { account } });
    await expect(
      fetchStylistOgSource('https://api.test', 'anna')
    ).resolves.toEqual({ kind: 'found', data: account });
  });

  it('treats 404 and an empty payload as a missing profile', async () => {
    answer(404);
    await expect(
      fetchStylistOgSource('https://api.test', 'nobody')
    ).resolves.toEqual({ kind: 'missing' });
    answer(200, {});
    await expect(
      fetchStylistOgSource('https://api.test', 'nobody')
    ).resolves.toEqual({ kind: 'missing' });
  });

  it.each([429, 500, 502, 503])(
    'treats HTTP %i as an unavailable backend',
    async status => {
      answer(status);
      await expect(
        fetchStylistOgSource('https://api.test', 'anna')
      ).resolves.toEqual({ kind: 'unavailable' });
    }
  );

  it('treats a timeout or network failure as an unavailable backend', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new DOMException('timed out', 'TimeoutError');
      })
    );
    await expect(
      fetchStylistOgSource('https://api.test', 'anna')
    ).resolves.toEqual({ kind: 'unavailable' });
    await expect(fetchStylistOgSource('', 'anna')).resolves.toEqual({
      kind: 'unavailable',
    });
  });

  it('never lets the CDN keep a card built while the backend was unavailable', () => {
    expect(ogCacheControl('unavailable')).toBe('no-store');
    expect(ogCacheControl('found')).toContain('s-maxage=600');
    expect(ogCacheControl('missing')).toContain('s-maxage=600');
  });
});
