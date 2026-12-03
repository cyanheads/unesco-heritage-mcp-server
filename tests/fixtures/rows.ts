/**
 * @fileoverview Synthetic export-row builders and the default fixture datasets
 * for the four UNESCO Data Hub datasets. Every name and text is invented;
 * shapes follow the API Reference in docs/design.md.
 * @module tests/fixtures/rows
 */

/** One `components_list` entry as UNESCO's JSON writes it. */
export interface ComponentSpec {
  latitude: number;
  longitude: number;
  name: string;
  ref: string;
}

/** Builds the `components_list` JSON string from component specs. */
export function componentsList(components: readonly ComponentSpec[]): string {
  return JSON.stringify(components);
}

/** A `whc001` `coordinates` value: a GeoJSON Feature with one MultiPoint position per `[lon, lat]`. */
export function multiPoint(...points: [lon: number, lat: number][]): Record<string, unknown> {
  return { type: 'Feature', geometry: { coordinates: points, type: 'MultiPoint' }, properties: {} };
}

/** A complete `whc001` export row with every allowlisted key; override what a test needs. */
export function whcRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id_no: '900',
    name_en: 'Placeholder Site',
    name_fr: 'Site Fictif',
    name_es: null,
    name_ru: null,
    name_ar: null,
    name_zh: null,
    short_description_en: 'A synthetic site used as test data.',
    short_description_fr: 'Un site synthétique utilisé comme données de test.',
    short_description_es: null,
    short_description_ru: null,
    short_description_ar: null,
    short_description_zh: null,
    justification_en: 'Criterion (iv): a synthetic ensemble.',
    category: 'Cultural',
    criteria_txt: '(iv)',
    states_names: ['France'],
    iso_codes: ['FR'],
    region: 'Europe and North America',
    transboundary: 'False',
    date_inscribed: '1990',
    secondary_dates: '1990',
    danger: 'False',
    danger_list: null,
    area_hectares: 10,
    coordinates: multiPoint([2, 48]),
    components_count: 1,
    components_list: componentsList([
      { name: 'Main Part', ref: '900-001', latitude: 48, longitude: 2 },
    ]),
    main_image_url: 'https://whc.unesco.org/document/900',
    main_image_caption_en: null,
    main_image_copyright: 'Synthetic Photo Agency',
    main_image_author: 'A. Tester',
    ...overrides,
  };
}

/** A complete `ich001` export row. */
export function ichRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ich_public_ref: '9000',
    inscription_year: '2012',
    title_en: 'Placeholder Element',
    title_fr: 'Element Fictif',
    description_en: 'A synthetic practice used as test data.',
    description_fr: 'Une pratique synthétique utilisée comme données de test.',
    type_of_element_en: 'Representative List',
    countries: ['FR'],
    http_url_en: 'https://ich.unesco.org/en/RL/09000',
    concepts_primary_names: ['Craft'],
    concepts_secondary_names: ['Community'],
    whc_sites: null,
    main_image_url: 'https://ich.unesco.org/img/photo/thumb/9000.jpg',
    main_image_caption_en: 'A synthetic caption.',
    main_image_copyright: 'Synthetic Photo Agency',
    main_image_author: 'A. Tester',
    ...overrides,
  };
}

/** A complete `mab001` export row. */
export function mabRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    mab_id: 'FRTest1990',
    title_en: 'Placeholder Reserve',
    iso2: 'FR',
    country_title_en: 'France',
    date: '1990-01-01',
    introduction_en: 'A synthetic reserve used as test data.',
    ecological_characteristics_en: 'Synthetic wetlands.',
    socio_economic_characteristics_en: 'Synthetic villages.',
    population_total: 1000,
    population_core: 0,
    population_buffer: 400,
    population_transition: 600,
    area_total: 5000,
    area_total_terrestrial: 5000,
    area_core_terrestrial: 1000,
    area_buffer_terrestrial: 2000,
    area_transition_terrestrial: 2000,
    area_total_marine: 0,
    area_core_marine: 0,
    area_buffer_marine: 0,
    area_transition_marine: 0,
    extension: null,
    renaming: null,
    periodic_review: null,
    regional_network: 'Europe and North America Biosphere Reserve Network (EuroMAB)',
    coordinates: { lon: 2.5, lat: 48.5 },
    tbr: 'False',
    website: null,
    url: 'https://www.unesco.org/en/mab/placeholder',
    regional_group: 'Europe and North America',
    sids: 'False',
    ...overrides,
  };
}

