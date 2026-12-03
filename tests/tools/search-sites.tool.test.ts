/**
 * @fileoverview Tests for unesco_search_sites: blank-as-unset inputs, the
 * declared error contracts, paging and cursors at any limit up to the ceiling,
 * filters, `near`, keyword tiers, zero-hit notices, facets, row component
 * counts and the coordinates fact, format() parity with structuredContent,
 * CR/LF in upstream text, upstream failure classes, and the enrichment contract
 * on the zero-result and under-cap pages.
 * @module tests/tools/search-sites.tool.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { encodeCursor } from '@cyanheads/mcp-ts-core/utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchSitesTool } from '@/mcp-server/tools/definitions/search-sites.tool.js';
import { makeCursor, readCursor } from '@/services/unesco-datahub/search.js';
import { declaredRecovery } from '../fixtures/contract.js';
import {
  contentFailureCases,
  expectContentFailure,
  settle,
  transportFailureCases,
  withFakeTimers,
} from '../fixtures/failures.js';
import { DATA_AS_OF, httpFailure, transientFailure } from '../fixtures/hub.js';
import { manyWhcRows } from '../fixtures/paging.js';
import {
  COMPONENT_TIER_ROWS,
  componentsList,
  multiPoint,
  NEAR_POINT,
  NEAR_SITE_ROWS,
  WHC_ROWS,
  whcRow,
} from '../fixtures/rows.js';
import {
  allText,
  disposeServiceAfterEach,
  errorOf,
  structured,
  textBlocks,
  useHub,
} from '../fixtures/tool.js';

type SiteRow = z.infer<typeof searchSitesTool.output>['sites'][number];

type SearchOutput = z.infer<typeof searchSitesTool.output> & {
  applied_filters: Record<string, unknown>;
  cap: number;
  facets: {
    category: Record<string, number>;
    criteria: Record<string, number>;
    in_danger: { false: number; true: number };
    region: Record<string, number>;
    top_countries: { code?: string; count: number; name: string }[];
  };
  notice?: string;
  shown: number;
  sources: { attribution: string; dataset: string; license: string }[];
  totalCount: number;
  truncated: boolean;
};

disposeServiceAfterEach();

const search = async (input: Record<string, unknown> = {}) => {
  const result = await runToolContract(searchSitesTool, input as never);
  return { result, out: structured<SearchOutput>(result), text: allText(result) };
};

const ids = (out: SearchOutput) => out.sites.map((s) => s.id_no);
const withCodePoints = (...points: number[]) => String.fromCodePoint(...points);

/** The `fp` the tool computes for a filter set, read back from a real cursor. */
async function cursorFor(input: Record<string, unknown>) {
  const { out } = await search({ ...input, limit: 1 });
  const next = out.next_cursor;
  expect(next, 'expected a next_cursor to read the fingerprint from').toBeDefined();
  return readCursor(next as string, createMockContext() as never);
}

describe('unesco_search_sites — enrichment contract pages', () => {
  beforeEach(() => {
    useHub();
  });

  it('zero-result page: zeroed facets, no truncation, sources and applied filters present', async () => {
    const { out, text } = await search({ query: 'nomatchword' });
    expect(out.sites).toEqual([]);
    expect(out).toMatchObject({ totalCount: 0, shown: 0, cap: 20, truncated: false });
    expect(out.next_cursor).toBeUndefined();
    expect(out.facets).toEqual({
      category: { Cultural: 0, Natural: 0, Mixed: 0 },
      region: {
        Africa: 0,
        'Arab States': 0,
        'Asia and the Pacific': 0,
        'Europe and North America': 0,
        'Latin America and the Caribbean': 0,
      },
      in_danger: { true: 0, false: 0 },
      criteria: { i: 0, ii: 0, iii: 0, iv: 0, v: 0, vi: 0, vii: 0, viii: 0, ix: 0, x: 0 },
      top_countries: [],
    });
    expect(out.sources).toHaveLength(1);
    expect(out.sources[0]).toMatchObject({ dataset: 'whc001', license: 'CC BY-SA 4.0' });
    expect(out.applied_filters).toEqual({
      query: 'nomatchword',
      sort: 'relevance',
      limit: 20,
      include_description: true,
    });
    expect(out.notice).toContain('nomatchword');
    expect(text).toContain('**0 World Heritage sites on this page**');
    expect(text).toContain('Top countries: none');
  });

  it('under-cap page: country DE lists its three sites with no cursor and no truncation', async () => {
    const { out } = await search({ country: 'DE' });
    expect(ids(out).sort()).toEqual(['102', '107', '108']);
    expect(out).toMatchObject({ totalCount: 3, shown: 3, cap: 20, truncated: false });
    expect(out.next_cursor).toBeUndefined();
    expect(out.notice).toBeUndefined();
    expect(out.applied_filters).toMatchObject({
      country: { code: 'DE', name: 'Germany' },
      sort: 'name',
    });
  });
});

describe('unesco_search_sites — blank inputs read as unset', () => {
  beforeEach(() => {
    useHub();
  });

  it('treats every blank optional field, an all-blank near, and an empty criteria list as no filters', async () => {
    const { out } = await search({
      query: '',
      country: '  ',
      category: '',
      region: '',
      criteria: [],
      in_danger: '',
      transboundary: '',
      inscribed_from: '',
      inscribed_to: '',
      near: { latitude: '', longitude: '', radius_km: '' },
      sort: '',
      limit: '',
      cursor: '',
    });
    expect(out.applied_filters).toEqual({ sort: 'name', limit: 20, include_description: true });
    expect(out.totalCount).toBe(WHC_ROWS.length);
    expect(out.sites).toHaveLength(20);
  });

  it('treats a blank criteria string and a blank near string as unset', async () => {
    const { out } = await search({ criteria: '', near: '' });
    expect(out.applied_filters).toEqual({ sort: 'name', limit: 20, include_description: true });
  });

  it('applies the near default radius of 100 km when radius_km is blank', async () => {
    const { out } = await search({ near: { latitude: 48, longitude: 2, radius_km: '' } });
    expect(out.applied_filters.near).toEqual({ latitude: 48, longitude: 2, radius_km: 100 });
  });
});

describe('unesco_search_sites — input normalization and validation', () => {
  beforeEach(() => {
    useHub();
  });

  it.each([
    ['lowercase alpha-2', 'fr', 'FR'],
    ['alpha-3', 'FRA', 'FR'],
    ['lowercase alpha-3', 'deu', 'DE'],
    ['padded', ' de ', 'DE'],
  ])('resolves a %s country', async (_label, country, code) => {
    const { out } = await search({ country });
    expect((out.applied_filters.country as { code: string }).code).toBe(code);
  });

  it('folds category and region spellings and region codes', async () => {
    const { out } = await search({ category: ' natural ', region: 'eur' });
    expect(out.applied_filters).toMatchObject({
      category: 'Natural',
      region: 'Europe and North America',
    });
  });

  it('accepts criteria in numeral, parenthesized, numeric, and digit-string forms', async () => {
    const { out } = await search({ criteria: ['(IV)', 2, '9', ' ii '] });
    expect(out.applied_filters.criteria).toEqual(['ii', 'iv', 'ix']);
  });

  it.each([
    ['limit 0', { limit: 0 }],
    ['limit 10001', { limit: 10_001 }],
    ['limit 2.5', { limit: 2.5 }],
    ['a non-numeric limit', { limit: 'ten' }],
    ['an unknown category', { category: 'Mythic' }],
    ['an unknown region', { region: 'Atlantis' }],
    ['an unknown sort', { sort: 'popularity' }],
    ['an unknown criterion', { criteria: ['xi'] }],
    ['a year below range', { inscribed_from: 1899 }],
    ['a year above range', { inscribed_to: 2101 }],
    ['a query over 200 characters', { query: 'a'.repeat(201) }],
    ['a country over 64 characters', { country: 'a'.repeat(65) }],
    ['a latitude out of range', { near: { latitude: 91, longitude: 0 } }],
    ['a longitude out of range', { near: { latitude: 0, longitude: 181 } }],
    ['a zero radius', { near: { latitude: 0, longitude: 0, radius_km: 0 } }],
    ['a radius over 5000', { near: { latitude: 0, longitude: 0, radius_km: 5001 } }],
    ['an unknown near key', { near: { latitude: 0, longitude: 0, unit: 'mi' } }],
    ['a cursor over 1024 characters', { cursor: 'a'.repeat(1025) }],
  ])('rejects %s as invalid arguments', async (_label, input) => {
    const error = errorOf(await runToolContract(searchSitesTool, input as never));
    expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(error.data?.reason).toBe('invalid_arguments');
  });

  it('rejects a query of more than 16 distinct words, saying to use fewer', async () => {
    const query = Array.from({ length: 17 }, (_, i) => `w${i}`).join(' ');
    const error = errorOf(await runToolContract(searchSitesTool, { query } as never));
    expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(error.message).toContain('at most 16 distinct words');
  });

  it('states the distinct-word limit in the query description', () => {
    expect(searchSitesTool.input.shape.query.description).toContain('at most 16 distinct words');
  });

  it.each([
    [1, 1],
    [20, 20],
    [50, 39],
  ])('accepts limit %i', async (limit, shown) => {
    const { out } = await search({ limit });
    expect(out.cap).toBe(limit);
    expect(out.sites).toHaveLength(shown);
  });
});

describe('unesco_search_sites — declared errors', () => {
  beforeEach(() => {
    useHub();
  });

  it.each(['ZZ', 'Atlantis'])('unknown_country for %s', async (country) => {
    const result = await runToolContract(searchSitesTool, { country });
    const error = errorOf(result);
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toMatchObject({
      reason: 'unknown_country',
      country,
      recovery: { hint: expect.stringContaining('unesco_list_reference') },
    });
    expect(allText(result)).toContain('(reason unknown_country');
  });

  it('invalid_year_range when from is after to', async () => {
    const result = await runToolContract(searchSitesTool, {
      inscribed_from: 2010,
      inscribed_to: 2000,
    });
    const error = errorOf(result);
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data?.reason).toBe('invalid_year_range');
    expect(error.data?.recovery?.hint).toContain('inscribed_from');
    expect(allText(result)).toContain('inscribed_from (2010) is later than inscribed_to (2000)');
  });

  it('accepts equal year bounds', async () => {
    const { out } = await search({ inscribed_from: 2004, inscribed_to: 2004 });
    expect(ids(out)).toEqual(['103']);
  });

  it.each([
    ['relevance without a query', { sort: 'relevance' }],
    ['distance without near', { sort: 'distance' }],
    ['relevance with only a blank query', { sort: 'relevance', query: '  ' }],
  ])('sort_needs_input for %s', async (_label, input) => {
    const error = errorOf(await runToolContract(searchSitesTool, input as never));
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data?.reason).toBe('sort_needs_input');
    expect(error.data?.recovery?.hint).toContain('unesco_search_sites');
  });

  it('cursor_mismatch when the filters change', async () => {
    const cursor = await cursorFor({ country: 'FR' });
    const error = errorOf(
      await runToolContract(searchSitesTool, { country: 'DE', cursor: makeCursorFrom(cursor) }),
    );
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data?.reason).toBe('cursor_mismatch');
  });

  it('cursor_mismatch when the sort changes', async () => {
    const { out } = await search({ limit: 2 });
    const error = errorOf(
      await runToolContract(searchSitesTool, {
        sort: 'inscribed_newest',
        cursor: out.next_cursor,
      }),
    );
    expect(error.data?.reason).toBe('cursor_mismatch');
  });

  it('cursor_mismatch when the cursor was issued for a different data snapshot', async () => {
    const { fp } = await cursorFor({});
    const cursor = makeCursor({ offset: 1, limit: 20, fp, asOf: '2020-01-01T00:00:00+00:00' });
    const error = errorOf(await runToolContract(searchSitesTool, { cursor }));
    expect(error.data?.reason).toBe('cursor_mismatch');
  });

  it('cursor_mismatch for a cursor with no fingerprint', async () => {
    const cursor = encodeCursor({ offset: 5, limit: 20 });
    const error = errorOf(await runToolContract(searchSitesTool, { cursor }));
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data?.reason).toBe('cursor_mismatch');
  });

  it('invalid_cursor, with the declared recovery, for a malformed cursor', async () => {
    const error = errorOf(await runToolContract(searchSitesTool, { cursor: 'garbage' }));
    expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(error.data?.reason).toBe('invalid_cursor');
    expect(error.data?.recovery?.hint).toBe(
      declaredRecovery(searchSitesTool.errors, 'invalid_cursor'),
    );
  });

  it('invalid_cursor, with the declared recovery, for a cursor whose offset is not a whole number', async () => {
    const { fp, asOf } = await cursorFor({});
    const cursor = Buffer.from(JSON.stringify({ offset: 1.5, limit: 20, fp, asOf })).toString(
      'base64url',
    );
    const error = errorOf(await runToolContract(searchSitesTool, { cursor }));
    expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(error.data?.reason).toBe('invalid_cursor');
    expect(error.data?.recovery?.hint).toBe(
      declaredRecovery(searchSitesTool.errors, 'invalid_cursor'),
    );
  });

  it('carries the declared reason on a thrown error when the handler is called directly', async () => {
    await expect(
      searchSitesTool.handler(
        searchSitesTool.input.parse({ country: 'ZZ' }),
        createMockContext({ errors: searchSitesTool.errors }),
      ),
    ).rejects.toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'unknown_country' },
    });
  });

  it('accepts a code that no record carries and reports a zero-hit notice', async () => {
    const { out } = await search({ country: 'AQ' });
    expect(out.totalCount).toBe(0);
    expect(out.notice).toContain('No World Heritage site lists AQ (Antarctica)');
  });
});

