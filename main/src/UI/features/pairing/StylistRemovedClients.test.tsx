import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StylistRemovedClientsOrganism } from './StylistRemovedClients.organism';

const state = vi.hoisted(() => ({
  clients: undefined as
    | undefined
    | {
        pair_id: string;
        client_user_id: string;
        name: string;
        avatar_url: string | null;
        revoked_at: string | null;
      }[],
  mutate: vi.fn(),
  isPending: false,
  snackbar: vi.fn(),
}));

vi.mock('next-intl', () => ({
  useTranslations:
    () => (key: string, values?: Record<string, string | number>) =>
      values?.name !== undefined ? `${key}:${values.name}` : key,
}));
vi.mock('../shared/pairing/hooks/useRemovedClients', () => ({
  useRemovedClients: () => ({
    data: state.clients === undefined ? undefined : { clients: state.clients },
  }),
  useRestoreRemovedClient: () => ({
    mutate: state.mutate,
    isPending: state.isPending,
  }),
}));
vi.mock('../../shared/hooks/useCurrentUserAccount', () => ({
  useCurrentUserAccount: () => ({ data: undefined }),
}));
vi.mock('../shared/upsell/QuotaUpgradeDialog.organism', () => ({
  QuotaUpgradeDialogOrganism: ({ open }: { open: boolean }) =>
    open ? <div role='dialog'>quotaUpgrade</div> : null,
}));
vi.mock(
  '../../../application/app-snackbar/appSnackbar.possibilities.api',
  () => ({ pushNewSnackbar: state.snackbar })
);

const t = ((key: string, values?: Record<string, string | number>) =>
  values?.name !== undefined
    ? `${key}:${values.name}`
    : key) as unknown as Parameters<
  typeof StylistRemovedClientsOrganism
>[0]['t'];

beforeEach(() => {
  state.clients = undefined;
  state.isPending = false;
  state.mutate.mockReset();
  state.snackbar.mockReset();
});

const ania = {
  pair_id: 'pair-1',
  client_user_id: 'client-1',
  name: 'Ania',
  avatar_url: null,
  revoked_at: '2026-12-01T10:00:00.000Z',
};

describe('StylistRemovedClientsOrganism', () => {
  it('renders nothing while loading', () => {
    const { container } = render(<StylistRemovedClientsOrganism t={t} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing when the list is empty', () => {
    state.clients = [];
    const { container } = render(<StylistRemovedClientsOrganism t={t} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('is folded by default and lists the clients when opened', async () => {
    state.clients = [ania, { ...ania, pair_id: 'pair-2', name: 'Kasia' }];
    render(<StylistRemovedClientsOrganism t={t} />);

    const trigger = screen.getByRole('button', { name: /removedClientsTitle/ });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('removedClientsHint')).toBeVisible();
    expect(screen.getByText('Ania')).toBeVisible();
    expect(screen.getByText('Kasia')).toBeVisible();
    expect(
      screen.getAllByRole('button', { name: 'restoreClientButton' })
    ).toHaveLength(2);
  });

  it('restores only after the confirmation', async () => {
    state.clients = [ania];
    render(<StylistRemovedClientsOrganism t={t} />);
    fireEvent.click(
      screen.getByRole('button', { name: /removedClientsTitle/ })
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'restoreClientButton' })
    );
    expect(state.mutate).not.toHaveBeenCalled();

    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText('restoreClientDialogBody:Ania')
    ).toBeVisible();
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'restoreClientButton' })
    );

    expect(state.mutate).toHaveBeenCalledTimes(1);
    expect(state.mutate.mock.calls[0]?.[0]).toEqual({ pair_id: 'pair-1' });
  });

  it('cancelling the confirmation does not call the mutation', async () => {
    state.clients = [ania];
    render(<StylistRemovedClientsOrganism t={t} />);
    fireEvent.click(
      screen.getByRole('button', { name: /removedClientsTitle/ })
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'restoreClientButton' })
    );

    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByText('cancel'));

    expect(state.mutate).not.toHaveBeenCalled();
  });

  it('toasts the success with the client name', async () => {
    state.clients = [ania];
    state.mutate.mockImplementation(
      (_input: unknown, options: { onSuccess: () => void }) =>
        options.onSuccess()
    );
    render(<StylistRemovedClientsOrganism t={t} />);
    fireEvent.click(
      screen.getByRole('button', { name: /removedClientsTitle/ })
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'restoreClientButton' })
    );
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'restoreClientButton' })
    );

    expect(state.snackbar).toHaveBeenCalledWith(
      'restoreClientSuccess:Ania',
      'success'
    );
  });
});
