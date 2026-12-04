import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { boundsOf, carve, faceNormal, hollowOut } from '../systems/fracture.js';
import { createRandom } from '../systems/random.js';

const Y_AXIS = new THREE.Vector3(0, 1, 0);

// Plain parts are all this one 1x1x1 box, scaled to size. Shared so it's only sent to the GPU once.
const BOX = new THREE.BoxGeometry(1, 1, 1);

// === TRIED ROUNDED EDGES, DID NOT LOOK GOOD, KEEP AS SHARP EDGES ===

// ---- towers ----
const CAP_THICKNESS = 0.25;   // the roof slab
const CAP_OVERHANG = 0.15;    // how far the slab sticks out past the walls, on each side
const CAP_DARKEN = 0.7;       // slab color = wall color * this
const ROOF_UNIT_CHANCE = 0.6; // fraction of towers with a box on the roof (AC unit / stairwell)

// ---- cottages ----
const ROOF_COLOR = 0x6f7681;  // slate, so it stands out against the wood
const ROOF_PITCH = 0.8;       // steepness: how much the roof rises per unit toward the ridge
const ROOF_THICKNESS = 0.2;
const ROOF_OVERHANG = 0.35;   // how far the roof sticks out past the walls
const RIDGE_SIZE = 0.35;      // the beam along the top, covers the gap where the two slopes meet
const STONE_COLOR = 0x9a958c;
const STONE_HEIGHT = 1;       // two rows of stones
const STONE_OUTSET = 0.15;    // how far the base sticks out past the walls, on each side
const BEAM_COLOR = 0x5a3d28;  // dark wood
const BEAM_SIZE = 0.3;        // corner beams are this thick
const BEAM_OUTSET = 0.08;     // how far they stick out. Less than STONE_OUTSET, so they stand on the base
const DOOR_COLOR = 0x8a4b32;  // reddish wood
const KNOB_COLOR = 0xd9b44a;  // brass
const DOOR_WIDTH = 1.1;
const DOOR_HEIGHT = 2.1;      // a person is 2
const FRAME_SIZE = 0.15;      // how much of the frame shows around the door
const FRAME_OUTSET = 0.2;     // how far the frame sticks out of the wall. More than STONE_OUTSET, or the base would cover it
const DOOR_OUTSET = 0.25;     // the door sticks out a bit more than its frame

// Phong settings. specular = highlight color/strength, shininess = highlight tightness (Three.js default 30).
const WOOD = { specular: 0x111111, shininess: 5 };   // faint, wide highlight -> rough
const METAL = { specular: 0x999999, shininess: 80 }; // bright, tight highlight -> polished

const WALL_THICKNESS = 0.3; // once it breaks and you can see inside. Thick enough to hide the inner half of beams and doors

const TEXTURE_TILE = 2; // one copy of a texture covers 2x2 units (one person tall)
const PLANK_WIDTHS = [46, 38, 52, 34, 48, 38]; // in pixels, uneven on purpose. Must add up to the texture size (256)
const STONE_WIDTHS = [84, 62, 110]; // same idea
// Shared by every building. All grey, and get multiplied by the material's color, so one texture works for any color.
const PLANK_TEXTURE = createTexture(paintPlanks);
const SHINGLE_TEXTURE = createTexture(paintShingles);
const STONE_TEXTURE = createTexture(paintStones);

/**
 * A wooden cottage: plank walls on a stone base, beams at the corners, a door on a random side and a pitched roof.
 * Feet at y = 0, centered on x = z = 0 (same as the NPC), so move the group to place it.
 * Every part has to be a direct child of the group, the crosshair code looks at hit.object.parent.
 * @param {number} width walls along x
 * @param {number} depth walls along z
 * @param {number} height walls only, the roof sits on top of this
 * @param {THREE.Color} color wood color
 * @param {() => number} styleRng generator for the details, so a cottage looks the same on every load
 * @returns {THREE.Group} the whole cottage
 */