/** Re-encodes a decoded cursor state so a test can hand it to a different filter set. */
function makeCursorFrom(state: { asOf: string; fp: string; offset: number }): string {
  return makeCursor({ ...state, limit: 20 });
}

describe('unesco_search_sites — paging', () => {
  beforeEach(() => {
    useHub();
  });

  it('returns 20 of 39 with a next_cursor and a continuation notice on page 1', async () => {
    const { out, text } = await search();
    expect(out.sites).toHaveLength(20);
    expect(out).toMatchObject({ totalCount: 39, shown: 20, cap: 20, truncated: true });
    expect(out.next_cursor).toBeDefined();
    expect(out.notice).toBe('Showing results 1–20 of 39; pass next_cursor to continue.');
    expect(text).toContain(`Next cursor: ${out.next_cursor}`);
  });

  it('walks every page to 39 unique ids in name order', async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const { out } = await search({ cursor });
      seen.push(...ids(out));
      cursor = out.next_cursor;
      pages += 1;
      if (cursor) expect(out.truncated).toBe(true);
      else expect(out.truncated).toBe(false);
    } while (cursor && pages < 10);
    expect(pages).toBe(2);
    expect(new Set(seen).size).toBe(39);
    const gridwick = Array.from({ length: 30 }, (_, i) => String(201 + i));
    expect(seen).toEqual([
      '101', // Alderfen
      '102', // Brindle
      ...gridwick,
      '105', // Hollowmere
      '107', // Lantern
      '109', // Manyparts
      '106', // Orchard
      '108', // Reedhaven
      '103', // Tarnwick
      '104', // Vessel
    ]);
  });

  it('accepts a changed limit mid-walk and continues from the cursor offset', async () => {
    const first = await search({ limit: 5 });
    const second = await search({ limit: 10, cursor: first.out.next_cursor });
    expect(ids(second.out)).toHaveLength(10);
    expect(second.out.notice).toBe('Showing results 6–15 of 39; pass next_cursor to continue.');
    const all = await search({ limit: 15 });
    expect([...ids(first.out), ...ids(second.out)]).toEqual(ids(all.out));
  });

  it('ends the last page without a cursor or a continuation notice', async () => {
    const first = await search();
    const last = await search({ cursor: first.out.next_cursor });
    expect(last.out.sites).toHaveLength(19);
    expect(last.out).toMatchObject({ truncated: false, shown: 19, totalCount: 39 });
    expect(last.out.next_cursor).toBeUndefined();
    expect(last.out.notice).toBeUndefined();
  });

  it('reports a cursor past the end with the past-the-last notice', async () => {
    const { fp, asOf } = await cursorFor({});
    const cursor = makeCursor({ offset: 100, limit: 20, fp, asOf });
    const { out } = await search({ cursor });
    expect(out.sites).toEqual([]);
    expect(out).toMatchObject({ totalCount: 39, shown: 0, truncated: false });
    expect(out.notice).toBe(
      'The cursor is past the last of 39 results. Call unesco_search_sites without cursor to start over.',
    );
    expect(asOf).toBe(DATA_AS_OF);
  });

  it('shows a truncated page notice to content-only clients', async () => {
    const { text } = await search({ limit: 3 });
    expect(text).toContain('**truncated:** true');
    expect(text).toContain('Showing results 1–3 of 39; pass next_cursor to continue.');
  });
});

describe('unesco_search_sites — limit above 50 served as requested', () => {
  beforeEach(() => {
    useHub({ rows: { whc001: manyWhcRows(120) } });
  });

  /** The ids of Loomvale results `from`–`to` (1-based), which name order serves in id order. */
  const results = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => String(3000 + from + i));

  it('serves limit 100 as a 100-row page, cap and applied limit 100, naming no per-call cap', async () => {
    const { out, text } = await search({ limit: 100 });
    expect(ids(out)).toEqual(results(1, 100));
    expect(out).toMatchObject({ totalCount: 120, shown: 100, cap: 100, truncated: true });
    expect(out.applied_filters.limit).toBe(100);
    expect(out.next_cursor).toBeDefined();
    expect(out.notice).toBe('Showing results 1–100 of 120; pass next_cursor to continue.');
    expect(text).toContain(out.notice as string);
    expect(text.split('\n')).toContain('- limit: 100');
    expect(text).not.toContain('per-call cap');
  });

  it.each([120, 121, 10_000])(
    'returns the whole match of 120 on one page at limit %i, with no cursor and no notice',
    async (limit) => {
      const { out, text } = await search({ limit });
      expect(ids(out)).toEqual(results(1, 120));
      expect(out).toMatchObject({ totalCount: 120, shown: 120, cap: limit, truncated: false });
      expect(out.applied_filters.limit).toBe(limit);
      expect(out.next_cursor).toBeUndefined();
      expect(out.notice).toBeUndefined();
      expect(text).not.toContain('Next cursor:');
      expect(text).not.toContain('per-call cap');
    },
  );

  it('continues a cursor from its offset with the limit of each call, to the last page', async () => {
    const first = await search({ limit: 60 });
    expect(ids(first.out)).toEqual(results(1, 60));
    const second = await search({ limit: 55, cursor: first.out.next_cursor });
    expect(ids(second.out)).toEqual(results(61, 115));
    expect(second.out).toMatchObject({ shown: 55, cap: 55, truncated: true });
    expect(second.out.notice).toBe('Showing results 61–115 of 120; pass next_cursor to continue.');
    const last = await search({ limit: 100, cursor: second.out.next_cursor });
    expect(ids(last.out)).toEqual(results(116, 120));
    expect(last.out).toMatchObject({ shown: 5, cap: 100, truncated: false });
    expect(last.out.next_cursor).toBeUndefined();
    expect(last.out.notice).toBeUndefined();
  });

  it('continues a cursor minted at offset 50 with limit 50 as results 51–110 under limit 60', async () => {
    const { fp, asOf } = await cursorFor({});
    const cursor = makeCursor({ offset: 50, limit: 50, fp, asOf });
    const { out } = await search({ limit: 60, cursor });
    expect(ids(out)).toEqual(results(51, 110));
    expect(out).toMatchObject({ shown: 60, cap: 60, truncated: true });
    expect(out.notice).toBe('Showing results 51–110 of 120; pass next_cursor to continue.');
  });

  it('still rejects the cursor of a 100-row page when a filter changes', async () => {
    const first = await search({ limit: 100 });
    const error = errorOf(
      await runToolContract(searchSitesTool, {
        limit: 100,
        inscribed_from: 1990,
        cursor: first.out.next_cursor,
      } as never),
    );
    expect(error.data?.reason).toBe('cursor_mismatch');
  });

  it('rejects limit 10001, naming the 10000 ceiling', async () => {
    const error = errorOf(await runToolContract(searchSitesTool, { limit: 10_001 } as never));
    expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(error.data?.reason).toBe('invalid_arguments');
    expect(error.message).toContain('10000');
  });
});

describe('unesco_search_sites — filters', () => {
  beforeEach(() => {
    useHub();
  });

  it.each([
    ['country FR', { country: 'FR' }, 32],
    ['country DE', { country: 'DE' }, 3],
    ['country PL (through the transboundary site)', { country: 'PL' }, 1],
    ['country by alpha-3', { country: 'POL' }, 1],
    ['category Natural', { category: 'Natural' }, 1],
    ['category Mixed', { category: 'Mixed' }, 1],
    ['category Cultural', { category: 'Cultural' }, 37],
    ['in_danger true', { in_danger: true }, 1],
    ['in_danger false', { in_danger: false }, 38],
    ['transboundary true', { transboundary: true }, 1],
    ['transboundary false', { transboundary: false }, 38],
    ['region Africa', { region: 'Africa' }, 1],
    ['region Europe and North America by code', { region: 'EUR' }, 35],
    ['criteria vi', { criteria: ['vi'] }, 2],
    ['criteria iv and ii', { criteria: ['iv', 'ii'] }, 1],
    ['criteria ii and vi (no site has both)', { criteria: ['ii', 'vi'] }, 0],
    ['years 2000–2010', { inscribed_from: 2000, inscribed_to: 2010 }, 5],
    ['years 2001–2003', { inscribed_from: 2001, inscribed_to: 2003 }, 2],
    ['from 2004 only', { inscribed_from: 2004 }, 3],
    ['to 1980 only', { inscribed_to: 1980 }, 2],
  ])('%s matches the expected number of sites', async (_label, input, total) => {
    const { out } = await search({ ...input, limit: 50 });
    expect(out.totalCount).toBe(total);
    expect(out.sites).toHaveLength(total);
  });

  it('identifies the sites behind the small filters', async () => {
    expect(ids((await search({ country: 'DE' })).out)).toEqual(['102', '107', '108']);
    expect(ids((await search({ country: 'PL' })).out)).toEqual(['102']);
    expect(ids((await search({ category: 'Mixed' })).out)).toEqual(['106']);
    expect(ids((await search({ in_danger: true })).out)).toEqual(['102']);
    expect(ids((await search({ criteria: ['iv', 'ii'] })).out)).toEqual(['101']);
    expect(ids((await search({ inscribed_from: 2001, inscribed_to: 2003 })).out)).toEqual([
      '108',
      '104',
    ]);
  });

  it('marks (vi) as inferred on the sites that carry it and lists it in criteria order', async () => {
    const { out } = await search({ criteria: ['vi'] });
    expect(ids(out).sort()).toEqual(['103', '104']);
    for (const site of out.sites) expect(site.criteria_inferred).toEqual(['vi']);
    const mixed = out.sites.find((s) => s.id_no === '104');
    expect(mixed?.criteria).toEqual(['i', 'iii', 'vi']);
  });

  it('adds the (vi) inference notice and a continuation on a truncated page', async () => {
    const { out } = await search({ criteria: ['vi'], limit: 1 });
    expect(out.totalCount).toBe(2);
    expect(out.notice).toContain('names it for 2 sites');
    expect(out.notice).toContain('Showing results 1–1 of 2; pass next_cursor to continue.');
    expect(out.truncated).toBe(true);
  });

  it('keeps the (vi) notice without a continuation when the page holds every hit', async () => {
    const { out } = await search({ criteria: ['vi'] });
    expect(out.notice).toContain('names it for 2 sites');
    expect(out.notice).not.toContain('pass next_cursor');
    expect(out.truncated).toBe(false);
  });

  it('omits danger_listed_year, area and coordinates from rows that lack them', async () => {
    const { out } = await search({ query: 'hollowmere' });
    const [site] = out.sites;
    expect(site).toMatchObject({ id_no: '105', in_danger: false });
    for (const key of ['danger_listed_year', 'area_hectares', 'latitude', 'longitude']) {
      expect(site, key).not.toHaveProperty(key);
    }
  });

  it('reports the Danger-list year for a listed site', async () => {
    const { out } = await search({ in_danger: true });
    expect(out.sites[0]).toMatchObject({ id_no: '102', danger_listed_year: 2015 });
  });
});

