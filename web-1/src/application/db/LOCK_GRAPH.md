# Row locking in PostgreSQL

Several operations update more than one record in a transaction. Acquiring those rows in a common order reduces the risk that each transaction waits on a row held by the other. The [order checker](lock-order.ts) tracks ranks, [row primitives](lock-rows.ts) issue the database statements, and [lock plans](lock-plans.ts) assemble the targets.

## The order

| Rank | Table | Primitive |
|---|---|---|
| 10 | `users` | `lockUserRow`, `lockInOrder` |
| 20 | `StylistAccount` | `lockStylistAccount`, `lockStylistAccountByOwnerUser`, `lockInOrder` |
| 30 | `ClientStylistPair` | `lockActivePair` (id in the order = `client:stylist`) |
| 40 | `SessionContainer` | `lockSessionContainer` (`lockSessionContainerRow`) |
| 50 | `VisitRecord` | `lockVisitRecord` |
| 60 | `GalleryRecord` | `lockGalleryRecord` (`FOR NO KEY UPDATE`) |
| 70 | `SupportThread` | `lockSupportThread` (`lockSupportThreadRow`) |

Within one table: ascending id (JS string comparison). `lockInOrder` sorts the rows of ONE call.
Locks the transaction already holds are policed by the checker (dev and unit tests only):
re-locking a held row in the same or weaker mode is allowed, a lower rank or id after a higher one
throws, and upgrading a `KEY SHARE`/`SHARE` lock throws (two holders upgrading deadlock).

## What counts as a lock

Explicit primitives are only part of it. Every edge below was read from the writer's transaction:

- **Implicit UPDATE/DELETE**: `update`/`updateMany` of non-key columns take `FOR NO KEY UPDATE` on each
  row; `delete` takes `FOR UPDATE`.
- **FK checks**: every INSERT (and every UPDATE that changes an FK column) takes `FOR KEY SHARE` on the
  parent row. `FOR KEY SHARE` conflicts only with `FOR UPDATE` (our primitives) and DELETE. This is the
  edge that produced every cycle found.
- **Cascades** (`onDelete: Cascade`/`SetNull`) lock child rows in an order Postgres chooses. Not ordered
  by us. The cascading writers (hard delete, archive move, gallery delete, moderation resolve) run
  under `withWriteTx` deadlock retry; see "Deadlock retry" below for exactly which writers have it.
- **Advisory locks** (Stripe customer, lifecycle mail, free-email campaign) are a separate namespace,
  each taken first in its transaction and never while a row lock above is held.

## Writers (lock sequence, `→` = later in the same transaction)

