/**
 * @fileoverview Tests for the export-row schemas, their text length bounds, and
 * their text booleans; the edge parsers (text cleanup, the ICH page markup and
 * the World Heritage doubled apostrophes with their linear-time scans, criteria
 * and the criterion (vi) inference, the `components_list` parser with its
 * rejection count, the year parsers, the `whc_sites` parser and its linear-time
 * url check); and the row → domain mappers, against synthetic fixture rows.
 * @module tests/services/unesco-datahub/rows.test
 */

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  cleanText,
  DatasetMetaSchema,
  EG_FIELDS,
  EgRowSchema,
  ICH_FIELDS,
  IchRowSchema,
  justificationNamesVi,
  MAB_FIELDS,
  MabRowSchema,
  parseComponentsList,
  parseCriteriaTxt,
  parseFusedYears,
  parsePeriodicReviewYears,
  parseWhcSites,
  stripIchMarkup,
  toBiosphereReserve,
  toGeopark,
  toHeritageSite,
  toIntangibleElement,
  unescapeWhcApostrophes,
  WHC_FIELDS,
  WhcRowSchema,
  yearsIn,
} from '@/services/unesco-datahub/rows.js';
import {
  componentsList,
  EG_ROWS,
  egRow,
  ICH_MARKUP_ROWS,
  ichRow,
  MAB_REVIEW_ROWS,
  mabRow,
  multiPoint,
  WHC_ROWS,
  whcRow,
} from '../../fixtures/rows.js';

const whcById = (id: string) => {
  const row = WHC_ROWS.find((r) => r.id_no === id);
  if (!row) throw new Error(`fixture ${id} missing`);
  return WhcRowSchema.parse(row);
};

/** A `whc001` MultiPoint geometry holding exactly `coordinates`, well-formed or not. */
const geometry = (coordinates: unknown[]) => ({ type: 'MultiPoint', coordinates });

/** `unit` repeated and cut to exactly `length` characters. */
const fill = (unit: string, length: number) =>
  unit.repeat(Math.ceil(length / unit.length)).slice(0, length);

/**
 * This thread's CPU time per call of `run` over a batch of `calls` calls, in
 * ms, which load on other cores does not inflate.
 */
function cpuMsPerCall(run: () => unknown, calls: number): number {
  const before = process.threadCpuUsage();
  for (let i = 0; i < calls; i += 1) run();
  const { user, system } = process.threadCpuUsage(before);
  return (user + system) / 1_000 / calls;
}

/**
 * Asserts `run` costs time linear in its input's length across a 64× span
 * from `from` characters (5k → 320k by default). The input doubles, and each
 * size is timed three times, each beside a fresh timing of the `from` input;
 * every timing is a batch of calls that together read 64 × `from` characters,
 * so a small input still measures above the timer's resolution. At each size
 * the fastest per-call time must stay under `maxMsPerCall` of thread CPU before
 * the next size runs, and the growth is the least of the three pair ratios, so
 * a garbage-collection pause or a slower core under one timing cannot fail
 * linear work. Across the span the growth must stay under 256× (linear is 64×,
 * quadratic 4,096×). Call it from a test whose timeout is 0: vitest cannot
 * interrupt a synchronous body.
 */
function expectLinearTime(
  build: (length: number) => string,
  run: (input: string) => unknown,
  maxMsPerCall: number,
  from = 5_000,
): void {
  const largest = from * 64;
  const calls = (input: string) => Math.max(1, Math.round(largest / input.length));
  const base = build(from);
  run(base);
  let growth = 1;
  for (let size = from * 2; size <= largest; size *= 2) {
    const input = build(size);
    run(input);
    let fastest = Number.POSITIVE_INFINITY;
    let least = Number.POSITIVE_INFINITY;
    for (let pair = 0; pair < 3; pair += 1) {
      const baseMs = cpuMsPerCall(() => run(base), calls(base));
      const sizeMs = cpuMsPerCall(() => run(input), calls(input));
      fastest = Math.min(fastest, sizeMs);
      least = Math.min(least, sizeMs / Math.max(baseMs, 0.000_1));
    }
    expect(fastest, `${size} characters`).toBeLessThan(maxMsPerCall);
    growth = least;
  }
  expect(growth, `growth over ${from}–${largest} characters`).toBeLessThan(256);
}

describe('field allowlists', () => {
  it.each([
    ['whc001', WHC_FIELDS, WhcRowSchema],
    ['ich001', ICH_FIELDS, IchRowSchema],
    ['mab001', MAB_FIELDS, MabRowSchema],
  ] as const)('%s select list equals the strict row schema keys', (_id, fields, schema) => {
    expect([...fields].sort()).toEqual(Object.keys(schema.shape).sort());
  });

  it('matches the keys of the synthetic row builders', () => {
    expect(Object.keys(whcRow()).sort()).toEqual([...WHC_FIELDS].sort());
    expect(Object.keys(ichRow()).sort()).toEqual([...ICH_FIELDS].sort());
    expect(Object.keys(mabRow()).sort()).toEqual([...MAB_FIELDS].sort());
  });

  it('eg0001 select list equals the strict row schema keys and the row builder', () => {
    expect([...EG_FIELDS].sort()).toEqual(Object.keys(EgRowSchema.shape).sort());
    expect(Object.keys(egRow()).sort()).toEqual([...EG_FIELDS].sort());
  });
});

describe('cleanText', () => {
  it.each([
    ['a <em>b</em> c', 'a b c'],
    ['<I>Italic</I> and <U>under</U>', 'Italic and under'],
    ['x<sup>2</sup> <small>s</small> <b>b</b> <strong>st</strong>', 'x2 s b st'],
    ['<EM >spaced</EM >', 'spaced'],
  ])('strips the closed inline tag list: %j', (input, expected) => {
    expect(cleanText(input)).toBe(expected);
  });

  it.each([
    ['one<br />two', 'one two'],
    ['one<br>two', 'one two'],
    ['one<BR/>two', 'one two'],
  ])('turns a line-break tag into a space: %j', (input, expected) => {
    expect(cleanText(input)).toBe(expected);
  });

  it('leaves other angle-bracket text alone', () => {
    expect(cleanText('a <span>b</span> and 1 < 2 > 0')).toBe('a <span>b</span> and 1 < 2 > 0');
  });

  it('decodes numeric and the five named XML entities', () => {
    expect(cleanText('&#39;x&#39; &#x41; &amp; &lt;&gt; &quot;q&quot; &apos;')).toBe(
      `'x' A & <> "q" '`,
    );
  });

  it('keeps unknown and invalid entities as written', () => {
    expect(cleanText('a&hellip;b &#0; &#1114112; &#xD800;x')).toContain('&hellip;');
    expect(cleanText('&#0;')).toBe('&#0;');
    expect(cleanText('&#1114112;')).toBe('&#1114112;');
  });

  it('keeps entity-shaped Object.prototype names as written', () => {
    expect(cleanText('&constructor; &__proto__; &toString; &hasOwnProperty;')).toBe(
      '&constructor; &__proto__; &toString; &hasOwnProperty;',
    );
  });

  it('does not double-decode', () => {
    expect(cleanText('&amp;lt;')).toBe('&lt;');
    expect(cleanText('&amp;lt;li&amp;gt;item&amp;lt;/li&amp;gt;')).toBe(
      '&lt;li&gt;item&lt;/li&gt;',
    );
  });

  it('trims the result and preserves inner newlines', () => {
    expect(cleanText('  a\nb  ')).toBe('a\nb');
    expect(cleanText('   ')).toBe('');
  });

  it('keeps inner whitespace runs and blank lines as written', () => {
    expect(cleanText('First.\n\nSecond.  Third.\t\tEnd.')).toBe(
      'First.\n\nSecond.  Third.\t\tEnd.',
    );
  });

  it('decodes an encoded angle bracket in prose to a literal one, stripping nothing around it', () => {
    expect(cleanText('depths &lt; 5 km and &gt;2,200 m')).toBe('depths < 5 km and >2,200 m');
    expect(cleanText('forest (<1,300 masl), <em>scrub</em> (>2,200 masl)')).toBe(
      'forest (<1,300 masl), scrub (>2,200 masl)',
    );
  });

  it('decodes an encoded inline tag to literal text rather than stripping it', () => {
    expect(cleanText('&lt;em&gt;Old&lt;/em&gt; Town')).toBe('<em>Old</em> Town');
  });

  it('decodes &#160; and &#xA0; to a no-break space', () => {
    expect(cleanText('a&#160;b&#xA0;c')).toBe('a\u00a0b\u00a0c');
  });

  it('decodes &nbsp; to the same no-break space, in any case', () => {
    expect(cleanText('Lake&nbsp;Salagou and&NBSP;more')).toBe('Lake\u00a0Salagou and\u00a0more');
  });

  it('turns an entity-encoded <ul>/<li> list into one line per item', () => {
    expect(
      cleanText(
        '&lt;ul&gt; &lt;li&gt;Explore the mines.&lt;/li&gt; &lt;li&gt;Follow the trail.&lt;/li&gt; &lt;/ul&gt;',
      ),
    ).toBe('Explore the mines.\nFollow the trail.');
  });

  it('turns a raw list the same way, any case, and keeps the text around it on its own lines', () => {
    expect(cleanText('Highlights:<ul><li>Caves</li>\n<LI >Cliffs</LI ></ul>More text.')).toBe(
      'Highlights:\nCaves\nCliffs\nMore text.',
    );
    expect(cleanText('&LT;UL&GT;&LT;LI&GT;One&LT;/LI&GT;&LT;/UL&GT;')).toBe('One');
  });

  it('cleans inline tags and entities inside list items', () => {
    expect(
      cleanText(
        '&lt;ul&gt;&lt;li&gt;The &quot;<em>red</em>&quot; earth&#39;s&nbsp;quarry &amp; caves &lt; 5 km&lt;/li&gt;&lt;/ul&gt;',
      ),
    ).toBe('The "red" earth\'s\u00a0quarry & caves < 5 km');
  });

  it('leaves list-like text that is not a whole tag alone', () => {
    expect(cleanText('a <list> b <lime> c <u l> d &lt;ul e')).toBe(
      'a <list> b <lime> c <u l> d <ul e',
    );
  });

  describe('runs in linear time on adversarial list markup and entities', () => {
    it.each<[string, (length: number) => string]>([
      ['a repeated raw opener with no closer', (n) => fill('<li', n)],
      ['a repeated encoded opener with no closer', (n) => fill('&lt;li', n)],
      ['one opener before a whitespace run with no closer', (n) => `<li${' '.repeat(n - 3)}`],
      ['nested raw openers', (n) => fill('<ul><li>', n)],
      ['nested encoded openers', (n) => fill('&lt;ul&gt;&lt;li&gt;', n)],
      ['tags, whitespace, and broken openers', (n) => fill('<li>  <li  ', n)],
      ['a whitespace run with no tag', (n) => `${' '.repeat(n - 1)}x`],
      ['openers interleaved with line breaks', (n) => fill('<li>\n&lt;li \n', n)],
      ['one numeric entity with no semicolon', (n) => `&#${'1'.repeat(n - 2)}`],
      ['repeated hex entity openers with no semicolon', (n) => fill('&#x1', n)],
      ['a run of ampersands', (n) => fill('&', n)],
      ['repeated inline-tag openers with no closer', (n) => fill('<i', n)],
      ['repeated line-break openers with no closer', (n) => fill('<br', n)],
    ])(
      '%s: linear in thread CPU time from 5k to 320k characters',
      (_label, build) => {
        expectLinearTime(build, cleanText, 50);
      },
      0,
    );
  });
});