describe('unesco_search_sites — sort', () => {
  beforeEach(() => {
    useHub();
  });

  it('inscribed_newest orders by year descending and breaks ties on id', async () => {
    const { out } = await search({ sort: 'inscribed_newest', limit: 3 });
    expect(ids(out)).toEqual(['106', '109', '103']);
  });

  it('inscribed_oldest orders by year ascending and breaks ties on id', async () => {
    const { out } = await search({ sort: 'inscribed_oldest', limit: 3 });
    expect(ids(out)).toEqual(['201', '221', '202']);
  });

  it('area_largest puts sites without an area last', async () => {
    const { out } = await search({ sort: 'area_largest', limit: 50 });
    expect(ids(out).slice(0, 3)).toEqual(['102', '106', '101']);
    expect(ids(out).slice(-2)).toEqual(['103', '105']);
  });

  it('danger_listed_newest puts the listed site first and the rest by id', async () => {
    const { out } = await search({ sort: 'danger_listed_newest', limit: 3 });
    expect(ids(out)).toEqual(['102', '101', '103']);
  });

  it('echoes the resolved default sort in applied_filters', async () => {
    expect((await search()).out.applied_filters.sort).toBe('name');
    expect((await search({ query: 'alderfen' })).out.applied_filters.sort).toBe('relevance');
    expect((await search({ near: { latitude: 48, longitude: 2 } })).out.applied_filters.sort).toBe(
      'distance',
    );
    expect(
      (await search({ query: 'alderfen', near: { latitude: 48, longitude: 2 } })).out
        .applied_filters.sort,
    ).toBe('relevance');
  });

  it('honors an explicit sort over the default', async () => {
    const { out } = await search({ query: 'synthetic', sort: 'inscribed_newest', limit: 1 });
    expect(out.applied_filters.sort).toBe('inscribed_newest');
    expect(ids(out)).toEqual(['106']);
  });
});

describe('unesco_search_sites — near', () => {
  beforeEach(() => {
    useHub();
  });

  it('returns sites within the radius, nearest first, with distances', async () => {
    const { out } = await search({
      near: { latitude: 48, longitude: 2, radius_km: 100 },
      limit: 50,
    });
    expect(out.totalCount).toBe(31);
    expect(out.sites[0]).toMatchObject({ id_no: '101', distance_km: 0 });
    const distances = out.sites.map((s) => s.distance_km as number);
    expect(distances).toEqual([...distances].sort((a, b) => a - b));
    expect(Math.max(...distances)).toBeLessThanOrEqual(100);
    expect(out.applied_filters.near).toEqual({ latitude: 48, longitude: 2, radius_km: 100 });
  });

  it('widens with the radius, still leaving out 103 (its one component lies beyond it) and 105 (no point at all)', async () => {
    const { out } = await search({
      near: { latitude: 48, longitude: 2, radius_km: 5000 },
      limit: 50,
    });
    expect(out.totalCount).toBe(36);
    expect(ids(out)).not.toContain('103');
    expect(ids(out)).not.toContain('105');
  });

  it('applies the 100 km default radius', async () => {
    const { out } = await search({ near: { latitude: 48, longitude: 2 }, limit: 50 });
    expect(out.totalCount).toBe(31);
  });

  it('renders the distance in format()', async () => {
    const { text } = await search({ near: { latitude: 48, longitude: 2 }, limit: 1 });
    expect(text).toContain('Distance: 0 km');
    expect(text).toContain('- near: 48, 2 within 100 km');
  });

  it('carries the near point through the cursor fingerprint', async () => {
    const first = await search({ near: { latitude: 48, longitude: 2 }, limit: 2 });
    const error = errorOf(
      await runToolContract(searchSitesTool, {
        near: { latitude: 49, longitude: 2 },
        cursor: first.out.next_cursor,
      }),
    );
    expect(error.data?.reason).toBe('cursor_mismatch');
  });
});

describe('unesco_search_sites — near over representative points and components', () => {
  beforeEach(() => {
    useHub({ rows: { whc001: NEAR_SITE_ROWS } });
  });

  const near = (radius_km: number) => ({ near: { ...NEAR_POINT, radius_km } });
  const row = (out: SearchOutput, id: string) => out.sites.find((s) => s.id_no === id) as SiteRow;

  it('keeps the representative point as the row coordinates and never matches a site with no point at all', async () => {
    const { out } = await search({ ...near(5000), limit: 50 });
    expect(row(out, '505')).toMatchObject({ latitude: 60.02, longitude: 5, distance_km: 2.2 });
    expect(ids(out)).not.toContain('503');
  });

  it('matches a serial site through a component when its representative point is out of range', async () => {
    const { out } = await search(near(30));
    expect(row(out, '501')).toMatchObject({
      latitude: 10,
      longitude: 10,
      distance_km: 5.6,
      nearest_component: {
        ref: '501-002',
        name: 'Quayside Lodge',
        latitude: 60.05,
        longitude: 5,
      },
    });
  });

  it('matches a site with components and no representative point through them', async () => {
    const { out } = await search(near(30));
    const site = row(out, '502');
    expect(site).toMatchObject({ distance_km: 3.3 });
    expect(site.nearest_component).toEqual({ ref: '502-002', latitude: 59.97, longitude: 5 });
    expect(site).not.toHaveProperty('latitude');
    expect(site).not.toHaveProperty('longitude');
  });

  it('sorts by the nearest point and reports the nearer distance for a site its representative point already matched', async () => {
    const { out } = await search(near(30));
    expect(out.totalCount).toBe(5);
    expect(out.sites.map((s) => [s.id_no, s.distance_km])).toEqual([
      ['505', 2.2],
      ['502', 3.3],
      ['507', 4.4],
      ['501', 5.6],
      ['506', 11.1],
    ]);
    expect(row(out, '507').nearest_component).toEqual({
      ref: '507-001',
      name: 'Gatehouse',
      latitude: 60.04,
      longitude: 5,
    });
  });

  it('names a component only when it is strictly nearer than the representative point before rounding', async () => {
    const { out } = await search(near(50));
    expect(row(out, '507')).toHaveProperty('nearest_component');
    expect(row(out, '504')).toMatchObject({ distance_km: 33.4 });
    expect(row(out, '504')).not.toHaveProperty('nearest_component'); // component on the point
    expect(row(out, '505')).not.toHaveProperty('nearest_component'); // point nearer
    expect(row(out, '506')).toMatchObject({
      distance_km: 11.1,
      nearest_component: { ref: '506-001', name: 'Close Second', latitude: 60.0997, longitude: 5 },
    }); // 11.086 km against the point's 11.119: a tie once rounded, nearer before
  });

  it('matches at the radius edge on the unrounded distance and never shows a distance past radius_km', async () => {
    const { result, out } = await search(near(11.09));
    expect(out.totalCount).toBe(5);
    expect(out.facets.category).toEqual({ Cultural: 5, Natural: 0, Mixed: 0 });
    expect(ids(out)).toEqual(['505', '502', '507', '501', '506']);
    expect(row(out, '506')).toMatchObject({
      distance_km: 11.09,
      nearest_component: { ref: '506-001' },
    });
    expect(allText(result)).toContain(
      'Distance: 11.09 km (component 506-001 Close Second at 60.0997, 5)',
    );
  });

  it('leaves out a site whose nearest point lies past radius_km by less than the 0.1 km display step', async () => {
    const { out } = await search(near(2.2)); // 505's point is 2.224 km away
    expect(out.totalCount).toBe(0);
    expect(out.sites).toEqual([]);
    expect(out.notice).toBe(
      "No site's representative point or component lies within 2.2 km of (60, 5), and 1 site has no coordinates at all, so it never matches near. Increase radius_km.",
    );
    const inside = await search(near(2.224));
    expect(inside.out.sites.map((s) => [s.id_no, s.distance_km])).toEqual([['505', 2.2]]);
  });

  const spacingSite = (id: string, lat: number) =>
    whcRow({
      id_no: id,
      name_en: `Spacing Site ${id}`,
      coordinates: multiPoint([5, lat]),
      components_count: 0,
      components_list: null,
    });
  const SPACING_ROWS = [
    spacingSite('610', 60.1),
    spacingSite('611', 60.0997),
    spacingSite('612', 60.0997),
  ];

  it.each([
    ['in id_no order', SPACING_ROWS],
    ['in reverse id_no order', [...SPACING_ROWS].reverse()],
  ])(
    'orders by unrounded distance, with id_no breaking exact ties only (rows %s)',
    async (_label, rows) => {
      useHub({ rows: { whc001: rows } });
      const { out } = await search(near(30));
      expect(out.sites.map((s) => [s.id_no, s.distance_km])).toEqual([
        ['611', 11.1],
        ['612', 11.1],
        ['610', 11.1],
      ]);
    },
  );

  const EAST_PART = { name: 'East Part', ref: '620-001', latitude: 60, longitude: 5.1 };
  const WEST_PART = { name: 'West Part', ref: '620-002', latitude: 60, longitude: 4.9 };

  it.each([
    ['620-001', [EAST_PART, WEST_PART]],
    ['620-002', [WEST_PART, EAST_PART]],
  ])(
    'names the earlier of two components exactly as near (%s listed first)',
    async (earlier, parts) => {
      useHub({
        rows: {
          whc001: [
            whcRow({
              id_no: '620',
              name_en: 'Twin Parts Site',
              coordinates: null,
              components_count: 2,
              components_list: componentsList(parts),
            }),
          ],
        },
      });
      const { out } = await search(near(30));
      expect(row(out, '620')).toMatchObject({ nearest_component: { ref: earlier } });
    },
  );

  it('names the component on the distance fact in format(), by ref alone when it has no name', async () => {
    const { result, out } = await search(near(30));
    const lines = (textBlocks(result)[0] ?? '').split('\n');
    const factsOf = (id: string) => {
      const heading = lines.findIndex((l) => l.endsWith(`(id_no ${id})`));
      return lines[heading + 1] ?? '';
    };
    expect(factsOf('501')).toContain(
      '· Coordinates: 10, 10 · Components: 3 · Distance: 5.6 km (component 501-002 Quayside Lodge at 60.05, 5)',
    );
    expect(factsOf('502')).toContain(
      '· Coordinates: per component (unesco_get_site lists them) · Components: 2 · Distance: 3.3 km (component 502-002 at 59.97, 5)',
    );
    expect(factsOf('505')).toMatch(/· Distance: 2\.2 km$/);
    expect(out.sites).toHaveLength(5);
  });

  it('pages the component matches by distance, with a continuation notice, and reports a cursor past the end', async () => {
    const first = await search({ ...near(30), limit: 2 });
    expect(ids(first.out)).toEqual(['505', '502']);
    expect(first.out).toMatchObject({ totalCount: 5, shown: 2, cap: 2, truncated: true });
    expect(first.out.notice).toBe('Showing results 1–2 of 5; pass next_cursor to continue.');
    const second = await search({ ...near(30), limit: 2, cursor: first.out.next_cursor });
    expect(ids(second.out)).toEqual(['507', '501']);
    expect(second.out.sites.map((s) => s.nearest_component?.ref)).toEqual(['507-001', '501-002']);
    const last = await search({ ...near(30), limit: 2, cursor: second.out.next_cursor });
    expect(ids(last.out)).toEqual(['506']);
    expect(last.out.next_cursor).toBeUndefined();
    const { fp, asOf } = await cursorFor(near(30));
    const past = await search({
      ...near(30),
      cursor: makeCursor({ offset: 10, limit: 20, fp, asOf }),
    });
    expect(past.out.sites).toEqual([]);
    expect(past.out.notice).toBe(
      'The cursor is past the last of 5 results. Call unesco_search_sites without cursor to start over.',
    );
  });

  it('counts the component matches in the facets and in the single-removal fragment', async () => {
    const { out } = await search(near(30));
    expect(out.facets.category).toEqual({ Cultural: 5, Natural: 0, Mixed: 0 });
    const combined = await search({ ...near(30), category: 'Natural' });
    expect(combined.out.totalCount).toBe(0);
    expect(combined.out.notice).toContain('Removing category alone would match 5 sites.');
  });

  it('advertises nearest_component with the unesco_get_site component shape', () => {
    const json = z.toJSONSchema(searchSitesTool.output, { io: 'output' }) as unknown as {
      properties: {
        sites: {
          items: {
            properties: Record<
              string,
              { properties?: Record<string, unknown>; required?: string[] }
            >;
            required: string[];
          };
        };
      };
    };
    const rowSchema = json.properties.sites.items;
    expect(rowSchema.required).not.toContain('nearest_component');
    expect(Object.keys(rowSchema.properties.nearest_component?.properties ?? {}).sort()).toEqual([
      'latitude',
      'longitude',
      'name',
      'ref',
    ]);
    expect(rowSchema.properties.nearest_component?.required?.sort()).toEqual([
      'latitude',
      'longitude',
      'ref',
    ]);
    expect(searchSitesTool.input.shape.near.description).toContain('component');
  });
});

