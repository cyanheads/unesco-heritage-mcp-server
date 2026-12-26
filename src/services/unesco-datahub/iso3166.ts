/**
 * @fileoverview ISO 3166-1 codes and exact English country-name lookup.
 * Keep runtime-specific display labels out of input validation. They also
 * appear in search cursors, so changing them can invalidate a continuation.
 * @module services/unesco-datahub/iso3166
 */

import { foldText } from './search.js';

/**
 * ISO 3166-1 code pairs with English spellings from CLDR (including the
 * variants used by Bun and Node) and UNESCO's World Heritage and MAB exports.
 * Bare Congo and Korea are ambiguous even when a dataset uses one of them.
 */
export const ISO_3166_PAIRS: readonly (readonly [
  alpha2: string,
  alpha3: string,
  name: string,
  ...variants: string[],
])[] = [
  ['AD', 'AND', 'Andorra'],
  ['AE', 'ARE', 'United Arab Emirates'],
  ['AF', 'AFG', 'Afghanistan'],
  ['AG', 'ATG', 'Antigua & Barbuda'],
  ['AI', 'AIA', 'Anguilla'],
  ['AL', 'ALB', 'Albania'],
  ['AM', 'ARM', 'Armenia'],
  ['AO', 'AGO', 'Angola'],
  ['AQ', 'ATA', 'Antarctica'],
  ['AR', 'ARG', 'Argentina'],
  ['AS', 'ASM', 'American Samoa'],
  ['AT', 'AUT', 'Austria'],
  ['AU', 'AUS', 'Australia'],
  ['AW', 'ABW', 'Aruba'],
  ['AX', 'ALA', 'Åland Islands'],
  ['AZ', 'AZE', 'Azerbaijan'],
  ['BA', 'BIH', 'Bosnia & Herzegovina'],
  ['BB', 'BRB', 'Barbados'],
  ['BD', 'BGD', 'Bangladesh'],
  ['BE', 'BEL', 'Belgium'],
  ['BF', 'BFA', 'Burkina Faso'],
  ['BG', 'BGR', 'Bulgaria'],
  ['BH', 'BHR', 'Bahrain'],
  ['BI', 'BDI', 'Burundi'],
  ['BJ', 'BEN', 'Benin'],
  ['BL', 'BLM', 'St. Barthélemy'],
  ['BM', 'BMU', 'Bermuda'],
  ['BN', 'BRN', 'Brunei'],
  ['BO', 'BOL', 'Bolivia', 'Bolivia (Plurinational State of)'],
  ['BQ', 'BES', 'Caribbean Netherlands'],
  ['BR', 'BRA', 'Brazil'],
  ['BS', 'BHS', 'Bahamas'],
  ['BT', 'BTN', 'Bhutan'],
  ['BV', 'BVT', 'Bouvet Island'],
  ['BW', 'BWA', 'Botswana'],
  ['BY', 'BLR', 'Belarus'],
  ['BZ', 'BLZ', 'Belize'],
  ['CA', 'CAN', 'Canada'],
  ['CC', 'CCK', 'Cocos (Keeling) Islands'],
  [
    'CD',
    'COD',
    'Congo - Kinshasa',
    'Democratic Republic of the Congo',
    'Democratic Republic of Congo',
  ],
  ['CF', 'CAF', 'Central African Republic'],
  ['CG', 'COG', 'Congo - Brazzaville', 'Republic of Congo'],
  ['CH', 'CHE', 'Switzerland'],
  ['CI', 'CIV', 'Côte d’Ivoire', 'Côte dIvoire'],
  ['CK', 'COK', 'Cook Islands'],
  ['CL', 'CHL', 'Chile'],
  ['CM', 'CMR', 'Cameroon'],
  ['CN', 'CHN', 'China', 'China mainland'],
  ['CO', 'COL', 'Colombia'],
  ['CR', 'CRI', 'Costa Rica'],
  ['CU', 'CUB', 'Cuba'],
  ['CV', 'CPV', 'Cape Verde', 'Cabo Verde'],
  ['CW', 'CUW', 'Curaçao'],
  ['CX', 'CXR', 'Christmas Island'],
  ['CY', 'CYP', 'Cyprus'],
  ['CZ', 'CZE', 'Czechia'],
  ['DE', 'DEU', 'Germany'],
  ['DJ', 'DJI', 'Djibouti'],
  ['DK', 'DNK', 'Denmark'],
  ['DM', 'DMA', 'Dominica'],
  ['DO', 'DOM', 'Dominican Republic'],
  ['DZ', 'DZA', 'Algeria'],
  ['EC', 'ECU', 'Ecuador'],
  ['EE', 'EST', 'Estonia'],
  ['EG', 'EGY', 'Egypt'],
  ['EH', 'ESH', 'Western Sahara'],
  ['ER', 'ERI', 'Eritrea'],
  ['ES', 'ESP', 'Spain'],
  ['ET', 'ETH', 'Ethiopia'],
  ['FI', 'FIN', 'Finland'],
  ['FJ', 'FJI', 'Fiji'],
  ['FK', 'FLK', 'Falkland Islands'],
  ['FM', 'FSM', 'Micronesia', 'Micronesia (Federated States of)'],
  ['FO', 'FRO', 'Faroe Islands'],
  ['FR', 'FRA', 'France'],
  ['GA', 'GAB', 'Gabon'],
  ['GB', 'GBR', 'United Kingdom', 'United Kingdom of Great Britain and Northern Ireland'],
  ['GD', 'GRD', 'Grenada'],
  ['GE', 'GEO', 'Georgia'],
  ['GF', 'GUF', 'French Guiana'],
  ['GG', 'GGY', 'Guernsey'],
  ['GH', 'GHA', 'Ghana'],
  ['GI', 'GIB', 'Gibraltar'],
  ['GL', 'GRL', 'Greenland'],
  ['GM', 'GMB', 'Gambia'],
  ['GN', 'GIN', 'Guinea'],
  ['GP', 'GLP', 'Guadeloupe'],
  ['GQ', 'GNQ', 'Equatorial Guinea'],
  ['GR', 'GRC', 'Greece'],
  ['GS', 'SGS', 'South Georgia & South Sandwich Islands', 'So. Georgia & So. Sandwich Isl.'],
  ['GT', 'GTM', 'Guatemala'],
  ['GU', 'GUM', 'Guam'],
  ['GW', 'GNB', 'Guinea-Bissau'],
  ['GY', 'GUY', 'Guyana'],
  ['HK', 'HKG', 'Hong Kong SAR China', 'Hong Kong'],
  ['HM', 'HMD', 'Heard Island & McDonald Islands', 'Heard & McDonald Islands'],
  ['HN', 'HND', 'Honduras'],
  ['HR', 'HRV', 'Croatia'],
  ['HT', 'HTI', 'Haiti'],
  ['HU', 'HUN', 'Hungary'],
  ['ID', 'IDN', 'Indonesia'],
  ['IE', 'IRL', 'Ireland'],
  ['IL', 'ISR', 'Israel'],
  ['IM', 'IMN', 'Isle of Man'],
  ['IN', 'IND', 'India'],
  ['IO', 'IOT', 'British Indian Ocean Territory', 'Chagos Archipelago'],
  ['IQ', 'IRQ', 'Iraq'],
  ['IR', 'IRN', 'Iran', 'Iran (Islamic Republic of)'],
  ['IS', 'ISL', 'Iceland'],
  ['IT', 'ITA', 'Italy'],
  ['JE', 'JEY', 'Jersey'],
  ['JM', 'JAM', 'Jamaica'],
  ['JO', 'JOR', 'Jordan'],
  ['JP', 'JPN', 'Japan'],
  ['KE', 'KEN', 'Kenya'],
  ['KG', 'KGZ', 'Kyrgyzstan'],
  ['KH', 'KHM', 'Cambodia'],
  ['KI', 'KIR', 'Kiribati'],
  ['KM', 'COM', 'Comoros'],
  ['KN', 'KNA', 'St. Kitts & Nevis'],
  [
    'KP',
    'PRK',
    'North Korea',
    "Democratic People's Republic of Korea",
    'Democratic Peoples Republic of Korea',
  ],
  ['KR', 'KOR', 'South Korea', 'Republic of Korea'],
  ['KW', 'KWT', 'Kuwait'],
  ['KY', 'CYM', 'Cayman Islands'],
  ['KZ', 'KAZ', 'Kazakhstan'],
  ['LA', 'LAO', 'Laos', "Lao People's Democratic Republic", 'Lao Peoples Democratic Republic'],
  ['LB', 'LBN', 'Lebanon'],
  ['LC', 'LCA', 'St. Lucia'],
  ['LI', 'LIE', 'Liechtenstein'],
  ['LK', 'LKA', 'Sri Lanka'],
  ['LR', 'LBR', 'Liberia'],
  ['LS', 'LSO', 'Lesotho'],
  ['LT', 'LTU', 'Lithuania'],
  ['LU', 'LUX', 'Luxembourg'],
  ['LV', 'LVA', 'Latvia'],
  ['LY', 'LBY', 'Libya'],
  ['MA', 'MAR', 'Morocco'],
  ['MC', 'MCO', 'Monaco'],
  ['MD', 'MDA', 'Moldova', 'Republic of Moldova'],
  ['ME', 'MNE', 'Montenegro'],
  ['MF', 'MAF', 'St. Martin'],
  ['MG', 'MDG', 'Madagascar'],
  ['MH', 'MHL', 'Marshall Islands'],
  ['MK', 'MKD', 'North Macedonia'],
  ['ML', 'MLI', 'Mali'],
  ['MM', 'MMR', 'Myanmar (Burma)', 'Myanmar', 'Burma'],
  ['MN', 'MNG', 'Mongolia'],
  ['MO', 'MAC', 'Macao SAR China', 'Macao'],
  ['MP', 'MNP', 'Northern Mariana Islands'],
  ['MQ', 'MTQ', 'Martinique'],
  ['MR', 'MRT', 'Mauritania'],
  ['MS', 'MSR', 'Montserrat'],
  ['MT', 'MLT', 'Malta'],
  ['MU', 'MUS', 'Mauritius'],
  ['MV', 'MDV', 'Maldives'],
  ['MW', 'MWI', 'Malawi'],
  ['MX', 'MEX', 'Mexico'],
  ['MY', 'MYS', 'Malaysia'],
  ['MZ', 'MOZ', 'Mozambique'],
  ['NA', 'NAM', 'Namibia'],
  ['NC', 'NCL', 'New Caledonia'],
  ['NE', 'NER', 'Niger'],
  ['NF', 'NFK', 'Norfolk Island'],
  ['NG', 'NGA', 'Nigeria'],
  ['NI', 'NIC', 'Nicaragua'],
  ['NL', 'NLD', 'Netherlands', 'Netherlands (Kingdom of the)'],
  ['NO', 'NOR', 'Norway'],
  ['NP', 'NPL', 'Nepal'],
  ['NR', 'NRU', 'Nauru'],
  ['NU', 'NIU', 'Niue'],
  ['NZ', 'NZL', 'New Zealand'],
  ['OM', 'OMN', 'Oman'],
  ['PA', 'PAN', 'Panama'],
  ['PE', 'PER', 'Peru'],
  ['PF', 'PYF', 'French Polynesia'],
  ['PG', 'PNG', 'Papua New Guinea'],
  ['PH', 'PHL', 'Philippines'],
  ['PK', 'PAK', 'Pakistan'],
  ['PL', 'POL', 'Poland'],
  ['PM', 'SPM', 'St. Pierre & Miquelon'],
  ['PN', 'PCN', 'Pitcairn Islands'],
  ['PR', 'PRI', 'Puerto Rico'],
  ['PS', 'PSE', 'Palestinian Territories', 'State of Palestine', 'Palestine'],
  ['PT', 'PRT', 'Portugal'],
  ['PW', 'PLW', 'Palau'],
  ['PY', 'PRY', 'Paraguay'],
  ['QA', 'QAT', 'Qatar'],
  ['RE', 'REU', 'Réunion'],
  ['RO', 'ROU', 'Romania'],
  ['RS', 'SRB', 'Serbia'],
  ['RU', 'RUS', 'Russia', 'Russian Federation'],
  ['RW', 'RWA', 'Rwanda'],
  ['SA', 'SAU', 'Saudi Arabia'],
  ['SB', 'SLB', 'Solomon Islands'],
  ['SC', 'SYC', 'Seychelles'],
  ['SD', 'SDN', 'Sudan'],
  ['SE', 'SWE', 'Sweden'],
  ['SG', 'SGP', 'Singapore'],
  ['SH', 'SHN', 'St. Helena, Ascension & Tristan da Cunha', 'St. Helena'],
  ['SI', 'SVN', 'Slovenia'],
  ['SJ', 'SJM', 'Svalbard & Jan Mayen'],
  ['SK', 'SVK', 'Slovakia'],
  ['SL', 'SLE', 'Sierra Leone'],
  ['SM', 'SMR', 'San Marino'],
  ['SN', 'SEN', 'Senegal'],
  ['SO', 'SOM', 'Somalia'],
  ['SR', 'SUR', 'Suriname'],
  ['SS', 'SSD', 'South Sudan'],
  ['ST', 'STP', 'São Tomé & Príncipe'],
  ['SV', 'SLV', 'El Salvador'],
  ['SX', 'SXM', 'Sint Maarten'],
  ['SY', 'SYR', 'Syria', 'Syrian Arab Republic'],
  ['SZ', 'SWZ', 'Eswatini'],
  ['TC', 'TCA', 'Turks & Caicos Islands'],
  ['TD', 'TCD', 'Chad'],
  ['TF', 'ATF', 'French Southern and Antarctic Lands', 'French Southern Territories'],
  ['TG', 'TGO', 'Togo'],
  ['TH', 'THA', 'Thailand'],
  ['TJ', 'TJK', 'Tajikistan'],
  ['TK', 'TKL', 'Tokelau'],
  ['TL', 'TLS', 'Timor-Leste'],
  ['TM', 'TKM', 'Turkmenistan'],
  ['TN', 'TUN', 'Tunisia'],
  ['TO', 'TON', 'Tonga'],
  ['TR', 'TUR', 'Türkiye'],
  ['TT', 'TTO', 'Trinidad & Tobago'],
  ['TV', 'TUV', 'Tuvalu'],
  ['TW', 'TWN', 'Taiwan'],
  ['TZ', 'TZA', 'Tanzania', 'United Republic of Tanzania'],
  ['UA', 'UKR', 'Ukraine'],
  ['UG', 'UGA', 'Uganda'],
  ['UM', 'UMI', 'U.S. Outlying Islands'],
  ['US', 'USA', 'United States', 'United States of America'],
  ['UY', 'URY', 'Uruguay'],
  ['UZ', 'UZB', 'Uzbekistan'],
  ['VA', 'VAT', 'Vatican City', 'Holy See'],
  ['VC', 'VCT', 'St. Vincent & Grenadines', 'St. Vincent & the Grenadines'],
  ['VE', 'VEN', 'Venezuela', 'Venezuela (Bolivarian Republic of)'],
  ['VG', 'VGB', 'British Virgin Islands'],
  ['VI', 'VIR', 'U.S. Virgin Islands'],
  ['VN', 'VNM', 'Vietnam', 'Viet Nam'],
  ['VU', 'VUT', 'Vanuatu'],
  ['WF', 'WLF', 'Wallis & Futuna'],
  ['WS', 'WSM', 'Samoa'],
  ['YE', 'YEM', 'Yemen'],
  ['YT', 'MYT', 'Mayotte'],
  ['ZA', 'ZAF', 'South Africa'],
  ['ZM', 'ZMB', 'Zambia'],
  ['ZW', 'ZWE', 'Zimbabwe'],
];

