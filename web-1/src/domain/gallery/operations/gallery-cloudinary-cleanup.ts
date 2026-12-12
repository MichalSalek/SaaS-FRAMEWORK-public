import { cloudinary } from '@app/cloudinary/cloudinary.adapter';
import {
  extractPublicIdFromUrl,
  isUrlFromCloud,
} from '@app/cloudinary/cloudinary-url.utils';
import { findReferencedPublicIds } from '@domain/_shared/guards/asset-references.reader';
import { ENV_VARS } from '@app/environment/environment.config';
import { reportIssueBackend } from '@app/debugger/error-handler';
import { runAfterResponse } from '@app/runtime/run-after-response';

const RETRY_ATTEMPTS = 3;
// DECISION: 500ms, not the kernel RETRY.BASE_DELAY_MS (1000): orphan cleanup deliberately uses a
// tighter backoff than the email/Stripe retry loops. Do not merge it with the kernel RETRY.
const RETRY_BASE_DELAY_MS = 500;

// Cloudinary admin API delete_resources accepts max 100 public_ids per request.
const BATCH_SIZE = 100;

/**
 * Does this URL point at the cloud we operate?
 *
 * DECISION: `public_id` is computed from the URL alone, also when the URL belongs to ANOTHER cloud.
 * The parser derives identifiers independently of the account segment, and legacy URLs may
 * belong to an older cloud, so
 * `https://res.cloudinary.com/<other-cloud>/image/upload/v1/x.jpg` yielded `x`, an id in OUR namespace,
 * and would delete our file `x`. This check is fail-closed: with CLOUDINARY_CLOUD_NAME empty no address
 * belongs to our cloud and deletion is skipped (see the DECISION in cloudinary.adapter.ts).
 */
const belongsToOurCloud = (assetUrl: string): boolean => {
  return isUrlFromCloud(assetUrl, ENV_VARS.CLOUDINARY_CLOUD_NAME);
};

const sleep = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms));

/**
 * Single-record variant (gallery record delete). It delegates to the batch version so cascade deletes
 * share one "is anyone still using this" gate (see filterUnreferencedUrls); it used to call
 * `uploader.destroy` itself and bypassed the gate.
 *
 * `deleteAssetFromVendor_IO` (gallery-asset.operations.ts) has its own `uploader.destroy` and is
 * intentionally not merged here: it verifies row ownership and deletes the `public_id` derived from the
 * STORED record, never client input. If it ever accepted a client identifier it MUST go through this sink.
 */
export const cleanupCloudinaryAsset = (assetUrl: string): void => {
  cleanupCloudinaryAssets([assetUrl]);
};

/**
 * Response shape of `cloudinary.api.delete_resources` (the SDK declares Promise<any>).
 * `deleted` maps every requested public_id to either 'deleted' (success) or 'not_found'
 * (already gone — treated as success here since cleanup is idempotent). Other status
 * strings are theoretically possible per Cloudinary docs and are logged for investigation.
 */
interface DeleteResourcesResponse {
  deleted?: Record<string, string>;
  partial?: boolean;
}

/**
 * Batch-delete via Cloudinary admin API with retry on transient transport errors.
 * Returns the per-id status map so the caller can log unexpected statuses.
 */
const batchDeleteWithRetry = async (
  publicIds: readonly string[]
): Promise<DeleteResourcesResponse> => {
  let lastError: unknown;
  for (let attempt = 1; attempt <= RETRY_ATTEMPTS; attempt++) {
    try {
      const response = (await cloudinary.api.delete_resources([
        ...publicIds,
      ])) as DeleteResourcesResponse;
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < RETRY_ATTEMPTS) {
        await sleep(RETRY_BASE_DELAY_MS * Math.pow(2, attempt - 1));
      }
    }
  }
  throw lastError;
};

/**
 * DECISION: the still-referenced gate lives at this sink, not in each caller
 * (gallery delete, visit photo, whole visit, account delete by user or admin).
 * public_id comes from the URL alone, so a known foreign URL deletes that file;
 * one asset on two visits used to vanish from both. The caller deletes its own
 * row first, so any remaining reference keeps the blob. Fail-closed: a failed
 * query deletes nothing. Match public_id, not the URL spelling: the lookup is
 * by the derived id (index) plus the rows without one, never by a `contains`
 * on the raw address (asset-references.reader.ts).
 */
const filterUnreferencedUrls = async (urls: string[]): Promise<string[]> => {
  const publicIdByUrl = new Map<string, string>();
  for (const url of urls) {
    const publicId = extractPublicIdFromUrl(url);
    if (publicId !== null) {
      publicIdByUrl.set(url, publicId);
    }
  }
  if (publicIdByUrl.size === 0) {
    return [];
  }

  const referenced = await findReferencedPublicIds([...publicIdByUrl.values()]);
  // A URL with no derivable public_id is dropped by the sink, so this filter
  // does not need to pass it through.
  return urls.filter(url => {
    const publicId = publicIdByUrl.get(url);
    return publicId !== undefined && !referenced.has(publicId);
  });
};

