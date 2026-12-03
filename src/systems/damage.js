// How broken a building is, as one number from 0 (untouched) to 1 (nothing left standing).
// Tasks like "knock down 3 buildings" are measured with it.

import { volumeOf } from './fracture.js';
import { DESTROYED_AT } from '../constants.js';

/**
 * Total volume (cubic units) of a list of pieces.
 * @param {{ faces: THREE.Vector3[][] }[]} pieces
 * @returns {number}
 */
export function volumeOfPieces(pieces) {
	return pieces.reduce((sum, piece) => sum + volumeOf(piece.faces), 0);
}

/**
 * Work out a building's damage after a hit and remember it on the building, so reading it is free.
 * Call once per hit, after its shards changed. Needs building.startVolume (set on the first hit, see shatter()).
 *
 *   damage = 1 - (volume still standing / volume at the start)
 *
 * @param {object} building record from the chunks, with .shards
 */
export function updateDamage(building) {
	const standing = building.shards.find((shard) => !shard.broken); // none = everything's broken off
	const left = standing ? volumeOfPieces(standing.pieces) / building.startVolume : 0;
	const damage = Math.min(Math.max(1 - left, 0), 1); // 0..1, even if cutting rounds the volume a hair up
	building.damage = Math.max(building.damage ?? 0, damage); // never goes down: buildings don't heal
}

/**
 * @param {object} building
 * @returns {number} 0 = untouched .. 1 = nothing left standing
 */
export function damageOf(building) {
	return building.damage ?? 0; // never hit -> no damage worked out yet -> 0
}

/**
 * Broken enough to count as knocked down (DESTROYED_AT in constants.js).
 * @param {object} building
 * @returns {boolean}
 */
export function isDestroyed(building) {
	return damageOf(building) >= DESTROYED_AT;
}
