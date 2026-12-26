/**
 * @fileoverview Shared input schemas and schema-level normalizers for the
 * unesco_* tools and resources: blank-as-unset wrapping, country, region, the
 * get tools' description language, year bounds, keyword query and filter,
 * pagination, the output budgets (`limit`, `max_components`), the search rows'
 * `include_description` switch, the `near` point, and the record-id
 * normalizers. Every normalization runs in the schema, before the validator.
 * @module mcp-server/shared/inputs
 */

import { z } from '@cyanheads/mcp-ts-core';
import { normalizeCountry } from '@/services/unesco-datahub/iso3166.js';
import { MATCH_MODES, queryWords } from '@/services/unesco-datahub/search.js';
import { REGION_CODES, REGIONS } from '@/services/unesco-datahub/vocabulary.js';

/** True for a string that is empty after trimming — what form clients send for "unset". */
export function isBlank(value: unknown): boolean {
  return typeof value === 'string' && value.trim() === '';
}

/**
 * Wraps an optional or defaulted schema so a blank string parses as unset,
 * optionally normalizing a non-blank value before the validator runs.
 */
export function blankAsUnset<T extends z.ZodType>(
  schema: T,
  normalize?: (value: unknown) => unknown,
) {
  return z.preprocess((value) => {
    if (isBlank(value)) return;
    return normalize ? normalize(value) : value;
  }, schema);
}

/** Case-folds a string to the matching enum spelling; other values pass through. */
export function foldToEnum(
  options: readonly string[],
  aliases: Readonly<Record<string, string>> = {},
) {
  const byFolded = new Map<string, string>(options.map((o) => [o.toLowerCase(), o]));
  for (const [alias, target] of Object.entries(aliases)) byFolded.set(alias.toLowerCase(), target);
  return (value: unknown): unknown => {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    return byFolded.get(trimmed.toLowerCase()) ?? trimmed;
  };
}

/** The five UNESCO regions; codes (AFR, ARB, APA, EUR, LAC) are accepted, any case. */
export function regionInput(description: string) {
  const aliases = Object.fromEntries(REGIONS.map((name) => [REGION_CODES[name], name]));
  return blankAsUnset(z.enum(REGIONS).optional(), foldToEnum(REGIONS, aliases)).describe(
    description,
  );
}

/** A description language code from `languages`, any case; blank = unset (English, as recorded). */
export function descriptionLanguageInput<const L extends readonly [string, ...string[]]>(
  languages: L,
  description: string,
) {
  return blankAsUnset(z.enum(languages).optional(), foldToEnum(languages)).describe(description);
}

/** A country code or exact English name; normalize known codes before lookup. */
export function countryInput(description: string) {
  return blankAsUnset(z.string().max(64).optional(), normalizeCountry).describe(description);
}

/** An inclusive year bound. */
export function yearInput(description: string) {
  return blankAsUnset(z.number().int().min(1900).max(2100).optional()).describe(description);
}

/** The most distinct words, counted after folding, that a keyword query or filter may hold. */
export const MAX_QUERY_WORDS = 16;

/**
 * A keyword query or filter (all words required). A non-blank value must
 * hold at least one letter or digit: one that folds to no words would match
 * nothing (search) or everything (filter), so it is rejected, never read as unset.
 * It may hold at most {@link MAX_QUERY_WORDS} distinct words after folding:
 * each word is one pass over every record's text, and the character cap alone
 * does not bound the word count, since NFKD folds one character into a word.
 */
export function queryInput(description: string, maxLength = 200) {
  return blankAsUnset(
    z
      .string()
      .trim()
      .max(maxLength)
      .refine((value) => queryWords(value).length > 0, {
        message: 'Must contain at least one letter or digit; punctuation alone matches nothing.',
      })
      .refine((value) => queryWords(value).length <= MAX_QUERY_WORDS, {
        message: `Use at most ${MAX_QUERY_WORDS} distinct words; punctuation separates words, so remove some words and try again.`,
      })
      .optional(),
  ).describe(description);
}

/** Applies only to search queries. Reference filters always use prefixes. */
export const matchInput = blankAsUnset(
  z.enum(MATCH_MODES).optional(),
  foldToEnum(MATCH_MODES),
).describe(
  'How each query word matches. prefix (default) accepts word starts, so tea finds teach. word requires a whole word. Words containing CJK characters match substrings in both modes. Ignored without query.',
);