/** A complete `eg0001` export row. */
export function egRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ugg_id: 'EUFR99',
    title_en: 'Placeholder UNESCO Global Geopark',
    countries: ['FR'],
    transnational: 'False',
    date: '2019-01-01',
    introduction_en: 'A synthetic geopark used as test data.',
    description: 'Synthetic limestone and fossil beds.',
    sustaining_local_communities_description: 'Synthetic villages run guided geotourism.',
    area_unit: 'ha',
    area_total: 50_000,
    population: 20_000,
    website: 'https://geopark.example.test/placeholder',
    coordinates: { lon: 3, lat: 45 },
    url: 'https://www.unesco.org/en/iggp/placeholder-unesco-global-geopark',
    ...overrides,
  };
}

const MANY_PARTS = Array.from({ length: 25 }, (_, i) => ({
  name: `Part ${String(i + 1).padStart(2, '0')}`,
  ref: `109-${String(i + 1).padStart(3, '0')}`,
  latitude: 40 + i * 0.01,
  longitude: 10,
}));

/** Filler sites 201–230: Cultural, Europe, France, staggered years and positions. */
const FILLER_SITES = Array.from({ length: 30 }, (_, i) => {
  const n = 201 + i;
  return whcRow({
    id_no: String(n),
    name_en: `Gridwick Ward ${n}`,
    name_fr: `Quartier Gridwick ${n}`,
    short_description_en: `Synthetic ward ${n}.`,
    justification_en: null,
    date_inscribed: String(1980 + (i % 20)),
    secondary_dates: String(1980 + (i % 20)),
    area_hectares: 100 - i,
    coordinates: multiPoint([2, 48 + (i + 1) * 0.01]),
    components_count: 0,
    components_list: null,
    main_image_url: null,
    main_image_copyright: null,
    main_image_author: null,
  });
});