/**
 * DECISION: batch admin API instead of a per-asset `uploader.destroy()` loop. Account deletion may clean
 * up hundreds of assets, and ~200-400ms per call ballooned to minutes; `delete_resources` accepts up to
 * 100 public_ids per call, so the work is chunked by 100. Fire-and-forget at the call site, per-chunk
 * retry, failures go to reportIssueBackend. 'not_found' counts as success (idempotent cleanup).
 */
export const cleanupCloudinaryAssets = (assetUrls: string[]): void => {
  // Resolve public IDs first; track URL for log context if delete reports unexpected status.
  const publicIdToUrl = new Map<string, string>();
  for (const url of assetUrls) {
    // A URL outside OUR cloud never becomes a `public_id` to delete (see belongsToOurCloud).
    if (!belongsToOurCloud(url)) {
      continue;
    }
    const publicId = extractPublicIdFromUrl(url);
    if (publicId && !publicIdToUrl.has(publicId)) {
      publicIdToUrl.set(publicId, url);
    }
  }

  if (publicIdToUrl.size === 0) {
    return;
  }

  // DECISION: `runAfterResponse`, not a bare detached `void (async ...)()`. This loop deletes vendor
  // files on behalf of a user who just deleted an account or photos; as a bare promise it lived outside
  // the in-flight registry, so gracefulShutdown (instrumentation.ts) could not see it, and SIGTERM comes
  // with every Render redeploy. A half-finished batch leaves a blob whose references are already gone,
  // so nobody retries it. `runAfterResponse` does not delay the response; it only tracks the promise so
  // the drain can finish the batch before `process.exit`.
  runAfterResponse(async () => {
    let deletableUrls: Set<string>;
    try {
      deletableUrls = new Set(
        await filterUnreferencedUrls([...publicIdToUrl.values()])
      );
    } catch (error) {
      reportIssueBackend({
        namespace: 'CLOUDINARY_CLEANUP_REFERENCE_CHECK_FAILED',
        message: `Skipping cleanup of ${publicIdToUrl.size} assets — reference check failed (fail-closed: an asset in use must never be deleted)`,
        payload: {
          assetCount: publicIdToUrl.size,
          error: error instanceof Error ? error.message : String(error),
        },
        mode: 'error',
      });
      return;
    }

    const publicIds = [...publicIdToUrl.entries()]
      .filter(([, url]) => deletableUrls.has(url))
      .map(([publicId]) => publicId);

    if (publicIds.length === 0) {
      return;
    }

    const totalCount = publicIds.length;

    for (let offset = 0; offset < publicIds.length; offset += BATCH_SIZE) {
      const chunk = publicIds.slice(offset, offset + BATCH_SIZE);
      try {
        const result = await batchDeleteWithRetry(chunk);
        const deleted = result.deleted ?? {};
        for (const id of chunk) {
          const status = deleted[id];
          if (status === 'deleted' || status === 'not_found') {
            continue;
          }
          // Unknown status — log per-id (rare; usually means access denied or quota).
          reportIssueBackend({
            namespace: 'CLOUDINARY_CLEANUP_UNEXPECTED_STATUS',
            message: `Unexpected delete_resources status for ${id}: ${status ?? 'undefined'}`,
            payload: {
              publicId: id,
              assetUrl: publicIdToUrl.get(id),
              status: status ?? null,
              partial: result.partial ?? false,
            },
            mode: 'error',
          });
        }
      } catch (error) {
        reportIssueBackend({
          namespace: 'CLOUDINARY_CLEANUP_FAILED',
          message: `Failed to batch-delete ${chunk.length} assets from Cloudinary after ${RETRY_ATTEMPTS} attempts (chunk ${offset / BATCH_SIZE + 1} of ${Math.ceil(totalCount / BATCH_SIZE)})`,
          payload: {
            chunkSize: chunk.length,
            chunkOffset: offset,
            totalCount,
            attempts: RETRY_ATTEMPTS,
            // Identyfikatory MUSZA byc w logu: bez nich nieudane kasowanie jest
            // nie do ponowienia, nie do zaudytowania i nie do udowodnienia przy
            // obowiazku usuniecia danych. Wczesniej payload nie niosl ani jednego
            // `public_id`, a blad schodzil do `[object Object]` (zmierzone na zywym
            // logu deva) — czyli awaria NIEODWRACALNEJ operacji nie zostawiala sladu.
            publicIds: [...chunk],
            error:
              error instanceof Error
                ? `${error.name}: ${error.message}`
                : typeof error === 'object' && error !== null
                  ? JSON.stringify(error)
                  : String(error),
          },
          mode: 'error',
        });
        // Continue with the next chunk — partial cleanup is better than zero cleanup.
      }
    }
  });
};
