// Splits a planet's cities into named towns. The city noise has hills and valleys; each chunk walks uphill on it
// until it reaches a peak, and every chunk that ends up at the same peak is one town (like rain running down into
// the same lake, upside down). The peak is the town's downtown.
// Uses only the noise (through the functions it's given), never loaded chunks, so it knows about towns you haven't
// been to yet, and a town comes out the same no matter where you walk into it from.

import { CHUNK_SIZE } from '../constants.js';
import { chunkSeed, createRandom } from './random.js';

export const VILLAGE_MAX_BUILDINGS = 40; // a town with this many buildings or fewer is a village
export const TOWN_MAX_BUILDINGS = 150;   // ...this many or fewer is a town, more is a city
const MAX_CHUNKS = 600;                  // safety cap on one town's size (the biggest seen are ~60 chunks)

// Names are a start + an end, e.g. Ash + ford. Picked from the town's own seed, so a town keeps its name.
const NAME_STARTS = ['Ash', 'Brook', 'Cedar', 'Dun', 'Elm', 'Fair', 'Glen', 'Hollow', 'Iron', 'Kings', 'Lark', 'Mill',
	'North', 'Oak', 'Pine', 'Red', 'Stone', 'Thorn', 'West', 'Wolf', 'Copper', 'Dusk', 'Frost', 'Marsh'];
const NAME_ENDS = ['ford', 'field', 'wood', 'dale', 'ton', 'bury', 'stead', 'haven', 'moor', 'gate', 'ridge', 'wick'];

const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]; // the 8 chunks around one
const keyOf = (cx, cz) => `${cx},${cz}`;

export class TownMap {
	/**
	 * @param {object} options
	 * @param {number} options.seed planet seed
	 * @param {(cx: number, cz: number) => number} options.noiseAt the city noise at a chunk's middle (raw, not capped)
	 * @param {(cx: number, cz: number) => boolean} options.hasBuildings does this chunk get any buildings
	 * @param {(cx: number, cz: number) => number} options.countBuildings exactly how many it ends up with
	 */
	constructor({ seed, noiseAt, hasBuildings, countBuildings }) {
		this.seed = seed;
		this.noiseAt = noiseAt;
		this.hasBuildings = hasBuildings;
		this.countBuildings = countBuildings;
		this.peaks = new Map(); // chunk key -> key of the peak it climbs to
		this.byPeak = new Map(); // peak key -> its town
	}

	/**
	 * Walk uphill from a chunk (always to the highest of the 8 around it) until nothing around is higher.
	 * @returns {string} that peak's chunk key
	 */
	peakOf(cx, cz) {
		const path = [];
		let x = cx;
		let z = cz;
		for (;;) {
			const key = keyOf(x, z);
			if (this.peaks.has(key)) { // been here before: same peak as last time
				const peak = this.peaks.get(key);
				for (const k of path) this.peaks.set(k, peak);
				return peak;
			}
			path.push(key);
			let best = this.noiseAt(x, z);
			let next = null;
			for (const [dx, dz] of AROUND) {
				const n = this.noiseAt(x + dx, z + dz);
				if (n > best) { best = n; next = [x + dx, z + dz]; }
			}
			if (!next) { // top of the hill
				for (const k of path) this.peaks.set(k, key);
				return key;
			}
			[x, z] = next;
		}
	}

	/**
	 * The town a chunk is part of.
	 * @param {number} cx
	 * @param {number} cz
	 * @returns {object|null} { id, name, size: 'village'|'town'|'city', chunks: Set of chunk keys, buildings, x, z },
	 *   id = its peak chunk, x/z = the middle of that chunk (downtown). null = open land
	 */
	townAt(cx, cz) {
		if (!this.hasBuildings(cx, cz)) return null;
		const peak = this.peakOf(cx, cz);
		if (this.byPeak.has(peak)) return this.byPeak.get(peak);

		// Gather the town: chunks with buildings around it that climb to the same peak. Uphill from a chunk with
		// buildings always has buildings too (the noise only gets higher), so the town is all in one piece.
		const chunks = new Set([keyOf(cx, cz)]);
		const todo = [[cx, cz]];
		while (todo.length > 0 && chunks.size < MAX_CHUNKS) {
			const [x, z] = todo.pop();
			for (const [dx, dz] of AROUND) {
				const k = keyOf(x + dx, z + dz);
				if (chunks.has(k) || !this.hasBuildings(x + dx, z + dz) || this.peakOf(x + dx, z + dz) !== peak) continue;
				chunks.add(k);
				todo.push([x + dx, z + dz]);
			}
		}

		const [px, pz] = peak.split(',').map(Number);
		const rng = createRandom(chunkSeed(this.seed, px, pz) + 7); // + 7: not the same numbers as that chunk's layout
		const buildings = [...chunks].reduce((sum, k) => sum + this.countBuildings(...k.split(',').map(Number)), 0);
		const town = {
			id: peak,
			name: NAME_STARTS[Math.floor(rng() * NAME_STARTS.length)] + NAME_ENDS[Math.floor(rng() * NAME_ENDS.length)],
			size: buildings <= VILLAGE_MAX_BUILDINGS ? 'village' : buildings <= TOWN_MAX_BUILDINGS ? 'town' : 'city',
			chunks,
			buildings,
			x: (px + 0.5) * CHUNK_SIZE,
			z: (pz + 0.5) * CHUNK_SIZE,
		};
		this.byPeak.set(peak, town);
		return town;
	}

	/**
	 * Every town with a chunk within `radius` of a point, nearest downtown first.
	 * @returns {object[]}
	 */
	townsNear(x, z, radius) {
		const found = new Map();
		const reach = Math.ceil(radius / CHUNK_SIZE);
		const cx0 = Math.floor(x / CHUNK_SIZE);
		const cz0 = Math.floor(z / CHUNK_SIZE);
		for (let dx = -reach; dx <= reach; dx++) {
			for (let dz = -reach; dz <= reach; dz++) {
				if (Math.hypot(dx, dz) * CHUNK_SIZE > radius) continue; // round area, not square
				const town = this.townAt(cx0 + dx, cz0 + dz);
				if (town) found.set(town.id, town);
			}
		}
		return [...found.values()].sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
	}
}
