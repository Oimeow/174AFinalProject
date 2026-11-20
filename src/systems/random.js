/**
 * Seeded random number generator (found a "mulberry32" algorithm online, similar to minecraft!).
 * Same seed -> same sequence of numbers, so a planet's buildings come out
 * identical on every visit. There's some weird bit manipulation stuff i found in the sample code that i don't really get but if it works it works.
 * @param {number} seed any integer
 * @returns {() => number} call it for a number in [0, 1), just like Math.random()
 */
export function createRandom(seed) {
	let state = seed | 0;
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), state | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * Seed generator!!
 * Scramble a 32-bit integer so every input bit affects every output bit (aka MurmurHash3's "finalizer").
 * Never maps two different inputs to the same output, so no information is lost.
 * @param {number} h any integer
 * @returns {number} scrambled 32-bit integer
 */
function mix(h) {
	h ^= h >>> 16; // shift
	h = Math.imul(h, 0x85ebca6b); // multiply by big odd constants: pushes low bits up into high bits
	h ^= h >>> 13;                // shift + xor: pulls high bits back down into low bits
	h = Math.imul(h, 0xc2b2ae35);
	return h ^ (h >>> 16);
}

/**
 * Mix a world seed and a chunk's grid coords into one seed for that chunk (like Minecraft does).
 * Neighboring chunks must get unrelated seeds, not seed+1, seed+2, so each input is scrambled in turn.
 * Same inputs -> same output, always.
 * @param {number} seed the planet's seed
 * @param {number} cx chunk column (integer)
 * @param {number} cz chunk row (integer)
 * @returns {number} a 32-bit integer to pass to createRandom()
 */
export function chunkSeed(seed, cx, cz) {
	return mix(mix(mix(seed) ^ cx) ^ cz); // super mixed
}
