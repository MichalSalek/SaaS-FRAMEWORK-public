import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type PropsWithChildren } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { queryKeys } from '../../../../../application/http/queryKeys.factory';
import { useSessionOwnUpload } from './useSessionOwnUpload';

const mocks = vi.hoisted(() => ({
  uploadImageToVendor_IO: vi.fn(),
  deleteAssetByToken_IO: vi.fn(),
  addUploadToSession_IO: vi.fn(),
  removeUploadFromSession_IO: vi.fn(),
  pushNewSnackbar: vi.fn(),
  trackFlowStep: vi.fn(),
}));

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('../../../../../domain/gallery/galleryIO.possibilities.api', () => ({
  uploadImageToVendor_IO: mocks.uploadImageToVendor_IO,
  deleteAssetByToken_IO: mocks.deleteAssetByToken_IO,
}));
vi.mock(
  '../../../../../domain/session-container/sessionContainerIO.possibilities.api',
  () => ({
    addUploadToSession_IO: mocks.addUploadToSession_IO,
    removeUploadFromSession_IO: mocks.removeUploadFromSession_IO,
  })
);
vi.mock(
  '../../../../../application/app-snackbar/appSnackbar.possibilities.api',
  () => ({ pushNewSnackbar: mocks.pushNewSnackbar })
);
vi.mock('../../../../../application/analytics/flow-events', () => ({
  trackFlowStep: mocks.trackFlowStep,
}));

const SESSION_ID = 'session-1';
const ASSET_URL = 'https://res.cloudinary.com/demo/image/upload/v1/pin.jpg';
const detail = (uploadIds: string[]) => ({
  session: { id: SESSION_ID, client_uploads: uploadIds.map(id => ({ id })) },
});
const png = () => new File(['x'], 'pin.png', { type: 'image/png' });

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: PropsWithChildren) =>
    createElement(QueryClientProvider, { client }, children);
  const hook = renderHook(() => useSessionOwnUpload(SESSION_ID), { wrapper });
  return { client, ...hook };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.deleteAssetByToken_IO.mockResolvedValue(true);
});

describe('useSessionOwnUpload add', () => {
  it('sends the file to the cloud, saves its url and size, and writes the session into the cache', async () => {
    mocks.uploadImageToVendor_IO.mockResolvedValue({
      secure_url: ASSET_URL,
      delete_token: 'token-1',
      width: 800,
      height: 1200,
    });
    mocks.addUploadToSession_IO.mockResolvedValue(detail(['u1']));
    const { client, result } = setup();
    const file = png();

    act(() => result.current.add(file));
    await waitFor(() => expect(mocks.trackFlowStep).toHaveBeenCalled());

    expect(mocks.uploadImageToVendor_IO).toHaveBeenCalledWith(file);
    expect(mocks.addUploadToSession_IO).toHaveBeenCalledWith({
      session_id: SESSION_ID,
      asset_url: ASSET_URL,
      width: 800,
      height: 1200,
    });
    expect(
      client.getQueryData(queryKeys.sessionContainer.byId(SESSION_ID))
    ).toEqual(detail(['u1']).session);
    expect(mocks.trackFlowStep).toHaveBeenCalledWith(
      'session',
      'upload_added',
      {
        count: 1,
      }
    );
    // A committed asset is owned by the session: never discarded.
    expect(mocks.deleteAssetByToken_IO).not.toHaveBeenCalled();
  });

  it('invalidates the session lists after a save', async () => {
    mocks.uploadImageToVendor_IO.mockResolvedValue({ secure_url: ASSET_URL });
    mocks.addUploadToSession_IO.mockResolvedValue(detail(['u1']));
    const { client, result } = setup();
    client.setQueryData(queryKeys.sessionContainer.my, { pages: [] });

    act(() => result.current.add(png()));
    await waitFor(() =>
      expect(
        client.getQueryState(queryKeys.sessionContainer.my)?.isInvalidated
      ).toBe(true)
    );
    // The vendor answer without a size: only the url goes to the API.
    expect(mocks.addUploadToSession_IO).toHaveBeenCalledWith({
      session_id: SESSION_ID,
      asset_url: ASSET_URL,
    });
  });

  it('discards the freshly sent asset by its delete_token when the backend refuses it', async () => {
    mocks.uploadImageToVendor_IO.mockResolvedValue({
      secure_url: ASSET_URL,
      delete_token: 'token-2',
    });
    mocks.addUploadToSession_IO.mockRejectedValue(new Error('409'));
    const { client, result } = setup();

    act(() => result.current.add(png()));
    await waitFor(() =>
      expect(mocks.deleteAssetByToken_IO).toHaveBeenCalledWith('token-2')
    );
    expect(mocks.deleteAssetByToken_IO).toHaveBeenCalledTimes(1);
    expect(mocks.trackFlowStep).toHaveBeenCalledWith(
      'session',
      'failed',
      expect.objectContaining({ action: 'add_upload' })
    );
    expect(
      client.getQueryData(queryKeys.sessionContainer.byId(SESSION_ID))
    ).toBeUndefined();
  });

  it('survives a preset that returns no delete_token (the cleanup is a no-op)', async () => {
    mocks.uploadImageToVendor_IO.mockResolvedValue({ secure_url: ASSET_URL });
    mocks.addUploadToSession_IO.mockRejectedValue(new Error('500'));
    const { result } = setup();

    act(() => result.current.add(png()));
    await waitFor(() =>
      expect(mocks.trackFlowStep).toHaveBeenCalledWith(
        'session',
        'failed',
        expect.anything()
      )
    );
    expect(mocks.deleteAssetByToken_IO).not.toHaveBeenCalled();
  });

  it('toasts a failed cloud upload and never calls the API', async () => {
    mocks.uploadImageToVendor_IO.mockRejectedValue(new Error('network'));
    const { result } = setup();

    act(() => result.current.add(png()));
    await waitFor(() =>
      expect(mocks.pushNewSnackbar).toHaveBeenCalledWith(
        'ownPhotosUploadError',
        'error'
      )
    );
    expect(mocks.addUploadToSession_IO).not.toHaveBeenCalled();
    expect(mocks.deleteAssetByToken_IO).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a format the gallery gate refuses',
      new File(['x'], 'a.gif', { type: 'image/gif' }),
    ],
    [
      'a file over 10 MB',
      new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.png', {
        type: 'image/png',
      }),
    ],
  ])('refuses %s before anything is sent', (_name, file) => {
    const { result } = setup();
    act(() => result.current.add(file));
    expect(mocks.pushNewSnackbar).toHaveBeenCalledWith(
      'ownPhotosInvalidFile',
      'error'
    );
    expect(mocks.uploadImageToVendor_IO).not.toHaveBeenCalled();
  });
});

