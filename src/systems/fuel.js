// The ship's fuel, as seen from the surface, and trading RAM for more of it at the NPC.
// The space page owns fuel: when you land it saves { fuelLevel, maxFuelLevel } under 'shipFuel' (helpers.js
// saveSpaceState), and reads it back when you return. Changing it here in between is how the surface refuels the ship.

import { saveState } from '../state.js';
import { ramOf } from './tasks.js';

const FUEL_KEY = 'shipFuel';
export const FUEL_PER_GB = 250; // one trade: 1 GB of RAM for this much fuel (a quarter of a full tank)

/** @returns {{ fuelLevel: number, maxFuelLevel: number }|null} null if you didn't arrive from space (no fuel saved) */
export function readFuel() {
	try {
		const fuel = JSON.parse(localStorage.getItem(FUEL_KEY));
		return typeof fuel?.fuelLevel === 'number' && typeof fuel?.maxFuelLevel === 'number' ? fuel : null;
	} catch {
		return null; // missing, broken or blocked: no fuel to show
	}
}

/** @returns {boolean} there's fuel to top up and at least 1 GB to pay with */
export function canBuyFuel(state) {
	const fuel = readFuel();
	return !!fuel && fuel.fuelLevel < fuel.maxFuelLevel && ramOf(state) >= 1;
}

/**
 * Trade 1 GB of RAM for fuel (topped up to the tank's max at most). The GB comes off as a -1 entry in the inventory,
 * so the HUD's "x / 16 GB" goes down. Saves both.
 * @returns {number} how much fuel was added
 */
export function buyFuel(state, planetSeed) {
	const fuel = readFuel();
	const added = Math.min(FUEL_PER_GB, fuel.maxFuelLevel - fuel.fuelLevel);
	fuel.fuelLevel += added;
	localStorage.setItem(FUEL_KEY, JSON.stringify(fuel));
	state.inventory.push({ gb: -1, planet: planetSeed, fuel: added });
	saveState(state);
	return added;
}
