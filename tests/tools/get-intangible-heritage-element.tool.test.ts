/**
 * @fileoverview Tests for unesco_get_intangible_heritage_element: ich_ref
 * normalization and validation, the full record and its sparse shapes,
 * description_language with its English fallback and notice, the declared
 * error contracts, upstream failure classes, format() parity with
 * structuredContent, and CR/LF in upstream text staying out of inline slots.
 * @module tests/tools/get-intangible-heritage-element.tool.test
 */

import type { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getIntangibleHeritageElementTool as tool } from '@/mcp-server/tools/definitions/get-intangible-heritage-element.tool.js';
import { declaredRecovery } from '../fixtures/contract.js';
import {
  contentFailureCases,
  expectContentFailure,
  settle,
  transportFailureCases,
  withFakeTimers,
} from '../fixtures/failures.js';
import { fieldsWithout, httpFailure, transientFailure, withoutKeys } from '../fixtures/hub.js';
import { ICH_MARKUP_ROWS, ICH_ROWS, ichRow } from '../fixtures/rows.js';
import {
  allText,
  type ContractResult,
  disposeServiceAfterEach,
  errorOf,
  structured,
  textBlocks,
  useHub,
} from '../fixtures/tool.js';

type ElementOutput = z.infer<typeof tool.output> & {
  notice?: string;
  sources: {
    attribution: string;
    data_as_of: string;
    dataset: string;
    license: string;
    title: string;
  }[];
};

disposeServiceAfterEach();

const get = async (input: Record<string, unknown>) => {
  const result = await runToolContract(tool, input as never);
  return { result, out: structured<ElementOutput>(result), text: allText(result) };
};

describe('unesco_get_intangible_heritage_element — record', () => {
  beforeEach(() => {
    useHub();
  });

  it('returns the full record for a multinational element with linked sites', async () => {
    const { out } = await get({ ich_ref: '1001' });
    expect(out).toMatchObject({
      ich_ref: '1001',
      name: 'Synthetic Weaving Rite',
      name_fr: 'Rite de Tissage Synthétique',
      list: 'Representative List',
      country_codes: ['FR', 'BE'],
      countries: ['France', 'Belgium'],
      multinational: true,
      inscribed_year: 2010,
      description: 'First paragraph.\n\nSecond paragraph.',
      concepts: ['Textile craft'],
      concepts_secondary: ['Community', 'Ritual'],
      url: 'https://ich.unesco.org/en/RL/09000',
      image: {
        url: 'https://ich.unesco.org/img/photo/thumb/9000.jpg',
        caption: 'A synthetic caption.',
        copyright: 'Synthetic Photo Agency',
        author: 'A. Tester',
      },
    });
    expect(out.world_heritage_sites).toEqual([
      { id_no: '101', name: 'Alderfen Old Town' },
      { id_no: '102', name: 'Brindle Frontier Forest' },
    ]);
  });

  it('carries the source attribution', async () => {
    const { out } = await get({ ich_ref: '1001' });
    expect(out.sources).toEqual([
      {
        dataset: 'ich001',
        title: 'Intangible Heritage List',
        data_as_of: '2026-09-30T02:06:00+00:00',
        license: 'CC BY-SA 4.0',
        attribution: 'UNESCO — Intangible Heritage List (ich001), UNESCO Data Hub, CC BY-SA 4.0',
      },
    ]);
  });

  it('keeps a sparse element sparse: empty concept lists, no linked sites, no caption or credit', async () => {
    const { out, text } = await get({ ich_ref: '1002' });
    expect(out).toMatchObject({
      list: 'Urgent Safeguarding List',
      country_codes: ['ET'],
      multinational: false,
      inscribed_year: 2008,
      concepts: [],
      concepts_secondary: [],
      world_heritage_sites: [],
      url: 'https://ich.unesco.org/en/USL/01002',
    });
    expect(text).toContain('**Concepts:** None recorded');
    expect(text).toContain('**Secondary concepts:** None recorded');
    expect(text).toContain('- None linked');
    expect(text).toContain('- **Multinational:** No');
  });

  it('carries a descriptive caption longer than a name whole, on both surfaces', async () => {
    const caption = `${'Dancers in red cloaks circle the fire at the village square. '.repeat(33)}End`;
    expect(caption.length).toBeGreaterThan(2_000);
    useHub({
      rows: { ich001: [ichRow({ ich_public_ref: '114', main_image_caption_en: caption })] },
    });
    const { out, text } = await get({ ich_ref: '114' });
    expect(out.image?.caption).toBe(caption);
    expect(text).toContain(`**Caption:**\n> ${caption}\n\n© Synthetic Photo Agency`);
  });

  it('omits caption, copyright, and author from the image when UNESCO records none', async () => {
    const { out, text } = await get({ ich_ref: '1003' });
    expect(out.image).toEqual({ url: 'https://ich.unesco.org/img/photo/thumb/9000.jpg' });
    expect(out.list).toBe('Register of Good Safeguarding Practices');
    expect(text).toContain('**Image:** https://ich.unesco.org/img/photo/thumb/9000.jpg');
    expect(text).not.toContain('Caption:');
    expect(text).not.toContain('©');
    expect(text).not.toContain('Photo:');
  });

  it('strips inline tags from linked site names at load', async () => {
    useHub({
      rows: {
        ich001: [
          ichRow({
            ich_public_ref: '1',
            whc_sites: JSON.stringify([
              {
                ref: '',
                name_en: 'A <em>Tagged</em> Site',
                url: 'https://whc.unesco.org/en/list/7',
              },
            ]),
          }),
        ],
      },
    });
    const { out } = await get({ ich_ref: 1 });
    expect(out.world_heritage_sites).toEqual([{ id_no: '7', name: 'A Tagged Site' }]);
  });
});

