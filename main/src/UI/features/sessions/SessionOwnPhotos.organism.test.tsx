import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import type { SessionContainerClientUploadDTO } from '@kernel/models/session-container/session-container.dto';
import { renderWithProviders } from '../../../test-utils/renderWithProviders';
import { SessionOwnPhotosOrganism } from './SessionOwnPhotos.organism';
import { SessionClientUploadsOrganism } from './SessionClientUploads.organism';

const upload = (n: number): SessionContainerClientUploadDTO => ({
  id: `upload-${n}`,
  asset_url: `https://res.cloudinary.com/demo/image/upload/v1/own-${n}.jpg`,
  width: 800,
  height: 1200,
  position: n,
  created_at: '2026-12-07T10:00:00Z',
});

const handlers = {
  onAdd: vi.fn(),
  onRemove: vi.fn(),
  isRemoving: () => false,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('SessionOwnPhotosOrganism (client, open session)', () => {
  it('shows the label, the count, the hint and one tile per upload', () => {
    renderWithProviders(
      <SessionOwnPhotosOrganism
        uploads={[upload(1), upload(2)]}
        max={3}
        editable
        isUploading={false}
        {...handlers}
      />
    );
    expect(screen.getByText('ownPhotosLabel')).toBeInTheDocument();
    expect(screen.getByText('ownPhotosCount')).toBeInTheDocument();
    expect(screen.getByText('ownPhotosHint')).toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: 'ownPhotosAltClient' })
    ).toHaveLength(2);
    expect(
      screen.getAllByRole('button', { name: 'ownPhotosRemove' })
    ).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'ownPhotosAdd' })).toBeEnabled();
    expect(screen.queryByText('ownPhotosLimitReached')).not.toBeInTheDocument();
  });

  it('with no uploads still offers the add button and no tiles', () => {
    renderWithProviders(
      <SessionOwnPhotosOrganism
        uploads={[]}
        max={3}
        editable
        isUploading={false}
        {...handlers}
      />
    );
    expect(
      screen.getByRole('button', { name: 'ownPhotosAdd' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'ownPhotosAltClient' })
    ).not.toBeInTheDocument();
  });

  it('disables the button and explains why at the limit', () => {
    renderWithProviders(
      <SessionOwnPhotosOrganism
        uploads={[upload(1), upload(2), upload(3)]}
        max={3}
        editable
        isUploading={false}
        {...handlers}
      />
    );
    expect(screen.getByRole('button', { name: 'ownPhotosAdd' })).toBeDisabled();
    expect(screen.getByText('ownPhotosLimitReached')).toBeInTheDocument();
  });

  it('hands the chosen file to onAdd and never at the limit', () => {
    const { rerender } = renderWithProviders(
      <SessionOwnPhotosOrganism
        uploads={[]}
        max={3}
        editable
        isUploading={false}
        {...handlers}
      />
    );
    const file = new File(['x'], 'pin.png', { type: 'image/png' });
    fireEvent.change(screen.getByTestId('own-photo-input'), {
      target: { files: [file] },
    });
    expect(handlers.onAdd).toHaveBeenCalledWith(file);

    handlers.onAdd.mockClear();
    rerender(
      <SessionOwnPhotosOrganism
        uploads={[upload(1), upload(2), upload(3)]}
        max={3}
        editable
        isUploading={false}
        {...handlers}
      />
    );
    fireEvent.change(screen.getByTestId('own-photo-input'), {
      target: { files: [file] },
    });
    expect(handlers.onAdd).not.toHaveBeenCalled();
  });

  it('shows the uploading state on the button', () => {
    renderWithProviders(
      <SessionOwnPhotosOrganism
        uploads={[]}
        max={3}
        editable
        isUploading
        {...handlers}
      />
    );
    const button = screen.getByRole('button', { name: 'ownPhotosUploading' });
    expect(button).toHaveAttribute('aria-busy', 'true');
  });

  it('calls onRemove with the id of the tile whose control was pressed', () => {
    renderWithProviders(
      <SessionOwnPhotosOrganism
        uploads={[upload(1), upload(2)]}
        max={3}
        editable
        isUploading={false}
        {...handlers}
      />
    );
    const [, second] = screen.getAllByRole('button', {
      name: 'ownPhotosRemove',
    });
    fireEvent.click(second as HTMLElement);
    expect(handlers.onRemove).toHaveBeenCalledWith('upload-2');
  });

  it('opens a tapped photo larger in a dialog', async () => {
    renderWithProviders(
      <SessionOwnPhotosOrganism
        uploads={[upload(1)]}
        max={3}
        editable
        isUploading={false}
        {...handlers}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'ownPhotosAltClient' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'ownPhotosAltClient' })
    ).toHaveAttribute('src', expect.stringContaining('w_1200'));
  });
});

describe('SessionOwnPhotosOrganism (read-only)', () => {
  it('shows the photos without the add button, the hint and the remove controls', () => {
    renderWithProviders(
      <SessionOwnPhotosOrganism
        uploads={[upload(1)]}
        max={3}
        editable={false}
        isUploading={false}
        {...handlers}
      />
    );
    expect(screen.getByText('ownPhotosLabel')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'ownPhotosAltClient' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'ownPhotosAdd' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'ownPhotosRemove' })
    ).not.toBeInTheDocument();
    expect(screen.queryByText('ownPhotosHint')).not.toBeInTheDocument();
    expect(screen.queryByTestId('own-photo-input')).not.toBeInTheDocument();
  });

  it('renders nothing when there are no uploads', () => {
    const { container } = renderWithProviders(
      <SessionOwnPhotosOrganism
        uploads={[]}
        max={3}
        editable={false}
        isUploading={false}
        {...handlers}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe('SessionClientUploadsOrganism (stylist)', () => {
  it('lists the client photos under its own label, with no controls but the viewer', () => {
    renderWithProviders(
      <SessionClientUploadsOrganism uploads={[upload(1), upload(2)]} />
    );
    expect(screen.getByText('ownPhotosStylistLabel')).toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: 'ownPhotosAltStylist' })
    ).toHaveLength(2);
    expect(
      screen.queryByRole('button', { name: 'ownPhotosRemove' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'ownPhotosAdd' })
    ).not.toBeInTheDocument();
  });

  it('renders nothing without uploads', () => {
    const { container } = renderWithProviders(
      <SessionClientUploadsOrganism uploads={[]} />
    );
    expect(container).toBeEmptyDOMElement();
  });
});