/**
 * The one bound every output budget (`limit`, `max_components`) shares: a value
 * above it is rejected, and any value up to it is served as requested. It
 * exceeds the largest dataset (1,273 World Heritage sites) and the most
 * components one site lists, so it bounds only absurd input.
 */
export const BUDGET_CEILING = 10_000;

/** An output budget's schema: an integer from `min` to {@link BUDGET_CEILING}; blank = the default. */
export function budgetInput(min: number, defaultValue: number, description: string) {
  return blankAsUnset(z.number().int().min(min).max(BUDGET_CEILING).default(defaultValue)).describe(
    description,
  );
}

export const limitInput = budgetInput(
  1,
  20,
  `Maximum results per page (default 20, up to ${BUDGET_CEILING}); a page holds as many as limit asks for.`,
);

export const cursorInput = blankAsUnset(z.string().max(1024).optional()).describe(
  "Opaque continuation cursor from the previous call's next_cursor. Pass it with the same filters and sort to fetch the next page.",
);

/** A boolean filter; blank means unset. */
export function booleanInput(description: string) {
  return blankAsUnset(z.boolean().optional()).describe(description);
}

/**
 * Whether search rows carry their narrative text: `true` by default (and when
 * blank); `false` drops the field the description names. The description says
 * which field and which get tool returns it.
 */
export function includeDescriptionInput(description: string) {
  return blankAsUnset(z.boolean().default(true)).describe(description);
}

const NearSchema = z
  .object({
    latitude: z
      .number()
      .min(-90)
      .max(90)
      .describe('Latitude of the point, in decimal degrees (−90 to 90).'),
    longitude: z
      .number()
      .min(-180)
      .max(180)
      .describe('Longitude of the point, in decimal degrees (−180 to 180).'),
    radius_km: blankAsUnset(z.number().positive().max(5000).default(100)).describe(
      'Search radius in kilometres (up to 5000, default 100).',
    ),
  })
  .strict();

/** A `near` point; an object with only recognized blank fields is unset. */
export function nearInput(description: string) {
  return z
    .preprocess((value) => {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const blank = Object.entries(value).every(
          ([key, field]) =>
            Object.hasOwn(NearSchema.shape, key) &&
            (field === undefined || field === null || isBlank(field)),
        );
        return blank ? undefined : value;
      }
      return isBlank(value) ? undefined : value;
    }, NearSchema.optional())
    .describe(description);
}

/** JSON Schema has no regex flags, so fixed URL segments carry ASCII case pairs. */
function urlLiteral(value: string): string {
  return value
    .replaceAll('.', '\\.')
    .replace(/[a-z]/g, (letter) => `[${letter}${letter.toUpperCase()}]`);
}

const PAGE_PREFIX = `(?:${urlLiteral('http')}${urlLiteral('s')}?://)?(?:${urlLiteral('www.')})?`;
const LANGUAGE = '[a-zA-Z-]+';

/** Keep trailing whitespace out of the suffix so the outer trim pattern scans it once. */
const PAGE_SUFFIX = String.raw`(?:[?#](?:[^\r\n\u2028\u2029]*\S)?)?`;

function whcPageId(digits: string): string {
  return String.raw`${PAGE_PREFIX}${urlLiteral('whc.unesco.org')}/${LANGUAGE}/${urlLiteral('list')}/(${digits})(?:/[^?#\s]*)?${PAGE_SUFFIX}`;
}

function ichPageId(digits: string): string {
  const lists = [urlLiteral('rl'), urlLiteral('usl'), urlLiteral('art18')].join('|');
  return String.raw`${PAGE_PREFIX}${urlLiteral('ich.unesco.org')}/${LANGUAGE}/(?:${lists})/(?:[^/?#\s]*-)?(${digits})/?${PAGE_SUFFIX}`;
}

const WHC_PAGE_URL = new RegExp(`^${whcPageId(String.raw`\d+`)}$`);
const ICH_PAGE_URL = new RegExp(`^${ichPageId(String.raw`\d+`)}$`);

function normalizeNumericId(value: unknown, pageUrl: RegExp): unknown {
  if (typeof value === 'number' && Number.isInteger(value)) return String(value);
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  const fromUrl = pageUrl.exec(trimmed)?.[1] ?? trimmed;
  return /^\d+$/.test(fromUrl) ? fromUrl.replace(/^0+(?=\d)/, '') : fromUrl;
}

