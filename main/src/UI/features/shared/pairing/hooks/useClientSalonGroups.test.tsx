import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SystemRoleId } from '@kernel/models/db_models.manual.dto';
import { useClientSalonGroups } from './useClientSalonGroups';

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  token: vi.fn(),
  account: vi.fn(),
  role: vi.fn(),
}));
vi.mock('../../../../../domain/pairing/pairingIO.possibilities.api', () => ({
  pairingGetMyPairs: mocks.read,
}));
vi.mock('../../../../shared/hooks/useCurrentUserAccount', () => ({
  useCurrentUserAccount: mocks.account,
}));
vi.mock('../../../../shared/hooks/useSessionRole', () => ({
  useSessionRoleId: mocks.role,
}));
vi.mock('../../../../shared/hooks/currentUser.query', () => ({
  hasSessionToken: mocks.token,
}));

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useClientSalonGroups(), { wrapper });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.token.mockReturnValue(true);
  mocks.role.mockReturnValue(SystemRoleId.STYLIST_ROLE);
  mocks.account.mockReturnValue({
    data: {
      id: 'person',
      role_id: SystemRoleId.STYLIST_ROLE,
      stylist_account: { account_id: 'stylist' },
    },
  });
  mocks.read.mockResolvedValue({
    salons: [{ name: 'The Salon' }],
    nextCursor: 'cursor',
  });
});
describe('salon contacts', () => {
  it('shows the client view to a dual-role client and hides cached contacts on return to stylist mode', async () => {
    const view = mount();
    expect(mocks.read).not.toHaveBeenCalled();
    mocks.role.mockReturnValue(SystemRoleId.CLIENT_ROLE);
    view.rerender();
    await waitFor(() =>
      expect(view.result.current.salons).toEqual([{ name: 'The Salon' }])
    );
    expect(mocks.read).toHaveBeenCalledTimes(1);
    expect(mocks.read).toHaveBeenCalledWith(
      { take: 1 },
      { signal: expect.any(AbortSignal) }
    );
    mocks.role.mockReturnValue(SystemRoleId.STYLIST_ROLE);
    view.rerender();
    expect(view.result.current.salons).toBeUndefined();
    expect(mocks.read).toHaveBeenCalledTimes(1);
  });
  it('uses the server fallback for a stylist role with no stylist account and exposes retry after loading fails', async () => {
    mocks.account.mockReturnValue({
      data: {
        id: 'person',
        role_id: SystemRoleId.STYLIST_ROLE,
        stylist_account: null,
      },
    });
    mocks.read.mockRejectedValueOnce(new Error('offline'));
    const view = mount();
    await waitFor(() => expect(view.result.current.isError).toBe(true));
    await act(() => view.result.current.refetch());
    await waitFor(() =>
      expect(view.result.current.salons).toEqual([{ name: 'The Salon' }])
    );
    expect(mocks.read).toHaveBeenCalledTimes(2);
  });
});