const ALPHA2_TO_ALPHA3 = new Map(ISO_3166_PAIRS.map(([a2, a3]) => [a2, a3]));
const ALPHA3_TO_ALPHA2 = new Map(ISO_3166_PAIRS.map(([a2, a3]) => [a3, a2]));

const displayNames = new Intl.DisplayNames(['en'], { type: 'region' });

/**
 * Schema preprocess for `country` inputs. Trims; uppercases a two- or
 * three-letter ASCII value; maps `UK` to `GB`; maps an assigned alpha-3 code to
 * its alpha-2 code. Anything else passes through (trimmed) for name lookup
 * and the handler's validity check.
 */
export function normalizeCountry(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!/^[A-Za-z]{2,3}$/.test(trimmed)) return trimmed;
  const upper = trimmed.toUpperCase();
  if (upper === 'UK') return 'GB';
  return upper.length === 3 ? (ALPHA3_TO_ALPHA2.get(upper) ?? upper) : upper;
}

/** True when `code` is an officially assigned ISO 3166-1 alpha-2 code. */
export function isAssignedAlpha2(code: string): boolean {
  return ALPHA2_TO_ALPHA3.has(code);
}

/** The alpha-3 code for an assigned alpha-2 code. */
export function alpha3Of(code: string): string | undefined {
  return ALPHA2_TO_ALPHA3.get(code);
}