export function createCottage(width, depth, height, color, styleRng) {
	const cottage = new THREE.Group();
	const wallMaterial = new THREE.MeshPhongMaterial({ ...WOOD, color, map: PLANK_TEXTURE });
	const roofMaterial = new THREE.MeshPhongMaterial({ ...WOOD, color: ROOF_COLOR, map: SHINGLE_TEXTURE });

	const walls = new THREE.Mesh(createTiledBox(width, height, depth), wallMaterial);
	walls.userData.hollow = WALL_THICKNESS; // looks like a full box, but getSolids() makes it hollow
	walls.position.y = height / 2; // box is centered on its middle, so lift it by half its height
	cottage.add(walls);

	// The bottom of the walls is still there, hidden inside this slightly bigger box.
	const base = new THREE.Mesh(
		createTiledBox(width + 2 * STONE_OUTSET, STONE_HEIGHT, depth + 2 * STONE_OUTSET),
		new THREE.MeshPhongMaterial({ ...WOOD, color: STONE_COLOR, map: STONE_TEXTURE }) // rough like wood, so the same settings work
	);
	base.userData.hollow = STONE_OUTSET; // just the part that's outside the walls
	base.position.y = STONE_HEIGHT / 2;
	cottage.add(base);

	const beamMaterial = new THREE.MeshPhongMaterial({ ...WOOD, color: BEAM_COLOR });
	const beams = new THREE.Mesh(createCornerBeams(width, depth, height), beamMaterial);
	cottage.add(beams);

	const side = Math.floor(styleRng() * 4); // 0..3, see createDoor()
	const [frame, door, knob] = createDoor(width, depth, side, beamMaterial);
	cottage.add(frame, door, knob);
	// The door and frame are half inside the wall (and the base), so carve them out of those. The door is also in the frame.
	// The beams are mostly inside the walls too, so the walls stop at the beams.
	walls.userData.cutouts = [beams, frame, door];
	base.userData.cutouts = [frame, door];
	frame.userData.cutouts = [door];

	// The ridge runs along the longer side. Everything below is built with the ridge along z, then turned if it should be x.
	const ridgeAlongX = width > depth;
	const span = ridgeAlongX ? depth : width;   // across the roof, eave to eave
	const length = ridgeAlongX ? width : depth; // along the ridge
	const turn = ridgeAlongX ? Math.PI / 2 : 0;
	const ridgeHeight = height + (span / 2) * ROOF_PITCH;

	// The triangles of wall under the roof, at both ends.
	const gables = new THREE.Mesh(createGables(span, length, height, ridgeHeight), wallMaterial);
	gables.userData.hollow = WALL_THICKNESS;
	gables.geometry.rotateY(turn);
	cottage.add(gables);

	// Two tilted slabs, leaning on each other at the ridge.
	const slabs = [];
	const angle = Math.atan(ROOF_PITCH);
	const slope = span / 2 / Math.cos(angle) + ROOF_OVERHANG; // ridge to wall along the slope, plus the bit sticking out
	for (const flip of [0, Math.PI]) { // second slab = the first one spun half way around
		const geometry = createTiledBox(slope, ROOF_THICKNESS, length + 2 * ROOF_OVERHANG);
		geometry.translate(slope / 2, ROOF_THICKNESS / 2, 0); // put its lower top-end edge at the origin...
		geometry.rotateZ(-angle);                             // ...so it tilts around that edge...
		geometry.translate(0, ridgeHeight, 0);                // ...and that edge ends up on the ridge
		geometry.rotateY(flip + turn);
		slabs.push(new THREE.Mesh(geometry, roofMaterial));
	}
	cottage.add(...slabs);

	const ridge = part(roofMaterial, RIDGE_SIZE, RIDGE_SIZE, length + 2 * ROOF_OVERHANG + 0.1); // 0.1 longer, so the ends don't flicker with the slabs'
	ridge.position.y = ridgeHeight + RIDGE_SIZE / 4;
	ridge.rotation.y = turn;
	cottage.add(ridge);

	// The ridge sinks into the slabs and the tops of the gables, and the beam tops poke a tiny bit into the slabs.
	for (const slab of slabs) slab.userData.cutouts = [ridge];
	gables.userData.cutouts = [ridge];
	beams.userData.cutouts = slabs;

	return cottage;
}

