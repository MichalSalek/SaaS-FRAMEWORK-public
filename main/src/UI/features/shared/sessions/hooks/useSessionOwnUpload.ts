// UI/features/shared/sessions/hooks/useSessionOwnUpload.ts
// The client's OWN photos in an inspiration session („Twoje zdjęcia”): a screenshot from
// Pinterest or Instagram that is not in any stylist's gallery. Two commands, add and remove.
//
// DECISION: the same two-step save as the gallery and the visit result photo
// (`useUploadGalleryRecord`, `useUploadResultPhoto`): 1) the browser sends the file straight to
// the cloud (`uploadImageToVendor_IO`), 2) our API gets only the resulting URL. When step 2 fails
// the asset is discarded best-effort with its `delete_token` (a preset without the token makes
// that a no-op, see the DECISION in useUploadGalleryRecord). The same accepted lost-ack risk
// applies: a response lost AFTER the backend committed makes the discard remove a saved file.
// The session's own query (`sessionContainer.byId`) stays the single source of „what is in”: both
// commands return the session and it is written into that cache entry, as in
// `useSessionPhotoPicker`. Errors of step 2 are shown by the HTTP interceptor (layer 1); step 1 is
// a raw vendor fetch the interceptor never sees, so only that one is toasted here.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { pushNewSnackbar } from '../../../../../application/app-snackbar/appSnackbar.possibilities.api';
import { queryKeys } from '../../../../../application/http/queryKeys.factory';
import { trackFlowStep } from '../../../../../application/analytics/flow-events';
import {
  deleteAssetByToken_IO,
  uploadImageToVendor_IO,
} from '../../../../../domain/gallery/galleryIO.possibilities.api';
import {
  addUploadToSession_IO,
  removeUploadFromSession_IO,
} from '../../../../../domain/session-container/sessionContainerIO.possibilities.api';
import { isAcceptedImageMimeType } from '../../../../shared/image/imageUpload.config';
import { trackSessionFailed } from './sessionFlowTrace';

// Same input ceiling as the work-upload wizard (useUploadFileSelection): a screenshot or a phone
// photo, sent as it is, with no crop step.
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;

/** The vendor answer also carries the pixel size; the shared type does not list it. */

export interface SessionOwnUpload {
  /** A file is on its way (sent to the cloud or being saved in the session). */
  isUploading: boolean;
  /** Takes the file chosen by the client; a file the gate refuses is reported and dropped. */
  add: (file: File) => void;
  remove: (uploadId: string) => void;
  /** This upload is being taken out of the session. */
  isRemoving: (uploadId: string) => boolean;
}