describe('unesco_get_intangible_heritage_element — ich_ref input', () => {
  beforeEach(() => {
    useHub();
  });

  it.each([
    ['a number', 1001, '1001'],
    ['a digit string', '1001', '1001'],
    ['a padded string', ' 01001 ', '1001'],
    ['the element page URL', 'https://ich.unesco.org/en/RL/01001', '1001'],
    ['a localized Urgent Safeguarding URL without a scheme', 'ich.unesco.org/fr/USL/01002', '1002'],
    ['an Art18 page URL with a trailing slash', 'https://ich.unesco.org/en/Art18/01003/', '1003'],
  ])('accepts %s', async (_label, ich_ref, expected) => {
    const { out } = await get({ ich_ref });
    expect(out.ich_ref).toBe(expected);
  });

  it.each([
    ['a non-numeric string', 'abc'],
    ['a blank string (required, never unset)', ''],
    ['whitespace', '   '],
    ['zero', '0'],
    ['a six-digit ref', '100000'],
    ['a negative number', -3],
    ['a fractional number', 1.5],
    ['an unknown list segment in the URL', 'https://ich.unesco.org/en/XX/01001'],
    ['a World Heritage page URL', 'https://whc.unesco.org/en/list/101/'],
    ['null', null],
  ])('rejects %s as invalid arguments', async (_label, ich_ref) => {
    const error = errorOf(await runToolContract(tool, { ich_ref } as never));
    expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(error.data?.reason).toBe('invalid_arguments');
  });

  it('rejects a missing ich_ref and names the field in the hint', async () => {
    const error = errorOf(await runToolContract(tool, {} as never));
    expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(error.data?.recovery?.hint).toContain('ich_ref');
  });
});