describe('useSessionOwnUpload remove', () => {
  it('removes one upload, marks it pending meanwhile and writes the session into the cache', async () => {
    let resolveRemove: (value: unknown) => void = () => {};
    mocks.removeUploadFromSession_IO.mockReturnValue(
      new Promise(resolve => {
        resolveRemove = resolve;
      })
    );
    const { client, result } = setup();

    act(() => result.current.remove('u1'));
    expect(result.current.isRemoving('u1')).toBe(true);
    expect(result.current.isRemoving('u2')).toBe(false);
    await waitFor(() =>
      expect(mocks.removeUploadFromSession_IO).toHaveBeenCalledWith({
        session_id: SESSION_ID,
        upload_id: 'u1',
      })
    );

    resolveRemove(detail([]));
    await waitFor(() => expect(result.current.isRemoving('u1')).toBe(false));
    expect(
      client.getQueryData(queryKeys.sessionContainer.byId(SESSION_ID))
    ).toEqual(detail([]).session);
    expect(mocks.trackFlowStep).toHaveBeenCalledWith(
      'session',
      'upload_removed',
      {
        count: 0,
      }
    );
  });

  it('clears the pending mark and traces the failure when the remove fails', async () => {
    mocks.removeUploadFromSession_IO.mockRejectedValue(new Error('500'));
    const { result } = setup();

    act(() => result.current.remove('u1'));
    await waitFor(() => expect(result.current.isRemoving('u1')).toBe(false));
    expect(mocks.trackFlowStep).toHaveBeenCalledWith(
      'session',
      'failed',
      expect.objectContaining({ action: 'remove_upload' })
    );
  });
});

describe('useSessionOwnUpload refetch of the session', () => {
  const byIdCalls = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.filter(
      ([filters]) =>
        JSON.stringify((filters as { queryKey?: unknown }).queryKey) ===
        JSON.stringify(queryKeys.sessionContainer.byId(SESSION_ID))
    );

  it('refetches the session only when the LAST of overlapping commands settled', async () => {
    const resolvers: Array<(value: unknown) => void> = [];
    mocks.removeUploadFromSession_IO.mockImplementation(
      () =>
        new Promise(resolve => {
          resolvers.push(resolve);
        })
    );
    const { client, result } = setup();
    const invalidate = vi.spyOn(client, 'invalidateQueries');

    act(() => result.current.remove('u1'));
    act(() => result.current.remove('u2'));
    await waitFor(() => expect(resolvers).toHaveLength(2));

    resolvers[0]?.(detail(['u2']));
    await waitFor(() => expect(result.current.isRemoving('u1')).toBe(false));
    expect(byIdCalls(invalidate)).toHaveLength(0);

    resolvers[1]?.(detail([]));
    await waitFor(() => expect(result.current.isRemoving('u2')).toBe(false));
    expect(byIdCalls(invalidate)).toHaveLength(1);
  });

  it('refetches the session after a failed command too, the server has the final word', async () => {
    mocks.removeUploadFromSession_IO.mockRejectedValue(new Error('500'));
    const { client, result } = setup();
    const invalidate = vi.spyOn(client, 'invalidateQueries');

    act(() => result.current.remove('u1'));
    await waitFor(() => expect(result.current.isRemoving('u1')).toBe(false));
    expect(byIdCalls(invalidate)).toHaveLength(1);
  });
});