/** Shapes every scan is timed on: one long line ending in a break, and line breaks throughout. */
const LINE_SHAPES: [string, (length: number) => string][] = [
  ['one long line ending in a break', (n) => `${fill('§1 x', n - 2)}\ny`],
  ['line breaks throughout', (n) => fill('  \r\n', n)],
];

describe('stripIchMarkup', () => {
  it.each([
    ["''…'' around terms", "such as the ''dutar'' or ''gyjak''", 'such as the dutar or gyjak'],
    [
      '__…__ around a heading',
      '__Case of extreme urgency__\n\nText',
      'Case of extreme urgency\n\nText',
    ],
    [
      'odd and in-word delimiters, every one dropped',
      `''guslar''s and ''askiks" and ''ad-daff ''drums ___`,
      'guslars and askiks" and ad-daff drums _',
    ],
    [
      'a [[label|url]] link',
      '([[Decision 18.COM 21|https://ich.unesco.org/en/decisions/18.COM/21]]).',
      '(Decision 18.COM 21 (https://ich.unesco.org/en/decisions/18.COM/21)).',
    ],
    ['a link to an http URL', '[[Page|http://x.test/a]]', 'Page (http://x.test/a)'],
    [
      'a ^^text|upper^^ superscript',
      'depuis le XVIII^^e|upper^^ siècle',
      'depuis le XVIIIe siècle',
    ],
    [
      'a media token on its own line',
      'levels.\n-VIDEO:42132-MED-R-\n__Republic of Korea__',
      'levels.\n\nRepublic of Korea',
    ],
    ['a leading media token', '-VIDEO:42131-MED-R-\n__North__\nText', '\n\nNorth\nText'],
    ['a media token between CRLF breaks', 'a.\r\n-VIDEO:1-MED-R-\r\nb', 'a.\n\nb'],
    ['a media token inside a line', 'a -VIDEO:7-MED-R- b', 'a \n\n b'],
    [
      'delimiters inside a link label and a superscript',
      "[[''Term''|https://x.test/]] and ^^__e__|upper^^",
      'Term (https://x.test/) and e',
    ],
    [
      'delimiters inside a link URL, kept',
      '[[Doc|https://x.test/a__b]]',
      'Doc (https://x.test/a__b)',
    ],
  ])('rewrites %s', (_label, input, expected) => {
    expect(stripIchMarkup(input)).toBe(expected);
  });

  it.each([
    ['a single apostrophe and underscore', "Cas d'extrême urgence, un_tiret"],
    ['a [[…]] without a target', '[[Decision 18.COM 21]]'],
    ['a [[…]] whose target is not an http(s) URL', '[[Doc|ftp://x.test/a]] [[Doc|www.x.test]]'],
    ['a [[…]] with a second pipe', '[[a|b|c]] [[a|https://x.test|c]]'],
    ['a [[…]] label across a line break', '[[Doc\nmore|https://x.test/]]'],
    ['a [[…]] with an empty label', '[[|https://x.test/]]'],
    ['a superscript of another style, or none', 'XVIII^^e|lower^^ and ^^e^^'],
    [
      'other -VIDEO: and media text',
      '-VIDEO:abc-MED-R- -VIDEO:12-MED-X- -PHOTO:1-MED-R- VIDEO:1-MED-R- -VIDEO:-MED-R-',
    ],
  ])('leaves %s unchanged', (_label, input) => {
    expect(stripIchMarkup(input)).toBe(input);
  });

  it('loads both description languages of a markup-bearing element without the markup', () => {
    const element = toIntangibleElement(IchRowSchema.parse(ICH_MARKUP_ROWS[0]));
    expect(element.description).toBe(
      'Northern Federation\nSynthetic wrestling is played with a satba belt.\nIt is taught at all levels.\n\nSouthern Republic\nSynthetic wrestling is a popular sport.\n\nOn 1 May 2024, the Committee renamed the element (Decision 19.COM 7 (https://ich.unesco.org/en/decisions/19.COM/7)).',
    );
    expect(element.description_translations).toEqual({
      fr: "Fédération du Nord\nLa lutte se pratique depuis le XVIIIe siècle avec des satbas.\n\nRépublique du Sud\nCas d'extrême urgence, un_tiret, et le XIXe siècle.",
    });
  });

  it('runs before cleanText: list, inline, and line-break tags and entities clean as before, line breaks kept', () => {
    const element = toIntangibleElement(
      IchRowSchema.parse(
        ichRow({
          description_en:
            "<ul><li>__One__</li><li>''Two''</li></ul>A <b>bold</b><br />line &amp; more\n\nNext.",
        }),
      ),
    );
    expect(element.description).toBe('One\nTwo\nA bold line & more\n\nNext.');
  });

  it('leaves entity-encoded delimiters as text: they decode after the markup is read', () => {
    const element = toIntangibleElement(
      IchRowSchema.parse(ichRow({ description_en: '&#39;&#39;x&#39;&#39; &#95;&#95;y&#95;&#95;' })),
    );
    expect(element.description).toBe("''x'' __y__");
  });

  it('touches no element field but the two descriptions', () => {
    const element = toIntangibleElement(
      IchRowSchema.parse(
        ichRow({
          title_en: "The ''Name'' __Rite__ XVIII^^e|upper^^",
          title_fr: 'Le __Rite__',
          concepts_primary_names: ["''Term''"],
          concepts_secondary_names: ['__Other__'],
          main_image_caption_en: "A ''caption'' -VIDEO:1-MED-R- [[a|https://x.test/]]",
          main_image_copyright: '__Owner__',
          main_image_author: "''Author''",
        }),
      ),
    );
    expect(element).toMatchObject({
      name: "The ''Name'' __Rite__ XVIII^^e|upper^^",
      name_fr: 'Le __Rite__',
      concepts: ["''Term''"],
      concepts_secondary: ['__Other__'],
      image: {
        caption: "A ''caption'' -VIDEO:1-MED-R- [[a|https://x.test/]]",
        copyright: '__Owner__',
        author: "''Author''",
      },
    });
  });

  describe('runs in linear time on adversarial markup', () => {
    it.each<[string, (length: number) => string]>([
      ["many '' delimiters with no closer", (n) => fill("''a", n)],
      ['many __ delimiters with no closer', (n) => fill('__a', n)],
      ['an apostrophe run', (n) => fill("'", n)],
      ['an underscore run', (n) => fill('_', n)],
      ['[[ openers with no ]]', (n) => fill('[[a', n)],
      ['one [[ opener before a long label run', (n) => `[[${'a'.repeat(n - 2)}`],
      ['one link opener before a long URL run', (n) => `[[a|https://${'x'.repeat(n - 12)}`],
      ['[[a|b|c]] repeated', (n) => fill('[[a|b|c]]', n)],
      ['link openers with a URL and no ]]', (n) => fill('[[a|https://x', n)],
      ['^^ openers with no closer', (n) => fill('^^a', n)],
      ['one ^^ opener before a long run', (n) => `^^${'a'.repeat(n - 2)}`],
      ['^^a|upper with no closing ^^', (n) => fill('^^a|upper', n)],
      ['a run of -VIDEO: prefixes with no suffix', (n) => fill('-VIDEO:', n)],
      ['-VIDEO: prefixes with digits and no suffix', (n) => fill('-VIDEO:1', n)],
      ['one -VIDEO: prefix before a long digit run', (n) => `-VIDEO:${'1'.repeat(n - 7)}`],
      ['media tokens missing their final dash', (n) => fill('-VIDEO:1-MED-R', n)],
      ['[[ openers on separate lines', (n) => fill('[[a\n', n)],
      ['^^ openers on separate lines', (n) => fill('^^a\r\n', n)],
      ['-VIDEO: prefixes after line breaks', (n) => fill('\n-VIDEO:1', n)],
      ["'' and __ on separate lines", (n) => fill("''\n__\n", n)],
      ['one [[ opener before many line breaks', (n) => `[[${fill('a\n', n - 2)}`],
      ...LINE_SHAPES,
    ])(
      '%s: linear in thread CPU time from 5k to 320k characters',
      (_label, build) => {
        expectLinearTime(build, stripIchMarkup, 50);
      },
      0,
    );
  });
});

describe('unescapeWhcApostrophes', () => {
  it.each([
    ["L''viv", "L'viv"],
    ["called the ''Louvre of the Desert''.", "called the 'Louvre of the Desert'."],
    ["s''étendent aujourd''hui", "s'étendent aujourd'hui"],
    [`this ''Third Pole" of the world`, `this 'Third Pole" of the world`],
    ["''''", "''"],
    ["Earth's own apostrophe", "Earth's own apostrophe"],
  ])('%j → %j', (input, expected) => {
    expect(unescapeWhcApostrophes(input)).toBe(expected);
  });

  it.each([
    [`the region's ''Third Pole" of the world`, `the region's "Third Pole" of the world`],
    [`''Third Pole" for the world's rivers`, `"Third Pole" for the world's rivers`],
    [`a site's ''name''`, `a site's "name"`],
  ])(
    "reads %j, which also holds a single apostrophe, as typed: '' is a double quote",
    (input, expected) => {
      expect(unescapeWhcApostrophes(input)).toBe(expected);
    },
  );

  it('unescapes the description, every translation, and the statement, before cleanText', () => {
    const { site } = toHeritageSite(
      WhcRowSchema.parse(
        whcRow({
          short_description_en: "The city of L''viv &amp; the highest ''rebound''.",
          short_description_fr: "Elles s''étendent <em>aujourd''hui</em>.",
          short_description_es: "La ''ciudad''.",
          short_description_ru: "Город ''Львов''.",
          short_description_ar: "''مدينة''",
          short_description_zh: "''城''",
          justification_en: `Criterion (vi): this ''Third Pole" of the world.`,
          criteria_txt: '(iv)',
        }),
      ),
    );
    expect(site.description).toBe("The city of L'viv & the highest 'rebound'.");
    expect(site.description_translations).toEqual({
      fr: "Elles s'étendent aujourd'hui.",
      es: "La 'ciudad'.",
      ru: "Город 'Львов'.",
      ar: "'مدينة'",
      zh: "'城'",
    });
    expect(site.justification).toBe(`Criterion (vi): this 'Third Pole" of the world.`);
    expect(site.criteria_inferred).toEqual(['vi']);
  });

  it('leaves names, credits, and component names as written', () => {
    const { site } = toHeritageSite(
      WhcRowSchema.parse(
        whcRow({
          name_en: "Earth''s Edge",
          name_fr: "L''Arête",
          name_es: "La ''Arista''",
          name_ru: "Край ''Земли''",
          name_ar: "''حافة''",
          name_zh: "''边缘''",
          states_names: ["Party''s Name"],
          main_image_copyright: "Studio''s Archive",
          main_image_author: "O''Hara",
          components_list: componentsList([
            { name: "Part''s Gate", ref: '900-001', latitude: 48, longitude: 2 },
          ]),
        }),
      ),
    );
    expect(site.name).toBe("Earth''s Edge");
    expect(site.names.fr).toBe("L''Arête");
    expect(site.names).toMatchObject({
      es: "La ''Arista''",
      ru: "Край ''Земли''",
      ar: "''حافة''",
      zh: "''边缘''",
    });
    expect(site.states).toEqual(["Party''s Name"]);
    expect(site.image?.copyright).toBe("Studio''s Archive");
    expect(site.image?.author).toBe("O''Hara");
    expect(site.components[0]?.name).toBe("Part''s Gate");
  });

  it.each<[string, (length: number) => string]>([
    ['an apostrophe run', (n) => fill("'", n)],
    ['doubled apostrophes between letters', (n) => fill("''x", n)],
    [
      'doubled apostrophes, then one single apostrophe at the end',
      (n) => `${fill("''x", n - 2)}x'`,
    ],
    ...LINE_SHAPES,
  ])(
    '%s: linear in thread CPU time from 5k to 320k characters',
    (_label, build) => {
      expectLinearTime(build, unescapeWhcApostrophes, 50);
    },
    0,
  );
});

