import * as THREE from 'three';

// Every part of every building is this one 1x1x1 box, scaled to size. Shared so it's only sent to the GPU once.
const BOX = new THREE.BoxGeometry(1, 1, 1);

// === TRIED ROUNDED EDGES, DID NOT LOOK GOOD, KEEP AS SHARP EDGES ===

const CAP_THICKNESS = 0.25;   // the roof slab
const CAP_OVERHANG = 0.15;    // how far the slab sticks out past the walls, on each side
const ROOF_DARKEN = 0.7;      // roof color = wall color * this
const ROOF_UNIT_CHANCE = 0.6; // fraction of buildings with a box on the roof (AC unit / stairwell)

// Phong settings that make a surface read as glossy toy plastic: a bright, fairly tight white highlight.
const PLASTIC = {
	specular: 0x777777, // highlight color/strength (Phong default is 0x111111, nearly matte)
	shininess: 60,      // highlight tightness: higher = smaller, sharper spot (default 30)
};

/**
 * A building: walls, a darker roof slab that overhangs a little, and sometimes a box on the roof.
 * Feet at y = 0, centered on x = z = 0 (same as the NPC), so move the group to place it.
 * @param {number} width walls along x
 * @param {number} depth walls along z
 * @param {number} height walls only, the roof stuff sits on top of this
 * @param {THREE.Color} color wall color
 * @param {() => number} styleRng generator for the details, so a building looks the same on every load
 * @returns {THREE.Group} the whole building
 */
export function createBuilding(width, depth, height, color, styleRng) {
	const building = new THREE.Group();

	// Two materials per building, shared by its parts: one for the walls, one darker for everything on the roof.
	const wallMaterial = new THREE.MeshPhongMaterial({ ...PLASTIC, color });
	const roofMaterial = new THREE.MeshPhongMaterial({ ...PLASTIC, color: color.clone().multiplyScalar(ROOF_DARKEN) });

	const walls = part(wallMaterial, width, height, depth);
	walls.position.y = height / 2; // box is centered on its middle, so lift it by half its height
	building.add(walls);

	// Slightly bigger than the walls in x/z so it sticks out like a ledge.
	const cap = part(roofMaterial, width + 2 * CAP_OVERHANG, CAP_THICKNESS, depth + 2 * CAP_OVERHANG);
	cap.position.y = height + CAP_THICKNESS / 2; // sitting on top of the walls
	building.add(cap);

	if (styleRng() < ROOF_UNIT_CHANCE) {
		const unitWidth = width * (0.25 + styleRng() * 0.25); // 25-50% of the roof, so it never hangs off
		const unitDepth = depth * (0.25 + styleRng() * 0.25);
		const unitHeight = 0.6 + styleRng() * 0.8;
		const unit = part(roofMaterial, unitWidth, unitHeight, unitDepth);

		// Anywhere on the roof as long as it stays fully on it: the center can move by (roof - unit) / 2 each way.
		unit.position.set(
			(styleRng() - 0.5) * (width - unitWidth),
			height + CAP_THICKNESS + unitHeight / 2, // on top of the slab
			(styleRng() - 0.5) * (depth - unitDepth)
		);
		building.add(unit);
	}

	return building;
}

/**
 * Make a building glow a little (or stop glowing), e.g. when the player is aiming at it.
 * Uses the material's emissive color: light the surface gives off by itself, added on top of normal lighting.
 * @param {THREE.Group} building from createBuilding()
 * @param {boolean} on true to highlight, false to go back to normal
 */
export function setBuildingHighlight(building, on) {
	building.traverse((obj) => {
		if (obj.isMesh) obj.material.emissive.setHex(on ? 0x444444 : 0x000000); // grey glow brightens any color; black = none
	});
}

/**
 * Draw the shard edges on a building as dark crack lines.
 * @param {THREE.Group} building from createBuilding()
 * @param {THREE.Vector3[][][]} shards from voronoiBox(), in the building's own space
 */
export function showCracks(building, shards) {
	// LineSegments draws a separate line for every pair of points: [a, b, c, d] -> a-b and c-d.
	const points = [];
	for (const shard of shards) {
		for (const face of shard) {
			for (let i = 0; i < face.length; i++) points.push(face[i], face[(i + 1) % face.length]); // each edge of the loop
		}
	}
	const cracks = new THREE.LineSegments(
		new THREE.BufferGeometry().setFromPoints(points),
		new THREE.LineBasicMaterial({ color: 0x222222 })
	);
	building.add(cracks);

	// The cracks on the outside lie exactly on the wall surface, so walls and lines would flicker (z-fighting).
	// polygonOffset nudges the building's faces a hair away from the camera in the depth test, so lines on the
	// surface win. Lines inside the building stay hidden behind the walls.
	building.traverse((obj) => {
		if (obj.isMesh) {
			obj.material.polygonOffset = true;
			obj.material.polygonOffsetFactor = 1;
			obj.material.polygonOffsetUnits = 1;
		}
	});
}

/**
 * Free a building's GPU memory: materials, plus the crack lines' geometry if it has any.
 * The box geometry is shared by every building, so it stays.
 * @param {THREE.Group} building from createBuilding()
 */
export function disposeBuilding(building) {
	building.traverse((obj) => {
		if (obj.geometry && obj.geometry !== BOX) obj.geometry.dispose(); // only the cracks have their own geometry
		if (obj.material) obj.material.dispose(); // parts share materials; disposing one twice is harmless
	});
}

/** One box of the building, scaled to sx * sy * sz. */
function part(material, sx, sy, sz) {
	const mesh = new THREE.Mesh(BOX, material);
	mesh.scale.set(sx, sy, sz);
	return mesh;
}
