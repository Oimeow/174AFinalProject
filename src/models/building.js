import * as THREE from 'three';
import { createRandom } from '../systems/random.js';

// Every part except the walls is this one 1x1x1 box, scaled to size. Shared so it's only sent to the GPU once.
const BOX = new THREE.BoxGeometry(1, 1, 1);

// === TRIED ROUNDED EDGES, DID NOT LOOK GOOD, KEEP AS SHARP EDGES ===

const CAP_THICKNESS = 0.25;   // the roof slab
const CAP_OVERHANG = 0.15;    // how far the slab sticks out past the walls, on each side
const ROOF_DARKEN = 0.7;      // roof color = wall color * this
const ROOF_UNIT_CHANCE = 0.6; // fraction of buildings with a box on the roof (AC unit / stairwell)

// Phong settings that make a surface read as rough wood: a faint, wide highlight.
const WOOD = {
	specular: 0x111111, // highlight color/strength, nearly matte
	shininess: 5,       // highlight tightness: lower = wider, softer spot (default 30)
};

const PLANK_TILE = 2; // one copy of the plank texture covers 2x2 units of wall (one person tall)
const PLANK_WIDTHS = [46, 38, 52, 34, 48, 38]; // board widths in pixels, uneven on purpose. Must add up to the texture size (256)
const PLANK_TEXTURE = createPlankTexture(); // shared by every building

/**
 * A building: plank walls, a darker roof slab that overhangs a little, and sometimes a box on the roof.
 * Feet at y = 0, centered on x = z = 0 (same as the NPC), so move the group to place it.
 * @param {number} width walls along x
 * @param {number} depth walls along z
 * @param {number} height walls only, the roof stuff sits on top of this
 * @param {THREE.Color} color wood color
 * @param {() => number} styleRng generator for the details, so a building looks the same on every load
 * @returns {THREE.Group} the whole building
 */
export function createBuilding(width, depth, height, color, styleRng) {
	const building = new THREE.Group();

	// Two materials per building, shared by its parts: one for the walls, one darker for everything on the roof.
	// The texture is grey, and gets multiplied by the color, so one texture works for every kind of wood.
	const wallMaterial = new THREE.MeshPhongMaterial({ ...WOOD, color, map: PLANK_TEXTURE });
	const roofMaterial = new THREE.MeshPhongMaterial({ ...WOOD, color: color.clone().multiplyScalar(ROOF_DARKEN) });

	const walls = new THREE.Mesh(createWallGeometry(width, height, depth), wallMaterial);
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
 * Free a building's GPU memory: materials, the walls' geometry, and the crack lines' geometry if it has any.
 * The box geometry and plank texture are shared by every building, so they stay (material.dispose() leaves textures alone).
 * @param {THREE.Group} building from createBuilding()
 */
export function disposeBuilding(building) {
	building.traverse((obj) => {
		if (obj.geometry && obj.geometry !== BOX) obj.geometry.dispose(); // walls and cracks have their own geometry
		if (obj.material) obj.material.dispose(); // parts share materials; disposing one twice is harmless
	});
}

/**
 * A box whose planks are the same size no matter how big the box is.
 * A box normally stretches one copy of the texture over each face (UVs go 0 to 1), so a wide wall would get fat boards.
 * Instead, UVs go up to size / PLANK_TILE, and the texture repeats past 1.
 */
function createWallGeometry(width, height, depth) {
	const geometry = new THREE.BoxGeometry(width, height, depth);
	const uv = geometry.attributes.uv;

	// [u length, v length] of each face in units, in the order BoxGeometry builds them: +x, -x, +y, -y, +z, -z.
	const faceSizes = [
		[depth, height], [depth, height],
		[width, depth], [width, depth],
		[width, height], [width, height],
	];
	for (let i = 0; i < uv.count; i++) {
		const [uSize, vSize] = faceSizes[Math.floor(i / 4)]; // 4 corners per face
		uv.setXY(i, uv.getX(i) * uSize / PLANK_TILE, uv.getY(i) * vSize / PLANK_TILE);
	}
	return geometry;
}

/**
 * Paint upright wooden boards onto a canvas, in grey, and use that as a texture (so there's no image file to load).
 * The streaks run the full height and stay inside their board, so the texture repeats without a visible seam.
 * @returns {THREE.CanvasTexture}
 */
function createPlankTexture() {
	const size = 256;
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	const ctx = canvas.getContext('2d');
	const rng = createRandom(174); // fixed seed, so the boards look the same every time

	let x = 0;
	for (const boardWidth of PLANK_WIDTHS) {
		const shade = Math.floor(190 + rng() * 60); // each board slightly lighter or darker than its neighbors
		ctx.fillStyle = `rgb(${shade}, ${shade}, ${shade})`;
		ctx.fillRect(x, 0, boardWidth, size);

		// Wood grain: faint dark streaks along the board.
		for (let i = 0; i < 7; i++) {
			ctx.fillStyle = `rgba(0, 0, 0, ${0.04 + rng() * 0.1})`;
			ctx.fillRect(x + rng() * (boardWidth - 3), 0, 1 + rng() * 2, size);
		}

		// Dark gap on the board's left edge.
		ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
		ctx.fillRect(x, 0, 3, size);

		x += boardWidth;
	}

	const texture = new THREE.CanvasTexture(canvas);
	texture.wrapS = texture.wrapT = THREE.RepeatWrapping; // repeat past 1 instead of smearing the edge pixels
	texture.colorSpace = THREE.SRGBColorSpace; // canvas colors are sRGB; without this they come out washed out
	texture.anisotropy = 4; // keeps the boards sharper on walls seen at a steep angle
	return texture;
}

/** One box of the building, scaled to sx * sy * sz. */
function part(material, sx, sy, sz) {
	const mesh = new THREE.Mesh(BOX, material);
	mesh.scale.set(sx, sy, sz);
	return mesh;
}