/**
 * A metal tower: walls, a darker roof slab that overhangs a little, and sometimes a box on the roof.
 * Same layout rules as createCottage().
 * @param {number} width walls along x
 * @param {number} depth walls along z
 * @param {number} height walls only, the roof stuff sits on top of this
 * @param {THREE.Color} color metal color
 * @param {() => number} styleRng generator for the details, so a tower looks the same on every load
 * @returns {THREE.Group} the whole tower
 */
export function createTower(width, depth, height, color, styleRng) {
	const tower = new THREE.Group();

	// Two materials per tower, shared by its parts: one for the walls, one darker for everything on the roof.
	const wallMaterial = new THREE.MeshPhongMaterial({ ...METAL, color });
	const roofMaterial = new THREE.MeshPhongMaterial({ ...METAL, color: color.clone().multiplyScalar(CAP_DARKEN) });

	const walls = part(wallMaterial, width, height, depth);
	walls.userData.hollow = WALL_THICKNESS;
	walls.position.y = height / 2;
	tower.add(walls);

	// Slightly bigger than the walls in x/z so it sticks out like a ledge.
	const cap = part(roofMaterial, width + 2 * CAP_OVERHANG, CAP_THICKNESS, depth + 2 * CAP_OVERHANG);
	cap.position.y = height + CAP_THICKNESS / 2; // sitting on top of the walls
	tower.add(cap);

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
		tower.add(unit);
	}

	return tower;
}

/**
 * Make a building glow a little (or stop glowing), e.g. when the player is aiming at it.
 * Uses the material's emissive color: light the surface gives off by itself, added on top of normal lighting.
 * @param {THREE.Group} building from createCottage() or createTower()
 * @param {boolean} on true to highlight, false to go back to normal
 */
export function setBuildingHighlight(building, on) {
	building.userData.highlighted = on;
	applyGlow(building);
}

const HIGHLIGHT_GLOW = new THREE.Color(0x444444); // grey glow brightens any color
const TINTS = {
	target: new THREE.Color(0x663300),  // orange: a task wants this one
	protect: new THREE.Color(0x002266), // blue: a task wants this one left standing
};

/**
 * Tint a building for a task (or stop).
 * @param {THREE.Group} building from createCottage() or createTower()
 * @param {'target'|'protect'|null} tint
 */
export function setBuildingTint(building, tint) {
	building.userData.tint = tint;
	applyGlow(building);
}

/** Both glows add up, so a tinted building you're aiming at keeps its color, just brighter. */
function applyGlow(building) {
	const glow = new THREE.Color(0x000000); // black = no glow
	if (building.userData.highlighted) glow.add(HIGHLIGHT_GLOW);
	if (building.userData.tint) glow.add(TINTS[building.userData.tint]);
	building.traverse((obj) => {
		if (!obj.isMesh) return;
		for (const material of materialsOf(obj)) material.emissive.copy(glow);
	});
}

/**
 * The building as a list of convex solids, in its own space, so it can be cut up. Boxes, the gables, and thin panels
 * for the parts that are hollow (userData.hollow = how thick).
 * Parts built into another part (a door in a wall) get carved out of it (userData.cutouts = those parts), so no two
 * solids overlap. Overlapping solids would end up inside each other once they break, and physics shoves them apart hard.
 * A solid is a list of faces, a face is a loop of corners, counterclockwise seen from outside.
 * @param {THREE.Group} building from createCottage() or createTower()
 * @returns {{ mesh: THREE.Mesh, faces: THREE.Vector3[][] }[]} mesh = the part the solid belongs to
 */
export function getSolids(building) {
	// First every part's plain solids, then make them hollow and carve, since carving needs the other parts' solids.
	const meshes = building.children.filter((child) => child.isMesh);
	const plain = new Map(meshes.map((mesh) => [mesh, solidsOf(mesh)]));

	const solids = [];
	for (const mesh of meshes) {
		const { hollow, cutouts = [] } = mesh.userData;
		let parts = hollow ? plain.get(mesh).flatMap((faces) => hollowOut(faces, hollow)) : plain.get(mesh);
		for (const cutter of cutouts.flatMap((other) => plain.get(other))) {
			parts = parts.flatMap((faces) => carve(faces, cutter));
		}
		for (const faces of parts) solids.push({ mesh, faces });
	}
	return solids;
}

