import { z } from 'zod';
import { wireInstant } from '../../application/contracts/wire-values';
import { VALIDATION_MESSAGES } from '../i18n/validation.i18n';
import { AppointmentStatusValue } from '../../models/db_models.generated.dto';
import { VALIDATION_LENGTHS } from '../../policies/validation.config';
import {
  countCodePoints,
  hasUnpairedSurrogate,
  parsePgSafeDate,
} from '../../policies/validation/validation.utils';
import { APPOINTMENT_CONFIG } from './appointment.config';

const V = VALIDATION_MESSAGES;

// DECISION: appointments reuse existing validation keys instead of an `appointment` section, because
// every key in VALIDATION_MESSAGES must exist in the three common.json files (audit:i18n checks both
// directions) and those files have a single writer. The wording is close, not exact; a dedicated
// `validation.appointment.*` set replaces these three constants in one place.
const MSG_REQUIRED = V.general.fieldRequired;
const MSG_DATE = V.visit.visitDateInvalid;
const MSG_NOTE_TOO_LONG = V.sessionContainer.noteTooLong;
const MSG_GUEST_NAME = V.name.invalid;

const entityId = z
  .string({ error: MSG_REQUIRED })
  .min(1, MSG_REQUIRED)
  .max(VALIDATION_LENGTHS.ENTITY_ID_MAX, MSG_REQUIRED);

const humanText = (max: number, tooLongMessage: string) =>
  z.string({ error: tooLongMessage }).superRefine((value, ctx) => {
    if (hasUnpairedSurrogate(value)) {
      ctx.addIssue({ code: 'custom', message: V.general.invalidCharacters });
      return;
    }
    if (countCodePoints(value) > max) {
      ctx.addIssue({ code: 'custom', message: tooLongMessage });
    }
  });

/** ISO 8601 with an explicit offset (or Z), so the instant is never read in a server timezone. */
const startsAt = z
  .string({ error: MSG_DATE })
  .refine(
    value =>
      z.iso.datetime({ offset: true }).safeParse(value).success &&
      parsePgSafeDate(value) !== null,
    MSG_DATE
  );

const durationMinutes = z
  .number({ error: MSG_REQUIRED })
  .int(MSG_REQUIRED)
  .refine(
    value => APPOINTMENT_CONFIG.DURATION_OPTIONS.includes(value),
    MSG_REQUIRED
  );

const revision = z.number({ error: MSG_REQUIRED }).int(MSG_REQUIRED).min(1);

/**
 * CONFIRM and DECLINE answer a PENDING request (the side that did not propose, in practice the
 * stylist). CANCEL is the stylist cancelling a CONFIRMED visit, or the client withdrawing her own
 * PENDING request; a client cannot cancel a CONFIRMED visit.
 */
export const APPOINTMENT_ACTIONS = ['CONFIRM', 'DECLINE', 'CANCEL'] as const;

export const createAppointmentSchema = z.object({
  /**
   * The other side: the client's user id when the caller acts as the stylist, the stylist's account
   * id when she acts as the client. Absent = a guest appointment (stylist only).
   */
  counterpart_id: entityId.optional(),
  starts_at: startsAt,
  duration_minutes: durationMinutes.optional(),
  note: humanText(APPOINTMENT_CONFIG.NOTE_MAX, MSG_NOTE_TOO_LONG).optional(),
  session_id: entityId.optional(),
  /** Label of a guest appointment; ignored when a counterpart is given. */
  guest_name: humanText(
    APPOINTMENT_CONFIG.GUEST_NAME_MAX,
    MSG_GUEST_NAME
  ).optional(),
});

export const setAppointmentStatusSchema = z.object({
  appointment_id: entityId,
  revision,
  action: z.enum(APPOINTMENT_ACTIONS, { error: MSG_REQUIRED }),
});

/**
 * The STYLIST sets another time: the visit is CONFIRMED at it at once (a client request included) and
 * the client is told. A client's call is refused as APPOINTMENT_TRANSITION_NOT_ALLOWED.
 */
export const proposeAppointmentTimeSchema = z.object({
  appointment_id: entityId,
  revision,
  starts_at: startsAt,
  duration_minutes: durationMinutes.optional(),
});

const sideSchema = z.enum(['STYLIST', 'CLIENT']);

export const appointmentCounterpartSchema = z.object({
  /** Client user id when I am the stylist, stylist account id when I am the client. */
  id: z.string(),
  /** Empty string for an inactive or deleted counterpart (masked like the other mappers do). */
  display_name: z.string(),
  avatar_url: z.string().nullable(),
});

export const appointmentSchema = z.object({
  id: z.string(),
  stylist_account_id: z.string(),
  client_user_id: z.string().nullable(),
  my_side: sideSchema,
  /** Null for a guest appointment. Never carries an e-mail address. */
  counterpart: appointmentCounterpartSchema.nullable(),
  is_guest: z.boolean(),
  guest_name: z.string().nullable(),
  starts_at: wireInstant,
  duration_minutes: z.number().nullable(),
  note: z.string().nullable(),
  session_id: z.string().nullable(),
  status: z.enum([
    AppointmentStatusValue.PENDING,
    AppointmentStatusValue.CONFIRMED,
    AppointmentStatusValue.DECLINED,
    AppointmentStatusValue.CANCELLED,
  ]),
  proposed_by: sideSchema,
  cancelled_by: sideSchema.nullable(),
  revision: z.number(),
  /** PENDING, proposed by the other side, still in the future: the caller is the one to answer. */
  awaiting_me: z.boolean(),
  /**
   * The pair is ACTIVE (always false for a guest). On a revoked pair CANCEL and DECLINE still work;
   * CONFIRM and PROPOSE_TIME need an ACTIVE pair.
   */
  pair_active: z.boolean(),
  created_at: wireInstant,
  updated_at: wireInstant,
});

export const appointmentResultSchema = z.object({
  appointment: appointmentSchema,
});

export const appointmentListSchema = z.object({
  appointments: z.array(appointmentSchema),
  awaiting_me: z.array(appointmentSchema),
});
