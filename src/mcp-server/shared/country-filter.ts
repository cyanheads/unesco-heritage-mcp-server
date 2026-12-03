/**
 * @fileoverview Resolves a search tool's country filter before loading a snapshot where possible.
 */

import {
  countryDisplayName,
  isAssignedAlpha2,
  resolveCountryName,
} from '@/services/unesco-datahub/iso3166.js';

/** Resolve a normalized code or exact name, retaining unassigned codes present in the selected dataset. */
export async function loadCountryFilter<T extends { codes: ReadonlySet<string> }>(
  value: string | undefined,
  load: () => Promise<T>,
  fail: (value: string) => never,
) {
  if (value === undefined) return { snapshot: await load() };
  if (isAssignedAlpha2(value)) {
    return { snapshot: await load(), country: { code: value, name: countryDisplayName(value) } };
  }

  /** Only two-letter codes can be present in a snapshot. Preserve those before trying aliases. */
  const snapshot = /^[A-Z]{2}$/.test(value) ? await load() : undefined;
  if (snapshot?.codes.has(value)) {
    return { snapshot, country: { code: value, name: countryDisplayName(value) } };
  }

  const code = resolveCountryName(value);
  if (code === undefined) return fail(value);
  const name = countryDisplayName(code);
  return {
    snapshot: snapshot ?? (await load()),
    country: { code, name },
    countryNotice: `Resolved country to ${code} (${name}).`,
  };
}
