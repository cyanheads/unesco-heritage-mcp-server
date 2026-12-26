/**
 * @fileoverview Keyword modes across the four search tools.
 * @module tests/tools/keyword.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { requestContextService } from '@cyanheads/mcp-ts-core/utils';
import { describe, expect, it } from 'vitest';
import { searchBiosphereReservesTool } from '@/mcp-server/tools/definitions/search-biosphere-reserves.tool.js';
import { searchGeoparksTool } from '@/mcp-server/tools/definitions/search-geoparks.tool.js';
import { searchIntangibleHeritageTool } from '@/mcp-server/tools/definitions/search-intangible-heritage.tool.js';
import { searchSitesTool } from '@/mcp-server/tools/definitions/search-sites.tool.js';
import { foldTier, makeCursor, readCursor, wordMatches } from '@/services/unesco-datahub/search.js';
import { declaredRecovery } from '../fixtures/contract.js';
import { manyEgRows, manyIchRows, manyMabRows, manyWhcRows } from '../fixtures/paging.js';
import { componentsList, ichRow, whcRow } from '../fixtures/rows.js';
import { allText, disposeServiceAfterEach, errorOf, structured, useHub } from '../fixtures/tool.js';

disposeServiceAfterEach();

it.each([
  ['tea', true],
  ['tea time', true],
  ['sweet tea', true],
  ['teapot, tea, teaching', true],
  ['tea2', false],
  ['stea', false],
  ['teapot, stea, teaching', false],
  ['', false],
] as const)('requires both word boundaries in "%s"', (text, expected) => {
  expect(wordMatches('tea', foldTier(text), 'word')).toBe(expected);
});

// Cursor issued for query "loom" on the fixture snapshot before match was added.
const prefixCursor =
  'eyJvZmZzZXQiOjEsImxpbWl0IjoxLCJmcCI6Ijg4aHJxdCIsImFzT2YiOiIyMDI2LTA5LTMwVDAyOjA2OjAwKzAwOjAwIn0';

it('keeps the prefix cursor and the original applied filters', async () => {
  useHub({ rows: { ich001: manyIchRows(4) } });
  const page = await runToolContract(searchIntangibleHeritageTool, { query: 'loom', limit: 1 });
  expect(structured(page)).toMatchObject({
    elements: [{ ich_ref: '2001', matched_in: 'name' }],
    next_cursor: prefixCursor,
    totalCount: 4,
  });
  expect(structured(page)).toHaveProperty('applied_filters', {
    query: 'loom',
    sort: 'relevance',
    limit: 1,
  });
});

it('continues a pre-existing cursor in explicit prefix mode', async () => {
  useHub({ rows: { ich001: manyIchRows(4) } });
  const page = await runToolContract(searchIntangibleHeritageTool, {
    query: 'loom',
    match: 'prefix',
    cursor: prefixCursor,
    limit: 1,
  });
  expect(structured(page)).toMatchObject({ elements: [{ ich_ref: '2002' }] });
});

const searches = [
  {
    tool: searchSitesTool,
    dataset: 'whc001',
    rows: manyWhcRows,
    key: 'sites',
    name: 'name_en',
    body: 'short_description_en',
    tier: 'description',
  },
  {
    tool: searchIntangibleHeritageTool,
    dataset: 'ich001',
    rows: manyIchRows,
    key: 'elements',
    name: 'title_en',
    body: 'description_en',
    tier: 'description',
  },
  {
    tool: searchBiosphereReservesTool,
    dataset: 'mab001',
    rows: manyMabRows,
    key: 'reserves',
    name: 'title_en',
    body: 'ecological_characteristics_en',
    tier: 'characteristics',
  },
  {
    tool: searchGeoparksTool,
    dataset: 'eg0001',
    rows: manyEgRows,
    key: 'geoparks',
    name: 'title_en',
    body: 'sustaining_local_communities_description',
    tier: 'description',
  },
] as const;

describe.each(searches)('$tool.name', ({ tool, dataset, rows, key, name, body, tier }) => {
  it('advertises two match modes and rejects unsupported values', async () => {
    expect(z.toJSONSchema(tool.input, { io: 'input' })).toMatchObject({
      properties: { match: { type: 'string', enum: ['prefix', 'word'] } },
    });
    const result = await runToolContract(tool, { query: 'tea', match: 'phrase' });
    expect(errorOf(result).code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(allText(result)).toContain('match');
  });

  it('ranks complete words by the first cumulative tier and counts only hits', async () => {
    const names = ['Team hill', 'Teacher hill', 'Zebra tea hill', 'Another teapot hill'];
    useHub({
      rows: {
        [dataset]: rows(4).map((row, i) => ({
          ...row,
          [name]: names[i],
          [body]: i === 0 ? 'Teapot, then téa!' : 'No match',
        })),
      },
    });
    const query = 'HÍLL—Tea';
    const prefix = await runToolContract(tool, { query });
    expect(structured(prefix)).toMatchObject({ totalCount: 4 });
    for (const match of ['prefix', ' PrEfIx ', ' \t']) {
      expect(await runToolContract(tool, { query, match })).toEqual(prefix);
    }
    const word = await runToolContract(tool, { query, match: ' WoRD ' });
    expect(structured(word)).toMatchObject({
      applied_filters: { query, match: 'word' },
      totalCount: 2,
      [key]: [
        { name: 'Zebra tea hill', matched_in: 'name' },
        { name: 'Team hill', matched_in: tier },
      ],
      facets: {
        top_countries: expect.arrayContaining([
          expect.objectContaining({ code: 'FR', count: dataset === 'whc001' ? 2 : 1 }),
        ]),
      },
    });
    expect(allText(word)).toContain('- match: word');
    expect(allText(word)).toContain(`Matched in: ${tier}`);
    expect(allText(word)).not.toContain('Teacher hill');
    const france = await runToolContract(tool, { query, match: 'word', country: 'Fránce' });
    expect(structured(france)).toMatchObject({
      applied_filters: { match: 'word', country: { code: 'FR' } },
      totalCount: dataset === 'whc001' ? 2 : 1,
    });
    expect(allText(france)).toContain('- country: FR');
  });

  it('treats match as inert without a query and explains a whole-word miss', async () => {
    useHub({ rows: { [dataset]: rows(2) } });
    const baseline = await runToolContract(tool, { limit: 1 });
    expect(await runToolContract(tool, { match: 'word', query: ' ', limit: 1 })).toEqual(baseline);
    const miss = await runToolContract(tool, { query: 'loom', match: 'word' });
    expect(structured(miss)).toMatchObject({
      [key]: [],
      totalCount: 0,
      notice: expect.stringContaining('prefix'),
    });
    expect(allText(miss)).toContain('whole');
    expect(allText(miss)).not.toContain('start of a word');
    if (dataset === 'mab001') expect(allText(miss)).toContain('habitat word');
  });

  it('explains CJK substring matching on a prefix miss', async () => {
    useHub({ rows: { [dataset]: rows(2) } });
    const miss = await runToolContract(tool, { query: 'loom 京都' });
    expect(structured(miss)).toMatchObject({
      totalCount: 0,
      notice: expect.stringContaining('substring'),
    });
    expect(allText(miss)).toContain('CJK');
    expect(allText(miss)).not.toContain('each word matches at the start');
    const onlyCjk = await runToolContract(tool, { query: '京都', match: 'word' });
    expect(structured(onlyCjk)).toMatchObject({
      totalCount: 0,
      notice: expect.stringContaining('both modes'),
    });
    expect(allText(onlyCjk)).not.toContain('Try match "prefix"');
  });

  it('binds pagination to the effective mode in both directions', async () => {
    useHub({ rows: { [dataset]: rows(4) } });
    const query = 'loomvale';
    for (const match of ['word', 'prefix']) {
      const page = await runToolContract(tool, { query, match, limit: 1 });
      const { next_cursor: cursor } = structured<{ next_cursor: string }>(page);
      expect(cursor).toBeTruthy();
      const next = await runToolContract(tool, { query, match, cursor, limit: 2 });
      expect(structured(next)).toMatchObject({ shown: 2, totalCount: 4, truncated: true });
      const wrong = await runToolContract(tool, {
        query,
        cursor,
        match: match === 'word' ? 'prefix' : 'word',
      });
      const hint = declaredRecovery(tool.errors, 'cursor_mismatch');
      expect(errorOf(wrong).data).toMatchObject({ reason: 'cursor_mismatch', recovery: { hint } });
      expect(allText(wrong)).toContain(hint);
      const state = readCursor(
        cursor,
        requestContextService.createRequestContext({ operation: 'test' }),
      );
      const past = await runToolContract(tool, {
        query,
        match,
        cursor: makeCursor({ ...state, offset: 5, limit: 1 }),
      });
      expect(structured(past)).toMatchObject({ [key]: [], shown: 0, totalCount: 4 });
      expect(allText(past)).toContain('past the last of 4 results');
    }
  });
});

it('keeps concept equality independent and counts query as one filter', async () => {
  useHub({
    rows: {
      ich001: [
        ichRow({ title_en: 'Teahouse', concepts_primary_names: ['Tea ritual'] }),
        ichRow({ ich_public_ref: '9001', title_en: 'Tea', concepts_primary_names: ['Craft'] }),
      ],
    },
  });
  const input = { query: 'tea', match: 'word', primary_concept: 'téa-ritual' };
  const hit = await runToolContract(searchIntangibleHeritageTool, input);
  expect(structured(hit)).toMatchObject({
    elements: [{ ich_ref: '9000', matched_in: 'concepts' }],
  });
  const miss = await runToolContract(searchIntangibleHeritageTool, {
    ...input,
    primary_concept: 'tea',
  });
  expect(structured(miss)).toMatchObject({
    totalCount: 0,
    notice: expect.stringContaining('matched all 2 filters'),
  });
  expect(allText(miss)).toContain('Removing primary_concept alone would match 2 elements');
});

it('attributes only whole component words, across components and into deeper tiers', async () => {
  const names = [
    'Team',
    'Tea garden',
    'Tea gate',
    ...Array<string>(8).fill('Tea'),
    'Gate tea',
    'Lodge',
  ];
  useHub({
    rows: {
      whc001: [
        whcRow({
          name_en: 'Teaching gardens',
          components_count: names.length,
          components_list: componentsList(
            names.map((name, i) => ({
              name,
              ref: `900-${i}`,
              latitude: 48,
              longitude: 2,
            })),
          ),
          short_description_en: 'A mountain',
        }),
      ],
    },
  });
  const query = 'tea gate lodge';
  for (const [words, tier] of [
    [query, 'component'],
    [`${query} mountain`, 'description'],
  ]) {
    const page = await runToolContract(searchSitesTool, {
      query: words,
      match: 'word',
      include_description: false,
    });
    const { sites } = structured<{ sites: { matched_components: { ref: string }[] }[] }>(page);
    expect(sites).toMatchObject([{ matched_in: tier, matched_components_total: 12 }]);
    expect(sites[0]?.matched_components.map((c) => c.ref)).toEqual([
      '900-2',
      '900-11',
      '900-1',
      '900-3',
      '900-4',
      '900-5',
      '900-6',
      '900-7',
      '900-8',
      '900-9',
    ]);
    expect(allText(page)).toContain('10 of 12');
    expect(allText(page)).toContain('Gate tea');
    expect(allText(page)).not.toContain('Team');
    expect(allText(page)).toContain('unesco_get_site');
  }
});

it('still matches CJK substrings alongside whole words', async () => {
  useHub({ rows: { whc001: [whcRow({ name_zh: '奥德芬古城', name_en: 'Tea' })] } });
  const page = await runToolContract(searchSitesTool, { query: '德芬 tea', match: 'word' });
  expect(structured(page)).toMatchObject({ sites: [{ id_no: '900', matched_in: 'name' }] });
  expect(allText(page)).toContain('Matched in: name');
});
