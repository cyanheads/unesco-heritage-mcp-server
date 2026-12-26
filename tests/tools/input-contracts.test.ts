/**
 * @fileoverview Wire schemas and input handling shared across UNESCO tools.
 */

import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { createWorkerHandler } from '@cyanheads/mcp-ts-core/worker';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/server/validators/ajv';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { intangibleHeritageElementResource } from '@/mcp-server/resources/definitions/intangible-heritage-element.resource.js';
import { siteResource } from '@/mcp-server/resources/definitions/site.resource.js';
import { getIntangibleHeritageElementTool } from '@/mcp-server/tools/definitions/get-intangible-heritage-element.tool.js';
import { getSiteTool } from '@/mcp-server/tools/definitions/get-site.tool.js';
import { searchBiosphereReservesTool } from '@/mcp-server/tools/definitions/search-biosphere-reserves.tool.js';
import { searchGeoparksTool } from '@/mcp-server/tools/definitions/search-geoparks.tool.js';
import { searchIntangibleHeritageTool } from '@/mcp-server/tools/definitions/search-intangible-heritage.tool.js';
import { searchSitesTool } from '@/mcp-server/tools/definitions/search-sites.tool.js';
import { makeCursor, readCursor } from '@/services/unesco-datahub/search.js';
import { readResource } from '../fixtures/resource.js';
import { whcRow } from '../fixtures/rows.js';
import { allText, disposeServiceAfterEach, errorOf, structured, useHub } from '../fixtures/tool.js';

const spatialTools = [searchSitesTool, searchBiosphereReservesTool, searchGeoparksTool];
const countryTools = [...spatialTools, searchIntangibleHeritageTool];
const idTools = [
  {
    tool: getSiteTool,
    field: 'id_no',
    url: 'hTtPs://wWw.WhC.UnEsCo.OrG/en/LiSt/00162/gallery/',
    host: 'whc.unesco.org',
  },
  {
    tool: getIntangibleHeritageElementTool,
    field: 'ich_ref',
    url: 'ich.unesco.org/en/rL/a-title-00162/?lang=en',
    host: 'ich.unesco.org',
  },
  {
    tool: searchIntangibleHeritageTool,
    field: 'world_heritage_site',
    url: 'whc.unesco.org/en/list/00162/documents#top',
    host: 'whc.unesco.org',
  },
] as const;

type SearchResult = {
  applied_filters: { country?: { code: string; name: string } };
  facets: unknown;
  notice?: string;
  totalCount: number;
  next_cursor?: string;
};

disposeServiceAfterEach();

describe('existing wire behavior', () => {
  it('treats a null linked-site filter as omitted at dispatch', async () => {
    useHub();
    const tool = searchIntangibleHeritageTool;
    const omitted = await runToolContract(tool, { limit: 1 });
    const explicitNull = await runToolContract(tool, {
      limit: 1,
      world_heritage_site: null,
    } as never);
    expect(structured(explicitNull)).toEqual(structured(omitted));
    expect(allText(explicitNull)).toEqual(allText(omitted));
  });

  it.each(spatialTools)('$name treats recognized blank placeholders as omitted', async (tool) => {
    useHub();
    const omitted = await runToolContract(tool, { limit: 1 } as never);
    for (const near of [{}, { latitude: '', longitude: null, radius_km: ' ' }]) {
      const blank = await runToolContract(tool, { near, limit: 1 } as never);
      expect(structured(blank)).toEqual(structured(omitted));
      expect(allText(blank)).toEqual(allText(omitted));
    }
  });

  it.each(idTools)(
    '$field normalizes padded, spaced, numeric, and URL forms',
    ({ tool, field, url }) => {
      for (const input of [162, '000162', ' \t000162\r\n', ` \t${url}\u00a0`]) {
        expect(tool.input.parse({ [field]: input })).toHaveProperty(field, '162');
      }
    },
  );

  it.each(countryTools)('$name preserves alpha-3, mixed case, and UK codes', async (tool) => {
    useHub();
    for (const [country, code, name] of [
      ['FRA', 'FR', 'France'],
      ['fr', 'FR', 'France'],
      ['uk', 'GB', 'United Kingdom'],
    ]) {
      const result = await runToolContract(tool, { country } as never);
      const out = structured<SearchResult>(result);
      expect(out.applied_filters.country).toEqual({ code, name });
      expect(out.notice ?? '').not.toContain('Resolved country');
      expect(allText(result)).not.toContain('Resolved country');
    }
  });

  it('accepts a code present in the snapshot even outside the assigned table', async () => {
    useHub({ rows: { whc001: [whcRow({ iso_codes: ['ZZ'] })] } });
    const result = await runToolContract(searchSitesTool, { country: 'zz' });
    const out = structured<SearchResult>(result);
    expect(out.applied_filters.country?.code).toBe('ZZ');
    expect(out.totalCount).toBe(1);
  });
});

