// 2d infinite terrain world

import * as THREE from 'three';
import {
	EYE_HEIGHT, WALK_SPEED, SPRINT_SPEED, FOV, SPRINT_FOV, FOV_EASE, JUMP_SPEED, MOUSE_SENSITIVITY,
	GRAPPLE_SPEED, GRAPPLE_FOV, GRAPPLE_STOP, GRAPPLE_KEEP, AIR_DRAG,
	CHUNK_SIZE, VIEW_DISTANCE, CHUNK_MARGIN,
	CITY_NOISE_SCALE, CITY_EMPTY_BELOW, CITY_FULL_ABOVE, HILL_HEIGHT, HILL_SCALE, HILLS_FULL_BELOW, HILLS_GONE_ABOVE, TERRAIN_CELLS,
	MAX_BUILDINGS_PER_CHUNK, BUILDING_GAP, TOWER_CHANCE, COTTAGE, TOWER,
	TARGET_RANGE, MIN_REACH, MAX_REACH, WEAK_SHARD_VOLUME, STRONG_SHARD_VOLUME, MIN_SHARDS, MAX_SHARDS, CLICK_STRENGTH, MAX_BLAST_SPEED,
	THROW_SPEED, BOMB_RADIUS, BOMB_STRENGTH, PC_RAM_GOAL,
} from '../constants.js';
import { breakShards, pickShardSeeds, pickShellSeeds, piecesInReach, volumeInReach } from '../systems/fracture.js';
import { SimplexNoise } from 'three/examples/jsm/math/SimplexNoise.js';
import { createRandom, chunkSeed } from '../systems/random.js';
import { ShardPhysics } from '../systems/surfacePhysics.js';
import { dropFloating } from '../systems/support.js';
import { damageOf, isDestroyed, updateDamage, volumeOfPieces } from '../systems/damage.js';
import { loadState } from '../state.js';
import {
	offerFor, acceptTask, taskBuildingDestroyed, taskBuildingDamaged, taskBombThrown, taskMarkerReached, isTaskDone,
	claimReward, failTask, ramOf, offerText, reminderText, doneText, noTasksText, objectiveText, failedText,
	needsOf, markerTargetOf, townsWanted, setTaskTowns,
} from '../systems/tasks.js';
import { createNpc, TALK_RADIUS } from '../models/npc.js';
import { createRocket, PAD_RADIUS, ROCKET_RADIUS, ROCKET_HEIGHT } from '../models/rocket.js';
import { buyFuel, canBuyFuel, readFuel } from '../systems/fuel.js';
import { createCottage, createTower, disposeBuilding, getSolids, setBuildingHighlight, setBuildingTint, showShards, createRubble } from '../models/building.js';
import { createBeam } from '../models/marker.js';
import { addRuin, isRuined, ruinsIn } from '../systems/ruins.js';
import { TownMap } from '../systems/towns.js';

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const MAX_PITCH = Math.PI / 2 - 0.01; // slightly less than straight up/down so the view can't flip over
const SPAWN_CLEAR_RADIUS = 8; // no buildings this close to the center, so you never spawn inside one (also covers the NPC)
const SPAWN_DROP = 0.05; // you start this far above the ground and drop onto it (see enter())
const THROW_FROM = 0.8; // bombs start this far in front of your eyes: outside your own body (0.4 wide each way)
// Explosions (visual only)
const FLASH_TIME = 0.35;       // seconds a fireball takes to grow and fade out
const FLASH_SIZE = 2.5;        // how big (radius) it gets
const FLASH_COLOR = 0xffaa44;  // orange
const FLASH_LIGHT = 400;       // brightness of the light it gives off at the start
const FLASH_LIGHT_RANGE = 30;  // and how far that light reaches
const BLINK_RATE = 4;          // bomb light blinks per second
// Grapple
const GRAPPLE_COLOR = 0x39ff18;                       // neon green
const GRAPPLE_THICKNESS = 0.03;                       // rope radius (units)
const GRAPPLE_HAND = new THREE.Vector3(0.2, -0.25, -0.3); // where the rope leaves you, in camera space: a bit right, down, ahead
const GRAPPLE_STUCK = 0.3; // got less than this share of a pull step done (something's in the way): let go
// Climbing onto the roof at the end of a pull (roofs stick out past the walls, so you'd bonk your head otherwise)
const MANTLE_BELOW_TOP = 1;  // hooked this close below the top of the walls (or anywhere above) -> climb on
const MANTLE_CLOSE = 3;      // ...and only if you're this close to the hook (not blocked halfway there)
const MANTLE_INWARD = 1;     // you land this far in from the hook, toward the building's middle
const NPC_POSITION = new THREE.Vector3(5, 0, -5); // in front of spawn, off to the right
const ROCKET_POSITION = new THREE.Vector3(-4, 0, 4); // across spawn from the NPC, inside the building-free circle
// Takeoff: you stay where you're standing (under the rocket) and watch it go up, then the screen fades out.
const TAKEOFF_IGNITE = 0.5;   // seconds the flame burns before it lifts off
const TAKEOFF_ACCEL = 6;      // units/s² it speeds up at once it lifts off
const TAKEOFF_FADE_AT = 2.4;  // seconds after pressing L the fade to white starts
const TAKEOFF_FADE_TIME = 1;  // seconds the fade takes, then it's off to space
const SPACE_PAGE = './index.html';
const GRID_SPACING = 2; // visual only distance between the ground grid lines
const SPAWN_FLAT_RADIUS = 15; // ground is flat this close to spawn (the NPC stands here), hills fade in by 2.5x this
// Task markers
const TARGET_NEAREST = 25;  // a hit job's building is at least this far from the NPC (not right next to it)...
const TARGET_FARTHEST = 60; // ...and at most this far: chunks this close to the NPC are always loaded when you're talking to it
const NPC_HEIGHT = 2;       // for where the marker label floats once a task is done and the beam is on the NPC
const MARKER_ABOVE = 1.5;   // the label floats this far above the top of what's marked
const MARKER_EDGE = 0.9;    // off screen, the label sticks this far out toward the screen edge (1 = right at the edge)
const NEIGHBOR_GAP = 6;     // clean job: buildings whose walls are this close to the target's are its neighbors
const ROOF_HOP_MIN = 6;     // roof run: the next roof is the closest one at least this far from the last (not the same spot)
const ON_ROOF_SLACK = 0.5;  // roof run: feet this close below the top of the walls (or higher) and over the footprint = on it
const SCOUT_NEAREST = 120;  // scout: the spot is this far from the NPC...
const SCOUT_FARTHEST = 220; // ...up to this far
const SCOUT_REACH = 4;      // scout: get this close (on the ground) to count
const TOWN_TASK_RADIUS = 400; // town tasks: towns with any chunk this close to the NPC

/** Map key for a chunk, e.g. chunkKey(3, -2) -> "3,-2". */
const chunkKey = (cx, cz) => `${cx},${cz}`;

/** What a task saves about the building it marks: plain numbers only, since it goes into the save (see state.js). */
const targetOf = (b) => ({ cx: b.cx, cz: b.cz, index: b.index, kind: b.kind, x: b.x, y: b.model.position.y, z: b.z, height: b.height });

const SCREEN_CENTER = new THREE.Vector2(0, 0); // the crosshair, in Three.js screen coords (-1..1 on each axis, 0,0 = middle)

// Used for any planet param that isn't passed in to enter().
const DEFAULT_PARAMS = {
	groundColor: 0x4e7a0b, // brown-greenish
	skyColor: 0x87ceeb, //sky blue
	// Each building picks one color from its kind's list. A planet can pass its own lists (e.g. all reds for a desert world).
	cottageColors: [
		0xe0bd85, // pine
		0xd19c5f, // honey
		0xbd7f4f, // cedar
	],
	towerColors: [
		0x8f9ba6, // steel
		0x72879c, // blue steel
		0xb3b8bc, // aluminum
	],
	gravity: 7, // units/s^2 (Earth is 9.8, lower is floatier: higher jumps, slower falling shards)
	seed: 1, // same seed -> same building layout
	name: 'PLANET', // shown in the HUD
};

export class SurfaceWorld {

	/**
	 * @param {THREE.WebGLRenderer} renderer
	 * @param {import('../ui/hud.js').Hud} hud shared HUD, owned by the page (not the world)
	 */