/** One part's convex solids in the building's space, before making it hollow or carving anything out. */
function solidsOf(mesh) {
	mesh.updateMatrix(); // the part's position/rotation/scale inside the building
	const { position, uv } = mesh.geometry.attributes;
	const toFaces = (loops, hasTexture) => loops.map((loop) => loop.map((i) => {
		const point = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrix);
		if (hasTexture) point.uv = new THREE.Vector2().fromBufferAttribute(uv, i); // so shards keep the same bit of texture
		return point;
	}));

	// Gables list their own faces. Everything else is made of boxes: 4 corners per face, 6 faces per box.
	const { faces, hiddenFaces } = mesh.geometry.userData;
	if (faces) return [[...toFaces(faces, true), ...toFaces(hiddenFaces, false)]];

	const solids = [];
	for (let box = 0; box < position.count; box += 24) { // corner beams are 4 boxes in one geometry
		const loops = [];
		// BoxGeometry's corners go in a Z shape (top left, top right, bottom left, bottom right), 0-2-3-1 walks around it.
		for (let i = box; i < box + 24; i += 4) loops.push([i, i + 2, i + 3, i + 1]);
		solids.push(toFaces(loops, true));
	}
	return solids;
}

/**
 * Swap a building's parts for one mesh per shard, so every shard can move by itself.
 * After another hit only the shards that changed get rebuilt.
 * @param {THREE.Group} building from createCottage() or createTower()
 * @param {{ pieces: object[], model?: THREE.Mesh }[]} shards from breakShards(). Each one gets: model (its mesh),
 *   center (where its middle was when it was made) and bottom (how far its lowest corner is from the middle, negative)
 */
export function showShards(building, shards) {
	const keep = new Set(shards.map((shard) => shard.model));
	for (const mesh of building.children.filter((child) => child.isMesh && !keep.has(child))) { // original parts, or shards that got split
		building.remove(mesh);
		if (mesh.geometry !== BOX) mesh.geometry.dispose(); // the materials stay, shards use them
	}

	for (const shard of shards) {
		if (shard.model) continue; // didn't change
		const bounds = boundsOf(shard.pieces);
		shard.center = bounds.getCenter(new THREE.Vector3());
		shard.model = createShardMesh(shard.pieces, shard.center);
		building.add(shard.model);
	}
}

/**
 * One mesh out of a shard's pieces, using the materials of the parts they broke off of.
 * Its position is center, the middle of the shard (not the building's feet), so it can spin around its own middle.
 */
function createShardMesh(pieces, center) {
	// Sort the faces by material, so each material is drawn once per shard.
	const facesByMaterial = new Map();
	for (const piece of pieces) {
		const { material } = piece.mesh;
		if (!facesByMaterial.has(material)) facesByMaterial.set(material, []);
		facesByMaterial.get(material).push(...piece.faces);
	}

	const geometry = new THREE.BufferGeometry();
	const positions = [];
	const normals = [];
	const uvs = [];
	const materials = [...facesByMaterial.keys()];
	materials.forEach((material, index) => {
		const start = positions.length / 3;
		for (const face of facesByMaterial.get(material)) addFace(face, center, positions, normals, uvs);
		geometry.addGroup(start, positions.length / 3 - start, index); // "draw these corners with materials[index]"
	});
	geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
	geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
	geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));

	geometry.computeBoundingSphere(); // breakShards() uses it

	const mesh = new THREE.Mesh(geometry, materials);
	mesh.position.copy(center);
	return mesh;
}

/** Add a flat face (a loop of corners) as triangles to the lists, with positions relative to center. */
function addFace(face, center, positions, normals, uvs) {
	const normal = faceNormal(face);
	if (normal.lengthSq() === 0) return; // a sliver with no area

	const hasTexture = face.every((point) => point.uv); // false on cut faces
	// Triangle fan: corner 0 with every edge after it. Works because faces are convex.
	for (let i = 1; i + 1 < face.length; i++) {
		for (const point of [face[0], face[i], face[i + 1]]) {
			positions.push(point.x - center.x, point.y - center.y, point.z - center.z);
			normals.push(normal.x, normal.y, normal.z);
			const uv = hasTexture ? point.uv : flatUv(point, normal);
			uvs.push(uv.x, uv.y);
		}
	}
}