/** The default `whc001` fixture rows. */
export const WHC_ROWS: Record<string, unknown>[] = [
  whcRow({
    id_no: '101',
    name_en: 'Alderfen Old Town',
    name_fr: "Vieille Ville d'Alderfen",
    name_es: 'Casco Antiguo de Alderfen',
    name_zh: '奥德芬古城',
    short_description_en: 'A synthetic walled town used as test data.',
    short_description_fr: 'Une ville fortifiée synthétique utilisée comme données de test.',
    short_description_es: 'Una ciudad amurallada sintética usada como datos de prueba.',
    short_description_ru: 'Синтетический город-крепость для тестовых данных.',
    short_description_ar: 'مدينة مسورة اصطناعية تستخدم كبيانات اختبار.',
    short_description_zh: '用作测试数据的合成城墙小镇。',
    justification_en:
      'Criterion (ii): synthetic exchange of ideas.\n\nCriterion (iv): synthetic ensemble.',
    criteria_txt: '(ii)(iv)',
    date_inscribed: '1988',
    secondary_dates: '1988, 2005,2012',
    area_hectares: 120.5,
    coordinates: multiPoint([2, 48]),
    components_count: 3,
    components_list: componentsList([
      { name: 'North Gate, Upper Ward', ref: '101-001', latitude: 48.01, longitude: 2.01 },
      { name: 'Market Hall', ref: '101-002', latitude: 48.02, longitude: 2.02 },
      { name: 'Old Mill', ref: '101-003', latitude: 48.03, longitude: 2.03 },
    ]),
    main_image_url: 'https://whc.unesco.org/document/101',
  }),
  whcRow({
    id_no: '102',
    name_en: 'Brindle Frontier Forest',
    name_fr: 'Forêt Frontalière de Brindle',
    short_description_en: 'A synthetic forest shared by two states.',
    short_description_fr: 'Une forêt synthétique partagée par deux États.',
    justification_en: 'Criterion (ix): synthetic ecological processes.',
    category: 'Natural',
    criteria_txt: '(ix)(x)',
    states_names: ['Germany', 'Poland'],
    iso_codes: ['DE', 'PL'],
    transboundary: 'True',
    date_inscribed: '1992',
    secondary_dates: '1992, 2007',
    danger: 'True',
    danger_list: 'Y 2015',
    area_hectares: 5000,
    coordinates: multiPoint([14.5, 52.5]),
    components_count: 2,
    components_list: componentsList([
      { name: 'West Tract', ref: '102-001', latitude: 52.5, longitude: 14.4 },
      { name: 'East Tract', ref: '102-002', latitude: 52.5, longitude: 14.6 },
    ]),
  }),
  whcRow({
    id_no: '103',
    name_en: 'Tarnwick Memorial Grounds',
    name_fr: 'Terrains Commémoratifs de Tarnwick',
    short_description_en: 'Synthetic grounds tied to a synthetic event.',
    justification_en: 'Criterion (vi): synthetic association with events.',
    criteria_txt: null,
    states_names: ['Ethiopia'],
    iso_codes: ['ET'],
    region: 'Africa',
    date_inscribed: '2004',
    secondary_dates: '2004',
    area_hectares: null,
    coordinates: null,
    components_count: 1,
    components_list: componentsList([
      { name: 'Central Field', ref: '103-001', latitude: 9, longitude: 38 },
    ]),
  }),
  whcRow({
    id_no: '104',
    name_en: 'Vessel Harbour Precinct',
    name_fr: 'Quartier du Port de Vessel',
    short_description_en: 'A synthetic harbour precinct.',
    justification_en:
      'Criterion (i): synthetic masterpiece.\n\nCriterion (iii): synthetic testimony.\n\nCriterion (vi): synthetic association.',
    criteria_txt: '(i)(iii)',
    states_names: ['Japan'],
    iso_codes: ['JP'],
    region: 'Asia and the Pacific',
    date_inscribed: '2001',
    secondary_dates: '2001',
    area_hectares: 40,
    coordinates: multiPoint([139.7, 35.7]),
    components_count: 0,
    components_list: null,
  }),
  whcRow({
    id_no: '105',
    name_en: 'Hollowmere Sparse Site',
    name_fr: 'Site Épars de Hollowmere',
    short_description_en: null,
    short_description_fr: null,
    justification_en: null,
    criteria_txt: '(iii)',
    states_names: ['Peru'],
    iso_codes: ['PE'],
    region: 'Latin America and the Caribbean',
    date_inscribed: '1995',
    secondary_dates: '1995',
    area_hectares: null,
    coordinates: null,
    components_count: 0,
    components_list: '[]',
    main_image_url: null,
    main_image_copyright: null,
    main_image_author: null,
  }),
  whcRow({
    id_no: '106',
    name_en: 'Orchard Commons',
    name_fr: 'Communaux du Verger',
    short_description_en: 'A synthetic mixed site of a code-less party.',
    justification_en: 'Criterion (iii): synthetic testimony.',
    category: 'Mixed',
    criteria_txt: '(iii)(vii)',
    states_names: ['Synthetic Party Name'],
    iso_codes: null,
    region: 'Arab States',
    date_inscribed: '2010',
    secondary_dates: '2010',
    area_hectares: 900,
    coordinates: multiPoint([10, 30]),
    components_count: 0,
    components_list: null,
  }),
  whcRow({
    id_no: '107',
    name_en: 'Lantern <em>Bridge</em><br />Quarter',
    name_fr: 'Quartier du <I>Pont</I> Lanterne',
    short_description_en: 'Text with a &#39;quoted&#39; word &amp; more.\nSecond line here.',
    short_description_fr:
      'Texte avec un mot &#39;cité&#39; &amp; <em>plus</em>.<br />Seconde ligne.',
    justification_en: null,
    criteria_txt: '(iv)',
    states_names: ['Germany'],
    iso_codes: ['DE'],
    date_inscribed: '1999',
    secondary_dates: '1999',
    area_hectares: 3,
    coordinates: multiPoint([8.7, 50.1]),
    components_count: 1,
    components_list: componentsList([
      { name: 'Span <em>One</em>', ref: '107-001', latitude: 50.1, longitude: 8.7 },
    ]),
    main_image_copyright: 'Synthetic\nAgency',
  }),
  whcRow({
    id_no: '108',
    name_en: 'Reedhaven Components Test',
    name_fr: 'Test de Composants de Reedhaven',
    short_description_en: 'A synthetic site with awkward component entries.',
    justification_en: null,
    states_names: ['Germany'],
    iso_codes: ['DE'],
    date_inscribed: '2003',
    secondary_dates: '2003',
    coordinates: multiPoint([9, 51]),
    components_count: 5,
    components_list: componentsList([
      { name: 'Stone Gate, North', ref: '108-001', latitude: 10.5, longitude: 20.5 },
      {
        name: 'Odd, ref: name, latitude: 1, longitude: 2 gate',
        ref: '108-002',
        latitude: 11.25,
        longitude: 21.5,
      },
      { name: '', ref: '108-003', latitude: 12, longitude: 22 },
      { name: 'Spaced Ref', ref: '108-004 ', latitude: 13, longitude: 23 },
      { name: 'Bad Lat', ref: '108-005', latitude: 95, longitude: 24 },
    ]),
  }),
  whcRow({
    id_no: '109',
    name_en: 'Manyparts Estate',
    name_fr: 'Domaine Multiparties',
    short_description_en: 'A synthetic estate with many parts.',
    justification_en: null,
    date_inscribed: '2006',
    secondary_dates: '2006',
    coordinates: multiPoint([10, 40]),
    components_count: 25,
    components_list: componentsList(MANY_PARTS),
  }),
  ...FILLER_SITES,
];