describe('unesco_get_intangible_heritage_element — declared errors', () => {
  it('element_not_found: NotFound with reason, ref, and the declared recovery', async () => {
    useHub();
    const result = await runToolContract(tool, { ich_ref: 9999 });
    const error = errorOf(result);
    expect(error.code).toBe(JsonRpcErrorCode.NotFound);
    expect(error.data).toMatchObject({
      reason: 'element_not_found',
      ich_ref: '9999',
      recovery: { hint: declaredRecovery(tool.errors, 'element_not_found') },
    });
    expect(error.data?.recovery?.hint).toContain('unesco_search_intangible_heritage');
    expect(allText(result)).toContain('Recovery: Find the element');
    expect(allText(result)).toContain('(reason element_not_found)');
  });

  it('element_not_found via the handler directly carries the reason on the thrown error', async () => {
    useHub();
    await expect(
      tool.handler(
        tool.input.parse({ ich_ref: '4242' }),
        createMockContext({ errors: tool.errors }),
      ),
    ).rejects.toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      data: { reason: 'element_not_found' },
    });
  });

  it('element_not_found on an empty dataset', async () => {
    useHub({ rows: { ich001: [] } });
    const error = errorOf(await runToolContract(tool, { ich_ref: 1001 }));
    expect(error.data?.reason).toBe('element_not_found');
  });

  it('a ref that only differs by padding is the same element, not a miss', async () => {
    useHub();
    const { out } = await get({ ich_ref: '00001001' });
    expect(out.ich_ref).toBe('1001');
  });

  it('snapshot_unavailable: ServiceUnavailable with dataset, retryAfter, and the declared recovery', async () => {
    useHub({ intercept: () => transientFailure() });
    const result = await runToolContract(tool, { ich_ref: 1001 });
    const error = errorOf(result);
    expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect(error.data).toMatchObject({
      reason: 'snapshot_unavailable',
      dataset: 'ich001',
      retryAfter: 60,
      recovery: { hint: declaredRecovery(tool.errors, 'snapshot_unavailable') },
    });
    expect(allText(result)).toContain('Recovery: The UNESCO Data Hub could not be reached');
  });

  it('fails fast on later calls during the backoff without touching the upstream', async () => {
    const hub = useHub({ intercept: () => httpFailure(404) });
    await runToolContract(tool, { ich_ref: 1001 });
    const calls = hub.calls.length;
    const again = errorOf(await runToolContract(tool, { ich_ref: 1001 }));
    expect(again.data?.reason).toBe('snapshot_unavailable');
    expect(hub.calls).toHaveLength(calls);
  });

  it('does not let an unreadable World Heritage or biosphere dataset affect an element lookup', async () => {
    useHub({ intercept: (call) => (call.dataset === 'ich001' ? undefined : httpFailure(404)) });
    const { out } = await get({ ich_ref: '1001' });
    expect(out.ich_ref).toBe('1001');
  });

  it('does not read the sibling datasets', async () => {
    const hub = useHub();
    await get({ ich_ref: '1001' });
    expect(hub.callsFor('whc001')).toHaveLength(0);
    expect(hub.callsFor('mab001')).toHaveLength(0);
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
      tool,
      { ich_ref: 1001 },
      { context: { signal: controller.signal } },
    );
    await vi.waitFor(() => expect(hub.callsFor('ich001', 'export')).toHaveLength(1));
    controller.abort(new Error('cancelled by caller'));
    const error = errorOf(await pending);
    expect(error.code).toBe(JsonRpcErrorCode.RequestCancelled);
    release?.();
  });
});

describe('unesco_get_intangible_heritage_element — upstream failure classes', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(transportFailureCases('ich001', ICH_ROWS.length))(
    'reports %s as retryable snapshot_unavailable with the declared recovery',
    async (_label, intercept) => {
      withFakeTimers();
      useHub({ intercept });
      const error = errorOf(await settle(runToolContract(tool, { ich_ref: 1001 })));
      expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
      expect(error.data).toMatchObject({
        reason: 'snapshot_unavailable',
        retryable: true,
        dataset: 'ich001',
        recovery: { hint: declaredRecovery(tool.errors, 'snapshot_unavailable') },
      });
    },
  );

  it.each(contentFailureCases('ich001'))(
    'reports %s as non-retryable snapshot_unavailable with the service recovery',
    async (_label, hub) => {
      useHub(hub);
      const result = await runToolContract(tool, { ich_ref: 1001 });
      const error = errorOf(result);
      expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
      expectContentFailure(error, 'ich001', declaredRecovery(tool.errors, 'snapshot_unavailable'));
      expect(allText(result)).toContain(`Recovery: ${error.data?.recovery?.hint}`);
      expect(allText(result)).toContain('not retryable');
    },
  );

  it('reports a license change as snapshot_unavailable', async () => {
    useHub({ metas: { ich001: { license: 'All rights reserved' } } });
    const error = errorOf(await runToolContract(tool, { ich_ref: 1001 }));
    expect(error.data?.reason).toBe('snapshot_unavailable');
  });

  it.each([
    ['an unknown list', { type_of_element_en: 'Unlisted' }],
    ['a non-alpha-2 country', { countries: ['FRA'] }],
    ['a malformed whc_sites string', { whc_sites: '{not json' }],
    ['a site link without a url', { whc_sites: JSON.stringify([{ ref: '566', name_en: 'A' }]) }],
    [
      'a site link whose url names no site',
      {
        whc_sites: JSON.stringify([
          { ref: '566', name_en: 'A', url: 'https://whc.unesco.org/en/list/' },
        ]),
      },
    ],
    ['a caption past 65,536 characters', { main_image_caption_en: 'a'.repeat(65_537) }],
    ['a missing description', { description_en: null }],
  ])('reports a row with %s as snapshot_unavailable', async (_label, overrides) => {
    useHub({ rows: { ich001: [ichRow(overrides)] } });
    const error = errorOf(await runToolContract(tool, { ich_ref: 9000 }));
    expect(error.data?.reason).toBe('snapshot_unavailable');
  });
});

