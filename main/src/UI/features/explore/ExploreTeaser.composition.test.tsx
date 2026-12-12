import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test-utils/renderWithProviders';
import { trackFlowStep } from '../../../application/analytics/flow-events';
import { ExploreTeaserComposition } from './ExploreTeaser.composition';

const role = vi.hoisted(() => ({
  value: { role: 'client', isRoleResolved: true } as {
    role: 'client' | 'stylist' | 'admin';
    isRoleResolved: boolean;
  },
}));
vi.mock('../../layouts/useAppRole', () => ({ useAppRole: () => role.value }));
vi.mock('../../layouts/AppLayout.composition', () => ({
  AppLayoutComposition: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock('../../../application/analytics/flow-events', () => ({
  trackFlowStep: vi.fn(),
}));

describe('ExploreTeaserComposition analytics', () => {
  it('counts one opening per audience, and nothing while the role is unknown', () => {
    vi.mocked(trackFlowStep).mockClear();
    role.value = { role: 'client', isRoleResolved: false };
    const view = renderWithProviders(<ExploreTeaserComposition />);
    expect(trackFlowStep).not.toHaveBeenCalled();
    role.value = { role: 'stylist', isRoleResolved: true };
    view.rerender(<ExploreTeaserComposition />);
    view.rerender(<ExploreTeaserComposition />);
    expect(trackFlowStep).toHaveBeenCalledExactlyOnceWith(
      'explore',
      'teaser_opened',
      { audience: 'stylist', measurement_version: 1 }
    );
  });

  it('reports a client as the client audience', () => {
    vi.mocked(trackFlowStep).mockClear();
    role.value = { role: 'client', isRoleResolved: true };
    renderWithProviders(<ExploreTeaserComposition />);
    expect(trackFlowStep).toHaveBeenCalledExactlyOnceWith(
      'explore',
      'teaser_opened',
      { audience: 'client', measurement_version: 1 }
    );
  });
});