/** The point the {@link NEAR_SITE_ROWS} geometry is laid out around. */
export const NEAR_POINT = { latitude: 60, longitude: 5 } as const;

const nearSite = (id: string, name: string, overrides: Record<string, unknown>) =>
  whcRow({
    id_no: id,
    name_en: name,
    name_fr: `${name} (fr)`,
    short_description_en: `Synthetic site ${id}.`,
    justification_en: null,
    date_inscribed: '2000',
    secondary_dates: '2000',
    ...overrides,
  });

/**
 * Sites laid out due north of {@link NEAR_POINT} (60, 5), for distance search
 * over representative points and components. Distances from the point, rounded
 * to 0.1 km: 501 via its second component 5.6 (representative point 5,575.3
 * away); 502 via its nameless second component 3.3 (no representative point);
 * 503 has neither point (and no description, area, or image); 504 at 33.4, its
 * one component on its representative point; 505 at 2.2 by its representative
 * point (2.224 unrounded), its component at 111.2; 506 at 11.1 by both points,
 * the component nearer only before rounding (11.086 against the point's
 * 11.119); 507 via its component 4.4 (representative point 27.8).
 */
export const NEAR_SITE_ROWS: Record<string, unknown>[] = [
  nearSite('501', 'Farspan Serial Ensemble', {
    coordinates: multiPoint([10, 10]),
    components_count: 3,
    components_list: componentsList([
      { name: 'Far Annex', ref: '501-001', latitude: 10, longitude: 10.1 },
      { name: 'Quayside Lodge', ref: '501-002', latitude: 60.05, longitude: 5 },
      { name: 'Upper Lodge', ref: '501-003', latitude: 60.2, longitude: 5 },
    ]),
  }),
  nearSite('502', 'Hillcrest Serial Site', {
    coordinates: null,
    components_count: 2,
    components_list: componentsList([
      { name: 'Hill Fort', ref: '502-001', latitude: 60.1, longitude: 5 },
      { name: '', ref: '502-002', latitude: 59.97, longitude: 5 },
    ]),
  }),
  nearSite('503', 'Unplotted Record', {
    short_description_en: null,
    short_description_fr: null,
    area_hectares: null,
    coordinates: null,
    components_count: 0,
    components_list: null,
    main_image_url: null,
    main_image_copyright: null,
    main_image_author: null,
  }),
  nearSite('504', 'Mirrorpoint Site', {
    coordinates: multiPoint([5, 60.3]),
    components_count: 1,
    components_list: componentsList([
      { name: 'Mirror Part', ref: '504-001', latitude: 60.3, longitude: 5 },
    ]),
  }),
  nearSite('505', 'Keystone Site', {
    coordinates: multiPoint([5, 60.02]),
    components_count: 1,
    components_list: componentsList([
      { name: 'Outlier', ref: '505-001', latitude: 61, longitude: 5 },
    ]),
  }),
  nearSite('506', 'Roundtie Site', {
    coordinates: multiPoint([5, 60.1]),
    components_count: 1,
    components_list: componentsList([
      { name: 'Close Second', ref: '506-001', latitude: 60.0997, longitude: 5 },
    ]),
  }),
  nearSite('507', 'Drawbridge Site', {
    coordinates: multiPoint([5, 60.25]),
    components_count: 1,
    components_list: componentsList([
      { name: 'Gatehouse', ref: '507-001', latitude: 60.04, longitude: 5 },
    ]),
  }),
];

