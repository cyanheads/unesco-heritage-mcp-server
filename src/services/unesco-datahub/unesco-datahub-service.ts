/**
 * @fileoverview Snapshot lifecycle for the four UNESCO Data Hub datasets
 * (`whc001`, `ich001`, `mab001`, `eg0001`): lazy load on first use, single-flight,
 * 24 h TTL with stale-while-revalidate, failure backoff, the resilient load
 * pipeline (pacer inside `withRetry` under a total deadline, byte-budgeted body
 * reads, a select bounded by the metadata's field list, strict row validation,
 * row-count and license checks, index build), and the split of first-load
 * failures into retryable outages or unreadable documents and non-retryable rejections.
 * @module services/unesco-datahub/unesco-datahub-service
 */

import type { Context, z } from '@cyanheads/mcp-ts-core';
import { McpError, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import {
  createPacer,
  fetchWithTimeout,
  logger,
  type Pacer,
  type RequestContext,
  type RetryAttempt,
  requestContextService,
  withExtra,
  withRetry,
} from '@cyanheads/mcp-ts-core/utils';
import {
  DatasetMetaSchema,
  decodeIchLists,
  EG_FIELDS,
  EgRowSchema,
  ICH_FIELDS,
  IchRowSchema,
  MAB_FIELDS,
  MabRowSchema,
  OPTIONAL_FIELDS,
  toBiosphereReserve,
  toGeopark,
  toHeritageSite,
  toIntangibleElement,
  unlistedMask,
  WHC_FIELDS,
  WhcRowSchema,
} from './rows.js';
import { foldText, foldTier } from './search.js';
import type {
  BiosphereSnapshot,
  GeoparkSnapshot,
  HeritageSite,
  HeritageSnapshot,
  IntangibleSnapshot,
  Snapshot,
  SourceEntry,
} from './types.js';
import {
  DATASET_TITLES,
  type DatasetId,
  datasetAttribution,
  EXPECTED_LICENSE,
} from './vocabulary.js';

const BASE_URL = 'https://data.unesco.org/api/explore/v2.1/catalog/datasets';
const DEFAULT_TTL_MS = 86_400_000;
const LOAD_DEADLINE_MS = 45_000;
const REQUEST_TIMEOUT_MS = 30_000;
const BACKOFF_BASE_MS = 60_000;
const BACKOFF_MAX_MS = 3_600_000;

const EXPORT_FIELDS: Readonly<Record<DatasetId, readonly string[]>> = {
  whc001: WHC_FIELDS,
  ich001: ICH_FIELDS,
  mab001: MAB_FIELDS,
  eg0001: EG_FIELDS,
};

/** HTTP 4xx statuses a later attempt can clear: Request Timeout, Too Early, Too Many Requests. */
const RETRYABLE_4XX: ReadonlySet<number> = new Set([408, 425, 429]);

const MiB = 1_048_576;
/** Decoded-body budgets: a body past its budget fails the load as unreadable. */
const METADATA_MAX_BYTES = MiB;
const EXPORT_MAX_BYTES: Readonly<Record<DatasetId, number>> = {
  whc001: 64 * MiB,
  ich001: 16 * MiB,
  mab001: 16 * MiB,
  eg0001: 8 * MiB,
};

/** Constructor seams for tests; production uses the defaults. */
export interface UnescoDataHubServiceOptions {
  /** HTTP seam with `fetchWithTimeout`'s signature. */
  get?: typeof fetchWithTimeout;
  /** Clock for TTL, backoff, and `loadedAt`. */
  now?: () => number;
  /** Snapshot time-to-live in ms. */
  ttlMs?: number;
}

/** Dataset metadata a load reads: the snapshot keeps all but `fields`. */
interface DatasetMeta {
  asOf: string;
  /** The field names the metadata lists, which decide the select and the row schema. */
  fields: ReadonlySet<string>;
  license: string;
  recordsCount: number;
}

/** Which document a GET reads, and the most decoded bytes its body may hold. */
interface BodyBudget {
  dataset: DatasetId;
  document: 'metadata' | 'export';
  maxBytes: number;
}

type LoadOutcome<S> = { ok: true; snapshot: S } | { ok: false; error: unknown };

/** Lifecycle state for one dataset. */
interface Slot<S> {
  failures: number;
  inflight?: Promise<LoadOutcome<S>> | undefined;
  lastError?: unknown;
  nextAttemptAt: number;
  snapshot?: S | undefined;
}

type Builder<T> = (rows: unknown[], meta: DatasetMeta, logCtx: RequestContext) => Snapshot<T>;

/** Loads and serves in-memory snapshots of the UNESCO Data Hub datasets. */
export class UnescoDataHubService {
  private readonly get: typeof fetchWithTimeout;
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly pacer: Pacer;
  private readonly heritage: Slot<HeritageSnapshot> = { failures: 0, nextAttemptAt: 0 };
  private readonly intangible: Slot<IntangibleSnapshot> = { failures: 0, nextAttemptAt: 0 };
  private readonly biosphere: Slot<BiosphereSnapshot> = { failures: 0, nextAttemptAt: 0 };
  private readonly geoparks: Slot<GeoparkSnapshot> = { failures: 0, nextAttemptAt: 0 };

  constructor(options: UnescoDataHubServiceOptions = {}) {
    this.get = options.get ?? fetchWithTimeout;
    this.now = options.now ?? Date.now;
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    this.pacer = createPacer({
      name: 'unesco-datahub',
      maxConcurrent: 2,
      limits: [{ requests: 200, perMs: 86_400_000 }],
      cooldown: { baseMs: 60_000, maxMs: 3_600_000 },
    });
  }

  /** The World Heritage List snapshot, loading it on first use. */
  getHeritage(ctx: Context): Promise<HeritageSnapshot> {
    return this.acquire('whc001', this.heritage, ctx, (rows, meta, logCtx) =>
      this.buildHeritage(rows, meta, logCtx),
    );
  }

  /** The Intangible Heritage List snapshot, loading it on first use. */
  getIntangible(ctx: Context): Promise<IntangibleSnapshot> {
    return this.acquire('ich001', this.intangible, ctx, (rows, meta) =>
      this.buildIntangible(rows, meta),
    );
  }

  /** The Man and the Biosphere snapshot, loading it on first use. */
  getBiosphere(ctx: Context): Promise<BiosphereSnapshot> {
    return this.acquire('mab001', this.biosphere, ctx, (rows, meta) =>
      this.buildBiosphere(rows, meta),
    );
  }

  /** The UNESCO Global Geoparks snapshot, loading it on first use. */
  getGeoparks(ctx: Context): Promise<GeoparkSnapshot> {
    return this.acquire('eg0001', this.geoparks, ctx, (rows, meta) =>
      this.buildGeoparks(rows, meta),
    );
  }

  /** Releases the pacer's timer and queued waiters. */
  dispose(): void {
    this.pacer.dispose();
  }

  /* -------------------------------------------------------------- */
  /* Lifecycle                                                       */
  /* -------------------------------------------------------------- */

  private async acquire<T>(
    id: DatasetId,
    slot: Slot<Snapshot<T>>,
    ctx: Context,
    build: Builder<T>,
  ): Promise<Snapshot<T>> {
    const now = this.now();
    if (slot.snapshot) {
      const expired = now - slot.snapshot.loadedAt >= this.ttlMs;
      if (expired && !slot.inflight && now >= slot.nextAttemptAt) {
        void this.startLoad(id, slot, build);
      }
      return slot.snapshot;
    }
    let inflight = slot.inflight;
    if (!inflight) {
      if (now < slot.nextAttemptAt) throw this.unavailable(id, slot, slot.lastError);
      inflight = this.startLoad(id, slot, build);
    }
    const outcome = await raceSignal(inflight, ctx.signal);
    if (outcome.ok) return outcome.snapshot;
    throw this.unavailable(id, slot, outcome.error);
  }

  /**
   * Starts the one load for a dataset. The returned promise never rejects: it
   * settles to an outcome after the slot is updated, so a load every caller
   * stopped waiting for can never surface as an unhandled rejection.
   */
  private startLoad<T>(
    id: DatasetId,
    slot: Slot<Snapshot<T>>,
    build: Builder<T>,
  ): Promise<LoadOutcome<Snapshot<T>>> {
    const logCtx = requestContextService.createRequestContext({
      operation: 'unesco.loadDataset',
      additionalContext: { dataset: id },
    });
    const inflight = this.load(id, build, logCtx)
      .then(
        (snapshot): LoadOutcome<Snapshot<T>> => {
          slot.snapshot = snapshot;
          slot.failures = 0;
          slot.nextAttemptAt = 0;
          slot.lastError = undefined;
          logger.info(
            `Loaded ${id} snapshot`,
            withExtra(logCtx, { records: snapshot.records.length, asOf: snapshot.asOf }),
          );
          return { ok: true, snapshot };
        },
        (error: unknown): LoadOutcome<Snapshot<T>> => {
          slot.failures += 1;
          slot.lastError = error;
          // A 429's Retry-After can hold the pacer's gate closed longer than the backoff.
          const waitMs = Math.max(
            Math.min(BACKOFF_BASE_MS * 2 ** (slot.failures - 1), BACKOFF_MAX_MS),
            this.pacer.cooldown.remainingMs,
          );
          slot.nextAttemptAt = this.now() + waitMs;
          const detail = withExtra(logCtx, { failures: slot.failures, nextAttemptInMs: waitMs });
          const err = error instanceof Error ? error : new Error(String(error));
          if (isLicenseChange(error) || !slot.snapshot) {
            logger.error(`Failed to load ${id} snapshot`, err, detail);
          } else {
            // A warning takes no error argument, so the failure's data (a row schema failure's issues) rides in the context.
            logger.warning(
              `Refresh of ${id} failed; serving the previous snapshot. ${err.message}`,
              error instanceof McpError && error.data
                ? withExtra(detail, { error: error.data })
                : detail,
            );
          }
          return { ok: false, error };
        },
      )
      .finally(() => {
        slot.inflight = undefined;
      });
    slot.inflight = inflight;
    return inflight;
  }

  /**
   * The first-load failure every definition declares as `snapshot_unavailable`.
   * `retryable` rides in `data` because it depends on the cause of the failure.
   *
   * A cause a retry cannot fix (`rejectionDetail`) reports `retryable: false`
   * with no `retryAfter`, a message built only from server-side facts, and its
   * own `recovery.hint`, which replaces each definition's declared recovery.
   * Any other cause is transient and carries `retryAfter`: the later of this
   * dataset's backoff and the pacer's shared cooldown gate, which a rate limit
   * on any dataset can close. Both share the backoff, so a call after it
   * re-attempts the load either way.
   */
  private unavailable(id: DatasetId, slot: Slot<unknown>, cause: unknown) {
    const rejection = rejectionDetail(cause);
    if (rejection !== undefined) {
      const title = DATASET_TITLES[id];
      return serviceUnavailable(
        `The ${title} (${id}) could not be loaded from the UNESCO Data Hub: ${rejection}.`,
        {
          reason: 'snapshot_unavailable',
          retryable: false,
          dataset: id,
          recovery: {
            hint: `The UNESCO Data Hub rejected this server's request for the ${title} or served data this server cannot use; calling again fails the same way until the Data Hub changes, so tell the user this dataset is unavailable from this server for now and answer from the other UNESCO datasets where they cover the question.`,
          },
        },
        { cause },
      );
    }
    const waitMs = Math.max(slot.nextAttemptAt - this.now(), this.pacer.cooldown.remainingMs);
    const retryAfter = Math.max(1, Math.ceil(waitMs / 1000));
    const data = { reason: 'snapshot_unavailable', retryable: true, dataset: id, retryAfter };
    const document = cause instanceof McpError ? cause.data?.unreadableDocument : undefined;
    if (document === 'metadata' || document === 'export') {
      return serviceUnavailable(
        `The UNESCO Data Hub returned an unreadable ${document} document for the ${DATASET_TITLES[id]} (${id}); the next load attempt is allowed in ${retryAfter} s.`,
        {
          ...data,
          recovery: {
            hint: `The Data Hub returned an unreadable ${document} document. Wait the number of seconds in retryAfter, then retry this request.`,
          },
        },
        { cause },
      );
    }
    return serviceUnavailable(
      `The UNESCO Data Hub could not be reached to load the ${DATASET_TITLES[id]} (${id}); the next load attempt is allowed in ${retryAfter} s.`,
      data,
      { cause },
    );
  }

  /* -------------------------------------------------------------- */
  /* Load pipeline                                                   */
  /* -------------------------------------------------------------- */

  private load<T>(id: DatasetId, build: Builder<T>, logCtx: RequestContext): Promise<Snapshot<T>> {
    return withRetry(
      async (attempt) => {
        const meta = DatasetMetaSchema.safeParse(
          await this.fetchJson(
            `${BASE_URL}/${id}`,
            { dataset: id, document: 'metadata', maxBytes: METADATA_MAX_BYTES },
            attempt,
            logCtx,
          ),
        );
        if (!meta.success) {
          throw serviceUnavailable(
            `Dataset ${id} metadata did not match the expected document shape.`,
            { dataset: id, unreadableDocument: 'metadata' },
            { cause: meta.error },
          );
        }
        const { data_processed, records_count, license } = meta.data.metas.default;
        if (license !== EXPECTED_LICENSE) {
          throw serviceUnavailable(
            `Dataset ${id} reports license "${license}", not ${EXPECTED_LICENSE}; refusing to serve it until the change is reviewed.`,
            { dataset: id, license, licenseChanged: true, retryable: false },
          );
        }
        const fields = new Set(meta.data.fields.map((field) => field.name));
        const unlisted = EXPORT_FIELDS[id].filter((field) => !fields.has(field));
        const optional: readonly string[] = OPTIONAL_FIELDS[id];
        const missing = unlisted.filter((field) => !optional.includes(field));
        if (missing.length > 0) {
          throw serviceUnavailable(
            `Dataset ${id} metadata no longer lists ${missing.join(', ')}, which this server requires; the export was not requested.`,
            { dataset: id, missingFields: missing, retryable: false },
          );
        }
        const select = EXPORT_FIELDS[id].filter((field) => fields.has(field));
        const exportUrl = `${BASE_URL}/${id}/exports/json?select=${encodeURIComponent(select.join(','))}`;
        const rows = await this.fetchJson(
          exportUrl,
          { dataset: id, document: 'export', maxBytes: EXPORT_MAX_BYTES[id] },
          attempt,
          logCtx,
        );
        if (!Array.isArray(rows)) {
          throw serviceUnavailable(`Dataset ${id} export was not a JSON array.`, {
            dataset: id,
            unreadableDocument: 'export',
          });
        }
        if (rows.length !== records_count) {
          throw serviceUnavailable(
            `Dataset ${id} exported ${rows.length} rows but its metadata reports ${records_count}.`,
            { dataset: id, exported: rows.length, expected: records_count },
          );
        }
        const snapshot = build(
          rows,
          { asOf: data_processed, fields, license, recordsCount: records_count },
          logCtx,
        );
        if (unlisted.length > 0) {
          logger.warning(
            `Loaded ${id} without ${unlisted.join(', ')}: its metadata no longer lists ${unlisted.length === 1 ? 'that field' : 'those fields'}.`,
            withExtra(logCtx, { omittedFields: unlisted }),
          );
        }
        return snapshot;
      },
      {
        maxRetries: 2,
        baseDelayMs: 1_000,
        maxDelayMs: 10_000,
        deadlineMs: LOAD_DEADLINE_MS,
        operation: 'unesco.loadDataset',
        context: logCtx,
      },
    );
  }

  private fetchJson(
    url: string,
    body: BodyBudget,
    attempt: RetryAttempt,
    logCtx: RequestContext,
  ): Promise<unknown> {
    return this.pacer.run(
      async (signal) => {
        const response = await this.get(
          url,
          Math.min(REQUEST_TIMEOUT_MS, attempt.remainingMs),
          withExtra(logCtx, { endpoint: body.document }),
          {
            signal,
            headers: { accept: 'application/json' },
          },
        );
        return readJson(response, body);
      },
      { signal: attempt.signal, maxWaitMs: attempt.remainingMs },
    );
  }

  /* -------------------------------------------------------------- */
  /* Snapshot builders                                               */
  /* -------------------------------------------------------------- */

  private buildHeritage(
    rows: unknown[],
    meta: DatasetMeta,
    logCtx: RequestContext,
  ): HeritageSnapshot {
    const schema = WhcRowSchema.omit(unlistedMask(OPTIONAL_FIELDS.whc001, meta.fields));
    const records: HeritageSite[] = [];
    let unparsed = 0;
    const countMismatches: string[] = [];
    rows.forEach((raw, index) => {
      const { site, componentParts } = mapRow(
        'whc001',
        index,
        parseRow('whc001', schema, raw, index),
        toHeritageSite,
      );
      unparsed += site.components_unparsed;
      if (componentParts !== site.components_total) countMismatches.push(site.id_no);
      records.push(site);
    });
    if (unparsed > 0 || countMismatches.length > 0) {
      logger.warning(
        `whc001: ${unparsed} component entries could not be parsed; ${countMismatches.length} sites list a different number of components than components_count.`,
        withExtra(logCtx, {
          unparsedComponents: unparsed,
          componentCountMismatchSites: countMismatches,
        }),
      );
    }
    return this.index('whc001', records, meta, {
      id: (s) => s.id_no,
      codes: (s) => s.country_codes,
      // In MATCH_TIERS order (search-sites.tool.ts); unreadable entries never reach `components`.
      tiers: (s) => [
        foldTier(s.name, s.names.fr, s.names.es, s.names.ru, s.names.ar, s.names.zh),
        foldTier(...s.components.map((c) => c.name)),
        foldTier(s.description),
        foldTier(s.justification),
      ],
    });
  }

  private buildIntangible(rows: unknown[], meta: DatasetMeta): IntangibleSnapshot {
    const schema = IchRowSchema.omit(unlistedMask(OPTIONAL_FIELDS.ich001, meta.fields));
    const records = rows.map((raw, index) =>
      mapRow(
        'ich001',
        index,
        parseRow('ich001', schema, decodeIchLists(raw), index),
        toIntangibleElement,
      ),
    );
    return this.index('ich001', records, meta, {
      id: (e) => e.ich_ref,
      codes: (e) => e.country_codes,
      tiers: (e) => [
        foldTier(e.name, e.name_fr),
        foldTier(...e.concepts, ...e.concepts_secondary),
        foldTier(e.description),
      ],
    });
  }

  private buildBiosphere(rows: unknown[], meta: DatasetMeta): BiosphereSnapshot {
    const schema = MabRowSchema.omit(unlistedMask(OPTIONAL_FIELDS.mab001, meta.fields));
    const records = rows.map((raw, index) =>
      mapRow('mab001', index, parseRow('mab001', schema, raw, index), toBiosphereReserve),
    );
    return this.index('mab001', records, meta, {
      id: (r) => foldText(r.mab_id),
      codes: (r) => [r.country_code],
      tiers: (r) => [
        foldTier(r.name),
        foldTier(r.introduction),
        foldTier(r.ecological_characteristics, r.socio_economic_characteristics),
      ],
    });
  }

  private buildGeoparks(rows: unknown[], meta: DatasetMeta): GeoparkSnapshot {
    const schema = EgRowSchema.omit(unlistedMask(OPTIONAL_FIELDS.eg0001, meta.fields));
    const records = rows.map((raw, index) =>
      mapRow('eg0001', index, parseRow('eg0001', schema, raw, index), toGeopark),
    );
    return this.index('eg0001', records, meta, {
      id: (g) => g.ugg_id,
      codes: (g) => g.country_codes,
      tiers: (g) => [
        foldTier(g.name),
        foldTier(g.introduction),
        foldTier(g.description, g.sustaining_local_communities),
      ],
    });
  }

  private index<T>(
    dataset: DatasetId,
    records: T[],
    meta: DatasetMeta,
    keys: { id(r: T): string; codes(r: T): readonly string[]; tiers(r: T): string[] },
  ): Snapshot<T> {
    const byId = new Map<string, T>();
    const codes = new Set<string>();
    for (const record of records) {
      const id = keys.id(record);
      if (byId.has(id)) {
        throw serviceUnavailable(`Dataset ${dataset} carries duplicate record id ${id}.`, {
          dataset,
          retryable: false,
        });
      }
      byId.set(id, record);
      for (const code of keys.codes(record)) codes.add(code);
    }
    return {
      dataset,
      records,
      byId,
      codes,
      folded: records.map(keys.tiers),
      asOf: meta.asOf,
      license: meta.license,
      recordsCount: meta.recordsCount,
      loadedAt: this.now(),
    };
  }
}

/** The attribution entry for a loaded snapshot. */
export function sourceOf(snapshot: Snapshot<unknown>): SourceEntry {
  return {
    dataset: snapshot.dataset,
    title: DATASET_TITLES[snapshot.dataset],
    data_as_of: snapshot.asOf,
    license: snapshot.license,
    attribution: datasetAttribution(snapshot.dataset),
  };
}

/**
 * Reads a JSON body chunk by chunk and fails the load, non-retryably, once the
 * decoded bytes pass the budget; leaving the loop cancels the stream. Counting
 * decoded bytes bounds memory whatever the transfer encoding.
 */
async function readJson(
  response: Response,
  { dataset, document, maxBytes }: BodyBudget,
): Promise<unknown> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > maxBytes) {
      throw serviceUnavailable(
        `Dataset ${dataset} ${document} is larger than its ${maxBytes / MiB} MiB budget; the snapshot was not replaced.`,
        { dataset, document, maxBytes, retryable: false },
      );
    }
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