describe('text booleans', () => {
  const flags = (value: string) => {
    const { site } = toHeritageSite(
      WhcRowSchema.parse(whcRow({ transboundary: value, danger: value })),
    );
    const reserve = toBiosphereReserve(MabRowSchema.parse(mabRow({ tbr: value, sids: value })));
    const geopark = toGeopark(EgRowSchema.parse(egRow({ transnational: value })));
    return [
      site.transboundary,
      site.in_danger,
      reserve.transboundary,
      reserve.sids,
      geopark.transnational,
    ];
  };

  it.each(['true', 'True', 'TRUE', 'tRuE'])('reads %j as true in all five fields', (value) => {
    expect(flags(value)).toEqual([true, true, true, true, true]);
  });

  it.each(['false', 'False', 'FALSE'])('reads %j as false in all five fields', (value) => {
    expect(flags(value)).toEqual([false, false, false, false, false]);
  });

  const FIELDS = [
    ['whc001', WhcRowSchema, whcRow, 'transboundary'],
    ['whc001', WhcRowSchema, whcRow, 'danger'],
    ['mab001', MabRowSchema, mabRow, 'tbr'],
    ['mab001', MabRowSchema, mabRow, 'sids'],
    ['eg0001', EgRowSchema, egRow, 'transnational'],
  ] as const;
  const VALUES: unknown[] = ['yes', '', ' true', 'false ', '1', 'T', 'Truee', true, null];

  it.each(
    FIELDS.flatMap(([dataset, schema, row, field]) =>
      VALUES.map((value) => [dataset, field, value, schema, row] as const),
    ),
  )('%s rejects %s %j', (_dataset, field, value, schema, row) => {
    const result = schema.safeParse(row({ [field]: value }));
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path[0]).toBe(field);
  });
});

describe('parseCriteriaTxt', () => {
  it('parses concatenated numerals', () => {
    expect(parseCriteriaTxt('(ii)(iii)(iv)')).toEqual(['ii', 'iii', 'iv']);
    expect(parseCriteriaTxt('(x)')).toEqual(['x']);
  });

  it('returns [] for null and empty', () => {
    expect(parseCriteriaTxt(null)).toEqual([]);
    expect(parseCriteriaTxt('')).toEqual([]);
  });
});

describe('justificationNamesVi', () => {
  it.each([
    'Criterion (vi): synthetic association.',
    'criterion(vi) applies',
    'CRITERION (VI)',
    'Criteria (vi) is named',
    'Preamble.\n\nCriterion (vi): text',
  ])('detects the criterion (vi) heading form: %j', (text) => {
    expect(justificationNamesVi(text)).toBe(true);
  });

  it.each([
    'Criterion (vii): natural beauty.',
    'Criterion (v): settlement.',
    'Criteria (i), (iii), (vi) apply.',
    'The vi criterion',
    '',
  ])('does not match %j', (text) => {
    expect(justificationNamesVi(text)).toBe(false);
  });

  it('is false when there is no statement', () => {
    expect(justificationNamesVi(undefined)).toBe(false);
  });
});

describe('parseComponentsList', () => {
  it('returns nothing for a null list and an empty JSON array', () => {
    for (const value of [null, '[]', ' [ ] ']) {
      expect(parseComponentsList(value)).toEqual({ components: [], parts: 0, unparsed: 0 });
    }
  });

  it('parses a well-formed list in upstream order', () => {
    const result = parseComponentsList(
      componentsList([
        { name: 'Alpha', ref: 'r1', latitude: 10, longitude: 20 },
        { name: 'Beta', ref: 'r2', latitude: -33.5, longitude: -70.25 },
      ]),
    );
    expect(result).toEqual({
      components: [
        { name: 'Alpha', ref: 'r1', latitude: 10, longitude: 20 },
        { name: 'Beta', ref: 'r2', latitude: -33.5, longitude: -70.25 },
      ],
      parts: 2,
      unparsed: 0,
    });
  });

  it('keeps commas, braces, quotes, and key text inside a name as written', () => {
    const names = [
      'North Gate, Upper Ward',
      'Odd, ref: name, latitude: 1, longitude: 2 gate',
      'Split }, { Name',
      'The "Old" Quay',
    ];
    const result = parseComponentsList(
      componentsList(names.map((name, i) => ({ name, ref: `a-${i}`, latitude: 1, longitude: 2 }))),
    );
    expect(result.unparsed).toBe(0);
    expect(result.components.map((c) => c.name)).toEqual(names);
    expect(result.components.map((c) => c.ref)).toEqual(['a-0', 'a-1', 'a-2', 'a-3']);
  });

  it('accepts a comma inside a ref', () => {
    const result = parseComponentsList(
      componentsList([{ name: 'N', ref: '12,3', latitude: 1, longitude: 2 }]),
    );
    expect(result.components).toEqual([{ name: 'N', ref: '12,3', latitude: 1, longitude: 2 }]);
  });

  it('omits the name of a nameless or blank-after-cleanup component and trims a spaced ref', () => {
    const result = parseComponentsList(
      componentsList([
        { name: '', ref: 'n-1', latitude: 1, longitude: 2 },
        { name: 'Spaced', ref: ' n-2 ', latitude: 3, longitude: 4 },
        { name: ' <em></em> ', ref: 'n-3', latitude: 5, longitude: 6 },
      ]),
    );
    expect(result.components[0]).toEqual({ ref: 'n-1', latitude: 1, longitude: 2 });
    expect(result.components[1]).toEqual({ name: 'Spaced', ref: 'n-2', latitude: 3, longitude: 4 });
    expect(result.components[2]).toEqual({ ref: 'n-3', latitude: 5, longitude: 6 });
    expect(result.unparsed).toBe(0);
  });

  it('cleans component names: inline tags stripped, entities decoded', () => {
    const result = parseComponentsList(
      componentsList([
        { name: 'Span <em>One</em> &amp; <b>Two</b>', ref: 't-1', latitude: 1, longitude: 2 },
      ]),
    );
    expect(result.components[0]?.name).toBe('Span One & Two');
  });

  it('accepts the coordinate range limits', () => {
    const result = parseComponentsList(
      componentsList([
        { name: 'A', ref: 'r', latitude: 90, longitude: 180 },
        { name: 'B', ref: 's', latitude: -90, longitude: -180 },
      ]),
    );
    expect(result.components).toHaveLength(2);
    expect(result.unparsed).toBe(0);
  });

  it('parses an entry that carries a key UNESCO added, without the key', () => {
    const result = parseComponentsList(
      JSON.stringify([{ name: 'A', ref: 'r', latitude: 1, longitude: 2, area_hectares: 3 }]),
    );
    expect(result).toEqual({
      components: [{ name: 'A', ref: 'r', latitude: 1, longitude: 2 }],
      parts: 1,
      unparsed: 0,
    });
  });

  const entry = { name: 'A', ref: 'r', latitude: 10, longitude: 10 };
  const { name: _name, ...nameless } = entry;
  const { ref: _ref, ...refless } = entry;
  const { longitude: _longitude, ...longitudeless } = entry;

  it.each<[string, unknown]>([
    ['latitude above 90', { ...entry, latitude: 95 }],
    ['latitude below -90', { ...entry, latitude: -90.5 }],
    ['longitude above 180', { ...entry, longitude: 181 }],
    ['longitude below -180', { ...entry, longitude: -180.5 }],
    ['an empty ref', { ...entry, ref: '' }],
    ['a whitespace ref', { ...entry, ref: '   ' }],
    ['a numeric ref', { ...entry, ref: 7 }],
    ['a string latitude', { ...entry, latitude: '10' }],
    ['a null longitude', { ...entry, longitude: null }],
    ['a null name', { ...entry, name: null }],
    ['a missing name', nameless],
    ['a missing ref', refless],
    ['a missing longitude', longitudeless],
    ['a string entry', 'name: A, ref: r, latitude: 10, longitude: 10'],
    ['a null entry', null],
    ['an array entry', ['A', 'r', 10, 10]],
  ])('skips and counts an entry with %s', (_label, value) => {
    expect(parseComponentsList(JSON.stringify([value]))).toEqual({
      components: [],
      parts: 1,
      unparsed: 1,
    });
  });

  it('keeps the good entries around a rejected one', () => {
    const result = parseComponentsList(
      componentsList([
        { name: 'Good1', ref: 'a', latitude: 1, longitude: 2 },
        { name: 'Bad', ref: 'b', latitude: 99, longitude: 2 },
        { name: 'Good2', ref: 'c', latitude: 3, longitude: 4 },
      ]),
    );
    expect(result.components.map((c) => c.ref)).toEqual(['a', 'c']);
    expect(result.parts).toBe(3);
    expect(result.unparsed).toBe(1);
  });

  it.each([
    ['a JSON object', '{"name":"A","ref":"r","latitude":1,"longitude":2}'],
    ['a JSON string holding an array', '"[]"'],
    ['JSON null', 'null'],
    ['a JSON number', '3'],
  ])('fails on a list that is %s, not a JSON array', (_label, list) => {
    expect(() => parseComponentsList(list)).toThrow('components_list is not a JSON array.');
  });

  it.each([
    ['the pseudo-JSON list', '{name: A, ref: r, latitude: 1, longitude: 2}'],
    ['an empty string', ''],
    ['a blank string', '   '],
    ['a truncated array', '[{"name":"A"'],
  ])('fails on %s, which is not JSON', (_label, list) => {
    expect(() => parseComponentsList(list)).toThrow(SyntaxError);
  });

  it('parses the fixture site with awkward entries: 4 of 5 parsed, 1 rejected', () => {
    const row = WHC_ROWS.find((r) => r.id_no === '108');
    const result = parseComponentsList(row?.components_list as string);
    expect(result.parts).toBe(5);
    expect(result.components).toHaveLength(4);
    expect(result.unparsed).toBe(1);
  });

  it('parses a site whose list sits at the 262,144-character row bound', () => {
    const entry = { name: 'c', ref: 'r', latitude: 1, longitude: 2 };
    const count = Math.floor(262_144 / (JSON.stringify(entry).length + 1));
    const list = componentsList(Array.from({ length: count }, () => entry));
    expect(list.length).toBeLessThanOrEqual(262_144);
    expect(parseComponentsList(list)).toEqual({
      components: Array.from({ length: count }, () => entry),
      parts: count,
      unparsed: 0,
    });
  });
});