/** Fifteen `components_list` entries of 805 Frontier Wall: twelve name `fort`, three `gate`. */
const FRONTIER_PARTS: ComponentSpec[] = [
  { name: 'North Fort', ref: '805-001', latitude: 50.01, longitude: 7 },
  { name: 'Gate House', ref: '805-002', latitude: 50.02, longitude: 7 },
  { name: 'Fort Gate East', ref: '805-003', latitude: 50.03, longitude: 7 },
  { name: 'Mill Farm', ref: '805-004', latitude: 50.04, longitude: 7 },
  { name: 'Fortlet Five', ref: '805-005', latitude: 50.05, longitude: 7 },
  { name: 'Fort Six', ref: '805-006', latitude: 50.06, longitude: 7 },
  { name: '', ref: '805-007', latitude: 50.07, longitude: 7 },
  { name: 'Fort Eight', ref: '805-008', latitude: 50.08, longitude: 7 },
  { name: 'Fort Nine', ref: '805-009', latitude: 50.09, longitude: 7 },
  { name: 'West Fort Gate', ref: '805-010', latitude: 50.1, longitude: 7 },
  { name: 'Fort Eleven', ref: '805-011', latitude: 50.11, longitude: 7 },
  { name: 'Fort Twelve', ref: '805-012', latitude: 50.12, longitude: 7 },
  { name: 'Fort Thirteen', ref: '805-013', latitude: 50.13, longitude: 7 },
  { name: 'Fort Fourteen', ref: '805-014', latitude: 50.14, longitude: 7 },
  // Unreadable (latitude out of range), so the parser skips it and it never matches.
  { name: 'Fort Hidden', ref: '805-015', latitude: 95, longitude: 7 },
  { name: 'Fort Sixteen', ref: '805-016', latitude: 50.16, longitude: 7 },
];

/**
 * Sites whose component names exercise the component keyword tier. 801 names
 * `velkaro` and `hall` only in a component, `aldenmoor` in its own names and a
 * component, and `architect` in its description; 802 names `tarvel` only in a
 * component; 803's component carries `unity chapel`, which 804's statement of
 * Outstanding Universal Value also holds; 805 has twelve readable components
 * named `fort` (three also `gate`), one unreadable, and nameless ones; 806 has
 * exactly ten named `ward`; 807–811 carry `tower` in a name (807), a component
 * (808–810), or a description (811); 812 carries `hall` in its name.
 */
