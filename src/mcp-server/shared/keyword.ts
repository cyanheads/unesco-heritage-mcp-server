/**
 * @fileoverview Keyword filters shared by search responses and cursor fingerprints.
 * @module mcp-server/shared/keyword
 */

import { z } from '@cyanheads/mcp-ts-core';
import { containsCjk, type MatchMode, queryWords } from '@/services/unesco-datahub/search.js';
import { inline } from './markdown.js';

/** Applied keyword fields in each search tool's enrichment. */
export const keywordFields = {
  query: z.string().optional().describe('Keyword query as given.'),
  match: z.literal('word').optional().describe('Present only for whole-word queries.'),
};

interface Keyword {
  match?: MatchMode | undefined;
  query?: string | undefined;
}

/** Preserve the original prefix fingerprint, even when the caller names the default. */
export function appliedKeyword({ query, match }: Keyword) {
  if (!query) return {};
  return match === 'word' ? ({ query, match } as const) : { query };
}

/** Lines in the applied filters block. */
export function renderKeyword({ query, match }: Keyword): string[] {
  if (!query) return [];
  const lines = [`- query: "${inline(query)}"`];
  if (match) lines.push(`- match: ${match}`);
  return lines;
}

/** A change to prefix mode only helps when at least one term needs a word boundary. */
export function keywordMiss(
  query: string,
  mode: MatchMode | undefined,
  fields: string,
  hint?: string,
): string {
  const lead = `No ${fields} contains every word of "${inline(query)}"`;
  const words = queryWords(query);
  const retry = hint ?? 'Try fewer or broader words.';
  if (words.every(containsCjk)) {
    return `${lead}. Words containing CJK characters match substrings in both modes. ${retry}`;
  }
  if (mode === 'word') {
    return `${lead}. Each term must match a whole word except terms containing CJK characters, which match substrings. Try match "prefix". ${retry}`;
  }
  if (words.some(containsCjk)) {
    return `${lead}. Words containing CJK characters match substrings, and other words match prefixes. ${retry}`;
  }
  if (hint) return `${lead}. ${hint}`;
  return `${lead} (each word matches at the start of a word, and all are required). ${retry}`;
}