/** English display name for an alpha-2 code, falling back to the code itself. */
export function countryDisplayName(code: string): string {
  return displayNames.of(code) ?? code;
}

/**
 * Former and everyday English names that neither the display name nor UNESCO's
 * spelling carries, by alpha-2 code.
 */
const COUNTRY_ALIASES: Readonly<Record<string, readonly string[]>> = {
  CD: ['DR Congo', 'DRC'],
  CG: ['Republic of the Congo'],
  CI: ['Ivory Coast'],
  CZ: ['Czech Republic'],
  GB: ['England', 'Scotland', 'Wales'],
  NL: ['Holland'],
  SZ: ['Swaziland'],
  TL: ['East Timor'],
  TR: ['Turkey'],
};

/** Alternate English names for an alpha-2 code; empty when none are bundled. */
export function countryAliases(code: string | undefined): readonly string[] {
  return (code && COUNTRY_ALIASES[code]) || [];
}

/** Expand only known names so partial inputs never become matches. */
function spellings(name: string): string[] {
  const short = name.replaceAll(' and ', ' & ');
  const forms = [short];
  if (short.startsWith('St. ')) forms.push(`Saint ${short.slice(4)}`);
  if (short.includes('&')) forms.push(...forms.map((form) => form.replaceAll('&', 'and')));
  return forms;
}

const countryCodesByName = new Map<string, string | null>();
for (const [code, , ...names] of ISO_3166_PAIRS) {
  for (const name of [...names, ...countryAliases(code)].flatMap(spellings)) {
    const key = foldText(name);
    const previous = countryCodesByName.get(key);
    countryCodesByName.set(key, previous === undefined || previous === code ? code : null);
  }
}

/** Finds an unambiguous, exact folded English name or alias. */
export function resolveCountryName(name: string): string | undefined {
  return countryCodesByName.get(foldText(name)) ?? undefined;
}