/** Validates one export row against its strict schema; any failure fails the refresh. */
function parseRow<T>(dataset: DatasetId, schema: z.ZodType<T>, raw: unknown, index: number): T {
  const result = schema.safeParse(raw);
  if (result.success) return result.data;
  const issues = result.error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.map(String).join('.') || '(row)'}: ${issue.message}`);
  throw serviceUnavailable(
    `Dataset ${dataset} row ${index} failed validation (${issues.join('; ')}); the snapshot was not replaced.`,
    { dataset, rowIndex: index, issues, retryable: false },
  );
}

/**
 * Maps a validated row, converting a mapper throw into a non-retryable refresh
 * failure. Validation runs before the call, so a schema failure reaches the
 * caller as `parseRow` raised it, with its `issues`.
 */
function mapRow<R, T>(dataset: DatasetId, index: number, row: R, map: (row: R) => T): T {
  try {
    return map(row);
  } catch (error) {
    throw serviceUnavailable(
      `Dataset ${dataset} row ${index} could not be mapped: ${error instanceof Error ? error.message : String(error)}`,
      { dataset, rowIndex: index, retryable: false },
      { cause: error },
    );
  }
}

function isLicenseChange(error: unknown): boolean {
  const data = (error as { data?: { licenseChanged?: unknown } } | undefined)?.data;
  return data?.licenseChanged === true;
}

/**
 * What failed, for a load failure a retry cannot fix: the Data Hub answered a
 * 4xx other than 408, 425, or 429, or the cause carries `data.retryable: false`
 * (a 501, or one of the loader's own refusals: a missing required field, the
 * license, a body budget, a row schema, a row mapper, a duplicate id). Built
 * only from the HTTP status, this server's field names, or fixed text, so no
 * upstream text reaches the caller. `undefined` for a transient cause.
 */
function rejectionDetail(cause: unknown): string | undefined {
  const data = (
    cause as
      | { data?: { missingFields?: unknown; retryable?: unknown; status?: unknown } }
      | undefined
  )?.data;
  const status = typeof data?.status === 'number' ? data.status : undefined;
  const rejected =
    status !== undefined && status >= 400 && status < 500 && !RETRYABLE_4XX.has(status);
  if (!rejected && data?.retryable !== false) return;
  const missing = Array.isArray(data?.missingFields) ? (data.missingFields as string[]) : [];
  if (missing.length > 0) {
    return `the dataset no longer has the field${missing.length > 1 ? 's' : ''} ${missing.join(', ')} this server requires`;
  }
  if (status !== undefined) return `the Data Hub answered HTTP ${status}`;
  return "the data failed one of this server's checks (license, size, or row format)";
}

/** Awaits a never-rejecting load, abandoning the wait (not the load) when `signal` aborts. */
function raceSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    void promise.then((value) => {
      signal.removeEventListener('abort', onAbort);
      resolve(value);
    });
  });
}

/* ------------------------------------------------------------------ */
/* Init/accessor                                                       */
/* ------------------------------------------------------------------ */

let _service: UnescoDataHubService | undefined;

/** Constructs the production service; call from `createApp`'s `setup()`. */
export function initUnescoDataHubService(options?: UnescoDataHubServiceOptions): void {
  _service = new UnescoDataHubService(options);
}

/** The initialized service. */
export function getUnescoDataHubService(): UnescoDataHubService {
  if (!_service) {
    throw new Error(
      'UnescoDataHubService not initialized — call initUnescoDataHubService() in setup()',
    );
  }
  return _service;
}