export const COMPONENT_TIER_ROWS: Record<string, unknown>[] = [
  whcRow({
    id_no: '801',
    name_en: 'Aldenmoor Works',
    name_fr: "Œuvres d'Aldenmoor",
    short_description_en: 'Buildings by the synthetic architect Aldenmoor.',
    justification_en: 'Criterion (ii): synthetic modernism.',
    coordinates: multiPoint([24.9, 60.1], [25, 60.2], [25.1, 60.3]),
    components_count: 3,
    components_list: componentsList([
      { name: 'Aldenmoor Studio, Brask', ref: '801-001', latitude: 60.1, longitude: 24.9 },
      { name: 'Velkaro Hall, Brask', ref: '801-002', latitude: 60.2, longitude: 25 },
      { name: 'Summer House', ref: '801-003', latitude: 60.3, longitude: 25.1 },
    ]),
  }),
  whcRow({
    id_no: '802',
    name_en: 'Meridian Survey Arc',
    name_fr: 'Arc Géodésique Méridien',
    short_description_en: 'A synthetic chain of survey points.',
    justification_en: null,
    coordinates: multiPoint([26, 58.5], [27, 59]),
    components_count: 2,
    components_list: componentsList([
      { name: 'Station Orsk', ref: '802-017', latitude: 58.5, longitude: 26 },
      { name: 'KATKO Tarvel', ref: '802-018', latitude: 59, longitude: 27 },
    ]),
  }),
  whcRow({
    id_no: '803',
    name_en: 'Prairie Architecture of Hollin Vane',
    name_fr: 'Architecture des Prairies de Hollin Vane',
    short_description_en: 'A synthetic group of prairie buildings.',
    justification_en: null,
    coordinates: multiPoint([-87.8, 41.9], [-87.6, 41.8]),
    components_count: 2,
    components_list: componentsList([
      { name: 'Unity Chapel', ref: '803rev-001', latitude: 41.9, longitude: -87.8 },
      { name: 'Robin House', ref: '803rev-002', latitude: 41.8, longitude: -87.6 },
    ]),
  }),
  whcRow({
    id_no: '804',
    name_en: 'Lakeside Pavilion',
    name_fr: 'Pavillon du Lac',
    short_description_en: 'A synthetic pavilion.',
    justification_en: 'Criterion (iv): a synthetic unity of chapel forms.',
  }),
  whcRow({
    id_no: '805',
    name_en: 'Frontier Wall',
    name_fr: 'Mur Frontalier',
    short_description_en: 'A synthetic frontier wall.',
    justification_en: null,
    coordinates: multiPoint([7, 50.01], [7, 50.16]),
    components_count: 17,
    components_list: componentsList([
      ...FRONTIER_PARTS,
      { name: '&nbsp;', ref: '805-017', latitude: 50.17, longitude: 7 },
    ]),
  }),
  whcRow({
    id_no: '806',
    name_en: 'Tenfold Terraces',
    name_fr: 'Terrasses Décuples',
    short_description_en: 'A synthetic terraced town.',
    justification_en: null,
    coordinates: multiPoint([13, 43], [13.1, 43]),
    components_count: 11,
    components_list: componentsList([
      ...Array.from({ length: 10 }, (_, i) => ({
        name: `Terrace Ward ${i + 1}`,
        ref: `806-${String(i + 1).padStart(3, '0')}`,
        latitude: 43,
        longitude: 13 + i * 0.01,
      })),
      { name: 'Lookout', ref: '806-011', latitude: 43.1, longitude: 13 },
    ]),
  }),
  whcRow({ id_no: '807', name_en: 'Tower Hill', name_fr: 'Colline de la Tour' }),
  whcRow({
    id_no: '808',
    name_en: 'Coastal Lights',
    name_fr: 'Feux Côtiers',
    components_list: componentsList([
      { name: 'Tower One', ref: '808-001', latitude: 48, longitude: 2 },
    ]),
  }),
  whcRow({
    id_no: '809',
    name_en: 'Harbour Lights',
    name_fr: 'Feux du Port',
    components_list: componentsList([
      { name: 'Old Tower', ref: '809-001', latitude: 48, longitude: 2 },
    ]),
  }),
  whcRow({
    id_no: '810',
    name_en: 'River Lights',
    name_fr: 'Feux du Fleuve',
    components_list: componentsList([
      { name: 'Tower Bridge', ref: '810-001', latitude: 48, longitude: 2 },
    ]),
  }),
  whcRow({
    id_no: '811',
    name_en: 'Inland Works',
    name_fr: "Ouvrages de l'Intérieur",
    short_description_en: 'A synthetic tower ensemble.',
  }),
  whcRow({
    id_no: '812',
    name_en: 'Hall of Records',
    name_fr: 'Salle des Archives',
    coordinates: multiPoint([25, 61]),
    components_list: componentsList([
      { name: 'Hall of Records', ref: '812-001', latitude: 61, longitude: 25 },
    ]),
  }),
];

/** The default `ich001` fixture rows. */
export const ICH_ROWS: Record<string, unknown>[] = [
  ichRow({
    ich_public_ref: '1001',
    title_en: 'Synthetic Weaving Rite',
    title_fr: 'Rite de Tissage Synthétique',
    description_en: 'First paragraph.\n\nSecond paragraph.',
    description_fr: 'Premier paragraphe.\n\nDeuxième <b>paragraphe</b> &amp; fin.',
    countries: ['FR', 'BE'],
    concepts_primary_names: ['Textile craft'],
    concepts_secondary_names: ['Community', 'Ritual'],
    whc_sites: JSON.stringify([
      {
        ref: '',
        name_en: 'Alderfen <em>Old</em> Town',
        name_fr: 'Vieille Ville',
        url: 'https://whc.unesco.org/en/list/101',
      },
      {
        ref: '',
        name_en: 'Brindle Frontier Forest',
        name_fr: null,
        url: 'https://whc.unesco.org/en/list/102',
      },
    ]),
    inscription_year: '2010',
  }),
  ichRow({
    ich_public_ref: '1002',
    title_en: 'Synthetic Song Cycle',
    title_fr: 'Cycle de Chants Synthétique',
    description_fr: null,
    type_of_element_en: 'Urgent Safeguarding List',
    countries: ['ET'],
    inscription_year: '2008',
    concepts_primary_names: null,
    concepts_secondary_names: null,
    http_url_en: 'https://ich.unesco.org/en/USL/01002',
  }),
  ichRow({
    ich_public_ref: '1003',
    title_en: 'Synthetic Craft Register',
    title_fr: 'Registre Artisanal Synthétique',
    type_of_element_en: 'Register of Good Safeguarding Practices',
    countries: ['JP'],
    inscription_year: '2015',
    main_image_caption_en: null,
    main_image_copyright: null,
    main_image_author: null,
    http_url_en: 'https://ich.unesco.org/en/Art18/01003',
  }),
];