describe('unesco_get_intangible_heritage_element — description_language', () => {
  beforeEach(() => {
    useHub();
  });

  it('without description_language returns the English record, no description_language or notice, and the same content[]', async () => {
    const { result, out } = await get({ ich_ref: '1001' });
    expect(Object.keys(out)).toEqual([
      'ich_ref',
      'name',
      'name_fr',
      'list',
      'country_codes',
      'countries',
      'multinational',
      'inscribed_year',
      'description',
      'concepts',
      'concepts_secondary',
      'world_heritage_sites',
      'url',
      'image',
      'sources',
    ]);
    expect(out.description).toBe('First paragraph.\n\nSecond paragraph.');
    expect(textBlocks(result)).toEqual([
      '## Synthetic Weaving Rite (ich_ref 1001)\n- **French name:** Rite de Tissage Synthétique\n- **List:** Representative List\n- **Countries:** France (FR), Belgium (BE)\n- **Inscribed:** 2010\n- **Multinational:** Yes\n- **URL:** https://ich.unesco.org/en/RL/09000\n\n**Description:**\n> First paragraph.\n>\n> Second paragraph.\n\n**Concepts:** Textile craft\n**Secondary concepts:** Community, Ritual\n\n**Linked World Heritage sites:**\n- 101 — Alderfen Old Town\n- 102 — Brindle Frontier Forest\n\n**Image:** https://ich.unesco.org/img/photo/thumb/9000.jpg\n\n**Caption:**\n> A synthetic caption.\n\n© Synthetic Photo Agency\nPhoto: A. Tester',
      '\n\nSource: UNESCO — Intangible Heritage List (ich001), UNESCO Data Hub, CC BY-SA 4.0 · data as of 2026-09-30T02:06:00+00:00 · https://creativecommons.org/licenses/by-sa/4.0/',
    ]);
  });

  it.each(['', '  ', null])(
    'reads description_language %j as unset',
    async (description_language) => {
      const unset = await get({ ich_ref: '1001' });
      const blank = await get({ ich_ref: '1001', description_language });
      expect(blank.out).toEqual(unset.out);
      expect(textBlocks(blank.result)).toEqual(textBlocks(unset.result));
    },
  );

  it('returns the French description, cleaned, labelled fr in both surfaces, with no notice', async () => {
    const { out, text } = await get({ ich_ref: '1001', description_language: 'fr' });
    expect(out.description).toBe('Premier paragraphe.\n\nDeuxième paragraphe & fin.');
    expect(out.description_language).toBe('fr');
    expect(out.notice).toBeUndefined();
    expect(tool.output.parse(out)).toMatchObject({ description_language: 'fr' });
    expect(text).toContain(
      '**Description (fr):**\n> Premier paragraphe.\n>\n> Deuxième paragraphe & fin.',
    );
    expect(text).not.toContain('First paragraph.');
    expect(text).not.toContain('UNESCO publishes no');
  });

  it('folds FR to fr and labels an explicit en request', async () => {
    expect((await get({ ich_ref: '1001', description_language: 'FR' })).out).toMatchObject({
      description_language: 'fr',
    });
    const { out, text } = await get({ ich_ref: '1001', description_language: 'en' });
    expect(out).toMatchObject({
      description: 'First paragraph.\n\nSecond paragraph.',
      description_language: 'en',
    });
    expect(out.notice).toBeUndefined();
    expect(text).toContain('**Description (en):**\n> First paragraph.');
  });

  it('keeps every other field as the English call returns it', async () => {
    const english = (await get({ ich_ref: '1001' })).out;
    const french = (await get({ ich_ref: '1001', description_language: 'fr' })).out;
    const { description: _fr, description_language: _language, ...frenchRest } = french;
    const { description: _en, ...englishRest } = english;
    expect(frenchRest).toEqual(englishRest);
  });

  it('falls back to the English description with description_language en and a notice naming French', async () => {
    const { out, text } = await get({ ich_ref: '1002', description_language: 'fr' });
    expect(out.description).toBe('A synthetic practice used as test data.');
    expect(out.description_language).toBe('en');
    expect(out.notice).toBe(
      'UNESCO publishes no French description for this element; description is in English.',
    );
    expect(text).toContain('**Description (en):**\n> A synthetic practice used as test data.');
    expect(text).toContain(`\n> ${out.notice}`);
  });

  it('reads description_fr dropped from the metadata as unpublished, never failing the load', async () => {
    useHub({
      fields: { ich001: fieldsWithout('ich001', ['description_fr']) },
      rows: { ich001: withoutKeys(ICH_ROWS, ['description_fr']) },
    });
    const { out } = await get({ ich_ref: '1001', description_language: 'fr' });
    expect(out).toMatchObject({
      description: 'First paragraph.\n\nSecond paragraph.',
      description_language: 'en',
      notice: 'UNESCO publishes no French description for this element; description is in English.',
    });
  });

  it.each(['es', 'zh', 'de', 'french', 2])(
    'rejects description_language %j as invalid arguments',
    async (description_language) => {
      const error = errorOf(
        await runToolContract(tool, { ich_ref: '1001', description_language } as never),
      );
      expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(error.data?.reason).toBe('invalid_arguments');
    },
  );
});