describe('unesco_search_sites — near over the GeoJSON coordinates UNESCO exports', () => {
  /** A serial site exported as UNESCO does: one MultiPoint position per component, in list order. */
  const SERIAL_PARTS = [
    { name: 'North Hall', ref: '701rev-001', latitude: 61, longitude: 5 },
    { name: 'Quay House', ref: '701rev-002', latitude: 60.05, longitude: 5 },
    { name: 'South Hall', ref: '701rev-003', latitude: 59, longitude: 5 },
  ];
  const ROWS = [
    whcRow({
      id_no: '701',
      name_en: 'Serial Halls',
      coordinates: multiPoint(
        ...SERIAL_PARTS.map((p): [number, number] => [p.longitude, p.latitude]),
      ),
      components_count: 3,
      components_list: componentsList(SERIAL_PARTS),
    }),
    whcRow({
      id_no: '702',
      name_en: 'Single Hall',
      coordinates: multiPoint([5, 60.2]),
      components_count: 1,
      components_list: componentsList([
        { name: 'Single Hall', ref: '702-001', latitude: 60.2, longitude: 5 },
      ]),
    }),
    whcRow({
      id_no: '703',
      name_en: 'Unlocated Hall',
      coordinates: null,
      components_count: 0,
      components_list: '[]',
    }),
  ];

  beforeEach(() => {
    useHub({ rows: { whc001: ROWS } });
  });

  it('matches a multi-point site through its component, with no representative point', async () => {
    const { result, out } = await search({ near: { ...NEAR_POINT, radius_km: 30 } });
    expect(out.totalCount).toBe(2);
    expect(out.sites.map((s) => [s.id_no, s.distance_km])).toEqual([
      ['701', 5.6],
      ['702', 22.2],
    ]);
    const serial = out.sites[0] as SiteRow;
    expect(serial).not.toHaveProperty('latitude');
    expect(serial).not.toHaveProperty('longitude');
    expect(serial.nearest_component).toEqual(SERIAL_PARTS[1]);
    expect(out.sites[1]).toMatchObject({ latitude: 60.2, longitude: 5 });
    const text = textBlocks(result)[0] ?? '';
    expect(text).toContain(
      '· Coordinates: per component (unesco_get_site lists them) · Components: 3 · Distance: 5.6 km (component 701rev-002 Quay House at 60.05, 5)',
    );
    expect(text).toContain('· Coordinates: 60.2, 5 · Components: 1 · Distance: 22.2 km');
  });

  it('counts only the site with neither a point nor a component as never matching near', async () => {
    const { out, text } = await search({ near: { latitude: 0, longitude: -160, radius_km: 10 } });
    expect(out.totalCount).toBe(0);
    const notice =
      "No site's representative point or component lies within 10 km of (0, -160), and 1 site has no coordinates at all, so it never matches near. Increase radius_km.";
    expect(out.notice).toBe(notice);
    expect(text).toContain(notice);
  });
});

describe('unesco_search_sites — keyword tiers', () => {
  beforeEach(() => {
    useHub();
  });

  it('matches a name word and reports the name tier', async () => {
    const { out } = await search({ query: 'alderfen' });
    expect(ids(out)).toEqual(['101']);
    expect(out.sites[0]?.matched_in).toBe('name');
  });

  it('matches a description word and reports the description tier', async () => {
    const { out } = await search({ query: 'walled' });
    expect(ids(out)).toEqual(['101']);
    expect(out.sites[0]?.matched_in).toBe('description');
  });

  it('matches a justification word and reports the justification tier', async () => {
    const { out } = await search({ query: 'exchange' });
    expect(ids(out)).toEqual(['101']);
    expect(out.sites[0]?.matched_in).toBe('justification');
  });

  it('accumulates words across tiers and reports the deepest tier needed', async () => {
    expect((await search({ query: 'alderfen walled' })).out.sites[0]?.matched_in).toBe(
      'description',
    );
    expect((await search({ query: 'alderfen walled exchange' })).out.sites[0]?.matched_in).toBe(
      'justification',
    );
    expect((await search({ query: 'exchange alderfen' })).out.sites[0]?.matched_in).toBe(
      'justification',
    );
  });

  it('requires every word: one unmatched word yields no hits', async () => {
    const { out } = await search({ query: 'alderfen nomatchword' });
    expect(out.totalCount).toBe(0);
  });

  it('never matches a word that appears only in a description translation', async () => {
    for (const query of ['fortifiee', 'ciudad', 'крепость', '城墙']) {
      const { out } = await search({ query });
      expect(out.totalCount, query).toBe(0);
    }
    const { out } = await search({ query: 'walled' });
    expect(out.sites[0]).toMatchObject({
      id_no: '101',
      description: 'A synthetic walled town used as test data.',
      matched_in: 'description',
    });
    expect(out.sites[0]).not.toHaveProperty('description_language');
    expect(out.sites[0]).not.toHaveProperty('description_translations');
  });

  it('matches a non-English name and folds accents and case', async () => {
    const { out } = await search({ query: 'VIEILLE' });
    expect(ids(out)).toEqual(['101']);
    const accented = await search({ query: 'foret frontaliere' });
    expect(ids(accented.out)).toEqual(['102']);
    const withAccents = await search({ query: 'Forêt Frontalière' });
    expect(ids(withAccents.out)).toEqual(['102']);
  });

  it('matches a CJK word as a substring', async () => {
    const { out } = await search({ query: withCodePoints(0x5fb7, 0x82ac) });
    expect(ids(out)).toEqual(['101']);
    expect(out.sites[0]?.matched_in).toBe('name');
  });

  it('does not match a fragment that is not the start of a word', async () => {
    expect((await search({ query: 'fen' })).out.totalCount).toBe(0);
    expect((await search({ query: 'alder' })).out.totalCount).toBe(1);
  });

  it('answers a word repeated, or folded from repeated compatibility characters, as the single word', async () => {
    const single = await search({ query: 'a', limit: 50 });
    expect(single.out.totalCount).toBeGreaterThan(0);
    const repeated = [
      Array.from({ length: 100 }, () => 'a').join(' '),
      withCodePoints(...Array.from({ length: 200 }, () => 0x249c)),
    ];
    for (const query of repeated) {
      const { out } = await search({ query, limit: 50 });
      expect(out.totalCount).toBe(single.out.totalCount);
      expect(out.sites).toEqual(single.out.sites);
    }
  });

  it('ranks by tier before name, whatever the alphabetical order', async () => {
    const rows = [
      whcRow({
        id_no: '301',
        name_en: 'Zephyr Point',
        short_description_en: 'Plain text.',
        justification_en: null,
      }),
      whcRow({
        id_no: '302',
        name_en: 'Aaa Site',
        short_description_en: 'Grounds near the zephyr coast.',
        justification_en: null,
      }),
      whcRow({
        id_no: '303',
        name_en: 'Bbb Site',
        short_description_en: 'Plain text.',
        justification_en: 'Criterion (iv): a zephyr ensemble.',
      }),
    ];
    useHub({ rows: { whc001: rows } });
    const { out } = await search({ query: 'zephyr' });
    expect(out.sites.map((s) => [s.id_no, s.matched_in])).toEqual([
      ['301', 'name'],
      ['302', 'description'],
      ['303', 'justification'],
    ]);
    const byName = await search({ query: 'zephyr', sort: 'name' });
    expect(ids(byName.out)).toEqual(['302', '303', '301']);
  });

  it('breaks a relevance tie on name, then id', async () => {
    useHub({
      rows: {
        whc001: [
          whcRow({ id_no: '312', name_en: 'Twin Ridge' }),
          whcRow({ id_no: '311', name_en: 'Twin Ridge' }),
          whcRow({ id_no: '310', name_en: 'Twin Alpha' }),
        ],
      },
    });
    const { out } = await search({ query: 'twin' });
    expect(ids(out)).toEqual(['310', '311', '312']);
  });

  it('carries the query into applied_filters as given', async () => {
    const { out } = await search({ query: '  Alderfen  ' });
    expect(out.applied_filters.query).toBe('Alderfen');
  });
});

