// Turns the planet you landed on (saved by the space page, see main.js rememberPlanet) into the surface world's
// settings, so every planet gets its own world instead of the same one.

import * as THREE from 'three';
import { chunkSeed } from './random.js';

const SMALLEST_PLANET = 6;  // planet radii in space run about this...
const BIGGEST_PLANET = 13;  // ...to this
const LOWEST_GRAVITY = 4;   // surface gravity on the smallest planet (units/s²)...
const HIGHEST_GRAVITY = 10; // ...and the biggest. Same JUMP_SPEED everywhere, so small planets = higher jumps
const GROUND_SHADE = 0.7;   // ground = the planet's color, a bit darker
const SKY_PALE = 0.6;       // sky = the planet's color mixed this much with white

/**
 * @param {object} state the saved game (state.js)
 * @returns {object} params for SurfaceWorld.enter(); {} (all defaults) if you didn't land from space
 */
export function planetParams(state) {
	const planet = state.currentPlanet;
	if (!planet) return {};

	const color = new THREE.Color(planet.color);
	const size = THREE.MathUtils.clamp((planet.radius - SMALLEST_PLANET) / (BIGGEST_PLANET - SMALLEST_PLANET), 0, 1);
	return {
		// Same game + same planet = same world every visit, so its tasks and ruins stay put. A new game gets new worlds.
		seed: chunkSeed(state.systemSeed, planet.index, 0),
		name: `PLANET ${planet.index + 1}`,
		groundColor: color.clone().multiplyScalar(GROUND_SHADE).getHex(),
		skyColor: color.clone().lerp(new THREE.Color(0xffffff), SKY_PALE).getHex(),
		gravity: THREE.MathUtils.lerp(LOWEST_GRAVITY, HIGHEST_GRAVITY, size),
	};
}
