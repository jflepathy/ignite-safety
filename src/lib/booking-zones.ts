/**
 * Servicing booking zones (outreach booking link).
 *
 * Mahé is split into four zones, each with a reserved week of the month for
 * onsite visits. Praslin, La Digue and the other islands share the last
 * week. The reserved week is a recommendation only: a client may still pick
 * another working day ("special date"), which staff confirm.
 *
 * Agreed with the user 2026-12-03.
 */

export type Zone = 'NORTH' | 'EAST' | 'SOUTH' | 'WEST' | 'ISLANDS';

export const ZONE_LABEL: Record<Zone, string> = {
  NORTH: 'North Mahé',
  EAST: 'East Mahé',
  SOUTH: 'South Mahé',
  WEST: 'West Mahé',
  ISLANDS: 'Praslin, La Digue & other islands',
};

export const MAHE_ZONES: Record<Exclude<Zone, 'ISLANDS'>, string[]> = {
  NORTH: ['Anse Etoile', 'Glacis', 'Beau Vallon', 'Bel Ombre', 'Mont Buxton', 'Saint Louis', 'Bel Air', 'English River', 'Victoria'],
  EAST: ['Mont Fleuri', 'Roche Caiman', 'Les Mamelles', 'Plaisance', 'Perseverance', 'Eden Island', 'Providence', 'Cascade', 'Pointe Larue'],
  SOUTH: ['Anse aux Pins', 'Au Cap', 'Anse Royale', 'Takamaka', 'Baie Lazare'],
  WEST: ['Anse Boileau', "Grand'Anse Mahé", 'Port Glaud'],
};

/** Islands offered on the booking form (values match Customer.region). */
export const ISLANDS = [
  { value: 'Mahe', label: 'Mahé' },
  { value: 'Praslin', label: 'Praslin' },
  { value: 'La Digue', label: 'La Digue' },
  { value: 'Outer Islands', label: 'Other island' },
] as const;

/** Mahé districts for the booking form, alphabetical. */
export const MAHE_DISTRICTS = Object.values(MAHE_ZONES)
  .flat()
  .sort((a, b) => a.localeCompare(b));

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');

const DISTRICT_ZONE = new Map<string, Zone>();
for (const [zone, list] of Object.entries(MAHE_ZONES) as [Zone, string[]][]) {
  for (const d of list) DISTRICT_ZONE.set(norm(d), zone);
}
// Spellings used elsewhere in the app.
DISTRICT_ZONE.set(norm('Pointe La Rue'), 'EAST');
DISTRICT_ZONE.set(norm('Grand Anse Mahe'), 'WEST');

/** Zone for an island + district; null when a Mahé district is unknown. */
export function zoneOf(island: string | null | undefined, district: string | null | undefined): Zone | null {
  if (island && norm(island) !== 'mahe') return 'ISLANDS';
  if (!district) return null;
  return DISTRICT_ZONE.get(norm(district)) ?? null;
}

const ZONE_WEEK: Record<Zone, number> = { NORTH: 1, EAST: 2, SOUTH: 3, WEST: 4, ISLANDS: 4 };

/** Reserved days of the month for a zone: week 1 = 1st–7th … week 4 = 22nd–end of month. */
export function zoneDays(zone: Zone, year: number, month0: number): { from: number; to: number } {
  const w = ZONE_WEEK[zone];
  const last = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
  return { from: (w - 1) * 7 + 1, to: w === 4 ? last : w * 7 };
}

/** Working days for bookings: Monday to Saturday. */
export function isWorkingDay(year: number, month0: number, day: number) {
  const dow = new Date(Date.UTC(year, month0, day)).getUTCDay();
  return dow >= 1 && dow <= 6;
}

/**
 * Shop (workshop) or onsite. The client always chooses; the Shop is
 * recommended below 10 extinguishers (and no fixed equipment such as hose
 * reels or detectors). An onsite visit for fewer than 10 items carries a
 * travel charge of Rs 50 to 150 (agreed with the user 2026-12-05); from 10
 * items the visit is free, which is deliberately not said to the client.
 */
export const SHOP_RECOMMENDED_BELOW = 10;
export const ONSITE_CHARGE_BELOW = 10;
export const ONSITE_CHARGE_TEXT = 'A travel charge of Rs 50 to 150 applies for an onsite visit.';
export function serviceTypeFor(counts: { extinguishers: number; hoseReels: number; detectors: number }): 'WORKSHOP' | 'ONSITE' {
  const fixed = counts.hoseReels + counts.detectors;
  return counts.extinguishers < SHOP_RECOMMENDED_BELOW && fixed === 0 ? 'WORKSHOP' : 'ONSITE';
}
export const onsiteChargeApplies = (totalItems: number) => totalItems < ONSITE_CHARGE_BELOW;