describe('unesco_search_sites — component name tier', () => {
  beforeEach(() => {
    useHub({ rows: { whc001: COMPONENT_TIER_ROWS } });
  });

  const row = (out: SearchOutput, id: string) => out.sites.find((s) => s.id_no === id) as SiteRow;
  const refs = (site: SiteRow | undefined) => site?.matched_components?.map((c) => c.ref);
  const VELKARO = { ref: '801-002', name: 'Velkaro Hall, Brask', latitude: 60.2, longitude: 25 };
  /** 805's twelve readable `fort` components in UNESCO order. */
  const FORTS = [
    '001',
    '003',
    '005',
    '006',
    '008',
    '009',
    '010',
    '011',
    '012',
    '013',
    '014',
    '016',
  ];

  it('finds a site by a component its own names and text never mention', async () => {
    const hall = await search({ query: 'Velkaro Hall' });
    expect(hall.out.totalCount).toBe(1);
    expect(hall.out.sites[0]).toMatchObject({
      id_no: '801',
      matched_in: 'component',
      matched_components: [VELKARO],
      matched_components_total: 1,
    });
    const tarvel = await search({ query: 'tarvel' });
    expect(tarvel.out.sites.map((s) => [s.id_no, s.matched_in, refs(s)])).toEqual([
      ['802', 'component', ['802-018']],
    ]);
  });

  it('matches a property when separate components supply different query words', async () => {
    const { out } = await search({ query: 'Orsk Tarvel' });
    expect(ids(out)).toEqual(['802']);
    expect(out.sites[0]?.matched_in).toBe('component');
    expect(refs(out.sites[0])).toEqual(['802-017', '802-018']);
  });

  it('ranks a component match above sites that hold the words only in a statement', async () => {
    const { out } = await search({ query: 'unity chapel' });
    expect(out.sites.map((s) => [s.id_no, s.matched_in, refs(s)])).toEqual([
      ['803', 'component', ['803rev-001']],
      ['804', 'justification', undefined],
    ]);
    expect(row(out, '804')).not.toHaveProperty('matched_components_total');
    const byName = await search({ query: 'unity chapel', sort: 'name' });
    expect(ids(byName.out)).toEqual(['804', '803']);
  });

  it('keeps matched_in name and lists no components when every word matches the names', async () => {
    for (const [query, id] of [
      ['aldenmoor', '801'],
      ['aldenmoor works', '801'],
      ['hall of records', '812'],
      ['lakeside', '804'],
    ] as const) {
      const { out } = await search({ query });
      expect(ids(out), query).toEqual([id]);
      expect(out.sites[0]?.matched_in, query).toBe('name');
      expect(out.sites[0], query).not.toHaveProperty('matched_components');
      expect(out.sites[0], query).not.toHaveProperty('matched_components_total');
    }
  });

  it('reports component for a name word plus a component word, listing only what the component word matched', async () => {
    const { out } = await search({ query: 'aldenmoor velkaro' });
    expect(out.sites).toHaveLength(1);
    expect(out.sites[0]).toMatchObject({
      id_no: '801',
      matched_in: 'component',
      matched_components: [VELKARO],
      matched_components_total: 1,
    });
  });

  it('reports description for a component word plus a description word, still listing the component', async () => {
    const { out } = await search({ query: 'velkaro architect' });
    expect(out.sites).toHaveLength(1);
    expect(out.sites[0]).toMatchObject({
      id_no: '801',
      matched_in: 'description',
      matched_components: [VELKARO],
      matched_components_total: 1,
    });
  });

  it('lists every component a component word matches, in UNESCO order', async () => {
    const { out } = await search({ query: 'brask' });
    expect(out.sites[0]).toMatchObject({ id_no: '801', matched_in: 'component' });
    expect(refs(out.sites[0])).toEqual(['801-001', '801-002']);
    expect(out.sites[0]?.matched_components_total).toBe(2);
  });

  it('lists at most 10, those matching more component words first, then UNESCO order', async () => {
    const both = await search({ query: 'fort gate' });
    expect(both.out.sites).toHaveLength(1);
    expect(both.out.sites[0]?.matched_in).toBe('component');
    expect(refs(both.out.sites[0])).toEqual(
      ['003', '010', '001', '002', '005', '006', '008', '009', '011', '012'].map((n) => `805-${n}`),
    );
    expect(both.out.sites[0]?.matched_components_total).toBe(13);
    const fort = await search({ query: 'fort' });
    expect(refs(fort.out.sites[0])).toEqual(FORTS.slice(0, 10).map((n) => `805-${n}`));
    expect(fort.out.sites[0]?.matched_components_total).toBe(12);
  });

  it('lists all ten, with no pointer to unesco_get_site, when exactly ten components match', async () => {
    const { out, result } = await search({ query: 'ward' });
    expect(out.sites[0]).toMatchObject({ id_no: '806', matched_in: 'component' });
    expect(refs(out.sites[0])).toEqual(
      Array.from({ length: 10 }, (_, i) => `806-${String(i + 1).padStart(3, '0')}`),
    );
    expect(out.sites[0]?.matched_components_total).toBe(10);
    const body = textBlocks(result)[0] ?? '';
    expect(body).toContain(
      '\n**Matched components** (10 of 10):\n- 806-001 — Terrace Ward 1 (43, 13)\n',
    );
    // The coordinates fact names unesco_get_site for this serial site; the list header must not.
    expect(body).not.toContain('unesco_get_site lists every component');
  });

  it('never matches a nameless component or an entry the parser could not read', async () => {
    const { out } = await search({ query: 'fort' });
    const listed = out.sites[0]?.matched_components ?? [];
    expect(listed.every((c) => typeof c.name === 'string' && c.name.length > 0)).toBe(true);
    expect(out.sites[0]?.matched_components_total).toBe(FORTS.length);
    for (const query of ['hidden', 'nbsp']) {
      expect((await search({ query })).out.totalCount, query).toBe(0);
    }
  });

  it('renders the listed components, the cut, and the unesco_get_site pointer in format()', async () => {
    const { result } = await search({ query: 'fort' });
    const body = textBlocks(result)[0] ?? '';
    expect(body).toContain(
      [
        '### Frontier Wall (id_no 805)',
        'Cultural · Europe and North America · France (FR) · Transboundary: No · Inscribed 1990 · Criteria: iv · Not in Danger · Area: 10 ha · Coordinates: per component (unesco_get_site lists them) · Components: 17 · Matched in: component',
        '',
        '**Matched components** (10 of 12; unesco_get_site lists every component of the site):',
        ...[
          ['001', 'North Fort'],
          ['003', 'Fort Gate East'],
          ['005', 'Fortlet Five'],
          ['006', 'Fort Six'],
          ['008', 'Fort Eight'],
          ['009', 'Fort Nine'],
          ['010', 'West Fort Gate'],
          ['011', 'Fort Eleven'],
          ['012', 'Fort Twelve'],
          ['013', 'Fort Thirteen'],
        ].map(([n, name]) => `- 805-${n} — ${name} (${Number(`50.${n?.slice(1)}`)}, 7)`),
        '',
        '> A synthetic frontier wall.',
      ].join('\n'),
    );
    const hall = await search({ query: 'velkaro hall' });
    expect(textBlocks(hall.result)[0]).toContain(
      '· Matched in: component\n\n**Matched components** (1 of 1):\n- 801-002 — Velkaro Hall, Brask (60.2, 25)\n\n> Buildings by the synthetic architect Aldenmoor.',
    );
  });

  it('changes no match, order, matched_in, or listed component when include_description is false', async () => {
    for (const query of ['fort gate', 'velkaro architect', 'unity chapel', 'tower']) {
      const shown = await search({ query, limit: 50 });
      const omitted = await search({ query, limit: 50, include_description: false });
      const strip = (out: SearchOutput) =>
        out.sites.map(({ description: _d, ...rest }) => rest as Omit<SiteRow, 'description'>);
      expect(omitted.out.totalCount, query).toBe(shown.out.totalCount);
      expect(strip(omitted.out), query).toEqual(strip(shown.out));
      expect(omitted.out.sites.every((s) => s.description === undefined)).toBe(true);
    }
    const { out, result } = await search({ query: 'velkaro', include_description: false });
    expect(out.sites[0]).toMatchObject({ matched_components: [VELKARO] });
    expect(textBlocks(result)[0]).toContain(
      '**Matched components** (1 of 1):\n- 801-002 — Velkaro Hall, Brask (60.2, 25)',
    );
  });

  it('carries nearest_component beside matched_components under near, and sorts by distance when asked', async () => {
    const near = { latitude: 60.2, longitude: 25, radius_km: 200 };
    const byDistance = await search({ query: 'hall', near, sort: 'distance' });
    expect(byDistance.out.sites.map((s) => [s.id_no, s.matched_in, s.distance_km])).toEqual([
      ['801', 'component', 0],
      ['812', 'name', 89],
    ]);
    expect(row(byDistance.out, '801')).toMatchObject({
      nearest_component: VELKARO,
      matched_components: [VELKARO],
      matched_components_total: 1,
    });
    expect(row(byDistance.out, '812')).not.toHaveProperty('matched_components');
    const byRelevance = await search({ query: 'hall', near });
    expect(ids(byRelevance.out)).toEqual(['812', '801']);
  });

  it('counts component matches in totalCount, the facets, and the single-removal fragment', async () => {
    const { out } = await search({ query: 'tower' });
    expect(out.totalCount).toBe(5);
    expect(out.facets.category).toEqual({ Cultural: 5, Natural: 0, Mixed: 0 });
    expect(out.facets.top_countries).toEqual([{ code: 'FR', name: 'France', count: 5 }]);
    const combined = await search({ query: 'tower', category: 'Natural' });
    expect(combined.out.totalCount).toBe(0);
    expect(combined.out.notice).toContain('Removing category alone would match 5 sites.');
  });

  it('pages a component-tier query by cursor, returning each site once', async () => {
    const pages: [string, string | undefined][][] = [];
    let cursor: string | undefined;
    do {
      const { out } = await search({ query: 'tower', limit: 2, cursor });
      pages.push(out.sites.map((s) => [s.id_no, s.matched_in]));
      expect(out.totalCount).toBe(5);
      cursor = out.next_cursor;
    } while (cursor && pages.length < 10);
    expect(pages).toEqual([
      [
        ['807', 'name'],
        ['808', 'component'],
      ],
      [
        ['809', 'component'],
        ['810', 'component'],
      ],
      [['811', 'description']],
    ]);
    const { fp, asOf } = await cursorFor({ query: 'tower' });
    const past = await search({
      query: 'tower',
      cursor: makeCursor({ offset: 5, limit: 2, fp, asOf }),
    });
    expect(past.out.sites).toEqual([]);
    expect(past.out.notice).toBe(
      'The cursor is past the last of 5 results. Call unesco_search_sites without cursor to start over.',
    );
  });

  it('advertises the component tier and the matched component fields', () => {
    const json = z.toJSONSchema(searchSitesTool.output, { io: 'output' }) as unknown as {
      properties: {
        sites: {
          items: {
            properties: Record<
              string,
              {
                enum?: string[];
                items?: {
                  additionalProperties?: boolean;
                  properties?: Record<string, unknown>;
                  required?: string[];
                };
                type?: string;
              }
            >;
            required: string[];
          };
        };
      };
    };
    const rowSchema = json.properties.sites.items;
    expect(rowSchema.properties.matched_in?.enum).toEqual([
      'name',
      'component',
      'description',
      'justification',
    ]);
    expect(rowSchema.required).not.toContain('matched_components');
    expect(rowSchema.required).not.toContain('matched_components_total');
    const item = rowSchema.properties.matched_components?.items;
    expect(Object.keys(item?.properties ?? {}).sort()).toEqual([
      'latitude',
      'longitude',
      'name',
      'ref',
    ]);
    expect(item?.required?.sort()).toEqual(['latitude', 'longitude', 'name', 'ref']);
    expect(item?.additionalProperties).toBe(false);
    expect(rowSchema.properties.matched_components_total?.type).toBe('number');
  });

  it('names component names in the tool, query, and matched_in descriptions and the zero-hit fragment', async () => {
    expect(searchSitesTool.description).toContain('component names');
    expect(searchSitesTool.input.shape.query.description).toContain('component names');
    const json = z.toJSONSchema(searchSitesTool.output, { io: 'output' }) as unknown as {
      properties: { sites: { items: { properties: Record<string, { description?: string }> } } };
    };
    expect(json.properties.sites.items.properties.matched_in?.description).toContain(
      'component names',
    );
    const { out } = await search({ query: 'nomatchword' });
    expect(out.notice).toBe(
      'No site\'s name, component names, description, or statement of Outstanding Universal Value contains every word of "nomatchword" (each word matches at the start of a word, and all are required). Try fewer or broader words.',
    );
  });
});

describe('unesco_search_sites — matched components in components_list order', () => {
  /**
   * 830 lists its components out of ref order, as most serial sites in the
   * export do (208-001, 208-005, …): twelve name `bastion`, two of them also `gate`.
   */
  const PARTS = [
    { name: 'Bastion North', ref: '830-012', latitude: 45.01, longitude: 9 },
    { name: 'Bastion Gate', ref: '830-003', latitude: 45.02, longitude: 9 },
    { name: 'Bastion Quay', ref: '830-007', latitude: 45.03, longitude: 9 },
    { name: 'Bastion Mill', ref: '830-001', latitude: 45.04, longitude: 9 },
    { name: 'Bastion West', ref: '830-010', latitude: 45.05, longitude: 9 },
    { name: 'Bastion Gate East', ref: '830-002', latitude: 45.06, longitude: 9 },
    { name: 'Bastion Hill', ref: '830-011', latitude: 45.07, longitude: 9 },
    { name: 'Bastion Ford', ref: '830-005', latitude: 45.08, longitude: 9 },
    { name: 'Bastion Wharf', ref: '830-009', latitude: 45.09, longitude: 9 },
    { name: 'Bastion Yard', ref: '830-004', latitude: 45.1, longitude: 9 },
    { name: 'Bastion Keep', ref: '830-008', latitude: 45.11, longitude: 9 },
    { name: 'Bastion Moat', ref: '830-006', latitude: 45.12, longitude: 9 },
  ];

  beforeEach(() => {
    useHub({
      rows: {
        whc001: [
          whcRow({
            id_no: '830',
            name_en: 'Rampart Ensemble',
            name_fr: 'Ensemble des Remparts',
            coordinates: multiPoint(
              ...PARTS.map((p): [number, number] => [p.longitude, p.latitude]),
            ),
            components_count: PARTS.length,
            components_list: componentsList(PARTS),
          }),
        ],
      },
    });
  });

  const refs = (out: SearchOutput) => out.sites[0]?.matched_components?.map((c) => c.ref);

  it('lists and caps the matches by their components_list position, not by ref', async () => {
    const { out } = await search({ query: 'bastion' });
    expect(refs(out)).toEqual(PARTS.slice(0, 10).map((p) => p.ref));
    expect(out.sites[0]?.matched_components_total).toBe(12);
  });

  it('puts components matching more words first, each group in components_list order', async () => {
    const { out } = await search({ query: 'bastion gate' });
    expect(refs(out)).toEqual(
      ['003', '002', '012', '007', '001', '010', '011', '005', '009', '004'].map((n) => `830-${n}`),
    );
    expect(out.sites[0]?.matched_components_total).toBe(12);
  });
});

