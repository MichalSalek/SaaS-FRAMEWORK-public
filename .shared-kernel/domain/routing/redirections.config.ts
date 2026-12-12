import { ROUTES_FRONT } from './routing.config';
import type { EventRedirectMap } from './routing.types';

// The event -> route tables live apart from `routing.config.ts` (the route registries), which the
// kernel `max-lines` rule keeps under 350 lines. They only read `ROUTES_FRONT`.

export const CRITICAL_REDIRECTIONS_ON_EVENTS = Object.freeze({
  UNAUTHORIZED: ROUTES_FRONT.APP,
  ALREADY_LOGGED: ROUTES_FRONT.APP,
  // DECISION: SESSION_EXPIRED is reserved and not emitted by the backend today (see
  // common-errors.types.ts). Better Auth answers an expired session with 401 and the app layer emits
  // LOGIN_FIRST (-> USER_LOG), so this HOME entry is live wiring that never fires until an explicit
  // session-expiry hook exists. The target mismatch with LOGIN_FIRST is deliberate.
  SESSION_EXPIRED: ROUTES_FRONT.HOME,
  LOGIN_FIRST: ROUTES_FRONT.USER_LOG,
  PLATFORM_GATE: ROUTES_FRONT.GET_APP,
  // DECISION: USER_DISABLED -> USER_LOG is a graceful eviction of an inactive account (admin ban,
  // self-disable, soft-delete). account-state-guard answers every disallowed action with 403
  // USER_DISABLED (not 401, so Better Auth and the idle guard do not catch it); without this entry a
  // user with a valid token would sit in a half-broken /app shell under 403 snackbars. It is
  // UNCONDITIONAL (event-pipeline REDIRECT_UNCONDITIONAL) because RBAC still lets a banned user's role
  // routes through, and STATE_FULL_RESET clears the cached currentUser. There is no "account disabled"
  // screen, so the target is login. This is frontend UX eviction, not a security boundary; the token is
  // cleared by the AuthContext settled-null guard once disableUser_IO deletes the session rows.
  USER_DISABLED: ROUTES_FRONT.USER_LOG,
} as const);

export const REDIRECTIONS_ON_EVENTS: EventRedirectMap = Object.freeze({
  USER_LOGGED_IN: ROUTES_FRONT.APP,
  USER_DISABLED_SELF: ROUTES_FRONT.HOME,
  USER_LOGGED_OUT: ROUTES_FRONT.HOME,
  USER_DELETED_SELF: ROUTES_FRONT.HOME,
  USER_SWITCHED_BACK_TO_SELF: ROUTES_FRONT.ADMIN_USERS,
  USER_BECAME_SOMEONE_ELSE: ROUTES_FRONT.APP,
  DEV_LOGIN_SUCCESS: ROUTES_FRONT.APP,
} as const);