export function useSessionOwnUpload(sessionId: string): SessionOwnUpload {
  const queryClient = useQueryClient();
  const t = useTranslations('pages.sessions');
  const [removingIds, setRemovingIds] = useState<ReadonlySet<string>>(
    new Set()
  );

  // Draft cancel, as in useUploadResultPhoto: the token of the freshly sent asset is kept until
  // step 2 commits; an unmount before that discards the asset.
  const draftDeleteTokenRef = useRef<string | null>(null);
  const committedRef = useRef(false);
  const savingRef = useRef(false);
  const abandonedDuringSaveRef = useRef(false);

  const discardDraftIfUncommitted = () => {
    const token = draftDeleteTokenRef.current;
    if (!token || committedRef.current || savingRef.current) {
      return;
    }
    draftDeleteTokenRef.current = null;
    void deleteAssetByToken_IO(token);
  };

  // Responses can arrive out of order (a slow add lands after a later remove and writes the session
  // it saw, with the removed photo back), so when the LAST command settles the session is refetched
  // and the server has the final word. Both commands share one key, so `isMutating` counts the
  // ones still in flight (the settling one included: its own onSettled runs before it leaves the
  // pending state).
  const mutationKey = ['session-own-upload', sessionId] as const;
  const refetchAfterLastSettled = () => {
    if (queryClient.isMutating({ mutationKey }) <= 1) {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.sessionContainer.byId(sessionId),
      });
    }
  };

  const writeSession = (
    response: Awaited<ReturnType<typeof addUploadToSession_IO>>
  ) => {
    queryClient.setQueryData(
      queryKeys.sessionContainer.byId(sessionId),
      response.session
    );
    // The lists carry session summaries; the detail written above is exact.
    void queryClient.invalidateQueries({
      queryKey: queryKeys.sessionContainer.my,
    });
  };

  const addMutation = useMutation({
    mutationKey,
    mutationFn: async (file: File) => {
      committedRef.current = false;
      savingRef.current = false;
      abandonedDuringSaveRef.current = false;
      draftDeleteTokenRef.current = null;

      let uploaded: Awaited<ReturnType<typeof uploadImageToVendor_IO>>;
      try {
        uploaded = await uploadImageToVendor_IO(file);
      } catch (error) {
        pushNewSnackbar(t('ownPhotosUploadError'), 'error');
        throw error;
      }
      draftDeleteTokenRef.current = uploaded.delete_token ?? null;
      savingRef.current = true;

      const { width, height } = uploaded;
      try {
        const response = await addUploadToSession_IO({
          session_id: sessionId,
          asset_url: uploaded.secure_url,
          ...(width !== undefined && { width }),
          ...(height !== undefined && { height }),
        });
        committedRef.current = true;
        draftDeleteTokenRef.current = null;
        return response;
      } catch (error) {
        // The session did not take the file: do not leave it in the cloud.
        savingRef.current = false;
        discardDraftIfUncommitted();
        throw error;
      } finally {
        savingRef.current = false;
        if (abandonedDuringSaveRef.current && !committedRef.current) {
          discardDraftIfUncommitted();
        }
      }
    },
    meta: { suppressGlobalError: true },
    onSuccess: response => {
      trackFlowStep('session', 'upload_added', {
        count: response.session.client_uploads.length,
      });
      writeSession(response);
    },
    onError: error => trackSessionFailed('add_upload', error),
    onSettled: refetchAfterLastSettled,
  });

  const removeMutation = useMutation({
    mutationKey,
    mutationFn: (uploadId: string) =>
      removeUploadFromSession_IO({
        session_id: sessionId,
        upload_id: uploadId,
      }),
    meta: { suppressGlobalError: true },
    onSuccess: response => {
      trackFlowStep('session', 'upload_removed', {
        count: response.session.client_uploads.length,
      });
      writeSession(response);
    },
    onError: error => trackSessionFailed('remove_upload', error),
    onSettled: (_data, _error, uploadId) => {
      refetchAfterLastSettled();
      setRemovingIds(prev => {
        const next = new Set(prev);
        next.delete(uploadId);
        return next;
      });
    },
  });

  useEffect(() => {
    return () => {
      abandonedDuringSaveRef.current = true;
      discardDraftIfUncommitted();
    };
  }, []);

  const { mutate: mutateAdd, isPending: isAdding } = addMutation;
  const add = useCallback(
    (file: File) => {
      if (isAdding) {
        return;
      }
      if (
        !isAcceptedImageMimeType(file.type) ||
        file.size > MAX_FILE_SIZE_BYTES
      ) {
        pushNewSnackbar(t('ownPhotosInvalidFile'), 'error');
        return;
      }
      mutateAdd(file);
    },
    [isAdding, mutateAdd, t]
  );

  const { mutate: mutateRemove } = removeMutation;
  const remove = useCallback(
    (uploadId: string) => {
      if (removingIds.has(uploadId)) {
        return;
      }
      setRemovingIds(prev => new Set(prev).add(uploadId));
      mutateRemove(uploadId);
    },
    [removingIds, mutateRemove]
  );

  return {
    isUploading: isAdding,
    add,
    remove,
    isRemoving: id => removingIds.has(id),
  };
}