describe('unesco_get_intangible_heritage_element — format() parity and text safety', () => {
  beforeEach(() => {
    useHub();
  });

  it('renders every structured field the model needs', async () => {
    const { result, out, text } = await get({ ich_ref: '1001' });
    const body = textBlocks(result)[0] ?? '';
    for (const expected of [
      out.name,
      `ich_ref ${out.ich_ref}`,
      out.name_fr,
      out.list,
      'France (FR), Belgium (BE)',
      String(out.inscribed_year),
      out.url,
      ...out.description.split(/\n+/),
      ...out.concepts,
      ...out.concepts_secondary,
      ...out.world_heritage_sites.map((s) => `${s.id_no} — ${s.name}`),
      out.image?.url,
      out.image?.caption,
      out.image?.copyright,
      out.image?.author,
    ]) {
      expect(body, String(expected)).toContain(String(expected));
    }
    expect(text).toContain('- **Multinational:** Yes');
    expect(text).toContain('Source: UNESCO — Intangible Heritage List (ich001)');
  });

  it('quotes a multi-paragraph description line by line', async () => {
    const { text } = await get({ ich_ref: '1001' });
    expect(text).toContain('**Description:**\n> First paragraph.\n>\n> Second paragraph.');
  });

  it('joins concept terms with commas on one line each', async () => {
    const { text } = await get({ ich_ref: '1001' });
    expect(text).toContain('**Concepts:** Textile craft');
    expect(text).toContain('**Secondary concepts:** Community, Ritual');
  });

  it('flattens CR/LF in inline upstream text and quotes it in the description', async () => {
    useHub({
      rows: {
        ich001: [
          ichRow({
            ich_public_ref: '77',
            title_en: 'Evil\r\n# Injected Heading',
            title_fr: 'Nom\nFrançais',
            description_en: 'First line.\n\n## Not A Heading\n- not a list\r\nTail',
            concepts_primary_names: ['Line\nOne', 'Two\r\n- item'],
            concepts_secondary_names: ['Sec\r\n# Heading'],
            whc_sites: JSON.stringify([
              { ref: '', name_en: 'Site\r\n## Name', url: 'https://whc.unesco.org/en/list/5' },
            ]),
            main_image_caption_en: 'Caption\nSecond',
            main_image_copyright: 'Owner\r\n**bold**',
            main_image_author: 'Author\nName',
          }),
        ],
      },
    });
    const { out, text } = await get({ ich_ref: '77' });

    expect(out.name).toBe('Evil\r\n# Injected Heading');
    expect(out.concepts[0]).toBe('Line\nOne');

    const lines = text.split('\n');
    expect(lines).toContain('## Evil # Injected Heading (ich_ref 77)');
    expect(lines).toContain('- **French name:** Nom Français');
    expect(text).toContain('**Concepts:** Line One, Two - item');
    expect(text).toContain('**Secondary concepts:** Sec # Heading');
    expect(text).toContain('- 5 — Site ## Name');
    expect(text).toContain('**Caption:**\n> Caption\n> Second\n\n© Owner **bold**');
    expect(text).toContain('Photo: Author Name');
    expect(lines.some((l) => l.startsWith('# Injected') || l.startsWith('## Name'))).toBe(false);

    const quoted = ['> First line.', '>', '> ## Not A Heading', '> - not a list', '> Tail'];
    const start = lines.indexOf(quoted[0] as string);
    expect(lines.slice(start, start + quoted.length)).toEqual(quoted);
    expect(lines.some((l) => l === '## Not A Heading' || l === '- not a list')).toBe(false);
    expect(text).not.toContain('\r');
  });

  it('prints page and image URLs carrying link syntax with their brackets percent-encoded, keeping the hrefs in structuredContent', async () => {
    const page = 'https://ich.unesco.org/en/RL/[x](https://example.test/a)';
    const image = 'https://ich.unesco.org/img/![i](https://example.test/t.gif)';
    useHub({
      rows: {
        ich001: [ichRow({ ich_public_ref: '78', http_url_en: page, main_image_url: image })],
      },
    });
    const { out, text } = await get({ ich_ref: '78' });

    expect(out.url).toBe(page);
    expect(out.image?.url).toBe(image);
    expect(text).toContain(
      '- **URL:** https://ich.unesco.org/en/RL/%5Bx%5D(https://example.test/a)',
    );
    expect(text).toContain(
      '**Image:** https://ich.unesco.org/img/!%5Bi%5D(https://example.test/t.gif)',
    );
    expect(text).not.toMatch(/[[\]]/);
  });
});