/** Texture coordinate for a spot on a cut face: look at it straight along whichever axis it faces most. */
function flatUv(point, normal) {
	const x = Math.abs(normal.x);
	const y = Math.abs(normal.y);
	const z = Math.abs(normal.z);
	const uv = new THREE.Vector2(point.x, point.y); // faces z
	if (x >= y && x >= z) uv.set(point.z, point.y);
	else if (y >= z) uv.set(point.x, point.z);
	return uv.divideScalar(TEXTURE_TILE);
}

/** A mesh's materials as a list. Shards have a list already, normal parts have just one. */
function materialsOf(mesh) {
	return [mesh.material].flat();
}

// ---- rubble (a building knocked down on an earlier visit) ----
const RUBBLE_HEIGHT = 0.4;      // tallest piece. Under STEP_HEIGHT, so you walk right over the pile (it has no collision)
const RUBBLE_PER_AREA = 1 / 3;  // pieces per square unit of footprint
const RUBBLE_MAX_PIECES = 40;
const RUBBLE_DARK_SHARE = 0.4;  // share of pieces in the darker color (burnt, dirty)
const RUBBLE_DARKEN = 0.55;
const SLAB_HEIGHT = 0.06;       // the flat foundation left under the pile

/**
 * A low pile of broken pieces where a building used to stand, in its colors.
 * All pieces get merged into 2 meshes (normal color, dark), so a pile costs 2 draw calls no matter how many pieces.
 * @param {number} width footprint, same as the building's
 * @param {number} depth
 * @param {THREE.Color} color the building's wall color
 * @param {() => number} rng seeded, so the pile looks the same every time it loads
 * @returns {THREE.Group}
 */
export function createRubble(width, depth, color, rng) {
	const light = [];
	const dark = [BOX.clone().scale(width, SLAB_HEIGHT, depth).translate(0, SLAB_HEIGHT / 2, 0)]; // foundation slab
	const count = Math.min(RUBBLE_MAX_PIECES, Math.round(width * depth * RUBBLE_PER_AREA));
	for (let i = 0; i < count; i++) {
		const size = new THREE.Vector3(0.4 + rng() * 0.9, 0.1 + rng() * (RUBBLE_HEIGHT - 0.1), 0.4 + rng() * 0.9);
		const spot = new THREE.Vector3((rng() - 0.5) * width, size.y / 2, (rng() - 0.5) * depth);
		const turn = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, rng() * Math.PI); // only around y: tilting would poke higher
		const piece = BOX.clone().applyMatrix4(new THREE.Matrix4().compose(spot, turn, size));
		(rng() < RUBBLE_DARK_SHARE ? dark : light).push(piece);
	}

	const rubble = new THREE.Group();
	for (const [pieces, shade] of [[light, 1], [dark, RUBBLE_DARKEN]]) {
		if (pieces.length === 0) continue;
		const geometry = mergeGeometries(pieces);
		pieces.forEach((piece) => piece.dispose()); // copied into the merged one
		const material = new THREE.MeshPhongMaterial({ ...WOOD, color: color.clone().multiplyScalar(shade) });
		rubble.add(new THREE.Mesh(geometry, material));
	}
	return rubble;
}

/**
 * Free a building's GPU memory: materials, plus any geometry that's its own (cottage walls, roof, shards).
 * The box geometry and textures are shared by every building, so they stay (material.dispose() leaves textures alone).
 * @param {THREE.Group} building from createCottage() or createTower()
 */
export function disposeBuilding(building) {
	building.traverse((obj) => {
		if (obj.geometry && obj.geometry !== BOX) obj.geometry.dispose(); // BOX is shared, anything else belongs to this building
		if (obj.material) materialsOf(obj).forEach((material) => material.dispose()); // parts share materials; disposing one twice is harmless
	});
}

/**
 * A box whose texture is the same size no matter how big the box is.
 * A box normally stretches one copy of the texture over each face (UVs go 0 to 1), so a wide wall would get fat boards.
 * Instead, UVs go up to size / TEXTURE_TILE, and the texture repeats past 1.
 */
function createTiledBox(width, height, depth) {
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
		uv.setXY(i, uv.getX(i) * uSize / TEXTURE_TILE, uv.getY(i) * vSize / TEXTURE_TILE);
	}
	return geometry;
}

