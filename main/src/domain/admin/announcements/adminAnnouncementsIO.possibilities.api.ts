// main/src/domain/admin/announcements/adminAnnouncementsIO.possibilities.api.ts
// IO functions for admin announcements (frontend client): list/create/update/delete.
// The public active-announcements banner fetch lives in publicIO.possibilities.api.ts.
//
// DECISION: nothing public may import this file. It pulls ADMIN_CONTRACTS, the whole admin schema
// set (~40 KB of parsed JS), and the banner on every public page used to drag it into the first
// load of `/`, pricing and blog (bundle baseline 2026-12, docs/TESTS/BUNDLE_BASELINE_2026-12.md).
//
// The `admin` domain uses the promise-first front door (`defineEndpoint`): every `_IO` returns
// `Promise<Res>` and hooks call it directly.
//
// Snackbars: no `pushNewSnackbar(response.event)` in these IO functions. The event-bus interceptor
// (`http.interceptor` → `pushEventToBus`) already pushes a snackbar for the `response.event` of
// every successful response (unless the event is in `eventsDisallowedForUI`); a second one is a
// duplicate.

import { contractEndpoint } from '../../../application/http/io';
import { ADMIN_CONTRACTS } from '@kernel/domain/admin/admin.contracts';

const C = ADMIN_CONTRACTS;

export const adminGetAnnouncements_IO = contractEndpoint(
  C.ADMIN_GET_ANNOUNCEMENTS
);
export const adminCreateAnnouncement_IO = contractEndpoint(
  C.ADMIN_CREATE_ANNOUNCEMENT,
  { successFeedback: 'screen' }
);
export const adminUpdateAnnouncement_IO = contractEndpoint(
  C.ADMIN_UPDATE_ANNOUNCEMENT,
  { successFeedback: 'screen' }
);
export const adminDeleteAnnouncement_IO = contractEndpoint(
  C.ADMIN_DELETE_ANNOUNCEMENT
);
export const adminSendAnnouncementNotification_IO = contractEndpoint(
  C.ADMIN_SEND_ANNOUNCEMENT_NOTIFICATION,
  { successFeedback: 'screen' }
);
export const adminTestAnnouncementNotification_IO = contractEndpoint(
  C.ADMIN_TEST_ANNOUNCEMENT_NOTIFICATION,
  { successFeedback: 'screen', errorFeedbackPolicy: 'background' }
);