| Writer | Sequence |
|---|---|
| favorite add | users(client) KS → StylistAccount FU → like INSERT (KS users, KS GalleryRecord) → counter UPDATE |
| favorite remove | StylistAccount FU → like DELETE → counter UPDATE |
| pairing revoke | StylistAccount FU → pair FU → like DELETE → SessionContainer NKU → pair NKU |
| session create | users(client) FU → SessionContainer INSERT (KS StylistAccount, KS ClientAccount) |
| session share | users(client) FU → [salon pair upsert: KS StylistAccount, pair NKU] → SessionContainer NKU |
| session activity (share, photo, upload, note, accept, close, expiry reminder; `lockSessionActivityContext`) | users(client) FU and users(stylist owner) KS, by id (`sessionActivityUsersLockPlan`) → StylistAccount FU → SessionContainer FU → Notification and mail-ledger INSERT (KS users of the recipient) |
| salon contact / ensureSalonPairing | users(client) FU → pair upsert → message |
| visit create/update/delete, result-photo delete | users KS → StylistAccount KS → pair FU → VisitRecord INSERT/NKU/DELETE |
| appointment create (paired), confirm, propose-time | users KS → StylistAccount KS → pair FU → Appointment INSERT/conditional UPDATE (KS users, KS StylistAccount, KS SessionContainer when `session_id` is set) → Notification and EmailLifecycleMessage INSERT (KS on the recipient's users row) |
| appointment cancel, decline | Appointment conditional UPDATE → Notification and EmailLifecycleMessage INSERT (KS on the recipient's users row); no pair lock |
| guest appointment writes (create, cancel, propose-time) | Appointment INSERT/conditional UPDATE only (KS StylistAccount on insert); no pair lock, no client row, no notification |
| visit result photo add | pair FU → VisitRecord FU → photo INSERT |
| contact reveal | pair FU → access log INSERT |
| session photo add/remove | SessionContainer FU → photo INSERT/DELETE (KS GalleryRecord) → SessionContainer NKU |
| gallery update | GalleryRecord NKU → junction DELETE/INSERT → GalleryRecord NKU |
| gallery delete | StylistAccount FU → GalleryRecord DELETE (cascade) → counter UPDATE |
| gallery pin / pinned order / salon profile / salon staff / email preferences and unsubscribe | StylistAccount FU → own children |
| salon invitation attach | users(member) KS → StylistAccount(salon) FU → StaffMember INSERT |
| moderation HIDE/DELETE | StylistAccount FU → ContentReport → GalleryRecord |
| moderation BAN | users(owner) NKU → StylistAccount FU → ContentReport → GalleryRecord → StylistAccount NKU → users NKU |
| user hard delete (GDPR erase, admin takedown), archive move after 90 days | users FU → DeletedUser upsert → like/bookmark counter UPDATE on every affected StylistAccount (NKU) → users DELETE (cascade) |
| onboarding (stylist, client), switch role, and their P2002 heal paths | users NKU (`lockUserForRoleChange`) → StylistAccount / ClientAccount INSERT or UPDATE → users NKU (`reconcileActiveRole`) |
| moderation strike | users FU → strike INSERT → users NKU |
| user disable/enable/soft-delete (self, admin, bulk) | users NKU (CAS) → StylistAccount NKU or FU (self-disable gate) → sessions |
| support add message | users FU → SupportThread FU → message INSERT |
| message send (pair chat) | users(sender) NKU → pair FU → message INSERT → pair UPDATE; READ COMMITTED, no serializable reads |
| support admin reply/status | SupportThread FU → message INSERT |
| pair request / respond / QR claim | pair NKU or INSERT (KS users, KS StylistAccount) |
| Stripe webhook (hot path and janitor) | StripeEvent NKU (claim) → advisory(customer) → StylistAccount NKU |
| gallery create | advisory(account, asset) → GalleryRecord INSERT (KS StylistAccount) → counter UPDATE |

Appointment writes (above) are not ranked: they happen after the pair lock and take no lock the ranked
order forbids. CANCEL and DECLINE skip the pair lock on purpose: they stay possible on a revoked pair, and
the status plus `revision` fence in the UPDATE's WHERE already serializes them per appointment. Test:
`tests/postgres/appointment.pg.test.ts` (parallel confirms, confirm against propose-time and cancel).

Every notifying appointment write (create, confirm, propose-time, cancel, decline) also INSERTs a
`Notification` and an `EmailLifecycleMessage` row for the other side, so the FK check takes `FOR KEY SHARE`
on that person's `users` row (the client, or the stylist account's owner). Known ordering risk: a user hard
delete holds that `users` row `FOR UPDATE` and its cascade deletes the user's `Appointment` rows, while a
concurrent cancel holds the `Appointment` row and waits for the `users` KS. Postgres aborts one; the delete
runs under `withWriteTx` deadlock retry, the cancel does not (a 500 for that request, nothing written).
The rows are not in the `lock-graph.test.ts` model (cascade order is Postgres's), so this is documented, not proven.

KS = `FOR KEY SHARE`, NKU = `FOR NO KEY UPDATE`, FU = `FOR UPDATE`.

## Cycles found and closed

| Id | Writers | How it cycled | Fix |
|---|---|---|---|
| C1 | favorite add × session create, session share (salon pair), salon contact | add held StylistAccount FU and its like INSERT wanted KS on the client's users row; the session writers held users FU and their INSERT wanted KS on the StylistAccount | favorite add takes users KS first (`favoriteAddLockPlan`) |
| C2 | pairing revoke × visit create | revoke held StylistAccount FU and wanted the pair; visit held the pair FU and its INSERT wanted KS on the StylistAccount | visit barrier takes users KS and StylistAccount KS before the pair (`visitWriteLockPlan`) |
| C3 | pairing revoke × session share re-activating a pair | revoke updated sessions before the pair; share updated the pair before the session. State-gated (a third writer must re-activate the pair in between) | revoke locks the pair right after the StylistAccount (`lockActivePair`, which is also its "still ACTIVE" re-check) |
| C4 | salon invitation attach × member session create with the salon | attach held StylistAccount FU and its StaffMember INSERT wanted KS on the member's users row | attach takes users KS first (`salonInvitationAttachLockPlan`) |
| N1 | user hard delete / archive move × favorite add by that user | the delete updated the StylistAccount counters, then its DELETE wanted the users row; favorite add held users KS (C1 fix) and wanted the StylistAccount FU. Introduced by the C1 fix, found in review | both deletes lock the users row first (`lockUserRow`), then retry deadlocks (`withWriteTx`) |
| N2 | re-onboarding / switch role × moderation BAN | onboarding updated the StylistAccount, then the users row; BAN locked users, then the StylistAccount | every onboarding and switch-role transaction locks users first (`lockUserForRoleChange`); BAN's users lock is now NKU (it still serializes with every users writer, but no longer blocks FK inserts) |
| H1 | session activity of one client × appointment create or QR claim of another client of the same stylist | session activity held the stylist owner's users row FU and wanted the StylistAccount FU; the appointment or claim held the StylistAccount KS and its Notification / mail-ledger INSERT wanted KS on the owner's users row | session activity takes the owner's users row in KS (`sessionActivityUsersLockPlan`): the lock its later FK inserts take anyway, which no longer conflicts with other writers' FK inserts |

C1, C2, N1, N2 and H1 were reproduced on real Postgres (40P01 under a forced interleaving) before the fix
and commit under both interleavings after it. No pair of the current writers in `lock-graph.test.ts`
can deadlock. The Stripe webhook needed no change: it touches one ranked row, last.

## Limits (read before relying on this)

- The checker sees only locks taken through `lock-rows.ts`. Implicit UPDATE locks, FK share locks
  and cascades are covered by this table and the model test, maintained by hand.
- `lockInOrder` orders the rows of one call, not the whole transaction.
- Cascade deletes (user hard delete, archive move, gallery delete, moderation DELETE) are not ordered.
- A new writer that touches a ranked table must also be added to `lock-graph.test.ts`: N1 and N2
  existed because the first version of the model left the delete and onboarding writers out.

## Deadlock retry

`withWriteTx` (bounded re-run of a DB-only callback) wraps exactly these writers: favorite remove,
gallery delete, pairing revoke, moderation resolve (HIDE/DELETE/BAN), user hard delete, archive move,
admin policy updates. Every other writer in the table above has NO retry: a deadlock there is a
500 for that request, so the order is its only protection. Moderation resolve maps a deadlock that
survives the retries to DATABASE_ERROR, never to ALREADY_RESOLVED.
- A new writer that inserts a child under a held lock must check the child's FK parents against
  this table, and add a KEY SHARE target to its lock plan when a parent ranks lower.