/** Canonicalize a World Heritage ID from digits, a number, or a site page URL. */
export function normalizeWhcId(value: unknown): unknown {
  return normalizeNumericId(value, WHC_PAGE_URL);
}

/** Canonicalize an intangible heritage reference from digits, a number, or an element page URL. */
export function normalizeIchRef(value: unknown): unknown {
  return normalizeNumericId(value, ICH_PAGE_URL);
}

const PADDED_ID = String.raw`0*[1-9]\d{0,4}`;

function idWireVariants(pageId: (digits: string) => string, recovery: string, optional = false) {
  const blank = optional ? String.raw`\s*|` : '';
  const pattern = new RegExp(String.raw`^(?:${blank}\s*(?:${PADDED_ID}|${pageId(PADDED_ID)})\s*)$`);
  const error = { error: recovery };
  /** Keep the regex in the advertised schema, with the same check producing a readable runtime issue. */
  const string = z
    .string(error)
    .refine((value) => pattern.test(value), error)
    .meta({
      pattern: pattern.source,
    });
  return [z.number(error).int(error).min(1, error).max(99_999, error), string] as const;
}

const WHC_ID_RECOVERY =
  'Use a whole number from 1 to 99999, a digit string such as 00162, or a whc.unesco.org World Heritage site page URL.';
const ICH_ID_RECOVERY =
  'Use a whole number from 1 to 99999, a digit string such as 01964, or an ich.unesco.org intangible heritage element page URL.';
const WHC_ID_WIRE = z.union(idWireVariants(whcPageId, WHC_ID_RECOVERY));
const OPTIONAL_WHC_ID_WIRE = z
  .union([...idWireVariants(whcPageId, WHC_ID_RECOVERY, true), z.null({ error: WHC_ID_RECOVERY })])
  .optional();
const ICH_ID_WIRE = z.union(idWireVariants(ichPageId, ICH_ID_RECOVERY));

/** A required World Heritage `id_no`. */
export function idNoInput(description: string) {
  return WHC_ID_WIRE.transform((value) => String(normalizeWhcId(value))).describe(description);
}

/** An optional World Heritage `id_no` (null or blank = unset). */
export function optionalIdNoInput(description: string) {
  return OPTIONAL_WHC_ID_WIRE.transform((value) =>
    value == null || isBlank(value) ? undefined : String(normalizeWhcId(value)),
  ).describe(description);
}

/** A required intangible heritage `ich_ref`. */
export function ichRefInput(description: string) {
  return ICH_ID_WIRE.transform((value) => String(normalizeIchRef(value))).describe(description);
}

/**
 * `mab_id` preprocess: decode percent-escapes (a resource URI carries the
 * non-ASCII ids percent-encoded; a malformed escape stays as sent and misses),
 * then trim, so an id that decodes to whitespace is blank and fails the schema,
 * then NFC so a decomposed accent matches the stored id. Real ids hold only
 * letters and digits, so decoding never changes a valid id.
 */
export function normalizeMabId(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  let id = value;
  if (id.includes('%')) {
    try {
      id = decodeURIComponent(id);
    } catch {
      // Malformed escape: keep the raw value; the lookup reports it as not found.
    }
  }
  return id.trim().normalize('NFC');
}

/**
 * A required biosphere reserve `mab_id`. Length-bounded with no pattern: ids
 * carry non-ASCII letters, and a Unicode letter-class pattern does not survive
 * JSON Schema clients. Lookup folds case and diacritics.
 */
export function mabIdInput(description: string) {
  return z.preprocess(normalizeMabId, z.string().min(1).max(20)).describe(description);
}

/** `ugg_id` preprocess: trim, then uppercase, since geoparks are keyed by the id as recorded (`EUFR10`). */
export function normalizeUggId(value: unknown): unknown {
  return typeof value === 'string' ? value.trim().toUpperCase() : value;
}

/**
 * A required UNESCO Global Geopark `ugg_id`: letters and digits in any case, up
 * to 20, with no fixed length, since the per-country number can outgrow two
 * digits. No page-URL form: a geopark's UNESCO page URL carries a slug, not the id.
 */
export function uggIdInput(description: string) {
  return z
    .preprocess(
      normalizeUggId,
      z
        .string()
        .max(20)
        .regex(/^[A-Za-z0-9]+$/),
    )
    .describe(description);
}
