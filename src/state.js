// shared game memory - everything that has to survive switching between the space page and a surface page.
// Loading a new page wipes all JS variables, so state is kept in localStorage (saved by the browser, no server needed).

const STORAGE_KEY = 'ramageddon-state'; // the name our save is stored under

/**
 * A brand new game. Only plain data in here (numbers, strings, arrays, objects), because it gets saved as JSON.
 * No meshes or Vector3s save the numbers needed to rebuild them instead.
 */
function createNewState() {
	return {
		systemSeed: Math.floor(Math.random() * 2 ** 31), // same seed -> same star system
		spaceTime: 0,        // seconds spent in space, so planets go back to the same spot in their orbits
		currentPlanet: null, // the planet you landed on: { index, color, radius, mass } (written by main.js), null = none yet
		ship: {
			position: [0, 5, 140], // x, y, z (same as the starting camera in main.js)
			fuel: 100,             // PLACEHOLDER until we decide on fuel
		},
		inventory: [],       // RAM collected from tasks: { gb, planet } each
		task: null,          // the one task you're on: { type, goal, reward, progress, ... }, see systems/tasks.js
		surfaceProgress: {}, // per planet seed: { done, failed } = tasks finished there, and why the last one failed (or null)
		destroyed: {},       // per planet seed: ["cx,cz,index", ...] = buildings knocked down for good, see systems/ruins.js
	};
}

/**
 * Get the saved game, or start (and save) a new one if there isn't a usable save.
 * @returns {object} game state, see createNewState() for the fields
 */
export function loadState() {
	try {
		const json = localStorage.getItem(STORAGE_KEY);
		if (json !== null) {
			const saved = JSON.parse(json);
			const fresh = createNewState();
			// New game values first, then overwritten by the save. A save from before we added a field still gets that field.
			// ship is its own object, so it needs the same treatment (... only copies one level deep).
			return { ...fresh, ...saved, ship: { ...fresh.ship, ...saved.ship } };
		}
	} catch (error) {
		console.warn('Could not load saved game, starting a new one.', error);
	}
	return resetState();
}

/**
 * Save the game. Call this right before leaving a page; changing the state object doesn't save it by itself.
 * @param {object} state
 */
export function saveState(state) {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
	} catch (error) {
		console.warn('Could not save game.', error); // storage full or blocked; keep playing anyway
	}
}

/**
 * Replace the save with a new game.
 * @returns {object} the new state
 */
export function resetState() {
	const state = createNewState();
	saveState(state); // right away, so the next page gets this same systemSeed instead of rolling its own
	return state;
}