describe('yearsIn', () => {
  it('reads every four-digit group', () => {
    expect(yearsIn('1988, 2005,2012')).toEqual([1988, 2005, 2012]);
    expect(yearsIn('2010; 2020, March 2025')).toEqual([2010, 2020, 2025]);
  });

  it('returns [] for null, empty, and yearless text', () => {
    expect(yearsIn(null)).toEqual([]);
    expect(yearsIn('')).toEqual([]);
    expect(yearsIn('none')).toEqual([]);
  });

  it('reads a follow-up marked year like any other, so secondary_years stays unchanged', () => {
    expect(yearsIn('2014, FU 2016')).toEqual([2014, 2016]);
    const row = WhcRowSchema.parse(
      whcRow({ date_inscribed: '1990', secondary_dates: '1990, 2005,2012' }),
    );
    expect(toHeritageSite(row).site.secondary_years).toEqual([2005, 2012]);
  });
});

describe('parsePeriodicReviewYears', () => {
  it.each<[string, number[]]>([
    ['2014, FU 2016', [2014]],
    ['2013; FU 2015', [2013]],
    ['2017, 2016', [2017, 2016]],
    ['2003, 2013, 2023', [2003, 2013, 2023]],
    ['1998; 2020', [1998, 2020]],
    ['2010; 2020, March 2025', [2010, 2020, 2025]],
    ['FU 2016', []],
    ['FU2016, 2018', [2018]],
  ])('%j → %j', (text, expected) => {
    expect(parsePeriodicReviewYears(text)).toEqual(expected);
  });

  it('returns [] for null, empty, and yearless text', () => {
    expect(parsePeriodicReviewYears(null)).toEqual([]);
    expect(parsePeriodicReviewYears('')).toEqual([]);
    expect(parsePeriodicReviewYears('none')).toEqual([]);
  });

  it("leaves a follow-up report year out of a reserve's review years, keeping recorded order", () => {
    expect(
      MAB_REVIEW_ROWS.map(
        (row) => toBiosphereReserve(MabRowSchema.parse(row)).periodic_review_years,
      ),
    ).toEqual([[2014], [2013], [2017, 2016]]);
  });

  it.each<[string, (length: number) => string]>([
    ['repeated FU markers with no year', (n) => fill('FU ', n)],
    ['one FU marker before a whitespace run', (n) => `FU${' '.repeat(n - 2)}`],
    ['FU markers on separate lines', (n) => fill('FU\n', n)],
    ['a long digit run', (n) => '1'.repeat(n)],
    ...LINE_SHAPES,
  ])(
    '%s: linear in thread CPU time from 5k to 320k characters',
    (_label, build) => {
      expectLinearTime(build, parsePeriodicReviewYears, 50);
    },
    0,
  );
});

describe('parseFusedYears', () => {
  it('reads nothing for null', () => {
    expect(parseFusedYears(null)).toEqual([]);
  });

  it('reads a single year written as a whole-number double', () => {
    expect(parseFusedYears(2010)).toEqual([2010]);
    expect(parseFusedYears(2010.0)).toEqual([2010]);
  });

  it('splits two fused years', () => {
    expect(parseFusedYears(2004.2016)).toEqual([2004, 2016]);
  });

  it('pads a fraction that JSON serialization shortened (trailing-zero second year)', () => {
    expect(parseFusedYears(2004.201)).toEqual([2004, 2010]);
  });

  it.each([1969, 2101, 2004.1969, 2004.2101, 2004.19])(
    'rejects %d as outside 1970–2100',
    (value) => {
      expect(() => parseFusedYears(value)).toThrow(/1970–2100/);
    },
  );
});