	constructor(renderer, hud) {
		this.renderer = renderer;
		this.hud = hud;
		this.scene = new THREE.Scene();
		this.camera = new THREE.PerspectiveCamera(FOV, window.innerWidth / window.innerHeight, 0.1, 1000);

		this.yaw = 0;   // turn left/right, radians around world Y
		this.pitch = 0; // look up/down, radians around the camera's X

		this.keys = new Set(); // codes of keys currently held down, e.g. 'KeyW'
		this.upSpeed = 0; // units/s, positive = going up (jumping), negative = falling back down
		this.grounded = true; // standing on something (the ground, a roof, rubble), so you can jump
		this.bombs = []; // thrown bombs still flying around: { mesh, body }

		// Loaded chunks, keyed by chunkKey(cx, cz). Each is { cx, cz, buildings }, where buildings holds
		// { model, x, z, width, depth, height }. x/z is the footprint center on the ground, numbers are kept
		// separately from the model so game logic (chunks, collision, destruction) doesn't have to recompute objects.
		this.chunks = new Map();
		this.currentChunk = null; // key of the chunk the player is standing in
		this.physics = null; // made in enter(), holds the broken buildings and their loose shards

		// Aiming: a ray shot from the camera through the crosshair. far = ignore anything past TARGET_RANGE.
		this.raycaster = new THREE.Raycaster();
		this.raycaster.far = TARGET_RANGE;
		this.target = null; // building record under the crosshair, or null
		this.targetPoint = null; // exact world point the crosshair ray hit on it
	}

	/**
	 * Build the world. Called when the player lands on a planet.
	 * @param {object} params planet settings - missing fields fall back to DEFAULT_PARAMS
	 */

	enter(params = {}) {
		const planet = { ...DEFAULT_PARAMS, ...params }; // defaults - ... in js just means use params defined above, overridden by whatever was passed in
		this.planet = planet;
		this.physics = new ShardPhysics(planet.gravity);
		this.hud.setPlanet(planet.name);
		this.hud.setSeed(planet.seed);

		// The saved game (RAM, current task). Loaded fresh on every landing, since the space page may have changed it.
		this.state = loadState();
		this.hud.setRam(ramOf(this.state));
		this.showTask();

		this.scene.background = new THREE.Color(planet.skyColor);
		// Fully fogged by the edge of the loaded area, so chunks popping in/out out there are never seen.
		this.scene.fog = new THREE.Fog(planet.skyColor, 20, VIEW_DISTANCE * CHUNK_SIZE);

		// Soft fill light: sky color from above, ground color bounced from below.
		const hemiLight = new THREE.HemisphereLight(planet.skyColor, planet.groundColor, 2);

		// "Sun": one direction for the whole world, gives objects a lit side and a dark side.
		const sun = new THREE.DirectionalLight(0xffffff, 2); 

		sun.position.set(30, 50, 20); // TODO: replace with relative position to star globally

		this.scene.add(hemiLight, sun);

		// Explosion light: always in the scene, just off (intensity 0) until something blows up. Adding and removing
		// lights instead would make every material rebuild its shader, which stutters.
		this.flashLight = new THREE.PointLight(FLASH_COLOR, 0, FLASH_LIGHT_RANGE);
		this.scene.add(this.flashLight);
		this.flashes = []; // explosion fireballs still fading: { mesh, age }

		// The ground: every chunk gets its own piece of hilly ground (see buildTerrain()), all sharing this material.
		// The faint grid is a texture now, so its lines follow the hills.
		this.groundTexture = createGridTexture();
		this.groundTexture.repeat.set(CHUNK_SIZE / GRID_SPACING, CHUNK_SIZE / GRID_SPACING); // one square per GRID_SPACING
		this.groundTexture.anisotropy = this.renderer.capabilities.getMaxAnisotropy(); // keeps far lines sharp at low angles
		this.groundMaterial = new THREE.MeshPhongMaterial({ color: planet.groundColor, map: this.groundTexture });

		// Smooth noise that decides where the cities are. SimplexNoise shuffles itself with whatever
		// .random() we hand it, so seeding that with the planet seed gives every planet its own city map.
		this.cityNoise = new SimplexNoise({ random: createRandom(planet.seed) });
		this.hillNoise = new SimplexNoise({ random: createRandom(planet.seed + 1) }); // its own, so hills don't follow cities
		// Which towns are where (from the same noise), and the one you're in. See towns.js.
		this.towns = new TownMap({
			seed: planet.seed,
			noiseAt: (cx, cz) => this.chunkNoise(cx, cz),
			hasBuildings: (cx, cz) => this.chunkBuildingCount(cx, cz) > 0,
			countBuildings: (cx, cz) => this.chunkLayout(cx, cz).length,
		});
		this.currentTown = null;

		this.npc = createNpc();
		this.npc.position.copy(NPC_POSITION);
		this.npc.rotation.y = Math.atan2(-NPC_POSITION.x, -NPC_POSITION.z); // turn to face the spawn point (origin)
		this.scene.add(this.npc);
		this.talkZoneCenter = this.npc.userData.talkZone.getWorldPosition(new THREE.Vector3()); // NPC never moves, so compute once
		this.inTalkZone = false;

		// Your parked rocket, solid so you walk around it. Stand in its ring and press L to leave (see tryTakeoff()).
		this.rocket = createRocket();
		this.rocket.position.set(ROCKET_POSITION.x, this.terrainHeight(ROCKET_POSITION.x, ROCKET_POSITION.z), ROCKET_POSITION.z);
		this.scene.add(this.rocket);
		const { x: rx, y: ry, z: rz } = this.rocket.position;
		this.physics.addSolidCylinder(rx, ry, rz, ROCKET_RADIUS, ROCKET_HEIGHT);
		this.inLaunchZone = false;
		this.takeoff = null; // { time, ground, fading } while the takeoff plays
		this.hud.setFuel(readFuel()); // null (hidden) if you didn't arrive from space

		// The task marker: one beam, moved to whatever the task points at (hidden when there's nothing). See updateMarker().
		this.beam = createBeam();
		this.beam.visible = false;
		this.scene.add(this.beam);
		this.tinted = new Map(); // building models tinted for the task right now: model -> 'target' | 'protect'

		// Start in the center of the map, a hair above the ground: starting exactly on it puts you inside Rapier's
		// skin, and then you sink right through.
		this.camera.position.set(0, EYE_HEIGHT + SPAWN_DROP, 0);
		this.upSpeed = 0; // start on the ground, not mid-jump
		this.grounded = true;
		this.grapple = null; // { building, anchor, line, velocity } while hooked onto something
		this.fling = new THREE.Vector3(); // sideways speed left over from a grapple, carries you through the air

		this.yaw = 0;
		this.pitch = 0;

		this.currentChunk = null; // forces updateChunks() to load the starting area
		this.updateChunks();

		this.renderer.domElement.addEventListener('click', this.handleClick);
		document.addEventListener('mousemove', this.handleMouseMove);
		window.addEventListener('keydown', this.handleKeyDown);
		window.addEventListener('keyup', this.handleKeyUp);
		window.addEventListener('blur', this.handleBlur);
	}

	/**
	 * Load every chunk within VIEW_DISTANCE of the player and unload the rest.
	 * Cheap to call every frame: it returns right away unless the player crossed into a new chunk.
	 */
	updateChunks() {
		// Which chunk the player is in. floor (not round/truncate) so -0.5 -> chunk -1, not 0.
		const cx = Math.floor(this.camera.position.x / CHUNK_SIZE);
		const cz = Math.floor(this.camera.position.z / CHUNK_SIZE);
		const key = chunkKey(cx, cz);
		if (key === this.currentChunk) return; // same chunk as last frame, nothing to do
		this.currentChunk = key;
		this.updateTown(cx, cz);

		// Load the square of chunks around the player, remembering which ones should exist.
		const wanted = new Set();
		for (let dx = -VIEW_DISTANCE; dx <= VIEW_DISTANCE; dx++) {
			for (let dz = -VIEW_DISTANCE; dz <= VIEW_DISTANCE; dz++) {
				const k = chunkKey(cx + dx, cz + dz);
				wanted.add(k);
				if (!this.chunks.has(k)) this.loadChunk(cx + dx, cz + dz);
			}
		}

		// Anything loaded that's no longer in that square is too far away now.
		for (const k of this.chunks.keys()) {
			if (!wanted.has(k)) this.unloadChunk(k);
		}
	}

	/**
	 * How built-up the city is at a spot on the ground: 0 = open land, 1 = full downtown.
	 * Nearby spots give similar values, so cities fade in and out smoothly instead of being random static.
	 * @param {number} x world x
	 * @param {number} z world z
	 * @returns {number} density in [0, 1]
	 */
	cityDensity(x, z) {
		const n = this.cityNoise.noise(x / CITY_NOISE_SCALE, z / CITY_NOISE_SCALE); // roughly -1..1
		// smoothstep: 0 below EMPTY, 1 above FULL, an S-curve in between. Without it most of the world would be
		// "medium" (noise hangs around 0); this pushes it toward clear cities and clear open land.
		return THREE.MathUtils.smoothstep(n, CITY_EMPTY_BELOW, CITY_FULL_ABOVE);
	}

