// The task marker: a tall beam of light over where you need to go, seen from anywhere on the map.

import * as THREE from 'three';

export const MARKER_COLOR = 0xffcc33; // warm yellow, stands out from the sky, the green grapple and the buildings
const BEAM_RADIUS = 0.6;
const BEAM_HEIGHT = 300;   // way past the top of the screen from anywhere nearby
const BEAM_OPACITY = 0.45;

/**
 * A beam whose bottom is at its own y = 0, so placing it is just position.set(x, groundY, z).
 * @returns {THREE.Mesh}
 */
export function createBeam() {
	const geometry = new THREE.CylinderGeometry(BEAM_RADIUS, BEAM_RADIUS, BEAM_HEIGHT, 16, 1, true); // open ends: just the tube
	geometry.translate(0, BEAM_HEIGHT / 2, 0); // cylinders are made centered; move it up so the bottom sits at 0
	const material = new THREE.MeshBasicMaterial({
		color: MARKER_COLOR,
		transparent: true,
		opacity: BEAM_OPACITY,
		blending: THREE.AdditiveBlending, // adds light to what's behind it, so it glows instead of looking like a solid pipe
		depthWrite: false, // see-through: don't hide things behind it
		side: THREE.DoubleSide, // see the inside of the tube too, so it's the same brightness from any angle
		fog: false, // stays bright far away, past where the fog hides buildings
	});
	return new THREE.Mesh(geometry, material);
}