/**
 * The two triangles that close off the ends of a pitched roof, ridge along z.
 * UVs pick up where the wall's leave off, so the boards run straight up into the triangle.
 * @param {number} span wall length under the triangle
 * @param {number} length distance between the two triangles
 * @param {number} bottom y of the triangles' base (top of the walls)
 * @param {number} top y of their tips (the ridge)
 */
function createGables(span, length, bottom, top) {
	const half = span / 2;
	const z = length / 2;
	const positions = [
		-half, bottom, z,   half, bottom, z,   0, top, z,    // +z end
		half, bottom, -z,   -half, bottom, -z,   0, top, -z, // -z end, other way around so it faces out
	];
	// Each triangle seen from outside: left corner, right corner, tip.
	const triangle = [0, bottom, span, bottom, half, top].map((n) => n / TEXTURE_TILE);

	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
	geometry.setAttribute('uv', new THREE.Float32BufferAttribute([...triangle, ...triangle], 2));
	geometry.computeVertexNormals(); // needed for lighting

	// Only the two triangles are drawn, but for shattering it counts as a solid block (the attic). Numbers = corners above.
	geometry.userData.faces = [[0, 1, 2], [3, 4, 5]];
	geometry.userData.hiddenFaces = [
		[0, 4, 3, 1], // bottom
		[1, 3, 5, 2], // right slope
		[0, 2, 5, 4], // left slope
	];
	return geometry;
}

/**
 * Four posts, from the top of the stone base to the top of the walls.
 * Merged into one geometry, so they're drawn in one go instead of four.
 */
function createCornerBeams(width, depth, height) {
	const beamHeight = height - STONE_HEIGHT;
	// From the middle of the house to the middle of a beam: the wall, plus the bit sticking out, minus half the beam.
	const x = width / 2 + BEAM_OUTSET - BEAM_SIZE / 2;
	const z = depth / 2 + BEAM_OUTSET - BEAM_SIZE / 2;

	const beams = [];
	for (const sideX of [-1, 1]) {
		for (const sideZ of [-1, 1]) {
			const beam = new THREE.BoxGeometry(BEAM_SIZE, beamHeight, BEAM_SIZE);
			beam.translate(sideX * x, STONE_HEIGHT + beamHeight / 2, sideZ * z);
			beams.push(beam);
		}
	}
	return mergeGeometries(beams);
}

/**
 * A door in the middle of one wall: a frame, the door in front of it and a knob. Looks only, it doesn't open.
 * Placed as if it was on the +z wall, then turned around the middle of the house to the side it should be on.
 * @param {number} width walls along x
 * @param {number} depth walls along z
 * @param {number} side 0 = +z, 1 = +x, 2 = -z, 3 = -x (quarter turns)
 * @param {THREE.Material} frameMaterial
 * @returns {THREE.Mesh[]} the parts, to add to the cottage
 */
function createDoor(width, depth, side, frameMaterial) {
	const turn = side * Math.PI / 2;
	const wall = (side % 2 === 0 ? depth : width) / 2; // middle of the house to the wall: z walls for even sides, x walls for odd

	const place = (mesh, x, y, z) => {
		mesh.position.set(x, y, z).applyAxisAngle(Y_AXIS, turn);
		mesh.rotation.y = turn;
		return mesh;
	};

	// All boxes are centered on the wall's surface, so half is inside the wall and the other half sticks out.
	const frame = part(frameMaterial, DOOR_WIDTH + 2 * FRAME_SIZE, DOOR_HEIGHT + FRAME_SIZE, 2 * FRAME_OUTSET);
	const door = new THREE.Mesh(
		createTiledBox(DOOR_WIDTH, DOOR_HEIGHT, 2 * DOOR_OUTSET),
		new THREE.MeshPhongMaterial({ ...WOOD, color: DOOR_COLOR, map: PLANK_TEXTURE })
	);
	const knob = part(new THREE.MeshPhongMaterial({ ...METAL, color: KNOB_COLOR }), 0.1, 0.1, 0.1);

	return [
		place(frame, 0, (DOOR_HEIGHT + FRAME_SIZE) / 2, wall),
		place(door, 0, DOOR_HEIGHT / 2, wall),
		place(knob, DOOR_WIDTH / 2 - 0.15, DOOR_HEIGHT * 0.45, wall + DOOR_OUTSET + 0.05), // on the door, near the right edge, a bit below the middle
	];
}