/**
 * `ich001` rows carrying the ICH site's page markup in both description
 * languages, apart from the default rows. 1101 has two media tokens (the first
 * leading the text), `__…__` headings on their own lines, a one-word `''…''`
 * term, and a `[[label|url]]` link inside a `__…__` span; its French text adds
 * `^^e|upper^^` superscripts, an in-word `''…''s` term, and a single `'` and `_`
 * that stay.
 */
export const ICH_MARKUP_ROWS: Record<string, unknown>[] = [
  ichRow({
    ich_public_ref: '1101',
    title_en: 'Synthetic Belt Wrestling',
    title_fr: 'Lutte à la Ceinture Synthétique',
    countries: ['FR', 'BE'],
    description_en:
      "-VIDEO:42131-MED-R-\n__Northern Federation__\nSynthetic wrestling is played with a ''satba'' belt.\nIt is taught at all levels.\n-VIDEO:42132-MED-R-\n__Southern Republic__\nSynthetic wrestling is a popular sport.\n\n__On 1 May 2024, the Committee renamed the element ([[Decision 19.COM 7|https://ich.unesco.org/en/decisions/19.COM/7]]).__",
    description_fr:
      "-VIDEO:42131-MED-R-\n__Fédération du Nord__\nLa lutte se pratique depuis le XVIII^^e|upper^^ siècle avec des ''satba''s.\n-VIDEO:42132-MED-R-\n__République du Sud__\nCas d'extrême urgence, un_tiret, et le XIX^^e|upper^^ siècle.",
  }),
];

/**
 * `mab001` rows whose `periodic_review` carries a follow-up report year (`FU`)
 * or lists its years out of order, apart from the default rows: FRFoll1979
 * reads `[2014]`, IDFoll1981 `[2013]`, and FROrder2002 `[2017, 2016]`.
 */
export const MAB_REVIEW_ROWS: Record<string, unknown>[] = [
  mabRow({
    mab_id: 'FRFoll1979',
    title_en: 'Follow-up Steppe Reserve',
    date: '1979-01-01',
    periodic_review: '2014, FU 2016',
  }),
  mabRow({
    mab_id: 'IDFoll1981',
    title_en: 'Follow-up Island Reserve',
    iso2: 'ID',
    country_title_en: 'Indonesia',
    date: '1981-01-01',
    regional_network: null,
    regional_group: 'Asia and the Pacific',
    coordinates: { lon: 99.2, lat: -1.4 },
    periodic_review: '2013; FU 2015',
  }),
  mabRow({
    mab_id: 'FROrder2002',
    title_en: 'Unordered Review Reserve',
    date: '2002-01-01',
    periodic_review: '2017, 2016',
  }),
];

