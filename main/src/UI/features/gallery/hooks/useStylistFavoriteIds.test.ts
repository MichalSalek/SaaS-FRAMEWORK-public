import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryWrapper } from '../../../../test-utils/renderWithProviders';
import { bindDocumentCredentials } from '../../../../application/auth/document-credentials';
import { useStylistFavoriteIds } from './useStylistFavoriteIds';

const state = vi.hoisted(() => ({ read: vi.fn(), toggle: vi.fn() }));
vi.mock('../../../../domain/favorites/favoriteIO.possibilities.api', () => ({
  getStylistFavoriteIds_IO: state.read,
}));
vi.mock('../../shared/favorites/hooks/useToggleFavorite', () => ({
  useToggleFavorite: () => ({ mutateAsync: state.toggle }),
}));
const base = {
  viewer: 'viewer',
  stylist: 'stylist',
  completePortfolio: false,
  ready: true,
  records: [{ gallery_record_id: 'b' }, { gallery_record_id: 'a' }],
};

beforeEach(() => {
  localStorage.clear();
  bindDocumentCredentials();
  state.read.mockReset();
  state.toggle.mockReset();
});
describe('stylist gallery favorite membership', () => {
  it('sends only the public record IDs and scopes the cached answers to the viewer', async () => {
    state.read
      .mockResolvedValueOnce({ gallery_record_ids: ['b'], next_cursor: null })
      .mockResolvedValueOnce({ gallery_record_ids: [], next_cursor: null });
    const { result, rerender } = renderHook(
      ({ viewer }: { viewer: string }) =>
        useStylistFavoriteIds({ ...base, viewer }),
      { initialProps: { viewer: 'v1' }, wrapper: createQueryWrapper() }
    );
    await waitFor(() => expect(result.current.favoritesComplete).toBe(true));
    expect(state.read.mock.calls[0]?.[0]).toEqual({
      stylist_account_id: 'stylist',
      record_ids: ['a', 'b'],
    });
    expect([...result.current.favoritedIds]).toEqual(['b']);
    rerender({ viewer: 'v2' });
    await waitFor(() => expect(result.current.favoritesComplete).toBe(true));
    expect(result.current.favoritedIds.size).toBe(0);
  });
  it('keeps unknown hearts inactive after a failed continuation, then returns the full set on retry', async () => {
    state.read
      .mockResolvedValueOnce({ gallery_record_ids: ['a'], next_cursor: 'a' })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ gallery_record_ids: ['b'], next_cursor: null });
    const { result } = renderHook(
      () => useStylistFavoriteIds({ ...base, completePortfolio: true }),
      { wrapper: createQueryWrapper() }
    );
    await waitFor(() => expect(result.current.favoritesFailed).toBe(true));
    expect(result.current.isFavoriteResolved('a')).toBe(true);
    expect(result.current.isFavoriteResolved('b')).toBe(false);
    act(() => result.current.retryFavorites());
    await waitFor(() => expect(result.current.favoritesComplete).toBe(true));
    expect([...result.current.favoritedIds]).toEqual(['a', 'b']);
    expect(state.read.mock.calls.slice(1).map(([req]) => req.cursor)).toEqual([
      'a',
      'a',
    ]);
  });
  it.each([true, false])(
    'queued taps after unmount respect session continuity (%s)',
    async sameIdentity => {
      localStorage.setItem('authorization', 'viewer-A-session');
      bindDocumentCredentials();
      state.read.mockResolvedValue({
        gallery_record_ids: [],
        next_cursor: null,
      });
      let finish!: () => void;
      state.toggle
        .mockImplementationOnce(
          () =>
            new Promise<void>(resolve => {
              finish = resolve;
            })
        )
        .mockResolvedValueOnce(undefined);
      const { result, unmount } = renderHook(
        () => useStylistFavoriteIds(base),
        { wrapper: createQueryWrapper() }
      );
      await waitFor(() => expect(result.current.favoritesComplete).toBe(true));
      act(() => {
        result.current.handleToggleFavorite('a');
        result.current.handleToggleFavorite('a');
      });
      await waitFor(() => expect(state.toggle).toHaveBeenCalledTimes(1));
      unmount();
      if (!sameIdentity) {
        localStorage.setItem('authorization', 'viewer-B-session');
      }
      await act(async () => finish());
      expect(state.toggle.mock.calls.map(([arg]) => arg.isFavorited)).toEqual(
        sameIdentity ? [false, true] : [false]
      );
      localStorage.removeItem('authorization');
    }
  );
  it('allows another photo during a pending write and preserves its state when the first photo fails', async () => {
    state.read.mockResolvedValue({ gallery_record_ids: [], next_cursor: null });
    let release!: () => void, reject!: () => void;
    state.toggle.mockImplementation(
      ({ gallery_record_id }: { gallery_record_id: string }) =>
        new Promise<void>((resolve, fail) => {
          if (gallery_record_id === 'a') {
            reject = () => fail(new Error('offline'));
          } else {
            release = resolve;
          }
        })
    );
    const { result } = renderHook(() => useStylistFavoriteIds(base), {
      wrapper: createQueryWrapper(),
    });
    await waitFor(() => expect(result.current.favoritesComplete).toBe(true));
    act(() => {
      result.current.handleToggleFavorite('a');
      result.current.handleToggleFavorite('b');
    });
    await waitFor(() => expect(state.toggle).toHaveBeenCalledTimes(2));
    await act(async () => reject());
    expect([...result.current.favoritedIds]).toEqual(['b']);
    await act(async () => release());
  });
});
