# Changelog

All notable changes to this project. Each entry links to its full per-version file in [changelog/](changelog/).

## [0.3.3](changelog/0.3.x/0.3.3.md) — 2026-12-26

All four searches support whole-word queries and recognize exact English country names from UNESCO records on Bun and Node.

## [0.3.2](changelog/0.3.x/0.3.2.md) — 2026-12-03

Intangible heritage search loads the UNESCO export again and can reproduce exact primary-concept facet counts.

## [0.3.1](changelog/0.3.x/0.3.1.md) — 2026-11-23

The server loads whc001, mab001, and eg0001 again after the Data Hub switched its text booleans to lowercase, search tools serve limit and max_components as requested up to 10,000, and unesco_search_biosphere_reserves filters by periodic review.

## [0.3.0](changelog/0.3.x/0.3.0.md) — 2026-11-04

The server loads the republished whc001 and ich001 Data Hub exports, unesco_search_sites matches component names (Finlandia Hall finds Aalto Works), unesco_list_reference answers from the datasets that loaded, and the server publishes its first skill, unesco-heritage-guide, over MCP.

## [0.2.1](changelog/0.2.x/0.2.1.md) — 2026-10-17

The site and intangible heritage get tools take description_language, limit and max_components above their per-call cap are served at the cap, a rejected Data Hub export reports as non-retryable, and near matching, entity-encoded reserve websites, and malformed-cursor recovery are fixed.

## [0.2.0](changelog/0.2.x/0.2.0.md) — 2026-10-02

UNESCO Global Geoparks join as a fourth dataset with search, get, and resource surfaces; unesco_search_sites matches near through a site's components, and the site, reserve, and geopark searches can leave row text out with include_description.

## [0.1.1](changelog/0.1.x/0.1.1.md) — 2026-09-30

First published release — seven read-only tools and three resources over the UNESCO World Heritage List, the Intangible Cultural Heritage lists, and the World Network of Biosphere Reserves, served keyless from UNESCO Data Hub snapshots with CC BY-SA 4.0 attribution on every response.

## [0.1.0](changelog/0.1.x/0.1.0.md) — 2026-09-29

Unpublished project scaffold from @cyanheads/mcp-ts-core — no package was released under this version.