/** The default `mab001` fixture rows. */
export const MAB_ROWS: Record<string, unknown>[] = [
  mabRow({
    mab_id: 'FRAlder1998',
    title_en: 'Alderfen Marsh Reserve',
    date: '1998-01-01',
    regional_group: 'Europe and North America,Europe and North America',
    ecological_characteristics_en: 'Marsh &#39;core&#39; habitat.',
    extension: 2004.2016,
    renaming: 2010.0,
    periodic_review: '2010; 2020, March 2025',
    website: 'https://reserve.example.test/alderfen',
  }),
  mabRow({
    mab_id: 'DEBrin1993',
    title_en: 'Brindle Cross-border Reserve',
    iso2: 'DE',
    country_title_en: 'Germany',
    date: '1993-01-01',
    tbr: 'True',
    coordinates: { lon: 14.4, lat: 52.5 },
    website: 'ftp://bad.example.test/',
  }),
  mabRow({
    mab_id: 'PLBrin1993',
    title_en: 'Brindle Cross-border Reserve',
    iso2: 'PL',
    country_title_en: 'Poland',
    date: '1993-01-01',
    tbr: 'True',
    coordinates: { lon: 14.6, lat: 52.5 },
    website:
      'http://www.brindle.example.test/index.php?module=roadnews&amp;ClassID=1&amp;act=ReadNews&amp;id=252',
  }),
  mabRow({
    mab_id: 'PEÑandu2001',
    title_en: 'Ñandu Highland Reserve',
    iso2: 'PE',
    country_title_en: 'Peru',
    date: '2001-01-01',
    regional_network: null,
    regional_group: 'Latin America and the Caribbean',
    ecological_characteristics_en: null,
    socio_economic_characteristics_en: null,
    coordinates: { lon: -75, lat: -10 },
  }),
];

/**
 * The default `eg0001` fixture rows: entity-bearing text dated 2015, a
 * transnational geopark whose one `countries` entry joins two codes, a sparse
 * row (null population and website, also dated 2015), an entity-encoded list
 * introduction, and a non-ASCII name.
 */
export const EG_ROWS: Record<string, unknown>[] = [
  egRow({
    ugg_id: 'EUFR90',
    title_en: 'Alderfen Cliffs UNESCO Global Geopark',
    date: '2015-01-01',
    introduction_en:
      'The &quot;Alderfen&quot; cliffs record 300 million years of the coast&#39;s history.',
    description: 'Chalk cliffs and fossil beds.&nbsp;Synthetic sea stacks rise offshore.&nbsp;',
    sustaining_local_communities_description:
      'Fishing &amp; farming villages share the coast.&#160;Synthetic markets sell local stone.',
    area_total: 120_000,
    population: 52_000,
    website: 'https://geopark.example.test/alderfen',
    coordinates: { lon: 1.5, lat: 49.9 },
    url: 'https://www.unesco.org/en/iggp/alderfen-cliffs-unesco-global-geopark',
  }),
  egRow({
    ugg_id: 'EUA190',
    title_en: 'Brindle Karst UNESCO Global Geopark',
    countries: ['DE,PL'],
    transnational: 'True',
    date: '2018-01-01',
    introduction_en: 'A synthetic karst landscape spanning a river border.',
    area_total: 75_000,
    population: 0,
    website: 'http://brindle.example.test/',
    coordinates: { lon: 14.7, lat: 51.5 },
    url: 'https://www.unesco.org/en/iggp/brindle/karst-unesco-global-geopark',
  }),
  egRow({
    ugg_id: 'ASJP91',
    title_en: 'Kestrel Caldera UNESCO Global Geopark',
    countries: ['JP'],
    date: '2015-01-01',
    introduction_en: 'A synthetic caldera lake ringed by hot springs.',
    area_total: 30_000,
    population: null,
    website: null,
    coordinates: { lon: 140.1, lat: 38.2 },
    url: 'https://www.unesco.org/en/iggp/kestrel-caldera-unesco-global-geopark',
  }),
  egRow({
    ugg_id: 'EUIT92',
    title_en: 'Murrow Plateau UNESCO Global Geopark',
    countries: ['IT'],
    date: '2023-01-01',
    introduction_en:
      '&lt;ul&gt; &lt;li&gt;Explore the red earth mines.&lt;/li&gt; &lt;li&gt;Follow the plateau trail.&lt;/li&gt; &lt;/ul&gt;',
    area_total: 250_000,
    population: 410_000,
    coordinates: { lon: 16.3, lat: 41 },
    url: 'https://www.unesco.org/en/iggp/murrow-plateau-unesco-global-geopark',
  }),
  egRow({
    ugg_id: 'LAPE93',
    title_en: 'Ñandu Canyon UNESCO Global Geopark',
    countries: ['PE'],
    date: '2024-01-01',
    introduction_en: 'A synthetic canyon cut through volcanic tuff.',
    area_total: 2_500_000,
    population: 8_000,
    coordinates: { lon: -73.9, lat: -15.3 },
    url: 'https://www.unesco.org/en/iggp/nandu-canyon-unesco-global-geopark',
  }),
];
