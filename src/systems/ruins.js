// Buildings you knocked down stay knocked down: each planet saves which ones, and they load back in as rubble.
// A building is saved as "cx,cz,index" (its chunk and its spot in that chunk's list). Chunks are seeded, so that's
// always the same building. Only fully knocked-down buildings (isDestroyed) are saved, half-broken ones come back whole.

import { saveState } from '../state.js';

const keyOf = (building) => `${building.cx},${building.cz},${building.index}`;

/**
 * @param {object} state
 * @param {number} planetSeed
 * @param {object} building record (needs .cx, .cz, .index)
 * @returns {boolean} it was knocked down on an earlier visit
 */
export function isRuined(state, planetSeed, building) {
	return state.destroyed[planetSeed]?.includes(keyOf(building)) ?? false;
}

/** Remember a building as knocked down for good. Saves. */
export function addRuin(state, planetSeed, building) {
	const list = (state.destroyed[planetSeed] ??= []);
	if (list.includes(keyOf(building))) return;
	list.push(keyOf(building));
	saveState(state);
}

/** @returns {number} how many buildings on this planet are knocked down */
export const ruinCount = (state, planetSeed) => state.destroyed[planetSeed]?.length ?? 0;

/**
 * @param {object} town from TownMap (needs .chunks, a Set of "cx,cz" keys)
 * @returns {number} how many of the town's buildings are knocked down
 */
export function ruinsIn(state, planetSeed, town) {
	const list = state.destroyed[planetSeed] ?? [];
	return list.filter((key) => town.chunks.has(key.split(',').slice(0, 2).join(','))).length;
}