describe('unesco_get_intangible_heritage_element — image caption', () => {
  const IMAGE = 'https://ich.unesco.org/img/photo/thumb/9000.jpg';

  /** The record body's image block, `**Image:**` to the end, one entry per line. */
  const imageBlock = (result: ContractResult) => {
    const body = textBlocks(result)[0] ?? '';
    return body.slice(body.indexOf('**Image:**')).split('\n');
  };

  /** The caption as content[] quotes it: the lines after `**Caption:**` up to a blank line, `> ` removed. */
  const quotedCaption = (result: ContractResult) => {
    const lines = imageBlock(result);
    const start = lines.indexOf('**Caption:**') + 1;
    const end = lines.indexOf('', start);
    expect(start, 'caption label').toBeGreaterThan(0);
    return lines
      .slice(start, end === -1 ? undefined : end)
      .map((line) => line.replace(/^> ?/, ''))
      .join('\n');
  };

  const withCaption = (overrides: Record<string, unknown>) =>
    useHub({ rows: { ich001: [ichRow({ ich_public_ref: '114', ...overrides })] } });

  it('quotes a long caption line for line, its whitespace runs intact', async () => {
    const caption = `${'Dancers in exceptionally colourful costumes   white robes circle the square. '.repeat(27)}End`;
    expect(caption.length).toBeGreaterThan(2_000);
    withCaption({ main_image_caption_en: caption });
    const { result, out } = await get({ ich_ref: '114' });
    expect(out.image?.caption).toBe(caption);
    expect(quotedCaption(result)).toBe(caption);
  });

  it('renders a caption line break as one quoted line per caption line', async () => {
    withCaption({ main_image_caption_en: 'Masked dancers at dusk.\nPhoto taken in 2019.' });
    const { result } = await get({ ich_ref: '114' });
    expect(imageBlock(result)).toEqual([
      `**Image:** ${IMAGE}`,
      '',
      '**Caption:**',
      '> Masked dancers at dusk.',
      '> Photo taken in 2019.',
      '',
      '© Synthetic Photo Agency',
      'Photo: A. Tester',
    ]);
  });

  it('sets the caption quote between blank lines, so the credit lines stay outside it', async () => {
    useHub();
    const { result } = await get({ ich_ref: '1001' });
    const lines = imageBlock(result);
    expect(lines).toEqual([
      `**Image:** ${IMAGE}`,
      '',
      '**Caption:**',
      '> A synthetic caption.',
      '',
      '© Synthetic Photo Agency',
      'Photo: A. Tester',
    ]);
    // CommonMark continues a blockquote onto a following non-blank line; a blank line ends it.
    const lastQuoted = lines.findLastIndex((line) => line.startsWith('>'));
    expect(lines[lastQuoted + 1]).toBe('');
  });

  it('ends the image block at the caption quote when no credit follows', async () => {
    withCaption({ main_image_copyright: null, main_image_author: null });
    const { result, out } = await get({ ich_ref: '114' });
    expect(out.image).toEqual({ url: IMAGE, caption: 'A synthetic caption.' });
    expect(imageBlock(result)).toEqual([
      `**Image:** ${IMAGE}`,
      '',
      '**Caption:**',
      '> A synthetic caption.',
    ]);
  });

  it('prints no caption label for an image without a caption, credits on single flattened lines', async () => {
    withCaption({
      main_image_caption_en: null,
      main_image_copyright: 'Synthetic   Photo\nAgency',
      main_image_author: 'A.  Tester',
    });
    const { result, out } = await get({ ich_ref: '114' });
    expect(out.image).toEqual({
      url: IMAGE,
      copyright: 'Synthetic   Photo\nAgency',
      author: 'A.  Tester',
    });
    expect(imageBlock(result)).toEqual([
      `**Image:** ${IMAGE}`,
      '© Synthetic Photo Agency',
      'Photo: A. Tester',
    ]);
  });

  it('escapes link and HTML syntax inside the quoted caption', async () => {
    withCaption({
      main_image_caption_en: 'See [the rite](https://example.test/x) <span>now</span>',
    });
    const { result } = await get({ ich_ref: '114' });
    expect(imageBlock(result)).toContain(
      '> See \\[the rite\\](https://example.test/x) \\<span\\>now\\</span\\>',
    );
  });
});

