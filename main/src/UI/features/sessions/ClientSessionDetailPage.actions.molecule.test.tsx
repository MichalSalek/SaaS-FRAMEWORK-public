import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import type { SessionContainerDetailDTO } from '@kernel/models/session-container/session-container.dto';
import { renderWithProviders } from '../../../test-utils/renderWithProviders';
import { DetailShareSectionMolecule } from './ClientSessionDetailPage.actions.molecule';
import type { TSessions } from './sessionTime.formatters';

vi.mock('next/router', () => ({ useRouter: () => ({ locale: 'pl' }) }));
vi.mock('../shared/push/PushSoftAsk.organism', () => ({
  PushSoftAskOrganism: () => null,
}));
vi.mock('./components/SessionNextSteps.molecule', () => ({
  SessionNextStepsMolecule: () => null,
}));

const t = ((key: string) => key) as TSessions;
const tShare = ((key: string) => key) as never;

const renderSection = ({
  isShared,
  appointmentHref = '/app/appointments?new=1&pair=p1&session=s1',
}: {
  isShared: boolean;
  appointmentHref?: string | null;
}) =>
  renderWithProviders(
    <DetailShareSectionMolecule
      isShared={isShared}
      session={
        {
          id: 's1',
          stylistAccountId: 'sa1',
          sharedAt: null,
        } as SessionContainerDetailDTO
      }
      stylistPairId='p1'
      stylistPhone={null}
      appointmentHref={appointmentHref}
      shareIsPending={false}
      onShare={vi.fn()}
      onAddFromGallery={vi.fn()}
      t={t}
      tShare={tShare}
    />
  );

describe('session-bound "Poproś o termin"', () => {
  it('is offered once the session is shared with the stylist', () => {
    renderSection({ isShared: true });
    expect(screen.getByRole('link', { name: 'requestTime' })).toHaveAttribute(
      'href',
      '/app/appointments?new=1&pair=p1&session=s1'
    );
  });

  it('is not offered for a draft the stylist cannot read', () => {
    renderSection({ isShared: false });
    expect(screen.queryByRole('link', { name: 'requestTime' })).toBeNull();
  });

  it('stays hidden while booking is off, shared or not', () => {
    renderSection({ isShared: true, appointmentHref: null });
    expect(screen.queryByRole('link', { name: 'requestTime' })).toBeNull();
  });
});