describe('advertised ID grammar', () => {
  const validator = new AjvJsonSchemaValidator();
  let listed: {
    name: string;
    inputSchema: Parameters<typeof validator.getValidator>[0];
  }[];

  beforeAll(async () => {
    for (const env of ['IS_SERVERLESS', 'MCP_TRANSPORT_TYPE', 'MCP_AUTH_MODE', 'MCP_LOG_LEVEL']) {
      vi.stubEnv(env, process.env[env]);
    }
    try {
      const server = createWorkerHandler({
        name: 'unesco-heritage-mcp-server',
        sessionMode: 'stateless',
        tools: idTools.map(({ tool }) => tool),
      });
      const response = await server.fetch(
        new Request('http://localhost/mcp', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        }),
        { MCP_AUTH_MODE: 'none', LOG_LEVEL: 'error' },
        {} as Parameters<typeof server.fetch>[2],
      );
      expect(response.status).toBe(200);
      const body = await response.text();
      const json = body.startsWith('{')
        ? body
        : body
            .split('\n')
            .find((line) => line.startsWith('data: '))
            ?.slice(6);
      expect(json).toBeDefined();
      listed = JSON.parse(json!).result.tools;
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each(idTools)('$field exposes the same wire forms as its parser', ({ tool, field, url }) => {
    const advertised = listed.find(({ name }) => name === tool.name)?.inputSchema;
    expect(advertised).toBeDefined();
    const validate = validator.getValidator(advertised!);
    const optional = field === 'world_heritage_site';
    expect(validate({}).valid).toBe(optional);
    const valid: (number | string | null)[] = [
      162,
      1,
      99999,
      '162',
      '000162',
      ' \t000162\r\n',
      url,
      ` \t${url}\u00a0`,
    ];
    if (optional) valid.push('', '\t \u00a0', null);
    for (const value of valid) {
      const input = { [field]: value };
      expect(validate(input).valid, String(value)).toBe(true);
      expect(tool.input.safeParse(input).success, String(value)).toBe(true);
    }
    const invalid: (string | number | null)[] = [
      0,
      100000,
      1.5,
      '0',
      '100000',
      '1 62',
      'https://example.test/en/list/162',
      '162\n0',
    ];
    if (!optional) invalid.push('', '\t \u00a0', null);
    for (const value of invalid) {
      const input = { [field]: value };
      expect(validate(input).valid, String(value)).toBe(false);
      expect(tool.input.safeParse(input).success, String(value)).toBe(false);
    }
  });
});

describe('record ID recovery', () => {
  it.each(idTools)(
    '$field reports its accepted forms on both tool surfaces',
    async ({ tool, field, host }) => {
      const hub = useHub();
      for (const value of ['https://example.test/en/list/162', 0, 1.5, true]) {
        const result = await runToolContract(tool, { [field]: value } as never);
        const error = errorOf(result);
        expect(error.data?.reason).toBe('invalid_arguments');
        expect(error.data?.recovery?.hint).toContain(field);
        for (const text of [error.message, error.data?.recovery?.hint, allText(result)]) {
          expect(text).toContain('whole number from 1 to 99999');
          expect(text).toContain('digit string');
          expect(text).toContain(host);
        }
        expect(JSON.stringify(error)).not.toContain('must match pattern');
        expect(JSON.stringify(error)).not.toContain('[hH]');
        expect(allText(result)).not.toContain('[hH]');
      }
      expect(hub.calls).toEqual([]);
    },
  );

  it.each([
    { resource: siteResource, uri: 'unesco://site/invalid', host: 'whc.unesco.org' },
    {
      resource: intangibleHeritageElementResource,
      uri: 'unesco://intangible-heritage/invalid',
      host: 'ich.unesco.org',
    },
  ])(
    '$resource.name rejects malformed URI parameters with readable guidance',
    async ({ resource, uri, host }) => {
      const hub = useHub();
      await expect(readResource(resource, uri)).rejects.toThrow(host);
      await expect(readResource(resource, uri)).rejects.not.toThrow('[hH]');
      expect(hub.calls).toEqual([]);
    },
  );
});

describe('unknown coordinate keys', () => {
  it.each(spatialTools)(
    '$name rejects unknown keys even when all values are blank',
    async (tool) => {
      const hub = useHub();
      const result = await runToolContract(tool, {
        near: { lat: '', lng: ' ', radius: null },
      } as never);
      const error = errorOf(result);
      expect(error.data?.reason).toBe('invalid_arguments');
      expect(error.data?.recovery?.hint).toContain('near accepts: latitude, longitude, radius_km');
      expect(allText(result)).toContain('Unrecognized keys');
      expect(hub.calls).toEqual([]);
    },
  );
});

describe('exact country names', () => {
  it.each(countryTools)('$name matches exact names and aliases with a notice', async (tool) => {
    useHub();
    for (const [country, code, name] of [
      ['Italy', 'IT', 'Italy'],
      ['Holland', 'NL', 'Netherlands'],
      ['Viet Nam', 'VN', 'Vietnam'],
      ['Bosnia and Herzegovina', 'BA', 'Bosnia & Herzegovina'],
      ['Turkey', 'TR', 'Türkiye'],
    ]) {
      const named = await runToolContract(tool, { country, limit: 1 } as never);
      const coded = await runToolContract(tool, { country: code, limit: 1 } as never);
      const { notice, ...base } = structured<SearchResult>(named);
      const { notice: codeNotice, ...codeBase } = structured<SearchResult>(coded);
      expect(base).toEqual(codeBase);
      const expected = `Resolved country to ${code} (${name}).`;
      expect(notice).toContain(expected);
      if (codeNotice) expect(notice).toContain(codeNotice);
      expect(allText(named)).toContain(expected);
    }
  });

  it.each(countryTools)(
    '$name rejects partial and unknown names without loading a snapshot',
    async (tool) => {
      const hub = useHub();
      for (const country of ['Korea', 'Congo', 'Atlantis']) {
        const outcome = await runToolContract(tool, { country } as never);
        const error = errorOf(outcome);
        expect(error.data?.reason).toBe('unknown_country');
        expect(error.data?.recovery?.hint).toContain('unesco_list_reference');
        expect(allText(outcome)).toContain('unknown_country');
      }
      expect(hub.calls).toEqual([]);
    },
  );

  it('continues a whole-word search from the printed country name to its code', async () => {
    const states = { states_names: ['Viet Nam'], iso_codes: ['VN'] };
    useHub({
      rows: {
        whc001: [
          whcRow({ ...states, id_no: '201', name_en: 'Tea hills' }),
          whcRow({ ...states, id_no: '202', name_en: 'Tea plains' }),
          whcRow({ ...states, id_no: '203', name_en: 'Teaching hall' }),
          whcRow({ id_no: '204', name_en: 'Tea valley' }),
        ],
      },
    });
    const query = { query: 'téa', match: 'word', limit: 1 } as const;
    const first = await runToolContract(searchSitesTool, { ...query, country: 'Viet Nam' });
    const page = structured<SearchResult>(first);
    expect(page).toMatchObject({
      totalCount: 2,
      sites: [{ id_no: '201', states: ['Viet Nam'] }],
      facets: { top_countries: [{ code: 'VN', count: 2 }] },
      applied_filters: { country: { code: 'VN' }, match: 'word' },
    });
    expect(allText(first)).toContain('Resolved country to VN (Vietnam).');
    expect(allText(first)).toContain('- match: word');
    expect(allText(first)).toContain('Tea hills');
    expect(page.next_cursor).toBeDefined();
    const second = await runToolContract(searchSitesTool, {
      ...query,
      country: 'VNM',
      cursor: page.next_cursor,
    });
    expect(structured(second)).toMatchObject({ sites: [{ id_no: '202' }], truncated: false });
    expect(allText(second)).toContain('Tea plains');
    expect(allText(second)).not.toContain('Resolved country');
  });

  it('preserves the name notice through pagination and a cursor past the last page', async () => {
    const rows = ['201', '202', '203'].map((id_no) =>
      whcRow({ id_no, name_en: `Site ${id_no}`, iso_codes: ['IT'] }),
    );
    useHub({ rows: { whc001: rows } });
    const first = await runToolContract(searchSitesTool, { country: 'Italy', limit: 1 });
    const firstPage = structured<SearchResult>(first);
    expect(firstPage).toMatchObject({ totalCount: 3, shown: 1, truncated: true });
    expect(firstPage.notice).toContain('Resolved country to IT (Italy).');
    expect(firstPage.notice).toContain('pass next_cursor to continue');
    expect(allText(first)).toContain('Resolved country to IT (Italy).');
    expect(allText(first)).toContain('pass next_cursor to continue');
    expect(firstPage.next_cursor).toBeDefined();

    const second = await runToolContract(searchSitesTool, {
      country: 'IT',
      limit: 1,
      cursor: firstPage.next_cursor,
    });
    const secondPage = structured<SearchResult>(second);
    expect(secondPage).toMatchObject({ sites: [{ id_no: '202' }] });
    expect(secondPage.next_cursor).toBeDefined();
    const cursor = readCursor(secondPage.next_cursor!, createMockContext() as never);
    const beyond = await runToolContract(searchSitesTool, {
      country: 'Italy',
      limit: 1,
      cursor: makeCursor({ ...cursor, offset: 3, limit: 1 }),
    });
    const beyondPage = structured<SearchResult>(beyond);
    expect(beyondPage).toMatchObject({ totalCount: 3, shown: 0, truncated: false, sites: [] });
    expect(beyondPage.next_cursor).toBeUndefined();
    expect(beyondPage.notice).toContain('Resolved country to IT (Italy).');
    expect(beyondPage.notice).toContain('past the last of 3 results');
    expect(allText(beyond)).toContain('Resolved country to IT (Italy).');
    expect(allText(beyond)).toContain('past the last of 3 results');
  });
});