describe('unesco_get_intangible_heritage_element — ICH page markup', () => {
  beforeEach(() => {
    useHub({ rows: { ich001: [...ICH_ROWS, ...ICH_MARKUP_ROWS] } });
  });

  const MARKUP = ["''", '__', '[[', '\\[\\[', '^^', '-VIDEO:', 'MED-R'];

  /** The quote content[] renders under `**{label}:**`, up to the blank line that closes it. */
  const renderedQuote = (body: string, label: string) => {
    const head = `**${label}:**\n`;
    const start = body.indexOf(head);
    expect(start, `${label} label`).toBeGreaterThanOrEqual(0);
    const end = body.indexOf('\n\n', start + head.length);
    return body.slice(start + head.length, end === -1 ? undefined : end);
  };

  it.each([
    [
      'English',
      {},
      'Description',
      'Northern Federation\nSynthetic wrestling is played with a satba belt.\nIt is taught at all levels.\n\nSouthern Republic\nSynthetic wrestling is a popular sport.\n\nOn 1 May 2024, the Committee renamed the element (Decision 19.COM 7 (https://ich.unesco.org/en/decisions/19.COM/7)).',
    ],
    [
      'French',
      { description_language: 'fr' },
      'Description (fr)',
      "Fédération du Nord\nLa lutte se pratique depuis le XVIIIe siècle avec des satbas.\n\nRépublique du Sud\nCas d'extrême urgence, un_tiret, et le XIXe siècle.",
    ],
  ])(
    'serves the %s description without the page markup on both surfaces',
    async (_label, input, label, expected) => {
      const { result, out } = await get({ ich_ref: '1101', ...input });
      const body = textBlocks(result)[0] ?? '';
      // Nothing in the rendered quote renders bold or italic.
      expect(renderedQuote(body, label)).not.toMatch(/\*\*|__/);
      expect(out.description).toBe(expected);
      const quote = expected
        .split('\n')
        .map((line) => (line === '' ? '>' : `> ${line}`))
        .join('\n');
      expect(body).toContain(`**${label}:**\n${quote}\n\n**Concepts:**`);
      for (const form of MARKUP) {
        expect(out.description, form).not.toContain(form);
        expect(body, form).not.toContain(form);
      }
    },
  );
});
