// Your spaceship, parked on the surface: the same ship model as in space (Damian's, from ship.js), stood up on its
// tail and scaled to person size, with a ring around it. Stand in the ring and press L to take off.

import * as THREE from 'three';
import { Ship } from '../ship.js';

const SHIP_SCALE = 2.4;                        // the space ship is 2.5 long; this makes it 6 tall (a person is 2)
export const ROCKET_HEIGHT = 2.5 * SHIP_SCALE; // feet to nose
export const ROCKET_RADIUS = 0.5 * SHIP_SCALE; // for bumping into it
export const PAD_RADIUS = 3;                   // the ring around it: standing inside lets you take off
const PAD_COLOR = 0xffaa33;                    // orange, so it doesn't look like the NPC's blue ring
const FLAME_COLOR = 0xffaa33;

/**
 * Feet at y = 0, nose up. userData.flame is the exhaust (hidden until takeoff), userData.pad is the ring.
 * @returns {THREE.Group}
 */
export function createRocket() {
	const rocket = new THREE.Group();

	// Damian's ship lies along Z with its nose at -Z. Turning it a quarter turn around X points the nose up;
	// it's made centered, so lift it by half its height to stand it on the ground.
	const ship = Ship.defaultMesh();
	ship.rotation.x = Math.PI / 2;
	ship.scale.setScalar(SHIP_SCALE);
	ship.position.y = ROCKET_HEIGHT / 2;
	rocket.add(ship);

	// Exhaust flame: a cone under the ship pointing down, glowing (Basic = unlit, additive = adds light).
	// Hidden until takeoff, then stretched longer as it climbs (scale.y).
	const flame = new THREE.Mesh(
		new THREE.ConeGeometry(0.5, 2, 16),
		new THREE.MeshBasicMaterial({ color: FLAME_COLOR, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })
	);
	flame.geometry.rotateX(Math.PI);     // cones point up: flip it so the tip points down
	flame.geometry.translate(0, -1, 0);  // its base at y = 0, so scale.y stretches it downward from there
	flame.position.y = 0.3;              // just above the ship's rounded bottom
	flame.visible = false;
	rocket.add(flame);
	rocket.userData.flame = flame;

	// Orange ring on the ground around it: stand inside to take off (same idea as the NPC's blue ring).
	const pad = new THREE.Mesh(
		new THREE.RingGeometry(PAD_RADIUS - 0.15, PAD_RADIUS, 48),
		new THREE.MeshBasicMaterial({ color: PAD_COLOR, side: THREE.DoubleSide })
	);
	pad.rotation.x = -Math.PI / 2; // lay it flat
	pad.position.y = 0.02;         // just above the grid lines
	rocket.add(pad);
	rocket.userData.pad = pad;

	return rocket;
}
