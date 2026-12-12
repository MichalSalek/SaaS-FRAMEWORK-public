// UI/features/sessions/ClientSessionOwnPhotos.organism.tsx
// „Twoje zdjęcia” of the client's session detail: `SessionOwnPhotosOrganism` wired to the session
// (the editable rule and the two commands), so the detail composition only places it.

import { SESSION_CONTAINER_CONFIG } from '@kernel/domain/session-container/session-container.config';
import { isTerminalSession } from '@kernel/domain/session-container/session-container.types';
import type { SessionContainerDetailDTO } from '@kernel/models/session-container/session-container.dto';
import { useSessionOwnUpload } from '../shared/sessions/hooks/useSessionOwnUpload';
import { SessionOwnPhotosOrganism } from './SessionOwnPhotos.organism';

export function ClientSessionOwnPhotosOrganism({
  session,
  hasStylist,
}: {
  session: SessionContainerDetailDTO;
  hasStylist: boolean;
}) {
  // The same session cache entry as the detail query and the gallery photo picker.
  const ownUpload = useSessionOwnUpload(session.id);
  const uploads = session.client_uploads;

  // DECISION: her own photos follow the rule of the gallery photos: editable while the session
  // is not finished (the backend refuses add and remove in CLOSED / EXPIRED / past TTL, as for
  // add-photo). Without a stylist there is nobody to show them to, so the block waits until she
  // has one, unless photos are already there (she can still take them out). Once finished the
  // block is read-only and absent when empty.
  const editable =
    !isTerminalSession(session.lifecycleState) &&
    (hasStylist || uploads.length > 0);

  return (
    <SessionOwnPhotosOrganism
      uploads={uploads}
      max={SESSION_CONTAINER_CONFIG.SESSION_CONTAINER_MAX_CLIENT_UPLOADS}
      editable={editable}
      isUploading={ownUpload.isUploading}
      onAdd={ownUpload.add}
      onRemove={ownUpload.remove}
      isRemoving={ownUpload.isRemoving}
    />
  );
}