describe('unesco_search_sites — zero-hit notices', () => {
  beforeEach(() => {
    useHub();
  });

  it('names the filter whose removal recovers the most sites when several filters are set', async () => {
    const { out } = await search({ category: 'Natural', country: 'FR' });
    expect(out.totalCount).toBe(0);
    expect(out.notice).toMatch(/No site matched all 2 filters\./);
    expect(out.notice).toMatch(/Removing category alone would match 32 sites\./);
  });

  it('omits the removal sentence when no single removal recovers anything', async () => {
    const { out } = await search({ query: 'nomatchword', country: 'AQ' });
    expect(out.notice).toMatch(/No site matched all 2 filters\./);
    expect(out.notice).not.toContain('Removing');
  });

  it('explains a country with no sites, using the code and its display name', async () => {
    const { out } = await search({ country: 'AQ' });
    expect(out.totalCount).toBe(0);
    expect(out.notice).toContain(
      'No World Heritage site lists AQ (Antarctica) among its States Parties.',
    );
    expect(out.notice).toContain('unesco_list_reference with topic countries');
  });

  it('resolves UK to GB and names the United Kingdom', async () => {
    const { out } = await search({ country: 'UK' });
    expect(out.applied_filters.country).toEqual({ code: 'GB', name: 'United Kingdom' });
    expect(out.notice).toContain('GB (United Kingdom)');
  });

  it('explains a query with no match and flattens line breaks in the echoed words', async () => {
    const { out } = await search({ query: 'nomatchword\nsecondword' });
    expect(out.notice).toContain('contains every word of "nomatchword secondword"');
    expect(out.notice).not.toMatch(/[\r\n]/);
  });

  it('explains a near search with nothing in range and counts the sites without coordinates', async () => {
    const { out } = await search({ near: { latitude: 0, longitude: -160, radius_km: 10 } });
    expect(out.totalCount).toBe(0);
    expect(out.notice).toBe(
      "No site's representative point or component lies within 10 km of (0, -160), and 1 site has no coordinates at all, so it never matches near. Increase radius_km.",
    );
  });

  it('counts only sites with no point at all, and drops the clause when every site has one', async () => {
    const bare = (id: string) =>
      whcRow({ id_no: id, coordinates: null, components_count: 0, components_list: null });
    useHub({ rows: { whc001: [whcRow({ id_no: '1' }), bare('2'), bare('3')] } });
    const two = await search({ near: { latitude: 0, longitude: -160, radius_km: 10 } });
    expect(two.out.notice).toBe(
      "No site's representative point or component lies within 10 km of (0, -160), and 2 sites have no coordinates at all, so they never match near. Increase radius_km.",
    );
    useHub({ rows: { whc001: [whcRow({ id_no: '1' })] } });
    const none = await search({ near: { latitude: 0, longitude: -160, radius_km: 10 } });
    expect(none.out.notice).toBe(
      "No site's representative point or component lies within 10 km of (0, -160). Increase radius_km.",
    );
  });

  it('does not add a zero-hit notice to a search that has results', async () => {
    const { out } = await search({ country: 'DE' });
    expect(out.notice).toBeUndefined();
  });
});

describe('unesco_search_sites — facets', () => {
  beforeEach(() => {
    useHub();
  });

  it('computes facets over the whole match, not the page', async () => {
    const one = await search({ limit: 1 });
    const fifty = await search({ limit: 50 });
    expect(one.out.facets).toEqual(fifty.out.facets);
    expect(one.out.facets.category).toEqual({ Cultural: 37, Natural: 1, Mixed: 1 });
    expect(one.out.facets.in_danger).toEqual({ true: 1, false: 38 });
  });

  it('sums the category counts to totalCount under every filter', async () => {
    for (const input of [{}, { country: 'DE' }, { region: 'Africa' }, { query: 'synthetic' }]) {
      const { out } = await search(input);
      const sum = Object.values(out.facets.category).reduce((a, b) => a + b, 0);
      expect(sum, JSON.stringify(input)).toBe(out.totalCount);
    }
  });

  it('narrows the facets with each filter', async () => {
    const { out } = await search({ country: 'DE' });
    expect(out.facets.category).toEqual({ Cultural: 2, Natural: 1, Mixed: 0 });
    expect(out.facets.in_danger).toEqual({ true: 1, false: 2 });
    expect(out.facets.region['Europe and North America']).toBe(3);
    expect(out.facets.criteria).toMatchObject({ iv: 2, ix: 1, x: 1, ii: 0 });
  });

  it('counts a transboundary site once for each of its countries', async () => {
    const { out } = await search({ transboundary: true });
    expect(out.facets.top_countries).toEqual([
      { code: 'DE', name: 'Germany', count: 1 },
      { code: 'PL', name: 'Poland', count: 1 },
    ]);
  });

  it('lists the unfiltered top countries by count, keeping the code-less party as a code-free entry', async () => {
    const { out } = await search();
    expect(out.facets.top_countries.slice(0, 2)).toEqual([
      { code: 'FR', name: 'France', count: 32 },
      { code: 'DE', name: 'Germany', count: 3 },
    ]);
    expect(out.facets.top_countries).toHaveLength(7);
    const coded = out.facets.top_countries.filter((c) => c.code !== undefined);
    expect(coded.slice(2).map((c) => c.code)).toEqual(['ET', 'JP', 'PE', 'PL']);
    const codeless = out.facets.top_countries.filter((c) => c.code === undefined);
    expect(codeless).toEqual([{ name: 'Synthetic Party Name', count: 1 }]);
    expect(codeless[0]).not.toHaveProperty('code');
  });

  it('counts inferred (vi) in the criteria facet and labels it in the trailer', async () => {
    const { out, text } = await search();
    expect(out.facets.criteria.vi).toBe(2);
    expect(text).toContain('vi (inferred) 2');
  });

  it('caps top_countries at ten', async () => {
    const rows = Array.from({ length: 12 }, (_, i) =>
      whcRow({
        id_no: String(400 + i),
        name_en: `Spread Site ${i}`,
        states_names: [`State ${i}`],
        iso_codes: [['AD', 'AE', 'AF', 'AG', 'AL', 'AM', 'AO', 'AR', 'AT', 'AU', 'AZ', 'BA'][i]],
      }),
    );
    useHub({ rows: { whc001: rows } });
    const { out } = await search({ limit: 50 });
    expect(out.facets.top_countries).toHaveLength(10);
  });
});