	/**
	 * How high the ground is at a spot. Rolling hills out in the open, flat in town (so buildings sit level) and flat
	 * around spawn. Never below 0.
	 * @param {number} x world x
	 * @param {number} z world z
	 * @returns {number} height (units)
	 */
	terrainHeight(x, z) {
		// Two layers of noise: big hills, plus smaller bumps on top (half the size, half as tall).
		const big = this.hillNoise.noise(x / HILL_SCALE, z / HILL_SCALE);
		const small = this.hillNoise.noise(x / (HILL_SCALE / 2) + 100, z / (HILL_SCALE / 2) + 100); // +100: a different spot in the noise
		const hills = (big + small / 2) / 1.5 / 2 + 0.5; // -1.5..1.5 -> 0..1

		// 1 out in the open, 0 in town. From the city noise itself (not cityDensity(), which is already 0 at the edge of
		// town): a chunk counts its buildings at its middle, so its edges can be a bit past where the density hits 0.
		const city = this.cityNoise.noise(x / CITY_NOISE_SCALE, z / CITY_NOISE_SCALE);
		const open = 1 - THREE.MathUtils.smoothstep(city, HILLS_FULL_BELOW, HILLS_GONE_ABOVE);
		const awayFromSpawn = THREE.MathUtils.smoothstep(Math.hypot(x, z), SPAWN_FLAT_RADIUS, SPAWN_FLAT_RADIUS * 2.5);
		return HILL_HEIGHT * hills * open * awayFromSpawn;
	}

	/**
	 * A chunk's piece of ground: a mesh to see, and a matching heightfield so things stand on it. Both come from
	 * terrainHeight(), so neighboring chunks meet up exactly at their shared edge.
	 * @param {number} cx chunk column
	 * @param {number} cz chunk row
	 * @returns {{ mesh: THREE.Mesh, collider: object }}
	 */
	buildTerrain(cx, cz) {
		const n = TERRAIN_CELLS + 1;              // points per side (16 squares need 17 points)
		const step = CHUNK_SIZE / TERRAIN_CELLS;  // distance between points
		const x0 = cx * CHUNK_SIZE;               // the chunk's corner with the smallest x and z
		const z0 = cz * CHUNK_SIZE;

		const positions = new Float32Array(n * n * 3);
		const normals = new Float32Array(n * n * 3);
		const uvs = new Float32Array(n * n * 2);
		const heights = new Float32Array(n * n); // for Rapier: column by column
		const normal = new THREE.Vector3();
		for (let row = 0; row < n; row++) {       // rows go along z
			for (let col = 0; col < n; col++) {   // columns go along x
				const x = col * step;
				const z = row * step;
				const y = this.terrainHeight(x0 + x, z0 + z);
				const i = row * n + col;
				positions.set([x, y, z], i * 3);
				uvs.set([col / TERRAIN_CELLS, row / TERRAIN_CELLS], i * 2);
				heights[col * n + row] = y;

				// Which way is "up" for the ground here: from how steep it is along x and along z. Worked out from the
				// height function itself (not from this chunk's triangles), so both sides of a chunk edge agree and
				// there's no visible seam in the shading.
				const e = step / 2;
				const slopeX = (this.terrainHeight(x0 + x + e, z0 + z) - this.terrainHeight(x0 + x - e, z0 + z)) / (2 * e);
				const slopeZ = (this.terrainHeight(x0 + x, z0 + z + e) - this.terrainHeight(x0 + x, z0 + z - e)) / (2 * e);
				normal.set(-slopeX, 1, -slopeZ).normalize();
				normals.set([normal.x, normal.y, normal.z], i * 3);
			}
		}

		// Two triangles per square, corners counterclockwise seen from above so they face up.
		const indices = [];
		for (let row = 0; row < TERRAIN_CELLS; row++) {
			for (let col = 0; col < TERRAIN_CELLS; col++) {
				const a = row * n + col; // this corner, then the ones +z, +x, and +x+z from it
				const b = a + n;
				const c = a + 1;
				const d = b + 1;
				indices.push(a, b, c, c, b, d);
			}
		}
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
		geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
		geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
		geometry.setIndex(indices);

		const mesh = new THREE.Mesh(geometry, this.groundMaterial);
		mesh.position.set(x0, 0, z0);
		this.scene.add(mesh);

		const center = { x: x0 + CHUNK_SIZE / 2, z: z0 + CHUNK_SIZE / 2 }; // Rapier's heightfield is centered
		const collider = this.physics.addTerrain(heights, TERRAIN_CELLS, CHUNK_SIZE, center);
		return { mesh, collider };
	}

	/**
	 * Where a building's floor goes: the lowest ground under its corners and middle, so it never floats. On a slight
	 * slope the uphill side is a bit buried instead, which looks fine.
	 */
	floorHeight(x, z, width, depth) {
		const w = width / 2;
		const d = depth / 2;
		return Math.min(
			this.terrainHeight(x, z),
			this.terrainHeight(x - w, z - d), this.terrainHeight(x + w, z - d),
			this.terrainHeight(x - w, z + d), this.terrainHeight(x + w, z + d)
		);
	}

	/**
	 * Where one chunk's buildings go and how big they are: numbers only, no meshes, so it's cheap enough to run for
	 * chunks that aren't loaded (the town finder counts buildings with it). Seeded from the planet seed + the chunk's
	 * coords, so a chunk always comes out the same, no matter what order chunks load in.
	 * @param {number} cx chunk column
	 * @param {number} cz chunk row
	 * @returns {{ isTower: boolean, x: number, z: number, width: number, depth: number, height: number }[]}
	 */
	chunkLayout(cx, cz) {
		const layoutRng = createRandom(chunkSeed(this.planet.seed, cx, cz)); // Rng = random number generator
		const between = (min, max) => min + layoutRng() * (max - min); // random number in [min, max)

		// This chunk's square of ground, shrunk by the margin on every side so no building pokes into a neighbor.
		const minX = cx * CHUNK_SIZE + CHUNK_MARGIN;
		const minZ = cz * CHUNK_SIZE + CHUNK_MARGIN;
		const span = CHUNK_SIZE - 2 * CHUNK_MARGIN; // usable side length

		// How many buildings this chunk gets, from the city density at its center.
		const centerDensity = this.cityDensity((cx + 0.5) * CHUNK_SIZE, (cz + 0.5) * CHUNK_SIZE);
		const buildingCount = this.chunkBuildingCount(cx, cz);

		const layout = [];
		// Cap the attempts so a crowded chunk can't loop forever if spots keep getting rejected.
		for (let attempt = 0; attempt < buildingCount * 10 && layout.length < buildingCount; attempt++) {
			// Mostly cottages. Squaring the density keeps towers downtown: half density is only a quarter of the chance.
			const isTower = layoutRng() < TOWER_CHANCE * centerDensity ** 2;
			const size = isTower ? TOWER : COTTAGE;

			const width = between(size.minWidth, size.maxWidth);   // along x
			const depth = between(size.minWidth, size.maxWidth);   // along z

			// Center point, chosen so the whole footprint stays inside the usable square.
			const x = between(minX + width / 2, minX + span - width / 2);
			const z = between(minZ + depth / 2, minZ + span - depth / 2);

			// Towers get taller toward the middle of a city: the tallest allowed height grows with the density right here
			// (sampled per building, not per chunk, so heights don't jump at chunk edges). Cottages are the same everywhere.
			const tallest = isTower
				? THREE.MathUtils.lerp(size.minHeight, size.maxHeight, this.cityDensity(x, z))
				: size.maxHeight;
			const height = between(size.minHeight, tallest);

			// Distance from spawn (the origin) to the nearest point of this footprint.
			const nearestX = THREE.MathUtils.clamp(0, x - width / 2, x + width / 2);
			const nearestZ = THREE.MathUtils.clamp(0, z - depth / 2, z + depth / 2);
			if (Math.hypot(nearestX, nearestZ) < SPAWN_CLEAR_RADIUS) continue; // too close, try another spot

			// Too close to a building already in this chunk? Two boxes are apart if they're apart along x OR along z,
			// so they clash only when both are too close. (Other chunks can't clash, CHUNK_MARGIN keeps them apart.)
			const clashes = layout.some((other) =>
				Math.abs(x - other.x) < (width + other.width) / 2 + BUILDING_GAP &&
				Math.abs(z - other.z) < (depth + other.depth) / 2 + BUILDING_GAP
			);
			if (clashes) continue;
			layout.push({ isTower, x, z, width, depth, height });
		}
		return layout;
	}

