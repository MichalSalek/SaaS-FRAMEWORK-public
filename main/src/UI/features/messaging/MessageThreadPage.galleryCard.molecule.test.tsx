import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../../../locales/pl/common.json';
import type { MessagingMessageDTO } from '@kernel/models/messaging/messaging.dto';
import { GalleryUpdateCardMolecule } from './MessageThreadPage.galleryCard.molecule';

vi.mock('../../../application/analytics/flow-events', () => ({
  trackFlowStep: vi.fn(),
}));

const message: MessagingMessageDTO = {
  id: 'm1',
  sender_type: 'STYLIST',
  content: 'Nowe zdjęcia w galerii',
  created_at: '2026-12-09T10:00:00Z',
  kind: 'GALLERY_UPDATE',
  gallery_update_id: 'gu1',
  gallery_preview: {
    photos: [
      { id: 'p2', thumbnail_url: 'https://res.cloudinary.com/x/p2.jpg' },
      { id: 'p1', thumbnail_url: 'https://res.cloudinary.com/x/p1.jpg' },
    ],
    total_count: 6,
  },
};

const renderCard = (
  viewerSide: 'STYLIST' | 'CLIENT',
  m: MessagingMessageDTO = message
) =>
  render(
    <NextIntlClientProvider locale='pl' messages={messages}>
      <GalleryUpdateCardMolecule message={m} viewerSide={viewerSide} />
    </NextIntlClientProvider>
  );

describe('GalleryUpdateCardMolecule', () => {
  it('leads a client from the card straight to each single photo', () => {
    renderCard('CLIENT');
    const title = screen.getByRole('link', { name: /Nowe prace w\s+galerii/ });
    expect(title.textContent).toContain('6 zdjęć');
    expect(title.getAttribute('href')).toContain('/app/photo/p2');
    const photos = screen.getAllByRole('link', { name: 'Otwórz zdjęcie' });
    expect(photos.map(link => link.getAttribute('href'))).toEqual([
      expect.stringContaining('/app/photo/p2'),
      expect.stringContaining('/app/photo/p1'),
    ]);
    expect(screen.getByText('+4')).toBeTruthy();
    expect(
      screen.queryByText(/dostały wszystkie połączone klientki/)
    ).toBeNull();
  });
  it('tells the stylist that her clients were notified', () => {
    renderCard('STYLIST');
    expect(screen.getByText(/Dodałaś nowe prace do galerii/)).toBeTruthy();
    expect(
      screen.getByText(/dostały wszystkie połączone klientki/)
    ).toBeTruthy();
  });
  it('keeps only the text when no photo can be shown any more', () => {
    renderCard('CLIENT', { ...message, gallery_preview: null });
    expect(screen.getByText(/Nowe prace w\s+galerii/)).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