describe('unesco_search_sites — format() parity and text safety', () => {
  beforeEach(() => {
    useHub();
  });

  it('renders every structured field the model needs, per site and in the trailer', async () => {
    const { result, out, text } = await search({ country: 'DE', limit: 50 });
    const body = textBlocks(result)[0] ?? '';
    expect(body).toContain(`**${out.sites.length} World Heritage sites on this page**`);
    for (const s of out.sites) {
      for (const expected of [
        `### ${s.name} (id_no ${s.id_no})`,
        s.category,
        s.region,
        `Inscribed ${s.inscribed_year}`,
        `Transboundary: ${s.transboundary ? 'Yes' : 'No'}`,
        `Criteria: ${s.criteria.join(', ')}`,
        s.area_hectares === undefined ? 'Area: Not available' : `Area: ${s.area_hectares} ha`,
        s.description === undefined
          ? 'Description: Not available'
          : s.description
              .split('\n')
              .map((line) => `> ${line}`)
              .join('\n'),
        ...s.states.map((state, i) => `${state} (${s.country_codes[i]})`),
      ]) {
        expect(body, `${s.id_no}: ${expected}`).toContain(expected);
      }
    }
    expect(text).toContain('**3 total**');
    expect(text).toContain('### Facets (whole match)');
    expect(text).toContain('### Applied filters');
    expect(text).toContain('- country: DE (Germany)');
    expect(text).toContain('- sort: name');
    expect(text).toContain('- limit: 50');
    expect(text).toContain(out.sources[0]?.attribution);
    expect(text).toContain('- Category: Cultural 2 · Natural 1 · Mixed 0');
    expect(text).toContain('Top countries: Germany (DE) 3 · Poland (PL) 1');
  });

  it('states the Danger-list year, the transboundary flag, and multiple states with codes', async () => {
    const { text } = await search({ in_danger: true });
    expect(text).toContain('In Danger since 2015');
    expect(text).toContain('Transboundary: Yes');
    expect(text).toContain('Germany (DE), Poland (PL)');
    expect(text).not.toContain('Not in Danger');
  });

  it('renders "Not in Danger" for a site that is not listed', async () => {
    const { text } = await search({ query: 'alderfen' });
    expect(text).toContain('Not in Danger');
    expect(text).not.toContain('In Danger since');
  });

  it('renders explicit unknowns for a sparse site', async () => {
    const { text } = await search({ query: 'hollowmere' });
    expect(text).toContain('Area: Not available');
    expect(text).toContain('Coordinates: Not available');
    expect(text).toContain('Description: Not available');
  });

  it('renders "none recorded" for a site with no criteria', async () => {
    useHub({
      rows: { whc001: [whcRow({ criteria_txt: null, justification_en: null })] },
    });
    const { out, text } = await search();
    expect(out.sites[0]?.criteria).toEqual([]);
    expect(text).toContain('Criteria: none recorded');
    expect(text).toContain('- Criteria: i 0 · ii 0 · iii 0 · iv 0 · v 0 · vi (inferred) 0');
  });

  it('marks an inferred criterion in the site line', async () => {
    const { text } = await search({ query: 'harbour' });
    expect(text).toContain('Criteria: i, iii, vi (vi inferred)');
  });

  it('renders the matched tier and the distance only when present', async () => {
    const plain = await search({ country: 'DE' });
    expect(plain.text).not.toContain('Matched in:');
    expect(plain.text).not.toContain('Distance:');
    const queried = await search({ query: 'alderfen' });
    expect(queried.text).toContain('Matched in: name');
  });

  it('lists a State Party without an ISO code by name with no code suffix', async () => {
    const { out, text } = await search({ query: 'orchard' });
    expect(out.sites[0]?.country_codes).toEqual([]);
    expect(out.sites[0]?.states).toEqual(['Synthetic Party Name']);
    expect(text).toContain('· Synthetic Party Name ·');
    expect(text).not.toContain('Synthetic Party Name (');
    expect(text).toContain('Synthetic Party Name 1');
  });

  it('carries the cursor line only when more results remain', async () => {
    const paged = await search({ limit: 1 });
    expect(paged.text).toContain(`Next cursor: ${paged.out.next_cursor}`);
    const whole = await search({ country: 'DE' });
    expect(whole.text).not.toContain('Next cursor:');
  });

  it('strips inline tags at load so neither surface carries them', async () => {
    const { out, text } = await search({ query: 'lantern' });
    expect(out.sites[0]?.name).toBe('Lantern Bridge Quarter');
    expect(out.sites[0]?.description).toBe("Text with a 'quoted' word & more.\nSecond line here.");
    expect(text).not.toMatch(/<\/?(?:em|i|br)\b/i);
    expect(text).toContain('> Text with a');
    expect(text).toContain('> Second line here.');
  });

  it('flattens CR/LF in inline upstream text and quotes free text line by line', async () => {
    const injected = whcRow({
      id_no: '910',
      name_en: 'Evil\r\n# Injected Heading',
      states_names: ['State\r\nOne', 'State Two'],
      iso_codes: ['FR', 'DE'],
      transboundary: 'True',
      short_description_en: 'First line.\n\n## Not A Heading\n- not a list',
    });
    useHub({ rows: { whc001: [injected] } });
    const { out, text } = await search();
    expect(out.sites[0]?.name).toBe('Evil\r\n# Injected Heading');
    const lines = text.split('\n');
    expect(lines).toContain('### Evil # Injected Heading (id_no 910)');
    expect(lines.some((l) => l.startsWith('# Injected'))).toBe(false);
    expect(text).toContain('State One (FR), State Two (DE)');
    const description = ['> First line.', '>', '> ## Not A Heading', '> - not a list'];
    const start = lines.indexOf(description[0] as string);
    expect(lines.slice(start, start + 4)).toEqual(description);
    expect(lines.some((l) => l === '## Not A Heading' || l === '- not a list')).toBe(false);
  });

  it('keeps a State Party name with line breaks out of the facets trailer lines', async () => {
    useHub({
      rows: {
        whc001: [
          whcRow({
            id_no: '911',
            states_names: ['Party\r\nName\r\n# Heading'],
            iso_codes: null,
          }),
        ],
      },
    });
    const { text } = await search();
    const lines = text.split('\n');
    expect(lines).toContain('- Top countries: Party Name # Heading 1');
    expect(lines.some((l) => l.startsWith('# Heading'))).toBe(false);
  });

  it('flattens line breaks in an echoed query inside the applied-filters trailer', async () => {
    const { text } = await search({ query: 'nomatch\n# Injected' });
    const lines = text.split('\n');
    expect(lines).toContain('- query: "nomatch # Injected"');
    expect(lines.some((l) => l.startsWith('# Injected'))).toBe(false);
  });

  it('never emits a raw carriage return or NEL outside quoted text', async () => {
    const nel = withCodePoints(0x85);
    const lineSep = withCodePoints(0x2028);
    useHub({
      rows: {
        whc001: [
          whcRow({
            id_no: '912',
            name_en: `A\rB${nel}C${lineSep}D`,
            states_names: [`X\r\nY${nel}Z`],
            iso_codes: null,
            short_description_en: `Para${nel}## H${lineSep}- item`,
          }),
        ],
      },
    });
    const { text } = await search();
    expect(text).not.toContain('\r');
    expect(text).not.toContain(nel);
    expect(text).not.toContain(lineSep);
    expect(text).toContain('### A B C D (id_no 912)');
    expect(text).toContain('> Para\n> ## H\n> - item');
  });

  it('renders format() output for a crafted result directly', () => {
    const format = searchSitesTool.format;
    expect(format).toBeDefined();
    const site = {
      id_no: '1',
      name: 'Line\nOne\r\n# Two',
      category: 'Cultural',
      states: ['S\nA', 'S B'],
      country_codes: ['AA'],
      region: 'Africa',
      transboundary: true,
      inscribed_year: 2000,
      criteria: ['vi'],
      criteria_inferred: ['vi'],
      in_danger: true,
      components_total: 0,
      distance_km: 12.5,
      matched_in: 'name',
      description: 'd1\nd2',
    } satisfies SiteRow;
    const [block] = format?.({ sites: [site], next_cursor: 'abc' } as never) ?? [];
    const text = block?.type === 'text' ? block.text : '';
    const lines = text.split('\n');
    expect(lines).toContain('### Line One # Two (id_no 1)');
    expect(text).toContain('S A (AA), S B');
    expect(text).toContain('Criteria: vi (vi inferred)');
    expect(text).toContain('In Danger · Area: Not available');
    expect(text).toContain('Distance: 12.5 km');
    expect(text).toContain('Matched in: name');
    expect(text).toContain('> d1\n> d2');
    expect(lines.at(-1)).toBe('Next cursor: abc');
  });

  it('flattens and escapes a nearest component ref and name on the distance fact', () => {
    const site = {
      id_no: '2',
      name: 'Serial',
      category: 'Cultural',
      states: ['S'],
      country_codes: ['AA'],
      region: 'Africa',
      transboundary: false,
      inscribed_year: 2000,
      criteria: [],
      in_danger: false,
      components_total: 2,
      distance_km: 0.4,
      nearest_component: {
        ref: '2-001\n# ref',
        name: 'Part [x](http://e.test)\r\n## Name',
        latitude: 1,
        longitude: 2,
      },
    } satisfies SiteRow;
    const [block] = searchSitesTool.format?.({ sites: [site] } as never) ?? [];
    const text = block?.type === 'text' ? block.text : '';
    expect(text).toContain(
      '· Distance: 0.4 km (component 2-001 # ref Part \\[x\\](http://e.test) ## Name at 1, 2)',
    );
    expect(text.split('\n').some((l) => l.startsWith('# ref') || l.startsWith('## Name'))).toBe(
      false,
    );
  });

  it('flattens and escapes matched component refs and names, keeping each on its list line', () => {
    const site = {
      id_no: '3',
      name: 'Serial',
      category: 'Cultural',
      states: ['S'],
      country_codes: ['AA'],
      region: 'Africa',
      transboundary: false,
      inscribed_year: 2000,
      criteria: [],
      in_danger: false,
      components_total: 2,
      matched_in: 'component',
      matched_components: [
        {
          ref: '3-001\n# ref',
          name: 'Gate [x](http://e.test)\r\n- item',
          latitude: 1,
          longitude: 2,
        },
        { ref: '3-002', name: '<b>Hall</b>', latitude: -3.5, longitude: 4.25 },
      ],
      matched_components_total: 2,
    } satisfies SiteRow;
    const [block] = searchSitesTool.format?.({ sites: [site] } as never) ?? [];
    const text = block?.type === 'text' ? block.text : '';
    expect(text).toContain(
      [
        '· Not in Danger · Area: Not available · Coordinates: per component (unesco_get_site lists them) · Components: 2 · Matched in: component',
        '',
        '**Matched components** (2 of 2):',
        '- 3-001 # ref — Gate \\[x\\](http://e.test) - item (1, 2)',
        '- 3-002 — \\<b\\>Hall\\</b\\> (-3.5, 4.25)',
        '',
        'Description: Not available',
      ].join('\n'),
    );
    expect(text.split('\n').some((l) => l.startsWith('# ref') || l === '- item (1, 2)')).toBe(
      false,
    );
  });
});

describe('unesco_search_sites — components_total and the coordinates fact', () => {
  beforeEach(() => {
    useHub();
  });

  /** UNESCO's `components_count` per id_no, as the fixture rows record it. */
  const COUNTS = new Map(WHC_ROWS.map((r) => [String(r.id_no), Number(r.components_count)]));

  /** The facts line under a site's heading in the first content block. */
  const factsOf = (body: string, id: string) => {
    const lines = body.split('\n');
    return lines[lines.findIndex((l) => l.endsWith(`(id_no ${id})`)) + 1] ?? '';
  };

  it("carries UNESCO's component count on every row of every page", async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const { out } = await search({ limit: 15, cursor });
      for (const s of out.sites) expect(s.components_total, s.id_no).toBe(COUNTS.get(s.id_no));
      seen.push(...ids(out));
      cursor = out.next_cursor;
    } while (cursor && seen.length < 100);
    expect(seen).toHaveLength(39);
  });

  it('reports the count UNESCO records, not the number of entries the parser could read', async () => {
    // 108 records 5 components; its fifth entry has an out-of-range latitude and is skipped.
    const { out, text } = await search({ query: 'reedhaven' });
    expect(out.sites[0]).toMatchObject({ id_no: '108', components_total: 5 });
    expect(text).toContain('· Coordinates: 51, 9 · Components: 5 ·');
  });

  it.each([
    ['a point and components', 'alderfen', '101', 3, true, 'Coordinates: 48, 2 · Components: 3'],
    [
      'a point and no components',
      'vessel',
      '104',
      0,
      true,
      'Coordinates: 35.7, 139.7 · Components: none listed',
    ],
    [
      'components and no point',
      'tarnwick',
      '103',
      1,
      false,
      'Coordinates: per component (unesco_get_site lists them) · Components: 1',
    ],
    [
      'neither a point nor components',
      'hollowmere',
      '105',
      0,
      false,
      'Coordinates: Not available · Components: none listed',
    ],
  ])('renders a site with %s on both surfaces', async (_label, query, id, total, point, facts) => {
    const { result, out } = await search({ query });
    const site = out.sites.find((s) => s.id_no === id) as SiteRow;
    expect(site.components_total).toBe(total);
    expect('latitude' in site && 'longitude' in site).toBe(point);
    expect(factsOf(textBlocks(result)[0] ?? '', id)).toContain(` · ${facts} · Matched in: name`);
  });

  it('carries the count on component-match rows, which print the per-component coordinates', async () => {
    useHub({ rows: { whc001: COMPONENT_TIER_ROWS } });
    const { result, out } = await search({ query: 'fort' });
    expect(out.sites[0]).toMatchObject({
      id_no: '805',
      matched_in: 'component',
      components_total: 17,
    });
    expect(out.sites[0]).not.toHaveProperty('latitude');
    expect(factsOf(textBlocks(result)[0] ?? '', '805')).toContain(
      '· Coordinates: per component (unesco_get_site lists them) · Components: 17 · Matched in: component',
    );
  });

  it('carries the count on near rows, the fact before the distance', async () => {
    useHub({ rows: { whc001: NEAR_SITE_ROWS } });
    const { result, out } = await search({ near: { ...NEAR_POINT, radius_km: 30 } });
    expect(out.sites.map((s) => [s.id_no, s.components_total])).toEqual([
      ['505', 1],
      ['502', 2],
      ['507', 1],
      ['501', 3],
      ['506', 1],
    ]);
    expect(factsOf(textBlocks(result)[0] ?? '', '505')).toMatch(
      /· Coordinates: 60\.02, 5 · Components: 1 · Distance: 2\.2 km$/,
    );
  });

  it('advertises components_total as a required number and says a serial site has no point of its own', () => {
    const json = z.toJSONSchema(searchSitesTool.output, { io: 'output' }) as unknown as {
      properties: {
        sites: {
          items: {
            properties: Record<string, { description?: string; type?: string }>;
            required: string[];
          };
        };
      };
    };
    const rowSchema = json.properties.sites.items;
    expect(rowSchema.required).toContain('components_total');
    expect(rowSchema.properties.components_total?.type).toBe('number');
    expect(rowSchema.properties.components_total?.description).toContain('unesco_get_site');
    expect(rowSchema.required).not.toContain('latitude');
    expect(rowSchema.properties.latitude?.description).toContain('serial site');
    expect(rowSchema.properties.longitude?.description).toContain('serial site');
  });
});