	/**
	 * Walked into a different town (or out into the open)? Walking into one shows its name.
	 * @param {number} cx the chunk you're in now
	 * @param {number} cz
	 */
	updateTown(cx, cz) {
		const town = this.towns.townAt(cx, cz);
		if (town === this.currentTown) return;
		this.currentTown = town;
		if (!town) return; // out in the open: nothing to say
		const ruined = ruinsIn(this.state, this.planet.seed, town);
		this.hud.showToast(`Entering ${town.name}`, `${town.size}  ·  ${ruined}/${town.buildings} buildings knocked down`);
	}

	/** @returns {number} the raw city noise (-1..1) at a chunk's middle, for the town finder (see towns.js) */
	chunkNoise(cx, cz) {
		return this.cityNoise.noise((cx + 0.5) * CHUNK_SIZE / CITY_NOISE_SCALE, (cz + 0.5) * CHUNK_SIZE / CITY_NOISE_SCALE);
	}

	/** @returns {number} how many buildings a chunk tries to fit, from the city density at its center */
	chunkBuildingCount(cx, cz) {
		return Math.round(this.cityDensity((cx + 0.5) * CHUNK_SIZE, (cz + 0.5) * CHUNK_SIZE) * MAX_BUILDINGS_PER_CHUNK);
	}

	/**
	 * Build one chunk: its ground, and a model for each building in chunkLayout().
	 * @param {number} cx chunk column
	 * @param {number} cz chunk row
	 */
	loadChunk(cx, cz) {
		const seed = chunkSeed(this.planet.seed, cx, cz);
		// Looks (roof details etc.) get their own stream, separate from the layout's. If they drew from the same one,
		// every style draw would shift the numbers the *next* building gets, so tweaking looks would move the whole city.
		const styleRng = createRandom(seed + 1);
		const chunk = { cx, cz, buildings: [], terrain: this.buildTerrain(cx, cz) };

		for (const { isTower, x, z, width, depth, height } of this.chunkLayout(cx, cz)) {
			// Pick one palette color. random * length gives 0..2.99, floor makes it a whole index 0..2, each equally likely.
			const palette = isTower ? this.planet.towerColors : this.planet.cottageColors;
			const color = new THREE.Color(palette[Math.floor(styleRng() * palette.length)]);
			const model = isTower
				? createTower(width, depth, height, color, styleRng)
				: createCottage(width, depth, height, color, styleRng);
			model.position.set(x, this.floorHeight(x, z, width, depth), z); // the model's feet are at its y = 0
			// kind: for "towers only" tasks. cx, cz, index: which building this is, so a task can find it again after the
			// chunk unloads and comes back (same seed -> same buildings in the same order).
			const building = { model, kind: isTower ? 'tower' : 'cottage', cx, cz, index: chunk.buildings.length, x, z, width, depth, height };
			chunk.buildings.push(building);

			// Knocked down on an earlier visit: rubble instead. The building was still made above, so styleRng moved on
			// the same as always and the buildings after this one look the same as before.
			if (isRuined(this.state, this.planet.seed, building)) {
				disposeBuilding(model);
				building.model = createRubble(width, depth, color, createRandom(chunkSeed(seed, building.index, 1)));
				building.model.position.copy(model.position);
				building.ruined = true; // no collision, can't be aimed at, bombed, hooked or picked for a task
				building.damage = 1;
				this.scene.add(building.model);
				continue;
			}

			this.scene.add(model);
			model.userData.building = building; // so a raycast hit on the model can find its record (same idea as the NPC's talkZone)
			this.physics.addBuilding(building, getSolids(model)); // so you can't walk through it
		}

		this.chunks.set(chunkKey(cx, cz), chunk);
	}

	/**
	 * Remove a chunk's buildings from the scene and free their GPU memory.
	 * @param {string} key the chunk's chunkKey()
	 */
	unloadChunk(key) {
		const chunk = this.chunks.get(key);
		for (const building of chunk.buildings) {
			this.scene.remove(building.model);
			this.physics.removeBuilding(building);
			disposeBuilding(building.model);
		}
		this.scene.remove(chunk.terrain.mesh);
		chunk.terrain.mesh.geometry.dispose(); // not the material: every chunk shares it
		this.physics.removeTerrain(chunk.terrain.collider);
		this.chunks.delete(key);
	}

	/** @param {number} dt seconds since last frame */