describe('parseWhcSites', () => {
  it('returns [] for null', () => {
    expect(parseWhcSites(null)).toEqual([]);
  });

  const LIST = 'https://whc.unesco.org/en/list/';

  it("takes each link's id_no from its url, in upstream order, and cleans names", () => {
    const links = parseWhcSites(
      JSON.stringify([
        { ref: '', name_en: 'A <em>B</em>', name_fr: 'AB', url: `${LIST}566` },
        { ref: '', name_en: 'C &amp; D', name_fr: null, url: `${LIST}1` },
        { ref: '', name_en: 'E', url: `${LIST}1752` },
      ]),
    );
    expect(links).toEqual([
      { id_no: '566', name: 'A B' },
      { id_no: '1', name: 'C & D' },
      { id_no: '1752', name: 'E' },
    ]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['an empty string', { ref: '' }],
    ['a different id', { ref: '101' }],
    ['a number', { ref: 7 }],
    ['text', { ref: 'abc\n# X' }],
    ['null', { ref: null }],
    ['an object', { ref: { id: 1 } }],
    ['absent', {}],
  ])('reads the id from the url whatever ref holds: %s', (_label, ref) => {
    expect(parseWhcSites(JSON.stringify([{ ...ref, name_en: 'A', url: `${LIST}566` }]))).toEqual([
      { id_no: '566', name: 'A' },
    ]);
  });

  it.each([
    ['null', null],
    ['an http URL', 'http://whc.unesco.org/en/list/566'],
    ['a trailing slash', `${LIST}566/`],
    ['a zero id', `${LIST}0`],
    ['a leading-zero id', `${LIST}0566`],
    ['a non-numeric id', `${LIST}abc`],
    ['an id with a suffix', `${LIST}566bis`],
    ['a query string', `${LIST}566?lang=en`],
    ['a fragment', `${LIST}566#map`],
    ['another language', 'https://whc.unesco.org/fr/list/566'],
    ['another host', 'https://example.test/en/list/566'],
    ['a leading space', ` ${LIST}566`],
    ['a line break after the id', `${LIST}566\n# X`],
    ['the list page', LIST],
  ])('fails a link whose url is %s, even beside a valid-looking ref', (_label, url) => {
    expect(() => parseWhcSites(JSON.stringify([{ ref: '566', name_en: 'A', url }]))).toThrow();
  });

  it('fails a link with no url', () => {
    expect(() => parseWhcSites(JSON.stringify([{ ref: '566', name_en: 'A' }]))).toThrow();
  });

  it('rejects unknown keys, non-arrays, and malformed JSON', () => {
    const link = { ref: '', name_en: 'A', url: `${LIST}1` };
    expect(() => parseWhcSites(JSON.stringify([{ ...link, extra: true }]))).toThrow();
    expect(() => parseWhcSites(JSON.stringify(link))).toThrow();
    expect(() => parseWhcSites('not json')).toThrow(SyntaxError);
    expect(() => parseWhcSites(JSON.stringify([{ url: `${LIST}1` }]))).toThrow();
  });

  it('checks a link url in linear time: a long digit run with a non-digit end', () => {
    const run = (url: string) => {
      try {
        parseWhcSites(JSON.stringify([{ ref: '', name_en: 'A', url }]));
      } catch {
        // The url fails the link schema; only the time it takes matters here.
      }
    };
    const url = (n: number) => `${LIST}1${'2'.repeat(n - LIST.length - 2)}x`;
    expect(() => parseWhcSites(JSON.stringify([{ name_en: 'A', url: url(5_000) }]))).toThrow();
    expectLinearTime(url, run, 50);
  }, 0);
});

describe('row schemas', () => {
  it('accept complete synthetic rows', () => {
    expect(() => WhcRowSchema.parse(whcRow())).not.toThrow();
    expect(() => IchRowSchema.parse(ichRow())).not.toThrow();
    expect(() => MabRowSchema.parse(mabRow())).not.toThrow();
  });

  it.each([
    ['whc001', WhcRowSchema, whcRow()],
    ['ich001', IchRowSchema, ichRow()],
    ['mab001', MabRowSchema, mabRow()],
  ] as const)('%s rejects an extra key (a `select` the upstream ignored)', (_id, schema, row) => {
    expect(schema.safeParse({ ...row, uuid: 'x' }).success).toBe(false);
  });

  it.each([
    ['whc001', WhcRowSchema, whcRow(), 'name_en'],
    ['ich001', IchRowSchema, ichRow(), 'title_en'],
    ['mab001', MabRowSchema, mabRow(), 'title_en'],
  ] as const)('%s rejects a missing key', (_id, schema, row, key) => {
    const { [key]: _omitted, ...rest } = row as Record<string, unknown>;
    expect(schema.safeParse(rest).success).toBe(false);
  });

  it.each([
    ['id_no 0', { id_no: '0' }],
    ['id_no with a leading zero', { id_no: '012' }],
    ['id_no non-numeric', { id_no: 'abc' }],
    ['unknown category', { category: 'Hybrid' }],
    ['unknown region', { region: 'Atlantis' }],
    ['criteria_txt with an invalid numeral', { criteria_txt: '(xi)' }],
    ['criteria_txt without parentheses', { criteria_txt: 'ii' }],
    ['criteria_txt with a separator', { criteria_txt: '(ii), (iii)' }],
    ['transboundary not true/false', { transboundary: 'yes' }],
    ['a two-digit year', { date_inscribed: '88' }],
    ['danger_list without the Y prefix', { danger_list: '2015' }],
    ['danger_list with a short year', { danger_list: 'Y 15' }],
    ['no States Parties', { states_names: [] }],
    ['coordinates as the earlier { lon, lat } point', { coordinates: { lon: 1, lat: 2 } }],
    [
      'coordinates as a Point geometry',
      { coordinates: { ...multiPoint([1, 2]), geometry: { type: 'Point', coordinates: [1, 2] } } },
    ],
    [
      'coordinates as a bare MultiPoint geometry',
      { coordinates: { type: 'MultiPoint', coordinates: [[1, 2]] } },
    ],
    ['coordinates of another GeoJSON type', { coordinates: { ...multiPoint([1, 2]), type: 'X' } }],
    ['coordinates with an extra Feature key', { coordinates: { ...multiPoint([1, 2]), id: 1 } }],
    [
      'coordinates with an extra geometry key',
      { coordinates: { ...multiPoint(), geometry: { ...geometry([[1, 2]]), bbox: [1, 2, 1, 2] } } },
    ],
    [
      'coordinates with a properties value',
      { coordinates: { ...multiPoint([1, 2]), properties: { name: 'x' } } },
    ],
    [
      'coordinates with null properties',
      { coordinates: { ...multiPoint([1, 2]), properties: null } },
    ],
    ['coordinates with no position', { coordinates: multiPoint() }],
    [
      'a three-number position',
      { coordinates: { ...multiPoint(), geometry: geometry([[1, 2, 3]]) } },
    ],
    ['a one-number position', { coordinates: { ...multiPoint(), geometry: geometry([[1]]) } }],
    ['a string position', { coordinates: { ...multiPoint(), geometry: geometry([['1', '2']]) } }],
    ['a GeoJSON string', { coordinates: JSON.stringify(multiPoint([1, 2])) }],
    ['negative components_count', { components_count: -1 }],
    ['fractional components_count', { components_count: 1.5 }],
  ])('whc001 rejects %s', (_label, override) => {
    expect(WhcRowSchema.safeParse(whcRow(override)).success).toBe(false);
  });

  it.each([
    ['one position', multiPoint([2, 48])],
    ['many positions', multiPoint([2, 48], [2.1, 48.1], [-179.5, -89.5])],
    ['no coordinates', null],
  ])('whc001 accepts coordinates with %s', (_label, coordinates) => {
    expect(WhcRowSchema.safeParse(whcRow({ coordinates })).success).toBe(true);
  });

  it('whc001 accepts recorded (vi) and null-valued optional columns', () => {
    expect(WhcRowSchema.safeParse(whcRow({ criteria_txt: '(vi)' })).success).toBe(true);
    expect(
      WhcRowSchema.safeParse(
        whcRow({
          criteria_txt: null,
          coordinates: null,
          area_hectares: null,
          components_list: null,
          danger_list: null,
        }),
      ).success,
    ).toBe(true);
  });

  it.each([
    ['ref with a leading zero', { ich_public_ref: '01' }],
    ['ref of six digits', { ich_public_ref: '123456' }],
    ['unknown list', { type_of_element_en: 'Other List' }],
    ['lowercase country', { countries: ['fr'] }],
    ['no countries', { countries: [] }],
    ['a non-array countries value', { countries: 'FR' }],
    ['null image URL', { main_image_url: null }],
    ['null description', { description_en: null }],
  ])('ich001 rejects %s', (_label, override) => {
    expect(IchRowSchema.safeParse(ichRow(override)).success).toBe(false);
  });

  it.each([
    ['an empty mab_id', { mab_id: '' }],
    ['a 21-character mab_id', { mab_id: 'A'.repeat(21) }],
    ['a lowercase iso2', { iso2: 'fr' }],
    ['a date without a day', { date: '1998' }],
    ['an unknown network', { regional_network: 'Mars Network' }],
    ['null coordinates', { coordinates: null }],
    ['a string population', { population_total: '10' }],
    ['a null area', { area_total: null }],
  ])('mab001 rejects %s', (_label, override) => {
    expect(MabRowSchema.safeParse(mabRow(override)).success).toBe(false);
  });

  it('mab001 accepts a 20-character mab_id and a null network', () => {
    expect(MabRowSchema.safeParse(mabRow({ mab_id: 'A'.repeat(20) })).success).toBe(true);
    expect(MabRowSchema.safeParse(mabRow({ regional_network: null })).success).toBe(true);
  });

  it('eg0001 accepts the synthetic builder row and every fixture row', () => {
    expect(EgRowSchema.safeParse(egRow()).success).toBe(true);
    for (const row of EG_ROWS)
      expect(EgRowSchema.safeParse(row).success, String(row.ugg_id)).toBe(true);
  });

  it.each(['uuid', 'density', 'quote', 'main_image_url'])(
    'eg0001 rejects the unselected field %s (a `select` the upstream ignored)',
    (key) => {
      expect(EgRowSchema.safeParse({ ...egRow(), [key]: null }).success).toBe(false);
    },
  );

  it.each(['ugg_id', 'title_en', 'area_unit', 'population', 'website'])(
    'eg0001 rejects a row missing %s',
    (key) => {
      const { [key]: _omitted, ...rest } = egRow();
      expect(EgRowSchema.safeParse(rest).success).toBe(false);
    },
  );

  it.each([
    ['an area_unit other than ha', { area_unit: 'km2' }],
    ['an uppercase HA area_unit', { area_unit: 'HA' }],
    ['a null area_unit', { area_unit: null }],
    ['a lowercase ugg_id', { ugg_id: 'eufr10' }],
    ['a ugg_id with a separator', { ugg_id: 'EU-FR10' }],
    ['an empty ugg_id', { ugg_id: '' }],
    ['a 21-character ugg_id', { ugg_id: 'A'.repeat(21) }],
    ['a lowercase country code', { countries: ['fr'] }],
    ['a semicolon-joined countries entry', { countries: ['AT;SI'] }],
    ['a countries entry with a one-letter code', { countries: ['A,SI'] }],
    ['a countries entry ending in a comma', { countries: ['AT,'] }],
    ['no countries', { countries: [] }],
    ['a non-array countries value', { countries: 'FR' }],
    ['transnational not true/false', { transnational: 'yes' }],
    ['a date without month and day', { date: '2015' }],
    ['null coordinates', { coordinates: null }],
    ['a null url', { url: null }],
    ['a null description', { description: null }],
    ['a null introduction', { introduction_en: null }],
    ['a null sustaining-communities text', { sustaining_local_communities_description: null }],
    ['a string population', { population: '10' }],
    ['a null area', { area_total: null }],
  ])('eg0001 rejects %s', (_label, override) => {
    expect(EgRowSchema.safeParse(egRow(override)).success).toBe(false);
  });

  it.each([
    ['a null population and website (the sparse row)', { population: null, website: null }],
    ['a zero population', { population: 0 }],
    ['a two-digit country number', { ugg_id: 'ASCN51' }],
    ['a transnational id', { ugg_id: 'EUA301' }],
    ['a 20-character ugg_id', { ugg_id: 'A'.repeat(20) }],
    ['a joined countries entry', { countries: ['AT,SI'] }],
    ['a joined entry with a space after the comma', { countries: ['HU, SK'] }],
    ['two separate countries entries', { countries: ['BE', 'NL'] }],
  ])('eg0001 accepts %s', (_label, override) => {
    expect(EgRowSchema.safeParse(egRow(override)).success).toBe(true);
  });
});

describe('text length bounds', () => {
  const NAME = 2_000;
  const TEXT = 65_536;
  const COMPONENTS = 262_144;
  const URL_LENGTH = 2_048;
  const url = (length: number) => `https://example.test/${'a'.repeat(length - 21)}`;
  const text = (length: number) => 'a'.repeat(length);
  type Case = [string, number, (length: number) => unknown];
  const scalar = (fields: string[], max: number, build = text): Case[] =>
    fields.map((field) => [field, max, build]);
  const listOf = (fields: string[], max: number): Case[] =>
    fields.map((field) => [`${field}[]`, max, (length: number) => [text(length)]]);

  const WHC_CASES: Case[] = [
    ...scalar(
      [
        'name_en',
        'name_fr',
        'name_es',
        'name_ru',
        'name_ar',
        'name_zh',
        'main_image_copyright',
        'main_image_author',
      ],
      NAME,
    ),
    ...scalar(['secondary_dates'], NAME),
    ...listOf(['states_names'], NAME),
    ...scalar(
      [
        'short_description_en',
        'short_description_fr',
        'short_description_es',
        'short_description_ru',
        'short_description_ar',
        'short_description_zh',
        'justification_en',
        'main_image_caption_en',
      ],
      TEXT,
    ),
    ...scalar(['components_list'], COMPONENTS),
    ...scalar(['main_image_url'], URL_LENGTH, url),
  ];
  const ICH_CASES: Case[] = [
    ...scalar(['title_en', 'title_fr', 'main_image_copyright', 'main_image_author'], NAME),
    ...listOf(['concepts_primary_names', 'concepts_secondary_names'], NAME),
    ...scalar(['description_en', 'description_fr', 'main_image_caption_en', 'whc_sites'], TEXT),
    ...scalar(['http_url_en', 'main_image_url'], URL_LENGTH, url),
  ];
  const MAB_CASES: Case[] = [
    ...scalar(['title_en', 'country_title_en', 'periodic_review', 'regional_group'], NAME),
    ...scalar(
      ['introduction_en', 'ecological_characteristics_en', 'socio_economic_characteristics_en'],
      TEXT,
    ),
    ...scalar(['website', 'url'], URL_LENGTH, url),
  ];
  const field = (name: string) => name.replace('[]', '');

  it.each(WHC_CASES)('whc001 %s holds at most %d characters', (name, max, build) => {
    expect(WhcRowSchema.safeParse(whcRow({ [field(name)]: build(max) })).success).toBe(true);
    const over = WhcRowSchema.safeParse(whcRow({ [field(name)]: build(max + 1) }));
    expect(over.success).toBe(false);
    expect(over.error?.issues[0]?.path[0]).toBe(field(name));
  });

  it.each(ICH_CASES)('ich001 %s holds at most %d characters', (name, max, build) => {
    expect(IchRowSchema.safeParse(ichRow({ [field(name)]: build(max) })).success).toBe(true);
    const over = IchRowSchema.safeParse(ichRow({ [field(name)]: build(max + 1) }));
    expect(over.success).toBe(false);
    expect(over.error?.issues[0]?.path[0]).toBe(field(name));
  });

  it.each(MAB_CASES)('mab001 %s holds at most %d characters', (name, max, build) => {
    expect(MabRowSchema.safeParse(mabRow({ [field(name)]: build(max) })).success).toBe(true);
    const over = MabRowSchema.safeParse(mabRow({ [field(name)]: build(max + 1) }));
    expect(over.success).toBe(false);
    expect(over.error?.issues[0]?.path[0]).toBe(field(name));
  });

  const EG_CASES: Case[] = [
    ...scalar(['title_en'], NAME),
    ['countries[]', NAME, (length: number) => [`AT,${' '.repeat(length - 5)}SI`]],
    ...scalar(['introduction_en', 'description', 'sustaining_local_communities_description'], TEXT),
    ...scalar(['website', 'url'], URL_LENGTH, url),
  ];

  it.each(EG_CASES)('eg0001 %s holds at most %d characters', (name, max, build) => {
    expect(EgRowSchema.safeParse(egRow({ [field(name)]: build(max) })).success).toBe(true);
    const over = EgRowSchema.safeParse(egRow({ [field(name)]: build(max + 1) }));
    expect(over.success).toBe(false);
    expect(over.error?.issues[0]?.path[0]).toBe(field(name));
  });
});

describe('DatasetMetaSchema', () => {
  const meta = {
    fields: [{ name: 'id_no' }, { name: 'uuid' }],
    metas: { default: { data_processed: 'x', records_count: 3, license: 'CC BY-SA 4.0' } },
  };

  it('reads the three metas fields and the field names, and ignores the rest of the document', () => {
    const parsed = DatasetMetaSchema.parse({
      ...meta,
      dataset_id: 'whc001',
      fields: [
        { name: 'id_no', label: 'ID', type: 'text', annotations: {} },
        { name: 'uuid', label: 'UUID', type: 'text', description: null },
      ],
    });
    expect(parsed.metas.default).toEqual(meta.metas.default);
    expect(parsed.fields).toEqual([{ name: 'id_no' }, { name: 'uuid' }]);
  });

  it('accepts a field name of 200 characters and an empty fields list', () => {
    expect(
      DatasetMetaSchema.safeParse({ ...meta, fields: [{ name: 'f'.repeat(200) }] }).success,
    ).toBe(true);
    expect(DatasetMetaSchema.safeParse({ ...meta, fields: [] }).success).toBe(true);
  });

  it.each([
    ['a missing fields list', { metas: meta.metas }],
    ['a fields value that is not a list', { ...meta, fields: { name: 'id_no' } }],
    ['a field without a name', { ...meta, fields: [{ label: 'ID' }] }],
    ['a field name that is not a string', { ...meta, fields: [{ name: 7 }] }],
    ['a field name over 200 characters', { ...meta, fields: [{ name: 'f'.repeat(201) }] }],
    ['a missing default block', { fields: meta.fields, metas: {} }],
    [
      'a string count',
      { fields: meta.fields, metas: { default: { ...meta.metas.default, records_count: '3' } } },
    ],
    [
      'a negative count',
      { fields: meta.fields, metas: { default: { ...meta.metas.default, records_count: -1 } } },
    ],
    [
      'a missing license',
      { fields: meta.fields, metas: { default: { data_processed: 'x', records_count: 3 } } },
    ],
    [
      'a data_processed over 100 characters',
      {
        fields: meta.fields,
        metas: { default: { ...meta.metas.default, data_processed: 'x'.repeat(101) } },
      },
    ],
    [
      'a license over 100 characters',
      {
        fields: meta.fields,
        metas: { default: { ...meta.metas.default, license: 'x'.repeat(101) } },
      },
    ],
  ])('rejects %s', (_label, doc) => {
    expect(DatasetMetaSchema.safeParse(doc).success).toBe(false);
  });
});

describe('toHeritageSite', () => {
  it('maps a full row: aligned codes, secondary years after the first, sorted criteria', () => {
    const { site, componentParts } = toHeritageSite(whcById('101'));
    expect(site).toMatchObject({
      id_no: '101',
      name: 'Alderfen Old Town',
      category: 'Cultural',
      states: ['France'],
      country_codes: ['FR'],
      region: 'Europe and North America',
      transboundary: false,
      inscribed_year: 1988,
      secondary_years: [2005, 2012],
      criteria: ['ii', 'iv'],
      criteria_inferred: [],
      in_danger: false,
      area_hectares: 120.5,
      latitude: 48,
      longitude: 2,
      components_total: 3,
      components_unparsed: 0,
      names: { fr: "Vieille Ville d'Alderfen", es: 'Casco Antiguo de Alderfen', zh: '奥德芬古城' },
      image: {
        url: 'https://whc.unesco.org/document/101',
        copyright: 'Synthetic Photo Agency',
        author: 'A. Tester',
      },
    });
    expect(site.components).toHaveLength(3);
    expect(componentParts).toBe(3);
    expect(site.names).not.toHaveProperty('ru');
    expect(site).not.toHaveProperty('danger_listed_year');
  });

  it('maps a transboundary Danger-list site with aligned multi-state codes', () => {
    const { site } = toHeritageSite(whcById('102'));
    expect(site.states).toEqual(['Germany', 'Poland']);
    expect(site.country_codes).toEqual(['DE', 'PL']);
    expect(site.transboundary).toBe(true);
    expect(site.in_danger).toBe(true);
    expect(site.danger_listed_year).toBe(2015);
    expect(site.category).toBe('Natural');
    expect(site.secondary_years).toEqual([2007]);
  });

  it('infers (vi) for a site with null criteria and marks it', () => {
    const { site } = toHeritageSite(whcById('103'));
    expect(site.criteria).toEqual(['vi']);
    expect(site.criteria_inferred).toEqual(['vi']);
    expect(site).not.toHaveProperty('latitude');
    expect(site).not.toHaveProperty('longitude');
    expect(site).not.toHaveProperty('area_hectares');
  });

  it('adds inferred (vi) to recorded criteria in numeral order', () => {
    const { site } = toHeritageSite(whcById('104'));
    expect(site.criteria).toEqual(['i', 'iii', 'vi']);
    expect(site.criteria_inferred).toEqual(['vi']);
  });

  it('does not mark (vi) inferred when it is already recorded', () => {
    const row = WhcRowSchema.parse(
      whcRow({ criteria_txt: '(iv)(vi)', justification_en: 'Criterion (vi): text.' }),
    );
    const { site } = toHeritageSite(row);
    expect(site.criteria).toEqual(['iv', 'vi']);
    expect(site.criteria_inferred).toEqual([]);
  });

  it('gives a site with no criteria and no statement an empty criteria list', () => {
    const row = WhcRowSchema.parse(whcRow({ criteria_txt: null, justification_en: null }));
    const { site } = toHeritageSite(row);
    expect(site.criteria).toEqual([]);
    expect(site.criteria_inferred).toEqual([]);
  });

  it('keeps an absent description/statement/image absent rather than inventing values', () => {
    const { site } = toHeritageSite(whcById('105'));
    expect(site).not.toHaveProperty('description');
    expect(site).not.toHaveProperty('justification');
    expect(site).not.toHaveProperty('image');
    expect(site.components).toEqual([]);
    expect(site.components_total).toBe(0);
    expect(site.names).toEqual({ fr: 'Site Épars de Hollowmere' });
  });

  it('treats an empty-after-cleaning description as absent', () => {
    const row = WhcRowSchema.parse(
      whcRow({ short_description_en: '  <em></em> ', main_image_copyright: '' }),
    );
    const { site } = toHeritageSite(row);
    expect(site).not.toHaveProperty('description');
    expect(site.image).toEqual({ url: 'https://whc.unesco.org/document/900', author: 'A. Tester' });
  });

  it.each(['main_image_url', 'main_image_copyright', 'main_image_author'] as const)(
    'serves no image when the export left out %s',
    (field) => {
      const { [field]: _dropped, ...row } = WhcRowSchema.parse(
        whcRow({ main_image_caption_en: 'A caption alone is insufficient.' }),
      );
      expect(toHeritageSite(row).site).not.toHaveProperty('image');
    },
  );

  it.each(['main_image_copyright', 'main_image_author'] as const)(
    'keeps the image when %s is selected but null',
    (field) => {
      const row = WhcRowSchema.parse(whcRow({ [field]: null }));
      expect(toHeritageSite(row).site.image).toMatchObject({
        url: 'https://whc.unesco.org/document/900',
      });
    },
  );

  it('gives the code-less State-Party site an empty country_codes list', () => {
    const { site } = toHeritageSite(whcById('106'));
    expect(site.country_codes).toEqual([]);
    expect(site.states).toEqual(['Synthetic Party Name']);
    expect(site.category).toBe('Mixed');
  });

  it('strips tags and decodes entities in names, descriptions, and component names', () => {
    const { site } = toHeritageSite(whcById('107'));
    expect(site.name).toBe('Lantern Bridge Quarter');
    expect(site.names.fr).toBe('Quartier du Pont Lanterne');
    expect(site.description).toBe("Text with a 'quoted' word & more.\nSecond line here.");
    expect(site.components[0]?.name).toBe('Span One');
    expect(site.image?.copyright).toBe('Synthetic\nAgency');
  });

  it('counts unparsed components and reports the part count', () => {
    const { site, componentParts } = toHeritageSite(whcById('108'));
    expect(site.components).toHaveLength(4);
    expect(site.components_unparsed).toBe(1);
    expect(site.components_total).toBe(5);
    expect(componentParts).toBe(5);
    expect(site.components.find((c) => c.ref === '108-003')).not.toHaveProperty('name');
    expect(site.components.find((c) => c.ref === '108-004')).toBeDefined();
  });

  it("takes a single-component site's point from its one MultiPoint position, [lon, lat]", () => {
    const row = WhcRowSchema.parse(
      whcRow({ id_no: '211', coordinates: multiPoint([64.5158888889, 34.3964166667]) }),
    );
    expect(toHeritageSite(row).site).toMatchObject({
      latitude: 34.3964166667,
      longitude: 64.5158888889,
    });
  });

  it('gives a serial site no point: its MultiPoint holds one position per component', () => {
    const parts = Array.from({ length: 8 }, (_, i) => ({
      name: `Valley Part ${i + 1}`,
      ref: `208-00${i + 1}`,
      latitude: 34.8 + i * 0.01,
      longitude: 67.8 + i * 0.01,
    }));
    const row = WhcRowSchema.parse(
      whcRow({
        id_no: '208',
        states_names: ['Afghanistan'],
        iso_codes: ['AF'],
        coordinates: multiPoint(...parts.map((p): [number, number] => [p.longitude, p.latitude])),
        components_count: 8,
        components_list: componentsList(parts),
      }),
    );
    const { site, componentParts } = toHeritageSite(row);
    expect(site).not.toHaveProperty('latitude');
    expect(site).not.toHaveProperty('longitude');
    expect(site.country_codes).toEqual(['AF']);
    expect(site.components).toEqual(parts);
    expect(site.components[0]?.ref).toBe('208-001');
    expect(site.components_unparsed).toBe(0);
    expect(componentParts).toBe(8);
  });

  it('gives a site with null coordinates and an empty list no point and no components', () => {
    const row = WhcRowSchema.parse(
      whcRow({ coordinates: null, components_count: 0, components_list: '[]' }),
    );
    const { site, componentParts } = toHeritageSite(row);
    expect(site).not.toHaveProperty('latitude');
    expect(site.components).toEqual([]);
    expect(componentParts).toBe(0);
  });

  it('reads country_codes as iso_codes serves them, aligned with states', () => {
    const codes = 'AR BE CH DE DK ES FI FR IN IS IT JP LU NL NO PT SE AT'.split(' ');
    const states = codes.map((code) => `State ${code}`);
    const row = WhcRowSchema.parse(whcRow({ states_names: states, iso_codes: codes }));
    const { site } = toHeritageSite(row);
    expect(site.country_codes).toEqual(codes);
    expect(site.states).toEqual(states);
  });

  it('fails the mapping when components_list is not a JSON array', () => {
    for (const components_list of ['{}', '{name: A, ref: r, latitude: 1, longitude: 2}']) {
      const row = WhcRowSchema.parse(whcRow({ components_list }));
      expect(() => toHeritageSite(row)).toThrow();
    }
  });

  it('reports a part count that differs from components_count without changing the total', () => {
    const row = WhcRowSchema.parse(whcRow({ components_count: 9 }));
    const { site, componentParts } = toHeritageSite(row);
    expect(site.components_total).toBe(9);
    expect(componentParts).toBe(1);
  });

  it('reads secondary_years as empty when only the inscription year is listed', () => {
    const { site } = toHeritageSite(whcById('103'));
    expect(site.secondary_years).toEqual([]);
  });

  it('keeps each published description translation, cleaned like the English text', () => {
    expect(toHeritageSite(whcById('101')).site.description_translations).toEqual({
      fr: 'Une ville fortifiée synthétique utilisée comme données de test.',
      es: 'Una ciudad amurallada sintética usada como datos de prueba.',
      ru: 'Синтетический город-крепость для тестовых данных.',
      ar: 'مدينة مسورة اصطناعية تستخدم كبيانات اختبار.',
      zh: '用作测试数据的合成城墙小镇。',
    });
    expect(toHeritageSite(whcById('107')).site.description_translations).toEqual({
      fr: "Texte avec un mot 'cité' & plus. Seconde ligne.",
    });
  });

  it('reads a null or blank-after-cleanup translation as unpublished, independently of the English text', () => {
    const row = WhcRowSchema.parse(
      whcRow({ short_description_fr: ' <em></em> ', short_description_zh: '中文' }),
    );
    const { site } = toHeritageSite(row);
    expect(site.description_translations).toEqual({ zh: '中文' });
    expect(site.description).toBe('A synthetic site used as test data.');
    expect(toHeritageSite(whcById('105')).site.description_translations).toEqual({});
  });

  it('reads every translation as unpublished when the export left the columns out', () => {
    const {
      short_description_fr: _fr,
      short_description_es: _es,
      short_description_ru: _ru,
      short_description_ar: _ar,
      short_description_zh: _zh,
      ...row
    } = whcById('101');
    const { site } = toHeritageSite(row);
    expect(site.description_translations).toEqual({});
    expect(site.description).toBe('A synthetic walled town used as test data.');
  });
});

describe('toIntangibleElement', () => {
  it('maps a multinational element with two site links and cleans link names', () => {
    const element = toIntangibleElement(
      IchRowSchema.parse(
        ichRow({
          ich_public_ref: '1001',
          countries: ['FR', 'BE'],
          concepts_primary_names: [' Textile <b>craft</b> '],
          concepts_secondary_names: ['', 'Ritual'],
          whc_sites: JSON.stringify([
            { ref: '', name_en: 'A <em>B</em>', url: 'https://whc.unesco.org/en/list/101' },
            { ref: '', name_en: 'C', url: 'https://whc.unesco.org/en/list/102' },
          ]),
        }),
      ),
    );
    expect(element).toMatchObject({
      ich_ref: '1001',
      country_codes: ['FR', 'BE'],
      countries: ['France', 'Belgium'],
      multinational: true,
      concepts: ['Textile craft'],
      concepts_secondary: ['Ritual'],
      world_heritage_sites: [
        { id_no: '101', name: 'A B' },
        { id_no: '102', name: 'C' },
      ],
      list: 'Representative List',
    });
  });

  it('maps a single-country element with null concept arrays and no links', () => {
    const element = toIntangibleElement(
      IchRowSchema.parse(
        ichRow({ concepts_primary_names: null, concepts_secondary_names: null, whc_sites: null }),
      ),
    );
    expect(element.multinational).toBe(false);
    expect(element.concepts).toEqual([]);
    expect(element.concepts_secondary).toEqual([]);
    expect(element.world_heritage_sites).toEqual([]);
  });

  it('keeps line breaks inside an element description and omits absent image credits', () => {
    const element = toIntangibleElement(
      IchRowSchema.parse(
        ichRow({
          description_en: 'One.\n\nTwo.',
          main_image_caption_en: null,
          main_image_copyright: null,
          main_image_author: null,
        }),
      ),
    );
    expect(element.description).toBe('One.\n\nTwo.');
    expect(element.image).toEqual({ url: 'https://ich.unesco.org/img/photo/thumb/9000.jpg' });
  });

  it.each(['main_image_url', 'main_image_copyright', 'main_image_author'] as const)(
    'serves no image when the export left out %s',
    (field) => {
      const { [field]: _dropped, ...row } = IchRowSchema.parse(ichRow());
      expect(toIntangibleElement(row)).not.toHaveProperty('image');
    },
  );

  it('carries a long descriptive caption whole', () => {
    const caption = `${'A procession crosses the square at dusk. '.repeat(50)}Photo taken in 2019`;
    expect(caption).toHaveLength(2_069);
    const element = toIntangibleElement(
      IchRowSchema.parse(ichRow({ main_image_caption_en: caption })),
    );
    expect(element.image?.caption).toBe(caption);
  });

  it('fails the row when a site link has no url', () => {
    const row = IchRowSchema.parse(
      ichRow({ whc_sites: JSON.stringify([{ ref: '', name_en: 'A', url: null }]) }),
    );
    expect(() => toIntangibleElement(row)).toThrow();
  });

  it('serves a credited image without a caption when the export left out the caption', () => {
    const { main_image_caption_en: _dropped, ...row } = IchRowSchema.parse(ichRow());
    expect(toIntangibleElement(row).image).toEqual({
      url: 'https://ich.unesco.org/img/photo/thumb/9000.jpg',
      copyright: 'Synthetic Photo Agency',
      author: 'A. Tester',
    });
  });

  it('keeps the French description cleaned like the English text, line breaks included', () => {
    const element = toIntangibleElement(
      IchRowSchema.parse(ichRow({ description_fr: 'Un <b>rite</b> &amp; un chant.\n\nSuite.' })),
    );
    expect(element.description_translations).toEqual({ fr: 'Un rite & un chant.\n\nSuite.' });
    expect(element.description).toBe('A synthetic practice used as test data.');
  });

  it('reads a null, blank, or left-out French description as unpublished', () => {
    for (const description_fr of [null, '  ']) {
      const element = toIntangibleElement(IchRowSchema.parse(ichRow({ description_fr })));
      expect(element.description_translations).toEqual({});
    }
    const { description_fr: _dropped, ...row } = IchRowSchema.parse(ichRow());
    expect(toIntangibleElement(row).description_translations).toEqual({});
  });
});

describe('toBiosphereReserve', () => {
  it('maps a full reserve: designation year, zones, fused years, review years, website', () => {
    const reserve = toBiosphereReserve(
      MabRowSchema.parse(
        mabRow({
          date: '1998-01-01',
          extension: 2004.2016,
          renaming: 2010.0,
          periodic_review: '2010; 2020, March 2025',
          website: 'https://reserve.example.test/x',
        }),
      ),
    );
    expect(reserve).toMatchObject({
      designation_year: 1998,
      extension_years: [2004, 2016],
      renaming_years: [2010],
      periodic_review_years: [2010, 2020, 2025],
      website: 'https://reserve.example.test/x',
      latitude: 48.5,
      longitude: 2.5,
      transboundary: false,
      sids: false,
      area_hectares: {
        total: 5000,
        terrestrial: { total: 5000, core: 1000, buffer: 2000, transition: 2000 },
      },
      population: { total: 1000, core: 0, buffer: 400, transition: 600 },
    });
  });

  it('deduplicates a repeated regional_group entry', () => {
    const reserve = toBiosphereReserve(
      MabRowSchema.parse(mabRow({ regional_group: 'Africa,Africa' })),
    );
    expect(reserve.regions).toEqual(['Africa']);
  });

  it('keeps a reserve spanning two regions in both', () => {
    const reserve = toBiosphereReserve(
      MabRowSchema.parse(mabRow({ regional_group: 'Africa,Arab States' })),
    );
    expect(reserve.regions).toEqual(['Africa', 'Arab States']);
  });

  it('fails the mapping on an unknown region name', () => {
    expect(() =>
      toBiosphereReserve(MabRowSchema.parse(mabRow({ regional_group: 'Atlantis' }))),
    ).toThrow(/unknown regional_group/);
  });

  it('keeps only http(s) websites', () => {
    const site = (website: string | null) =>
      toBiosphereReserve(MabRowSchema.parse(mabRow({ website })));
    expect(site('http://a.example.test/')).toHaveProperty('website', 'http://a.example.test/');
    expect(site('ftp://a.example.test/')).not.toHaveProperty('website');
    expect(site('not a url')).not.toHaveProperty('website');
    expect(site('   ')).not.toHaveProperty('website');
    expect(site(null)).not.toHaveProperty('website');
  });

  it('serializes websites and page URLs as the parser does, which drops line breaks', () => {
    const reserve = toBiosphereReserve(
      MabRowSchema.parse(
        mabRow({ website: 'http://a.example.test', url: 'https://x.test/a\r\n# b' }),
      ),
    );
    expect(reserve.website).toBe('http://a.example.test/');
    expect(reserve.url).toBe('https://x.test/a#%20b');
  });

  it('fails the row when the required page URL is not an http(s) URL', () => {
    expect(() => toBiosphereReserve(MabRowSchema.parse(mabRow({ url: 'not a url' })))).toThrow(
      'url is not an http(s) URL.',
    );
  });
});

describe('URL slots in site and element rows', () => {
  it('serializes a site image URL and drops an image whose URL does not parse', () => {
    const site = (url: string) =>
      toHeritageSite(WhcRowSchema.parse(whcRow({ main_image_url: url }))).site;
    expect(site('https://x.test/doc\n# b').image?.url).toBe('https://x.test/doc#%20b');
    expect(site('not a url')).not.toHaveProperty('image');
  });

  it('serializes element page and image URLs, drops an unparseable image, and fails a bad page URL', () => {
    const element = (row: Parameters<typeof ichRow>[0]) =>
      toIntangibleElement(IchRowSchema.parse(ichRow(row)));
    const e = element({
      http_url_en: 'https://x.test/RL/0\n# a',
      main_image_url: 'https://x.test/img\r\n## b',
    });
    expect(e.url).toBe('https://x.test/RL/0#%20a');
    expect(e.image?.url).toBe('https://x.test/img##%20b');
    expect(element({ main_image_url: 'javascript:alert(1)' })).not.toHaveProperty('image');
    expect(() => element({ http_url_en: 'ftp://x.test/' })).toThrow(
      'http_url_en is not an http(s) URL.',
    );
  });
});

describe('URL entity decoding', () => {
  const website = (value: string) =>
    toBiosphereReserve(MabRowSchema.parse(mabRow({ website: value }))).website;
  const ENTITY = /&(?:#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/i;

  it('decodes &amp; between query parameters, so each parameter keeps its name', () => {
    const decoded = website(
      'http://www.example.test/index.php?module=roadnews&amp;ClassID=1&amp;act=ReadNews&amp;id=252',
    );
    expect(decoded).toBe(
      'http://www.example.test/index.php?module=roadnews&ClassID=1&act=ReadNews&id=252',
    );
    expect([...new URL(decoded ?? '').searchParams.keys()]).toEqual([
      'module',
      'ClassID',
      'act',
      'id',
    ]);
  });

  it.each([
    ['a decimal &#38;', 'http://a.test/?a=1&#38;b=2', 'http://a.test/?a=1&b=2'],
    ['a hex &#x26;', 'http://a.test/?a=1&#x26;b=2', 'http://a.test/?a=1&b=2'],
    ['an uppercase &AMP;', 'http://a.test/?a=1&AMP;b=2', 'http://a.test/?a=1&b=2'],
    ['an entity in the path', 'http://a.test/a&amp;b/c', 'http://a.test/a&b/c'],
    [
      'a double-encoded &amp;amp;, decoded once',
      'http://a.test/?a=1&amp;amp;b=2',
      'http://a.test/?a=1&amp;b=2',
    ],
    [
      'a double-encoded &amp;#38;, decoded once',
      'http://a.test/?a=1&amp;#38;b=2',
      'http://a.test/?a=1&#38;b=2',
    ],
    [
      'entity-shaped Object.prototype names, kept as written',
      'http://a.test/?a=1&constructor;b=2&__proto__;c=3',
      'http://a.test/?a=1&constructor;b=2&__proto__;c=3',
    ],
    [
      'a decoded &lt; and &gt;, percent-encoded by the parser',
      'http://a.test/?q=&lt;b&gt;',
      'http://a.test/?q=%3Cb%3E',
    ],
    ['a trailing &nbsp;, trimmed after decoding', 'http://a.test/x&nbsp;', 'http://a.test/x'],
  ])('decodes %s before parsing', (_label, raw, expected) => {
    expect(website(raw)).toBe(expected);
  });

  it('keeps a numeric &#38; in the query instead of letting its # start the fragment', () => {
    const url = new URL(website('http://a.test/?a=1&#38;b=2') ?? '');
    expect(url.hash).toBe('');
    expect(url.searchParams.get('b')).toBe('2');
  });

  it('decodes only entities: list, inline, and line-break tags stay in the URL', () => {
    expect(website('http://a.test/<ul><li>x</li></ul><em>y</em><br/>z')).toBe(
      'http://a.test/%3Cul%3E%3Cli%3Ex%3C/li%3E%3C/ul%3E%3Cem%3Ey%3C/em%3E%3Cbr/%3Ez',
    );
  });

  it('drops an optional URL, and fails a required one, that decodes to a non-http(s) URL', () => {
    expect(website('javascript&#58;alert(1)')).toBeUndefined();
    expect(() =>
      toBiosphereReserve(MabRowSchema.parse(mabRow({ url: 'ftp&#58;//x.test/' }))),
    ).toThrow('url is not an http(s) URL.');
    expect(() =>
      toIntangibleElement(IchRowSchema.parse(ichRow({ http_url_en: 'ftp&#x3a;//x.test/' }))),
    ).toThrow('http_url_en is not an http(s) URL.');
  });

  it('decodes the page, image, and website URLs of every dataset the same way', () => {
    const element = toIntangibleElement(
      IchRowSchema.parse(
        ichRow({
          http_url_en: 'https://ich.test/en/RL/09000?a=1&amp;b=2',
          main_image_url: 'https://ich.test/img?w=1&amp;h=2',
        }),
      ),
    );
    expect(element.url).toBe('https://ich.test/en/RL/09000?a=1&b=2');
    expect(element.image?.url).toBe('https://ich.test/img?w=1&h=2');
    const { site } = toHeritageSite(
      WhcRowSchema.parse(whcRow({ main_image_url: 'https://whc.test/doc?a=1&#38;b=2' })),
    );
    expect(site.image?.url).toBe('https://whc.test/doc?a=1&b=2');
    const reserve = toBiosphereReserve(
      MabRowSchema.parse(mabRow({ url: 'https://www.unesco.org/en/mab/x?a=1&amp;b=2' })),
    );
    expect(reserve.url).toBe('https://www.unesco.org/en/mab/x?a=1&b=2');
    const geopark = toGeopark(
      EgRowSchema.parse(
        egRow({
          website: 'https://g.test/?a=1&amp;b=2',
          url: 'https://www.unesco.org/en/iggp/x?a=1&amp;b=2',
        }),
      ),
    );
    expect(geopark.website).toBe('https://g.test/?a=1&b=2');
    expect(geopark.url).toBe('https://www.unesco.org/en/iggp/x?a=1&b=2');
  });

  it('keeps the exact href of every http(s) URL that carries no entity', () => {
    const text = (alphabet: string, maxLength: number) =>
      fc.array(fc.constantFrom(...alphabet), { maxLength }).map((chars) => chars.join(''));
    const url = fc
      .tuple(
        fc.constantFrom('http', 'https'),
        text('abc123', 8),
        text("abcXYZ019-._~!$&'()*+,;=:@%/?#", 60),
      )
      .map(([scheme, host, rest]) => `${scheme}://${host || 'a'}.test/${rest}`)
      .filter((value) => !ENTITY.test(value));
    fc.assert(
      fc.property(url, (value) => {
        expect(website(value)).toBe(new URL(value).href);
      }),
      { numRuns: 200 },
    );
  });
});

describe('code and link shapes', () => {
  it.each<[unknown]>([
    ['FR'],
    ['DE, PL'],
    [[]],
    [['fr']],
    [['F R']],
    [['FRA']],
    [['DE,PL']],
    [[' FR']],
    [['FR\n# X']],
    [[7]],
    [[null]],
  ])('rejects iso_codes %j', (iso_codes) => {
    expect(WhcRowSchema.safeParse(whcRow({ iso_codes })).success).toBe(false);
  });

  it.each<[unknown]>([
    [null],
    [['FR']],
    [['DE', 'PL']],
    ['AR BE CH DE DK ES FI FR IN IS IT JP LU NL NO PT SE AT'.split(' ')],
  ])('accepts iso_codes %j', (iso_codes) => {
    expect(WhcRowSchema.safeParse(whcRow({ iso_codes })).success).toBe(true);
  });
});

describe('toBiosphereReserve — ids, narratives, and year lists', () => {
  it('NFC-normalizes a decomposed non-ASCII mab_id', () => {
    const decomposed = 'PEÑandu2001';
    const reserve = toBiosphereReserve(MabRowSchema.parse(mabRow({ mab_id: decomposed })));
    expect(reserve.mab_id).toBe('PEÑandu2001');
  });

  it('decodes entities and drops null narrative fields', () => {
    const reserve = toBiosphereReserve(
      MabRowSchema.parse(
        mabRow({
          ecological_characteristics_en: 'Marsh &#39;core&#39;.',
          socio_economic_characteristics_en: null,
          regional_network: null,
        }),
      ),
    );
    expect(reserve.ecological_characteristics).toBe("Marsh 'core'.");
    expect(reserve).not.toHaveProperty('socio_economic_characteristics');
    expect(reserve).not.toHaveProperty('regional_network');
  });

  it('reads no extension, renaming, or review years when the columns are null', () => {
    const reserve = toBiosphereReserve(MabRowSchema.parse(mabRow()));
    expect(reserve.extension_years).toEqual([]);
    expect(reserve.renaming_years).toEqual([]);
    expect(reserve.periodic_review_years).toEqual([]);
  });

  it('fails the mapping on an out-of-range fused year', () => {
    expect(() => toBiosphereReserve(MabRowSchema.parse(mabRow({ extension: 1850 })))).toThrow();
  });
});

describe('toGeopark', () => {
  const geopark = (overrides: Record<string, unknown> = {}) =>
    toGeopark(EgRowSchema.parse(egRow(overrides)));
  const fixture = (ugg_id: string) => {
    const row = EG_ROWS.find((r) => r.ugg_id === ugg_id);
    if (!row) throw new Error(`fixture ${ugg_id} missing`);
    return toGeopark(EgRowSchema.parse(row));
  };

  it('maps a full row, decoding every entity and trimming a trailing &nbsp;', () => {
    expect(fixture('EUFR90')).toEqual({
      ugg_id: 'EUFR90',
      name: 'Alderfen Cliffs UNESCO Global Geopark',
      country_codes: ['FR'],
      countries: ['France'],
      transnational: false,
      designation_year: 2015,
      area_hectares: 120_000,
      population: 52_000,
      latitude: 49.9,
      longitude: 1.5,
      introduction: `The "Alderfen" cliffs record 300 million years of the coast's history.`,
      description: 'Chalk cliffs and fossil beds.\u00a0Synthetic sea stacks rise offshore.',
      sustaining_local_communities:
        'Fishing & farming villages share the coast.\u00a0Synthetic markets sell local stone.',
      website: 'https://geopark.example.test/alderfen',
      url: 'https://www.unesco.org/en/iggp/alderfen-cliffs-unesco-global-geopark',
    });
  });

  it('splits the joined countries entry of a transnational geopark, with display names', () => {
    expect(fixture('EUA190')).toMatchObject({
      country_codes: ['DE', 'PL'],
      countries: ['Germany', 'Poland'],
      transnational: true,
    });
    expect(geopark({ countries: ['HU, SK'] }).country_codes).toEqual(['HU', 'SK']);
    expect(geopark({ countries: ['BE', 'NL'] }).country_codes).toEqual(['BE', 'NL']);
  });

  it("reads transnational from UNESCO's boolean text, not from the code count", () => {
    expect(geopark({ transnational: 'True' }).transnational).toBe(true);
    expect(geopark({ countries: ['AT,SI'], transnational: 'False' }).transnational).toBe(false);
  });

  it('keeps a null population absent and passes a zero population through', () => {
    expect(fixture('ASJP91')).not.toHaveProperty('population');
    expect(fixture('EUA190').population).toBe(0);
  });

  it('maps the sparse row without inventing a population or website', () => {
    const sparse = fixture('ASJP91');
    expect(sparse).not.toHaveProperty('population');
    expect(sparse).not.toHaveProperty('website');
    expect(sparse).toMatchObject({
      ugg_id: 'ASJP91',
      designation_year: 2015,
      area_hectares: 30_000,
    });
  });

  it('turns an entity-encoded list introduction into one line per item', () => {
    expect(fixture('EUIT92').introduction).toBe(
      'Explore the red earth mines.\nFollow the plateau trail.',
    );
  });

  it('reads the designation year from the date and keeps the area as recorded', () => {
    expect(geopark({ date: '2026-01-01', area_total: 27_000_000 })).toMatchObject({
      designation_year: 2026,
      area_hectares: 27_000_000,
    });
  });

  it('keeps only http(s) websites, serialized as the parser does', () => {
    expect(geopark({ website: 'http://a.example.test' }).website).toBe('http://a.example.test/');
    expect(geopark({ website: 'ftp://a.example.test/' })).not.toHaveProperty('website');
    expect(geopark({ website: 'not a url' })).not.toHaveProperty('website');
    expect(geopark({ website: '   ' })).not.toHaveProperty('website');
  });

  it('serializes the page URL and fails the row when it is not an http(s) URL', () => {
    expect(geopark({ url: 'https://x.test/iggp/a\r\n# b' }).url).toBe('https://x.test/iggp/a#%20b');
    expect(() => geopark({ url: 'not a url' })).toThrow('url is not an http(s) URL.');
  });
});