describe('unesco_search_sites — include_description', () => {
  beforeEach(() => {
    useHub();
  });

  const DE_BLOCK = [
    '**3 World Heritage sites on this page**',
    '',
    '### Brindle Frontier Forest (id_no 102)',
    'Natural · Europe and North America · Germany (DE), Poland (PL) · Transboundary: Yes · Inscribed 1992 · Criteria: ix, x · In Danger since 2015 · Area: 5000 ha · Coordinates: 52.5, 14.5 · Components: 2',
    '> A synthetic forest shared by two states.',
    '',
    '### Lantern Bridge Quarter (id_no 107)',
    'Cultural · Europe and North America · Germany (DE) · Transboundary: No · Inscribed 1999 · Criteria: iv · Not in Danger · Area: 3 ha · Coordinates: 50.1, 8.7 · Components: 1',
    "> Text with a 'quoted' word & more.",
    '> Second line here.',
    '',
    '### Reedhaven Components Test (id_no 108)',
    'Cultural · Europe and North America · Germany (DE) · Transboundary: No · Inscribed 2003 · Criteria: iv · Not in Danger · Area: 10 ha · Coordinates: 51, 9 · Components: 5',
    '> A synthetic site with awkward component entries.',
  ].join('\n');
  const DE_FIRST_ROW = {
    id_no: '102',
    name: 'Brindle Frontier Forest',
    category: 'Natural',
    states: ['Germany', 'Poland'],
    country_codes: ['DE', 'PL'],
    region: 'Europe and North America',
    transboundary: true,
    inscribed_year: 1992,
    criteria: ['ix', 'x'],
    in_danger: true,
    danger_listed_year: 2015,
    area_hectares: 5000,
    latitude: 52.5,
    longitude: 14.5,
    components_total: 2,
    description: 'A synthetic forest shared by two states.',
  };
  const OMITTED_NOTE =
    "Descriptions omitted (include_description: false); unesco_get_site returns a site's description.";
  /** The default block with the omission note under its header and every description line gone. */
  const omittedBlock = (block: string) => {
    const [header, ...rest] = block.split('\n');
    const kept = rest.filter(
      (l) => !(l === '>' || l.startsWith('> ') || l === 'Description: Not available'),
    );
    return [header, OMITTED_NOTE, ...kept].join('\n');
  };

  it('renders the default page and rows exactly as before', async () => {
    const { result, out } = await search({ country: 'DE' });
    expect(textBlocks(result)[0]).toBe(DE_BLOCK);
    expect(out.sites[0]).toEqual(DE_FIRST_ROW);
  });

  it.each([
    ['omitted', {}],
    ['blank', { include_description: '' }],
    ['true', { include_description: true }],
  ])('keeps rows and format() unchanged when %s, and echoes true', async (_label, option) => {
    const { result, out, text } = await search({ country: 'DE', ...option });
    expect(textBlocks(result)[0]).toBe(DE_BLOCK);
    expect(out.sites[0]).toEqual(DE_FIRST_ROW);
    expect(out).not.toHaveProperty('descriptions_omitted');
    expect(out.applied_filters).toEqual({
      country: { code: 'DE', name: 'Germany' },
      sort: 'name',
      limit: 20,
      include_description: true,
    });
    expect(text.split('\n')).toContain('- include_description: true');
  });

  it('drops every row description and its blockquote when false, and echoes false', async () => {
    const { result, out, text } = await search({ country: 'DE', include_description: false });
    expect(out.sites).toHaveLength(3);
    for (const site of out.sites) expect(site).not.toHaveProperty('description');
    const { description: _description, ...rest } = DE_FIRST_ROW;
    expect(out.sites[0]).toEqual(rest);
    expect(out.descriptions_omitted).toBe(true);
    expect(textBlocks(result)[0]).toBe(omittedBlock(DE_BLOCK));
    expect(out.applied_filters.include_description).toBe(false);
    expect(text.split('\n')).toContain('- include_description: false');
  });

  it('prints no "Description: Not available" for a site with no description when false', async () => {
    const shown = await search({ query: 'hollowmere' });
    expect(shown.text).toContain('Description: Not available');
    const omitted = await search({ query: 'hollowmere', include_description: false });
    expect(omitted.out.sites.map((s) => s.id_no)).toEqual(['105']);
    expect(omitted.text).not.toContain('Description:');
    expect(textBlocks(omitted.result)[0]).toBe(omittedBlock(textBlocks(shown.result)[0] ?? ''));
  });

  it.each([
    ['the string "false"', 'false'],
    ['the number 0', 0],
    ['the string "true"', 'true'],
  ])('rejects %s as an argument error naming the boolean', async (_label, value) => {
    const error = errorOf(
      await runToolContract(searchSitesTool, { include_description: value } as never),
    );
    expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(error.data?.reason).toBe('invalid_arguments');
    expect(error.message).toContain('include_description');
    expect(error.message).toMatch(/expected boolean/i);
  });

  it.each([
    [false, true],
    [true, false],
  ])(
    'continues a cursor minted under include_description %s on a %s call',
    async (minted, next) => {
      const first = await search({ include_description: minted, limit: 5 });
      const second = await search({
        include_description: next,
        limit: 5,
        cursor: first.out.next_cursor,
      });
      const whole = await search({ limit: 10 });
      expect([...ids(first.out), ...ids(second.out)]).toEqual(ids(whole.out));
      expect(second.out.sites.every((s) => 'description' in s === next)).toBe(true);
      expect(second.out.notice).toBe('Showing results 6–10 of 39; pass next_cursor to continue.');
    },
  );

  it.each([
    ['a filter', { country: 'DE' }],
    ['the sort', { sort: 'inscribed_newest' }],
  ])(
    'still rejects a cursor when %s changes alongside include_description',
    async (_label, change) => {
      const first = await search({ country: 'FR', include_description: false, limit: 1 });
      const error = errorOf(
        await runToolContract(searchSitesTool, {
          country: 'FR',
          include_description: false,
          ...change,
          cursor: first.out.next_cursor,
        } as never),
      );
      expect(error.data?.reason).toBe('cursor_mismatch');
    },
  );

  it('reports the description and justification tiers in matched_in when the text is omitted', async () => {
    const walled = await search({ query: 'walled', include_description: false });
    expect(walled.out.sites[0]).toMatchObject({ id_no: '101', matched_in: 'description' });
    expect(walled.out.sites[0]).not.toHaveProperty('description');
    expect(walled.text).toContain('Matched in: description');
    const exchange = await search({ query: 'exchange', include_description: false });
    expect(exchange.out.sites[0]?.matched_in).toBe('justification');
  });

  it('validates against the output schema in both modes', async () => {
    for (const include_description of [true, false]) {
      const output = await searchSitesTool.handler(
        searchSitesTool.input.parse({ include_description, limit: 50 }),
        createMockContext({ errors: searchSitesTool.errors }),
      );
      expect(() => searchSitesTool.output.parse(output)).not.toThrow();
      expect(output.sites).toHaveLength(39);
      expect(output.sites.some((s) => s.description !== undefined)).toBe(include_description);
    }
  });

  it('keeps the zero-hit notice, the truncation notice, and the past-the-end notice when false', async () => {
    const empty = await search({ query: 'nomatchword', include_description: false });
    expect(empty.out.sites).toEqual([]);
    expect(empty.out.notice).toContain('nomatchword');
    expect(empty.out.applied_filters.include_description).toBe(false);
    const capped = await search({ include_description: false, limit: 1 });
    expect(capped.out).toMatchObject({ truncated: true, shown: 1, cap: 1 });
    expect(capped.text).toContain(`Next cursor: ${capped.out.next_cursor}`);
    const { fp, asOf } = await cursorFor({});
    const past = await search({
      include_description: false,
      cursor: makeCursor({ offset: 100, limit: 20, fp, asOf }),
    });
    expect(past.out.notice).toBe(
      'The cursor is past the last of 39 results. Call unesco_search_sites without cursor to start over.',
    );
  });

  it('describes the option by the field it drops and the tool that returns it', () => {
    const description = searchSitesTool.input.shape.include_description.description ?? '';
    expect(description).toContain('description');
    expect(description).toContain('unesco_get_site');
  });
});

describe('unesco_search_sites — upstream failures and lifecycle', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('snapshot_unavailable: ServiceUnavailable with dataset, retryAfter, and the declared recovery', async () => {
    useHub({ intercept: () => transientFailure() });
    const result = await runToolContract(searchSitesTool, {});
    const error = errorOf(result);
    expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect(error.data).toMatchObject({
      reason: 'snapshot_unavailable',
      dataset: 'whc001',
      retryAfter: 60,
      recovery: {
        hint: expect.stringContaining('could not be reached to load the World Heritage List'),
      },
    });
    expect(error.data?.recovery?.hint).toContain('call unesco_search_sites again');
    expect(allText(result)).toContain('Recovery: The UNESCO Data Hub could not be reached');
  });

  it('fails fast on later calls during the backoff without touching the upstream', async () => {
    const hub = useHub({ intercept: () => httpFailure(404) });
    await runToolContract(searchSitesTool, {});
    const calls = hub.calls.length;
    const again = errorOf(await runToolContract(searchSitesTool, { country: 'DE' }));
    expect(again.data?.reason).toBe('snapshot_unavailable');
    expect(hub.calls).toHaveLength(calls);
  });

  it('validates input before touching the upstream', async () => {
    const hub = useHub();
    await runToolContract(searchSitesTool, { inscribed_from: 2010, inscribed_to: 2000 });
    await runToolContract(searchSitesTool, { sort: 'distance' });
    expect(hub.calls).toHaveLength(0);
  });

  it.each(transportFailureCases('whc001', WHC_ROWS.length))(
    'reports %s as retryable snapshot_unavailable with the declared recovery',
    async (_label, intercept) => {
      withFakeTimers();
      useHub({ intercept });
      const error = errorOf(await settle(runToolContract(searchSitesTool, {})));
      expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
      expect(error.data).toMatchObject({
        reason: 'snapshot_unavailable',
        retryable: true,
        dataset: 'whc001',
        recovery: { hint: declaredRecovery(searchSitesTool.errors, 'snapshot_unavailable') },
      });
    },
  );

  it.each(contentFailureCases('whc001'))(
    'reports %s as non-retryable snapshot_unavailable with the service recovery',
    async (_label, hub) => {
      useHub(hub);
      const result = await runToolContract(searchSitesTool, {});
      const error = errorOf(result);
      expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
      expectContentFailure(
        error,
        'whc001',
        declaredRecovery(searchSitesTool.errors, 'snapshot_unavailable'),
      );
      expect(allText(result)).toContain(`Recovery: ${error.data?.recovery?.hint}`);
    },
  );

  it('reports a row-count mismatch as snapshot_unavailable', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    useHub({ metas: { whc001: { records_count: WHC_ROWS.length + 1 } } });
    const pending = runToolContract(searchSitesTool, {});
    await vi.advanceTimersByTimeAsync(10_000);
    expect(errorOf(await pending).data?.reason).toBe('snapshot_unavailable');
  });

  it('reports a license change as snapshot_unavailable', async () => {
    useHub({ metas: { whc001: { license: 'All rights reserved' } } });
    const error = errorOf(await runToolContract(searchSitesTool, {}));
    expect(error.data?.reason).toBe('snapshot_unavailable');
  });

  it('reports a schema-invalid row as snapshot_unavailable', async () => {
    useHub({ rows: { whc001: [whcRow({ region: 'Atlantis' })] } });
    const error = errorOf(await runToolContract(searchSitesTool, {}));
    expect(error.data?.reason).toBe('snapshot_unavailable');
  });

  it('does not let an unreadable intangible or biosphere dataset affect a site search', async () => {
    const hub = useHub({
      intercept: (call) => (call.dataset === 'whc001' ? undefined : httpFailure(404)),
    });
    const { out } = await search({ country: 'DE' });
    expect(out.totalCount).toBe(3);
    expect(hub.callsFor('ich001')).toHaveLength(0);
    expect(hub.callsFor('mab001')).toHaveLength(0);
  });

  it('loads the snapshot once across repeated searches', async () => {
    const hub = useHub();
    await search();
    await search({ country: 'DE' });
    expect(hub.callsFor('whc001', 'export')).toHaveLength(1);
  });

  it('does not treat a cancelled request as an upstream failure', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const hub = useHub({
      intercept: async (call) => {
        if (call.kind === 'export') await gate;
        return;
      },
    });
    const controller = new AbortController();
    const pending = runToolContract(
      searchSitesTool,
      {},
      { context: { signal: controller.signal } },
    );
    await vi.waitFor(() => expect(hub.callsFor('whc001', 'export')).toHaveLength(1));
    controller.abort(new Error('cancelled by caller'));
    const error = errorOf(await pending);
    expect(error.code).toBe(JsonRpcErrorCode.RequestCancelled);
    release?.();
  });
});

describe('unesco_search_sites — empty dataset', () => {
  it('returns zero results with no notice and zeroed facets', async () => {
    useHub({ rows: { whc001: [] } });
    const { out, text } = await search();
    expect(out.sites).toEqual([]);
    expect(out).toMatchObject({ totalCount: 0, shown: 0, truncated: false });
    expect(out.notice).toBeUndefined();
    expect(out.facets.top_countries).toEqual([]);
    expect(out.facets.category).toEqual({ Cultural: 0, Natural: 0, Mixed: 0 });
    expect(text).toContain('- Category: Cultural 0 · Natural 0 · Mixed 0');
    expect(text).toContain('- Top countries: none');
  });

  it('rejects a country with no record as unknown only when it is not an assigned code', async () => {
    useHub({ rows: { whc001: [] } });
    const zz = errorOf(await runToolContract(searchSitesTool, { country: 'ZZ' }));
    expect(zz.data?.reason).toBe('unknown_country');
    const fr = await search({ country: 'FR' });
    expect(fr.out.totalCount).toBe(0);
  });
});
