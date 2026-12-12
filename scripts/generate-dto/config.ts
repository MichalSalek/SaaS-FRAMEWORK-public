// Configuration for Prisma-to-DTO generator
// SSOT for type mappings, name overrides, and special field handling

/** Prisma scalar type → TypeScript type mapping */
export const PRISMA_TYPE_MAP: Record<string, string> = {
  'Int': 'number',
  'String': 'string',
  'Boolean': 'boolean',
  'Float': 'number',
  'DateTime': 'DateAndTime',
  'Json': 'Record<string, unknown>',
  'BigInt': 'bigint',
  'Decimal': 'number',
  'Bytes': 'Buffer',
}

/** Prisma model name → DTO type name (when different) */
export const MODEL_NAME_OVERRIDES: Record<string, string> = {
  'Role': 'RoleEntity',
  'Permission': 'PermissionEntity',
  'RolePermission': 'RolePermissionEntity',
}

/** Enums to skip (defined elsewhere, not in db_models.generated.dto.ts) */
export const SKIP_ENUMS: ReadonlySet<string> = new Set([
  'PricingPlan', // Defined in .shared-kernel/domain/pricing/pricing.config.ts
])

/**
 * Fields that never enter the generated DTO (and so never the shared kernel, which the frontend imports).
 * Format: { PrismaModelName: ['field', ...] } (Prisma model name, not the MODEL_NAME_OVERRIDES DTO name).
 *
 * DECISION: secrets never enter the shared kernel types. Credentials, bearer/session/lease/confirmation
 * tokens and token hashes are server-only; backend code that must touch them uses Prisma's own types
 * (`Prisma.<Model>GetPayload`, `select`) instead of the DTO. A field is skipped here, never "hidden" by a
 * response mapper, so a ~100-file frontend import cannot even name it.
 * Session.token is deliberately NOT listed: the backend reads it through the DTO type
 * (`CurrentUser.session.token` in auth/impersonation/session operations) and SafeSession
 * (`Omit<Session, 'token' | 'userId'>`, session.dto.ts) is the HTTP boundary that strips it.
 * Moving it to a Prisma-typed server-only shape is a separate refactor.
 * A stale entry (model or field missing from the schema) fails generation.
 */
export const SKIP_FIELDS: Readonly<Record<string, readonly string[]>> = {
  'Account': ['password', 'accessToken', 'refreshToken', 'idToken'],
  'ImpersonationBackup': ['backup_session_token', 'impersonated_session_token'],
  'SalonInvitation': ['token_hash'],
  'PairingSession': ['token'],
  'SessionActivityOutbox': ['lease_token'],
  'NewsletterSubscriber': ['confirmation_token'],
}

/**
 * Field type overrides for specific model.field combinations.
 * Use when Prisma scalar type doesn't match the desired DTO type.
 * Format: { ModelName: { fieldName: 'DTOType' } }
 */
export const FIELD_TYPE_OVERRIDES: Record<string, Record<string, string>> = {
  'Trait': {
    'category': 'TraitCategory', // Prisma String → TraitCategory (literal union)
  },
  'StylistAccount': {
    'email_preferences': 'EmailPreferences', // Prisma Json? → EmailPreferences (structured type from email.dto.ts)
  },
  'EventLog': {
    'event': 'EVENTS_ALL_TYPE', // Prisma String → APP_EVENTS literal union (kernel SSOT)
  },
  'Permission': {
    'event_name': 'EVENT_COMMANDS_AND_QUERIES_TYPE', // Permissions are seeded ONLY from EVENTS config
    'category': 'GROUP_KEY', // Category derives from COMMANDS/QUERIES groups (cqrs.types)
  },
  'Announcement': {
    'type': 'AnnouncementType', // info | warning | critical (admin.dto.ts)
  },
  'RuntimeConfig': {
    'value_type': 'RuntimeConfigValueType', // string | number | boolean | json (runtime-config.config.ts)
  },
  'DeletedUser': {
    'body': 'DeletedUserBackup', // Prisma Json → DeletedUserBackup (structured type from recovery)
  },
  'AiCrawlerEvent': {
    'bot_category': 'AiCrawlerBotCategory', // Prisma String? → AiCrawlerBotCategory union (kernel SSOT)
  },
  'User': {
    'role_id': 'SystemRoleIdType', // Prisma String FK → SystemRoleIdType (kernel SSOT). Roles seeded ONLY from SystemRoleId (permissions.seed.ts) — User.role_id can only be one of 4 system role IDs.
  },
  'ContactAccessLog': {
    'access_type': 'ContactAccessType', // Prisma String → ContactAccessType union (VIEW_CONTACT | EXPORT_CONTACT, contact-access.types.ts)
  },
  'NewsletterConsentEvent': {
    'action': 'NewsletterConsentAction', // Prisma String → SUBSCRIBE | UNSUBSCRIBE (newsletter-consent.types.ts)
  },
  'StaffMember': {
    'permissions': 'StaffPermission', // Prisma String[] → StaffPermission[] (generator appends []). Source: staff_accounts.config.ts
  },
}

/**
 * External type imports needed by the generated file.
 * All imports use `import type` to avoid runtime circular dependencies.
 */
export const GENERATED_FILE_IMPORTS: ReadonlyArray<{types: string[]; from: string; comment?: string}> = [
  {types: ['IDType', 'IDStringType', 'DateAndTime'], from: '../application/application.types'},
  {types: ['ValueOf'], from: '../application/application.utils'},
  {types: ['PricingPlan'], from: '../domain/pricing/pricing.config'},
  {types: ['DateMetadata', 'DateMetadataWithUpdate', 'TraitCategory', 'SystemRoleIdType'], from: './db_models.manual.dto'},
  {types: ['EmailPreferences'], from: './email/email.dto'},
  {types: ['EVENTS_ALL_TYPE', 'EVENT_COMMANDS_AND_QUERIES_TYPE', 'GROUP_KEY'], from: '../domain/commands-and-queries/cqrs.types'},
  {types: ['AnnouncementType'], from: './admin/admin.dto'},
  {types: ['RuntimeConfigValueType'], from: '../domain/admin/runtime-config.config'},
  {types: ['DeletedUserBackup'], from: '../domain/recovery/deleted-user-backup.types'},
  {types: ['AiCrawlerBotCategory'], from: '../domain/seo/ai-crawler-detection'},
  {types: ['ContactAccessType'], from: '../domain/contact/contact-access.types'},
  {types: ['NewsletterConsentAction'], from: '../domain/newsletter/newsletter-consent.types'},
  {types: ['StaffPermission'], from: '../domain/user-and-account/staff_accounts.config'},
]

/** Regex patterns for detecting ID-like fields (non-@id foreign keys) */
export const ID_FIELD_PATTERNS: ReadonlyArray<RegExp> = [
  /_id$/,   // created_by_user_id, gallery_record_id, etc.
  /Id$/,    // userId, accountId, providerId
]

/** Prisma scalar types that can represent ID/FK fields */
export const ID_CAPABLE_SCALAR_TYPES: ReadonlySet<string> = new Set(['Int', 'String'])
