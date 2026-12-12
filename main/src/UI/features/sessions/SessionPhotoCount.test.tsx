import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { SessionContainerLifecycleStateValue as State } from '@kernel/models/db_models.generated.dto';
import type { SessionContainerDTO } from '@kernel/models/session-container/session-container.dto';
import { renderWithProviders } from '../../../test-utils/renderWithProviders';
import { SessionRowOrganism } from './ClientSessionsPage.parts.organism';
import { SharedSessionRowOrganism } from '../shared/SharedPage.parts.organism';
import { ArchiveSectionOrganism } from './SessionDetailPage.archive.organism';
import { SessionConclusionCardOrganism } from './components/SessionConclusionCard.organism';
import type { TSessions } from './sessionTime.formatters';

vi.mock('next/router', () => ({
  useRouter: () => ({ locale: 'pl', push: vi.fn() }),
}));

// A session of 2 gallery photos and 1 own photo of the client: every place that shows a count says 3.
const session = {
  id: 'session-1',
  name: 'Wesele',
  lifecycleState: State.SHARED,
  stylistAccountId: 'stylist-1',
  clientName: 'Ola',
  sharedAt: '2026-12-01T10:00:00Z',
  expiresAt: '2026-12-20T10:00:00Z',
  createdAt: '2026-12-01T09:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  photoCount: 2,
  uploadCount: 1,
} as unknown as SessionContainerDTO;

const countMessages = {
  pages: {
    sessions: {
      photoCount: 'photos {count}',
      conclusion: { body: 'body {count}' },
    },
    shared: { photoCount: 'photos {count}' },
  },
};
const t = ((key: string, values?: { count?: number }) =>
  `${key}:${values?.count ?? ''}`) as unknown as TSessions;

describe('a session photo count includes the client own photos', () => {
  it('client list row', () => {
    renderWithProviders(
      <SessionRowOrganism
        session={session}
        locale='pl'
        t={
          ((key: string, values?: { count?: number }) =>
            key === 'photoCount' ? `photos ${values?.count}` : key) as never
        }
      />
    );
    expect(screen.getByText(/photos 3/)).toBeInTheDocument();
  });

  it('stylist list row', () => {
    renderWithProviders(
      <SharedSessionRowOrganism session={session} locale='pl' />,
      { messages: countMessages }
    );
    expect(screen.getByText('photos 3')).toBeInTheDocument();
  });

  it('stylist archive row', () => {
    renderWithProviders(
      <ArchiveSectionOrganism pastSessions={[session]} t={t} />
    );
    expect(screen.getByText('photoCount:3')).toBeInTheDocument();
  });

  it('conclusion card of a finished session', () => {
    renderWithProviders(
      <SessionConclusionCardOrganism
        session={{
          stylistName: 'Anna',
          photos: [
            { id: 'p1', galleryRecordId: 'g1' },
            { id: 'p2', galleryRecordId: 'g2' },
          ],
          uploadCount: 1,
          endedAsVisit: true,
        }}
        onOpenPhoto={vi.fn()}
        onLikePhoto={vi.fn()}
      />,
      { messages: { pages: { sessions: countMessages.pages.sessions } } }
    );
    expect(screen.getByText('body 3')).toBeInTheDocument();
  });
});