	update(dt) {
		if (this.takeoff) { // leaving: the takeoff plays, and nothing else moves
			this.updateTakeoff(dt);
			return;
		}

		// WASD as a direction relative to the camera, where -Z is forward and +X is right.
		const move = new THREE.Vector3();
		if (this.keys.has('KeyW')) move.z -= 1;
		if (this.keys.has('KeyS')) move.z += 1;
		if (this.keys.has('KeyA')) move.x -= 1;
		if (this.keys.has('KeyD')) move.x += 1;

		const moving = move.lengthSq() > 0 && !this.hud.isDialogOpen; // no walking while the dialog is up
		const sprinting = moving && !this.grapple && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'));
		// Hooked: the rope pulls you straight at the anchor. Space lets go early, with a jump on top of your speed.
		if (this.grapple && this.keys.has('Space') && !this.hud.isDialogOpen) {
			this.releaseGrapple();
			this.upSpeed += JUMP_SPEED;
		}
		const zipping = this.grapple ? this.pullGrapple(move, dt) : false; // false once you get there (it lets go)

		if (!zipping) {
			if (moving) {
				move.normalize(); // so diagonals aren't faster
				move.applyAxisAngle(Y_AXIS, this.yaw); // rotate into world space to match where you're facing
				move.multiplyScalar((sprinting ? SPRINT_SPEED : WALK_SPEED) * dt); // now it's how far to go this frame
			}

			// Jumping: space gives you an upward speed, the planet's gravity takes it away, until you land on something.
			// Same JUMP_SPEED everywhere, so low gravity planets send you higher (height = JUMP_SPEED^2 / (2 * gravity)).
			if (this.grounded && this.keys.has('Space') && !this.hud.isDialogOpen) this.upSpeed = JUMP_SPEED;
			this.upSpeed -= this.planet.gravity * dt; // gravity changes the speed...
			move.y = this.upSpeed * dt;               // ...and the speed changes the height

			// Speed left over from a grapple keeps carrying you, fading a bit every second (walking adds on top).
			move.addScaledVector(this.fling, dt);
			this.fling.multiplyScalar(Math.exp(-AIR_DRAG * dt)); // same fade no matter the frame rate, like the FOV
		}

		// Rapier moves the player as far as it can go: it stops at walls (sliding along them), roofs, rubble, the ground.
		const feet = this.camera.position.clone();
		feet.y -= EYE_HEIGHT;
		const { moved, grounded } = this.physics.movePlayer(feet, move);
		if (moving || zipping || !grounded) {	// the player is permitted to move
			console.log("valid event");
			console.log(moving, this.grapple, !grounded);
			this.camera.position.set(feet.x, feet.y + EYE_HEIGHT, feet.z);
		}
		this.grounded = grounded;
		if (grounded && this.upSpeed < 0) this.upSpeed = 0;                  // standing on something: stop falling
		if (this.upSpeed > 0 && moved.y < move.y - 0.001) this.upSpeed = 0; // bumped your head going up: start falling
		if (grounded) this.fling.set(0, 0, 0); // landing stops the flying, no sliding
		// Pulled into something (often the roof sticking out over your head): climb on if you're at the top, otherwise
		// let go, no fling. (moved is Rapier's plain {x, y, z}, not a THREE vector, so no .length())
		if (zipping && Math.hypot(moved.x, moved.y, moved.z) < move.length() * GRAPPLE_STUCK && !this.mantle()) {
			this.releaseGrapple(false);
		}

		// Sprinting widens the view, zipping along the rope even more. It slides there a bit each frame instead of
		// jumping (1 - e^(-k*dt) is the same slide no matter the frame rate).
		const fov = zipping ? GRAPPLE_FOV : sprinting ? SPRINT_FOV : FOV;
		if (Math.abs(this.camera.fov - fov) > 0.01) {
			this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-FOV_EASE * dt));
			this.camera.updateProjectionMatrix();
		}

		this.updateChunks();
		this.physics.step(dt);
		this.time = (this.time ?? 0) + dt; // seconds on this planet, for blinking
		this.updateBombs();
		this.updateFlashes(dt);
		this.updateTarget();

		// Standing inside the NPC's blue ring? (distance on the ground only, ignoring height)
		const dx = this.camera.position.x - this.talkZoneCenter.x;
		const dz = this.camera.position.z - this.talkZoneCenter.z;
		this.inTalkZone = Math.hypot(dx, dz) < TALK_RADIUS;
		// Standing in the rocket's ring? Same idea.
		const rdx = this.camera.position.x - this.rocket.position.x;
		const rdz = this.camera.position.z - this.rocket.position.z;
		this.inLaunchZone = Math.hypot(rdx, rdz) < PAD_RADIUS;
		const prompt = this.inTalkZone ? 'Press E to talk' : this.inLaunchZone ? 'Press L to take off' : null;
		this.hud.setPrompt(this.hud.isDialogOpen ? null : prompt);

		// 'YXZ' = turn (yaw) first, then tilt (pitch), so looking up/down never tips the horizon sideways.

		this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
		this.updateGrappleLine(); // after the camera's final spot and turn, so the rope stays stuck to your hand
		this.checkMarkerReached();
		this.updateMarker(); // after the camera too, so the label sits right on the beam
	}

	/** Q: hook onto the highlighted building at the spot you're aiming at, or let go if already hooked. */
	toggleGrapple() {
		if (this.grapple) {
			this.releaseGrapple();
			return;
		}
		if (!this.target) return; // nothing highlighted, nothing to hook onto

		// A thin cylinder, not a THREE.Line: WebGL draws lines 1 pixel wide no matter what. It's 1 unit long, standing
		// up along y; updateGrappleLine() stretches and turns it to reach from hand to anchor every frame.
		// Basic material = no lighting, so it glows the same flat green from every side. No fog, so it stays bright far off.
		const geometry = new THREE.CylinderGeometry(GRAPPLE_THICKNESS, GRAPPLE_THICKNESS, 1, 6); // 6 sides is plenty this thin
		const line = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: GRAPPLE_COLOR, fog: false }));
		this.scene.add(line);
		// clone: targetPoint gets overwritten every frame as you look around, the anchor has to stay put
		// velocity: how fast the rope is pulling you, saved so you keep flying that way when you let go
		this.grapple = { building: this.target, anchor: this.targetPoint.clone(), line, velocity: new THREE.Vector3() };
	}

	/**
	 * Hooked: one frame of getting pulled straight at the anchor, full speed right away, no gravity.
	 * Getting there lets go, and you keep flying.
	 * @param {THREE.Vector3} move gets overwritten with this frame's step, in world space
	 * @param {number} dt seconds since last frame
	 * @returns {boolean} true if still being pulled
	 */
	pullGrapple(move, dt) {
		const toAnchor = this.grapple.anchor.clone().sub(this.camera.position);
		const left = toAnchor.length() - GRAPPLE_STOP; // how much farther to go
		if (left <= 0) { // made it
			if (this.mantle()) return false; // hooked near the top: climb onto the roof
			this.releaseGrapple();
			this.upSpeed += JUMP_SPEED; // otherwise hop at the end
			return false;
		}
		toAnchor.normalize(); // just the direction now (length 1)
		this.grapple.velocity.copy(toAnchor).multiplyScalar(GRAPPLE_SPEED);
		move.copy(toAnchor).multiplyScalar(Math.min(GRAPPLE_SPEED * dt, left)); // last step only goes the rest of the way
		this.upSpeed = 0;
		return true;
	}

	/**
	 * End of a pull near the top of a building: put the player up on its roof, like climbing over a ledge.
	 *
	 *        ___ roof ___          1. a spot MANTLE_INWARD in from the hook, toward the building's middle
	 *       /      ↓ 2    \        2. look straight down from high above it for the roof (or whatever's there)
	 *      /   you go here \       3. stand there
	 *     ✕ hook
	 *     |   building     |
	 *
	 * @returns {boolean} true if it climbed you up (and let go of the rope), false if this wasn't a climb
	 */
	mantle() {
		const { anchor, building } = this.grapple;
		const wallTop = building.model.position.y + building.height;
		if (anchor.y < wallTop - MANTLE_BELOW_TOP) return false;                    // hooked too low on the wall
		if (this.camera.position.distanceTo(anchor) > MANTLE_CLOSE) return false;   // blocked far from the hook

		// Toward the middle of the building, flat (no up/down), but not past the middle on small buildings.
		const inward = new THREE.Vector3(building.x - anchor.x, 0, building.z - anchor.z);
		inward.setLength(Math.min(MANTLE_INWARD, inward.length()));
		const x = anchor.x + inward.x;
		const z = anchor.z + inward.z;

		// High enough to start above any roof (cottage ridges and roof boxes are only a few units up).
		const top = this.physics.surfaceBelow(x, wallTop + 10, z, 20);
		if (top === null || top < wallTop - MANTLE_BELOW_TOP) return false; // no roof there (blown off?): normal ending

		this.releaseGrapple(false);
		this.camera.position.set(x, top + SPAWN_DROP + EYE_HEIGHT, z); // a hair above it, like spawning (see enter())
		this.upSpeed = 0;
		this.fling.set(0, 0, 0);
		return true;
	}

	/**
	 * Let go of the rope.
	 * @param {boolean} keepMomentum keep flying the way you were pulled (some of that speed, GRAPPLE_KEEP)
	 */
	releaseGrapple(keepMomentum = true) {
		if (!this.grapple) return;
		if (keepMomentum) {
			const v = this.grapple.velocity.clone().multiplyScalar(GRAPPLE_KEEP);
			this.fling.set(v.x, 0, v.z); // sideways part: fades in the air (AIR_DRAG)
			this.upSpeed = v.y;          // up/down part: gravity takes care of it, like a jump
		}
		this.scene.remove(this.grapple.line);
		this.grapple.line.geometry.dispose();
		this.grapple.line.material.dispose();
		this.grapple = null;
	}

	/** Move the rope's ends: one at your hand (follows the camera), one at the anchor. */
	updateGrappleLine() {
		if (!this.grapple) return;
		this.camera.updateMatrixWorld(); // the camera just moved/turned this frame, refresh before using it
		const hand = this.camera.localToWorld(GRAPPLE_HAND.clone()); // camera space -> world space
		const { anchor, line } = this.grapple;
		const toAnchor = anchor.clone().sub(hand);
		const length = toAnchor.length();
		line.position.copy(hand).addScaledVector(toAnchor, 0.5);                 // the cylinder's middle goes halfway between
		line.scale.set(1, length, 1);                                            // stretch 1 unit long -> the full distance
		line.quaternion.setFromUnitVectors(Y_AXIS, toAnchor.divideScalar(length)); // turn its "up" to point at the anchor
	}

	/** Find the building under the crosshair (within TARGET_RANGE) and highlight it. */
	updateTarget() {
		// Every loaded building's model, to test the ray against.
		const models = [];
		for (const chunk of this.chunks.values()) {
			for (const building of chunk.buildings) if (!building.ruined) models.push(building.model); // rubble isn't a target
		}

		this.raycaster.setFromCamera(SCREEN_CENTER, this.camera); // ray starts at the camera, points through the crosshair
		// true = also test the parts inside each group. Hits come back sorted nearest first, so [0] is what you see.
		const hit = this.raycaster.intersectObjects(models, true)[0];
		// The ray hits a part (walls, roof...), its parent is the building's group, which holds the record.
		const target = hit ? hit.object.parent.userData.building : null;
		this.targetPoint = hit ? hit.point : null; // updated every frame, even on the same building, for shatter()

		if (target === this.target) return; // still aiming at the same thing, nothing to change
		if (this.target) setBuildingHighlight(this.target.model, false);
		if (target) setBuildingHighlight(target.model, true);
		this.target = target;
	}

	// Arrow functions so this still means the world when the browser calls them as event listeners.
	handleClick = () => {
		if (this.takeoff) return; // no bombs from the launch pad
		if (document.pointerLockElement !== this.renderer.domElement) {
			this.renderer.domElement.requestPointerLock(); // first click: hides cursor, gives raw mouse movement. Esc releases.
			return;
		}
		this.throwBomb(); // mouse already captured: a click throws a bomb
	};

	/** Throw a bomb from just in front of your eyes, toward where you're looking. Rapier's gravity makes it arc. */
	throwBomb() {
		this.camera.updateMatrixWorld(); // so the look direction below is this frame's, not last frame's
		const look = this.camera.getWorldDirection(new THREE.Vector3());
		const start = this.camera.position.clone().addScaledVector(look, THROW_FROM);

		const mesh = new THREE.Mesh(
			new THREE.SphereGeometry(BOMB_RADIUS, 16, 12),
			new THREE.MeshPhongMaterial({ color: 0x222222, shininess: 80 })
		);
		mesh.position.copy(start);
		this.scene.add(mesh);
		const body = this.physics.addBall(start, look.multiplyScalar(THROW_SPEED), BOMB_RADIUS);
		this.bombs.push({ mesh, body });

		// A bomb budget task counts every throw; one past the budget fails it.
		this.showTask(taskBombThrown(this.state, this.planet.seed));
	}

	/** Blow up the bombs that hit a building or the ground since last frame, move the rest's meshes to their bodies. */
	updateBombs() {
		// Find what every bomb hit first: an explosion rebuilds that building's physics, which could mess up the
		// lookup for a second bomb that hit it in the same frame.
		const hits = this.bombs.map((bomb) => this.physics.buildingTouching(bomb.body) ?? this.physics.groundTouching(bomb.body));
		this.bombs = this.bombs.filter((bomb, i) => {
			if (hits[i]) {
				this.explode(bomb, hits[i] === true ? null : hits[i]); // true = the ground
				return false; // gone
			}
			const p = bomb.body.translation();
			bomb.mesh.position.set(p.x, p.y, p.z);
			const on = Math.sin(this.time * BLINK_RATE * 2 * Math.PI) > 0; // on half the time
			bomb.mesh.material.emissive.setHex(on ? 0xff2200 : 0x000000); // red light on the bomb
			return true;
		});
	}

	/** A fireball (and a burst of light) where something blew up. */
	addFlash(point) {
		const mesh = new THREE.Mesh(
			new THREE.SphereGeometry(1, 16, 12),
			// Basic = not lit by anything, it's the light. No fog, so it stays bright from far away.
			new THREE.MeshBasicMaterial({ color: FLASH_COLOR, transparent: true, depthWrite: false, fog: false })
		);
		mesh.position.copy(point);
		this.scene.add(mesh);
		this.flashes.push({ mesh, age: 0 });
		this.flashLight.position.copy(point);
	}

	/** Grow and fade the fireballs, dim the light, and remove fireballs that are done. */
	updateFlashes(dt) {
		let brightest = 0;
		this.flashes = this.flashes.filter((flash) => {
			flash.age += dt;
			const t = flash.age / FLASH_TIME; // 0 at the bang, 1 when it's gone
			if (t >= 1) {
				this.scene.remove(flash.mesh);
				flash.mesh.geometry.dispose();
				flash.mesh.material.dispose();
				return false;
			}
			const grow = 1 - (1 - t) ** 3; // fast at first, then slows down
			flash.mesh.scale.setScalar(0.3 + (FLASH_SIZE - 0.3) * grow);
			flash.mesh.material.opacity = 1 - t;
			brightest = Math.max(brightest, (1 - t) ** 2);
			return true;
		});
		this.flashLight.intensity = FLASH_LIGHT * brightest;
	}

	/**
	 * The bomb is gone, and things break right where it was.
	 * @param {object} bomb
	 * @param {object|null} building the one it hit, or null if it hit the ground: then every building in reach breaks
	 */
	explode(bomb, building) {
		const p = bomb.body.translation();
		const point = new THREE.Vector3(p.x, p.y, p.z);
		this.scene.remove(bomb.mesh);
		bomb.mesh.geometry.dispose();
		bomb.mesh.material.dispose();
		this.physics.removeBody(bomb.body); // before shatter(), so new shards don't start out stuck on it
		this.addFlash(point);
		if (building) {
			this.shatter(building, point, BOMB_STRENGTH);
			return;
		}

		// Hit the ground: anything whose box is within the blast's reach breaks (same reach shatter() uses).
		const reach = THREE.MathUtils.lerp(MIN_REACH, MAX_REACH, THREE.MathUtils.clamp(BOMB_STRENGTH, 0, 1));
		const box = new THREE.Box3();
		for (const chunk of this.chunks.values()) {
			for (const b of chunk.buildings) {
				if (b.ruined) continue; // already rubble
				const floor = b.model.position.y;
				box.min.set(b.x - b.width / 2, floor, b.z - b.depth / 2);
				box.max.set(b.x + b.width / 2, floor + b.height, b.z + b.depth / 2);
				if (box.distanceToPoint(point) <= reach) this.shatter(b, point, BOMB_STRENGTH);
			}
		}
	}

	/**
	 * Break a building into shards around the spot that got hit, can be done again and again. The broken
	 * shards fall, and so does anything no longer connected to the ground. What's left keeps standing.
	 * @param {object} building record from this.chunks
	 * @param {THREE.Vector3} worldPoint where the crosshair ray hit it
	 * @param {number} strength how hard the hit is, 0..1. Stronger -> breaks farther, into more shards
	 */
	shatter(building, worldPoint, strength) {
		// Shard math happens in the building's own space (feet at 0,0,0), same as its parts.
		if (this.grapple?.building === building) this.releaseGrapple(); // what you're hooked onto just broke
		const impact = building.model.worldToLocal(worldPoint.clone()); // clone: worldToLocal overwrites what it's given
		if (!building.shards) { // first hit: the whole building is one piece that's still standing
			building.shards = [{ broken: false, pieces: getSolids(building.model) }];
			building.startVolume = volumeOfPieces(building.shards[0].pieces); // what 0% damage looks like
		}

		// Slide between the min and max by strength (clamped so something like 1.5 can't go past the max).
		const power = THREE.MathUtils.clamp(strength, 0, 1);
		const reach = THREE.MathUtils.lerp(MIN_REACH, MAX_REACH, power);

		// More building in reach -> more to break -> more shards, and stronger hits also make smaller shards.
		const pieces = piecesInReach(building.shards, impact, reach);
		const shardVolume = THREE.MathUtils.lerp(WEAK_SHARD_VOLUME, STRONG_SHARD_VOLUME, power);
		const shardCount = Math.round(THREE.MathUtils.clamp(volumeInReach(pieces, impact, reach) / shardVolume, MIN_SHARDS, MAX_SHARDS));

		const seeds = pickShardSeeds(pieces, impact, shardCount, reach);
		const standing = building.shards.find((shard) => !shard.broken);
		const shards = breakShards(building.shards, impact, reach, seeds, pickShellSeeds(impact, reach));
		building.shards = dropFloating(shards, standing); // parts left hanging in the air break off too
		showShards(building.model, building.shards);
		const wasDestroyed = isDestroyed(building);
		updateDamage(building); // once per hit, remembered on the building
		const seed = this.planet.seed;
		let failed = taskBuildingDamaged(this.state, building, damageOf(building), seed); // clean job: was it a neighbor?
		if (!wasDestroyed && isDestroyed(building)) { // this hit knocked it down: counts once, never again
			addRuin(this.state, seed, building); // stays knocked down: comes back as rubble next time its chunk loads
			if (!failed) failed = taskBuildingDestroyed(this.state, building, seed);
		}
		if (failed || this.state.task) this.showTask(failed); // progress or a fail changed the goal line

		// New shards start flying away from the hit, the standing part gets rebuilt.
		this.physics.sync(building, { center: impact, reach, speed: MAX_BLAST_SPEED * power });
	}

	handleMouseMove = (event) => {
		if (document.pointerLockElement !== this.renderer.domElement) return; // only look while mouse is captured

		// Mouse right -> turn right (negative yaw). Mouse up -> look up (positive pitch).
		this.yaw -= event.movementX * MOUSE_SENSITIVITY;
		this.pitch -= event.movementY * MOUSE_SENSITIVITY;
		this.pitch = THREE.MathUtils.clamp(this.pitch, -MAX_PITCH, MAX_PITCH);
	};

	// event.code is the physical key, so WASD works on any keyboard layout hopefully but everyone should be on WASD so it's chill
	handleKeyDown = (event) => {
		this.keys.add(event.code);
		if (this.takeoff) return; // no controls while taking off
		if (event.code === 'KeyE' && !event.repeat && this.inTalkZone && !this.hud.isDialogOpen) {
			this.openTalk();
		}
		// Debug: F breaks whatever you're aiming at right away (what clicking did before bombs).
		if (event.code === 'KeyF' && !event.repeat && this.target) this.shatter(this.target, this.targetPoint, CLICK_STRENGTH);
		if (event.code === 'KeyQ' && !event.repeat && !this.hud.isDialogOpen) this.toggleGrapple();

		if (event.code === 'KeyL' && !event.repeat && this.inLaunchZone && !this.hud.isDialogOpen) this.tryTakeoff();
	};
	handleKeyUp = (event) => this.keys.delete(event.code);
	handleBlur = () => this.keys.clear(); // if window lost focus: forget held keys so you don't keep walking

	/** Open the NPC dialog: free the mouse so the box can be clicked; closing it puts you back in the game. */
	openTalk() {
		this.keys.clear(); // stop walking
		document.exitPointerLock();
		const { state } = this;
		const seed = this.planet.seed;
		const task = state.task;

		// Finished: hand over the RAM.
		if (task && isTaskDone(task)) {
			const gb = claimReward(state, seed);
			this.hud.setRam(ramOf(state));
			this.showTask();
			this.talk({ text: doneText(task), detail: `+${gb} GB  →  RAM ${ramOf(state)} / ${PC_RAM_GOAL} GB` });
			return;
		}

		// Still working on it: a reminder.
		if (task) {
			this.talk({ text: reminderText(task) });
			return;
		}

		// Free: offer the planet's next task, if it has any left. Some need buildings near the NPC to mark.
		const candidates = this.targetCandidates();
		const towns = this.taskTowns();
		const offer = offerFor(state, seed, candidates.length > 0, towns.length >= 3);
		if (offer) this.fillTargets(offer, candidates, towns);
		if (!offer) {
			this.talk({ text: noTasksText(seed) });
			return;
		}
		this.talk({
			text: offerText(offer, state, seed),
			detail: `Reward: ${offer.reward} GB RAM`,
			buttons: [
				{ label: 'Accept', onClick: () => { acceptTask(state, offer, seed); this.showTask(); } },
				{ label: 'Not now' },
			],
		});
	}

	/**
	 * Show an NPC dialog, with a "trade RAM for fuel" button added when you can afford it. Closing it puts you back
	 * in the game.
	 * @param {{ text: string, detail?: string, buttons?: object[] }} options same as hud.openDialog()
	 */
	talk({ text, detail = null, buttons = [{ label: 'OK' }] }) {
		const trade = canBuyFuel(this.state) ? [{ label: 'Trade 1 GB for fuel', onClick: () => this.tradeFuel() }] : [];
		this.hud.openDialog({
			text,
			detail,
			buttons: [...buttons, ...trade],
			onClose: () => this.renderer.domElement.requestPointerLock(),
		});
	}

	/** Pay 1 GB for fuel (see fuel.js) and say how it went. */
	tradeFuel() {
		const added = buyFuel(this.state, this.planet.seed);
		const fuel = readFuel();
		this.hud.setRam(ramOf(this.state));
		this.hud.setFuel(fuel);
		this.talk({
			text: `"Pleasure doing business. That's ${Math.round(added)} more fuel in your tank."`,
			detail: `−1 GB  →  RAM ${ramOf(this.state)} / ${PC_RAM_GOAL} GB  ·  ⛽ ${Math.round(fuel.fuelLevel)} / ${fuel.maxFuelLevel}`,
		});
	}

	/** L in the rocket's ring: take off, but first warn that leaving fails a task you haven't handed in. */
	tryTakeoff() {
		const task = this.state.task;
		if (!task) {
			this.startTakeoff();
			return;
		}
		this.keys.clear();
		document.exitPointerLock(); // free the mouse for the buttons
		const why = isTaskDone(task) ? "You haven't handed in your task yet." : "Your task isn't done yet.";
		this.hud.openDialog({
			text: `${why} Leaving now fails it.`,
			buttons: [{ label: 'Take off', onClick: () => this.startTakeoff() }, { label: 'Stay' }],
			onClose: () => this.renderer.domElement.requestPointerLock(),
		});
	}

	/** Point of no return: fail any task (leaving does that), then play the takeoff (updateTakeoff()) and go to space. */
	startTakeoff() {
		// The task fails here, not in exit(): the page just changes, so exit() never gets to run.
		failTask(this.state, this.planet.seed);
		if (this.grapple) this.releaseGrapple(false);
		this.keys.clear();
		this.hud.setPrompt(null);
		this.hud.setObjective(null);
		this.hud.setMarker(null);
		this.beam.visible = false;

		this.takeoff = { time: 0, ground: this.rocket.position.y, fading: false };
		this.rocket.userData.flame.visible = true;
		this.rocket.userData.pad.visible = false; // the ring is part of the rocket, so it would fly up with it
	}

	/** One frame of the takeoff: the rocket lifts off speeding up while you watch from below, then fade out and leave. */
	updateTakeoff(dt) {
		const takeoff = this.takeoff;
		takeoff.time += dt;
		const flying = Math.max(0, takeoff.time - TAKEOFF_IGNITE); // seconds since it left the ground (0 until then)
		this.rocket.position.y = takeoff.ground + 0.5 * TAKEOFF_ACCEL * flying * flying; // height = a t² / 2
		this.rocket.userData.flame.scale.y = 1 + flying; // the flame gets longer as it climbs

		// You don't move, the camera just turns to keep the rocket's middle in view.
		const { x, y, z } = this.rocket.position;
		this.camera.lookAt(x, y + ROCKET_HEIGHT / 2, z);

		if (takeoff.time >= TAKEOFF_FADE_AT && !takeoff.fading) {
			takeoff.fading = true;
			this.hud.fadeToWhite(TAKEOFF_FADE_TIME, () => this.goToSpace());
		}
	}

	/** Off to the space page (it puts the ship back where it was from what it saved when you landed). */
	goToSpace() {
		window.location.assign(SPACE_PAGE);
	}

	/**
	 * Buildings a hit job can mark: standing, between TARGET_NEAREST and TARGET_FARTHEST from the NPC.
	 * Sorted by chunk and index, so the same pick number gives the same building no matter what order chunks loaded in.
	 * @returns {object[]} building records
	 */
	targetCandidates() {
		const list = [];
		for (const chunk of this.chunks.values()) {
			for (const b of chunk.buildings) {
				const distance = Math.hypot(b.x - NPC_POSITION.x, b.z - NPC_POSITION.z);
				if (distance >= TARGET_NEAREST && distance <= TARGET_FARTHEST && !isDestroyed(b)) list.push(b);
			}
		}
		return list.sort((a, b) => a.cx - b.cx || a.cz - b.cz || a.index - b.index);
	}

	/**
	 * Fill in what a task needs from the world (see `needs` in tasks.js). All picks come from offer.pick and sorted
	 * lists, so the same task always gets the same buildings / spot.
	 * @param {object} offer from offerFor()
	 * @param {object[]} candidates from targetCandidates()
	 * @param {object[]} towns from taskTowns()
	 */
	fillTargets(offer, candidates, towns) {
		const needs = needsOf(offer);
		if (!needs) return;
		if (needs === 'towns') {
			// One town: any of them (by pick). A few: the closest ones, so the tour isn't all over the map.
			const count = townsWanted(offer);
			const picked = count === 1 ? [towns[Math.floor(offer.pick * towns.length)]] : towns.slice(0, count);
			setTaskTowns(offer, picked.map((town) => ({
				...town, chunks: [...town.chunks], y: this.terrainHeight(town.x, town.z), // Set -> list, so it saves
			})));
			return;
		}
		if (needs === 'spot') {
			offer.target = this.scoutSpot(offer.pick);
			return;
		}
		// A clean job is only a challenge with neighbors around, so pick from the buildings that have some (if any do).
		const crowded = needs === 'neighbors' ? candidates.filter((b) => this.neighborsOf(b).length > 0) : [];
		const pool = crowded.length > 0 ? crowded : candidates;
		const first = pool[Math.floor(offer.pick * pool.length)];
		offer.target = targetOf(first);
		if (needs === 'neighbors') {
			offer.neighbors = this.neighborsOf(first).map(targetOf);
		}
		if (needs === 'roofs') {
			// Hop from roof to roof: each next one is the closest that isn't right on top of the last.
			const roofs = [first];
			while (roofs.length < offer.goal) {
				const last = roofs[roofs.length - 1];
				const gap = (b) => Math.hypot(b.x - last.x, b.z - last.z);
				const next = candidates
					.filter((b) => !roofs.includes(b) && gap(b) >= ROOF_HOP_MIN)
					.sort((a, b) => gap(a) - gap(b))[0];
				if (!next) break; // ran out: a shorter run
				roofs.push(next);
			}
			offer.targets = roofs.map(targetOf);
			offer.goal = roofs.length;
			delete offer.target; // roof runs use the list (markerTargetOf picks the current one)
		}
	}

	/**
	 * Towns a town task can send you to: within TOWN_TASK_RADIUS of the NPC, not the one you landed in (go somewhere
	 * new), nearest first. Only from the noise, so it's the same list every time.
	 * @returns {object[]} towns from TownMap
	 */
	taskTowns() {
		const home = this.towns.townAt(Math.floor(NPC_POSITION.x / CHUNK_SIZE), Math.floor(NPC_POSITION.z / CHUNK_SIZE));
		return this.towns.townsNear(NPC_POSITION.x, NPC_POSITION.z, TOWN_TASK_RADIUS).filter((town) => town !== home);
	}

	/**
	 * Buildings whose walls are within NEIGHBOR_GAP of this one's (gap between the two footprints).
	 * @param {object} building record
	 * @returns {object[]} records, sorted like targetCandidates()
	 */
	neighborsOf(building) {
		const list = [];
		for (const chunk of this.chunks.values()) {
			for (const b of chunk.buildings) {
				if (b === building || b.ruined) continue; // rubble has nothing left to protect
				const gapX = Math.abs(b.x - building.x) - (b.width + building.width) / 2;
				const gapZ = Math.abs(b.z - building.z) - (b.depth + building.depth) / 2;
				if (Math.max(gapX, gapZ) <= NEIGHBOR_GAP) list.push(b);
			}
		}
		return list.sort((a, b) => a.cx - b.cx || a.cz - b.cz || a.index - b.index);
	}

	/**
	 * A scout spot: SCOUT_NEAREST..SCOUT_FARTHEST from the NPC, out in the open (no buildings) if one is found.
	 * Only uses the noise (no chunks), so it works anywhere, even far past what's loaded.
	 * @param {number} pick 0..1, seeds the search
	 * @returns {{ x: number, y: number, z: number, height: number }}
	 */
	scoutSpot(pick) {
		const rng = createRandom(Math.floor(pick * 2 ** 31));
		let spot = null;
		for (let tries = 0; tries < 24; tries++) {
			const angle = rng() * Math.PI * 2;
			const distance = THREE.MathUtils.lerp(SCOUT_NEAREST, SCOUT_FARTHEST, rng());
			const x = NPC_POSITION.x + Math.cos(angle) * distance;
			const z = NPC_POSITION.z + Math.sin(angle) * distance;
			spot = { x, y: this.terrainHeight(x, z), z, height: 0 };
			if (this.cityDensity(x, z) === 0) break; // open land: good. Otherwise keep the last try if none are
		}
		return spot;
	}

	/** Roof run / scout: standing where the marker is counts, and the marker moves on (or back to the NPC). */
	checkMarkerReached() {
		const task = this.state.task;
		if (!task || isTaskDone(task)) return;
		const target = markerTargetOf(task);
		const feet = this.camera.position.y - EYE_HEIGHT;
		let reached = false;
		if (task.type === 'rooftop') {
			const b = this.buildingAt(target);
			reached = !!b && this.grounded
				&& feet >= b.model.position.y + b.height - ON_ROOF_SLACK
				&& Math.abs(this.camera.position.x - b.x) <= b.width / 2 + ON_ROOF_SLACK
				&& Math.abs(this.camera.position.z - b.z) <= b.depth / 2 + ON_ROOF_SLACK;
		}
		if (task.type === 'scout') {
			reached = Math.hypot(this.camera.position.x - target.x, this.camera.position.z - target.z) <= SCOUT_REACH;
		}
		if (reached) {
			taskMarkerReached(this.state);
			this.showTask();
		}
	}

	/**
	 * The loaded building a target points at.
	 * @param {{ cx: number, cz: number, index: number }} target
	 * @returns {object|null} its record, or null if its chunk isn't loaded right now
	 */
	buildingAt(target) {
		return this.chunks.get(chunkKey(target.cx, target.cz))?.buildings[target.index] ?? null;
	}

	/**
	 * Point the beam, the orange tint and the HUD label at what the task needs: the marked building, or the NPC
	 * once the task is done. Called every frame.
	 */
	updateMarker() {
		const task = this.state.task;
		const npcSpot = { x: NPC_POSITION.x, y: NPC_POSITION.y, z: NPC_POSITION.z, height: NPC_HEIGHT };
		const spot = !task ? null : isTaskDone(task) ? npcSpot : markerTargetOf(task); // plain { x, y, z, height }

		// Tints: orange on the target, blue on a clean job's neighbors, for whichever of them are loaded. Worked out
		// every frame, so a chunk that comes back gets its tints again.
		const tints = new Map(); // model -> 'target' | 'protect'
		const tintIf = (target, tint) => {
			const building = target?.cx !== undefined ? this.buildingAt(target) : null; // scout spots aren't buildings
			if (building) tints.set(building.model, tint);
		};
		if (task && !isTaskDone(task)) {
			for (const neighbor of task.neighbors ?? []) tintIf(neighbor, 'protect');
			tintIf(spot, 'target');
		}
		for (const [model, tint] of this.tinted) if (tints.get(model) !== tint) setBuildingTint(model, null); // fine even if unloaded
		for (const [model, tint] of tints) if (this.tinted.get(model) !== tint) setBuildingTint(model, tint);
		this.tinted = tints;

		this.beam.visible = !!spot;
		if (!spot) {
			this.hud.setMarker(null);
			return;
		}
		this.beam.position.set(spot.x, spot.y, spot.z);

		// Where the label goes on screen: project the point above the target into -1..1 screen coords.
		const point = new THREE.Vector3(spot.x, spot.y + spot.height + MARKER_ABOVE, spot.z);
		const distance = Math.round(point.distanceTo(this.camera.position));
		point.project(this.camera);
		let { x, y } = point;
		const behind = point.z > 1; // behind you, projecting flips it to the opposite side of the screen
		if (behind) { x = -x; y = -y; }
		const onScreen = !behind && Math.abs(x) <= MARKER_EDGE && Math.abs(y) <= MARKER_EDGE;
		if (behind) {
			// Bottom corner on the side to turn toward ("turn around this way"), instead of the top looking like "go ahead".
			x = x < 0 ? -MARKER_EDGE : MARKER_EDGE;
			y = -MARKER_EDGE;
		} else if (!onScreen) {
			// In front but off to the side: push it out along the same direction until it touches the edge zone.
			const far = Math.max(Math.abs(x), Math.abs(y));
			x *= MARKER_EDGE / far;
			y *= MARKER_EDGE / far;
		}
		this.hud.setMarker({
			x: (x + 1) / 2 * window.innerWidth,
			y: (1 - y) / 2 * window.innerHeight, // screen y goes down, Three.js y goes up
			text: spot.label ? `${spot.label}  ${distance} m` : `${distance} m`, // town tasks name the town
			angle: onScreen ? Math.PI : Math.atan2(x, y), // on screen: point down at it. Off: point toward it from the middle
		});
	}

	/**
	 * Put the current task's goal on the HUD (or clear it if there's no task).
	 * @param {string|null} [failed] if the task just failed, why (from tasks.js): shows that instead
	 */
	showTask(failed = null) {
		if (failed) this.hud.setObjective(failedText(failed));
		else this.hud.setObjective(this.state.task ? objectiveText(this.state.task) : null);
	}

	/** Tear down the world and free GPU memory. Called when leaving the planet. */
	exit() {
		// Leaving with a task not handed in fails it (even a finished one: hand it in first).
		failTask(this.state, this.planet.seed);
		this.hud.setObjective(null);
		this.hud.setMarker(null);

		// Three.js doesn't free GPU memory on its own; every geometry and material must be disposed.
		this.scene.traverse((obj) => {
			if (obj.geometry) obj.geometry.dispose();

			// A mesh can have one material or an array of them.
			if (Array.isArray(obj.material)) {
				obj.material.forEach((material) => material.dispose());
			} else if (obj.material) {
				obj.material.dispose();
			}
		});

		this.scene.clear(); // remove everything from the scene so enter() starts fresh
		this.chunks.clear(); // meshes gone now, so drop records of them too
		this.physics.free();
		this.physics = null;
		this.bombs = []; // their meshes went with the scene, their bodies with the physics
		this.flashes = [];
		this.grapple = null; // its line went with the scene
		this.currentChunk = null;
		this.target = null;
		this.targetPoint = null;
		this.hud.setSeed(null); // the seed belongs to this planet, so don't leave it up after leaving
		this.groundTexture.dispose(); // materials got disposed above, but not the textures they use

		this.renderer.domElement.removeEventListener('click', this.handleClick);
		document.removeEventListener('mousemove', this.handleMouseMove);
		window.removeEventListener('keydown', this.handleKeyDown);
		window.removeEventListener('keyup', this.handleKeyUp);
		window.removeEventListener('blur', this.handleBlur);
		this.keys.clear();
		if (document.pointerLockElement) document.exitPointerLock();
	}

	onResize(width, height) {
		this.camera.aspect = width / height;
		this.camera.updateProjectionMatrix();
	}
}

/**
 * One square of the ground's faint grid, painted on a canvas: white (the material's color shows through as is) with a
 * slightly darker line along two edges. Repeated, the lines join up into a grid.
 * @returns {THREE.CanvasTexture}
 */
function createGridTexture() {
	const size = 128;
	const line = 3; // pixels
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	const ctx = canvas.getContext('2d');
	ctx.fillStyle = '#ffffff';
	ctx.fillRect(0, 0, size, size);
	ctx.fillStyle = '#ebebeb'; // about the old grid: black lines at 15% opacity
	ctx.fillRect(0, 0, size, line); // top edge
	ctx.fillRect(0, 0, line, size); // left edge

	const texture = new THREE.CanvasTexture(canvas);
	texture.wrapS = texture.wrapT = THREE.RepeatWrapping; // repeat past 1 instead of smearing the edge pixels
	texture.colorSpace = THREE.SRGBColorSpace; // canvas colors are sRGB
	return texture;
}