/**
 * Make a repeating texture by painting on a canvas (so there's no image file to load).
 * @param {(ctx: CanvasRenderingContext2D, size: number, rng: () => number) => void} paint draws it
 * @returns {THREE.CanvasTexture}
 */
function createTexture(paint) {
	const size = 256;
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	paint(canvas.getContext('2d'), size, createRandom(174)); // fixed seed, so it looks the same every time

	const texture = new THREE.CanvasTexture(canvas);
	texture.wrapS = texture.wrapT = THREE.RepeatWrapping; // repeat past 1 instead of smearing the edge pixels
	texture.colorSpace = THREE.SRGBColorSpace; // canvas colors are sRGB; without this they come out washed out
	texture.anisotropy = 4; // keeps it sharper on surfaces seen at a steep angle
	return texture;
}

/** Upright boards. The streaks run the full height and stay inside their board, so it repeats without a visible seam. */
function paintPlanks(ctx, size, rng) {
	let x = 0;
	for (const boardWidth of PLANK_WIDTHS) {
		ctx.fillStyle = grey(220 + rng() * 35); // each board slightly lighter or darker than its neighbors
		ctx.fillRect(x, 0, boardWidth, size);

		// Wood grain: faint dark streaks along the board.
		for (let i = 0; i < 7; i++) {
			ctx.fillStyle = `rgba(0, 0, 0, ${0.04 + rng() * 0.08})`;
			ctx.fillRect(x + rng() * (boardWidth - 3), 0, 1 + rng() * 2, size);
		}

		// Dark gap on the board's left edge.
		ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
		ctx.fillRect(x, 0, 3, size);

		x += boardWidth;
	}
}

/** Roof shingles. On the roof slabs, right on the canvas = downhill, so each row of shingles is a column here. */
function paintShingles(ctx, size, rng) {
	const rows = 4;
	const rowSize = size / rows;
	for (let row = 0; row < rows; row++) {
		const x = row * rowSize;
		let y = rng() * size; // start each row somewhere else so the gaps don't line up

		for (const shingleSize of PLANK_WIDTHS) { // same uneven sizes work here
			const color = grey(195 + rng() * 60);
			// Drawn twice, one texture height apart, so a shingle going off the bottom comes back in at the top.
			for (const top of [y, y - size]) {
				ctx.fillStyle = color;
				ctx.fillRect(x, top, rowSize, shingleSize);
				ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
				ctx.fillRect(x, top, rowSize, 2); // gap to the next shingle
			}
			y = (y + shingleSize) % size;
		}

		// Shadow where this row overlaps the one below it.
		ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
		ctx.fillRect(x + rowSize - 6, 0, 6, size);
	}
}

/** Rows of uneven stones. Rows are 0.5 units tall, so STONE_HEIGHT should be a multiple of that. */
function paintStones(ctx, size, rng) {
	const rows = 4;
	const rowSize = size / rows;
	const mortar = 4; // gap between stones, in pixels
	ctx.fillStyle = grey(110);
	ctx.fillRect(0, 0, size, size); // mortar everywhere, then stones on top

	for (let row = 0; row < rows; row++) {
		let x = rng() * size; // start each row somewhere else so the gaps don't line up

		for (const stoneWidth of STONE_WIDTHS) {
			ctx.fillStyle = grey(185 + rng() * 70);
			// Drawn twice, one texture width apart, so a stone going off the right comes back in on the left.
			for (const left of [x, x - size]) {
				ctx.fillRect(left, row * rowSize, stoneWidth - mortar, rowSize - mortar);
			}
			x = (x + stoneWidth) % size;
		}
	}
}

/** CSS color for a grey, 0 = black, 255 = white. */
function grey(value) {
	const v = Math.floor(value);
	return `rgb(${v}, ${v}, ${v})`;
}

/** One box of the building, scaled to sx * sy * sz. */
function part(material, sx, sy, sz) {
	const mesh = new THREE.Mesh(BOX, material);
	mesh.scale.set(sx, sy, sz);
	return mesh;
}
