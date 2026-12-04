// Real physics (Rapier) for the surface world: broken shards fall, bump into each other, tip over, slide and land on
// what's still standing, and the player walks into walls, onto roofs and over rubble instead of through them.

import RAPIER from '@dimforge/rapier3d-compat';
import { volumeOf } from './fracture.js';
import { PLAYER_HEIGHT, PLAYER_RADIUS, STEP_HEIGHT } from '../constants.js';

await RAPIER.init(); // loads Rapier's compiled code, once, before anything here gets used

const STEP = 1 / 60;  // Rapier works best with the same step every time, so frames get split into these
const MAX_STEPS = 4;  // per frame at most, so a slow frame doesn't snowball into more and more work
const DAMPING = 0.1;          // a bit of air drag, so shards slow down a little
const SPIN_DAMPING = 0.5;     // more drag on spinning, so thin slabs leaning on each other stop rocking and settle
const MIN_THICKNESS = 0.02;   // pieces thinner than this get no collider (see thicknessOf())
const SKIN = 0.01;            // the player stays this far from anything it touches, so it doesn't get stuck in walls
const SNAP_DOWN = 0.3;        // walking off something lower than this keeps you on the ground instead of a tiny fall
const GROUND_SIZE = 500;      // the ground slab reaches this far from the player each way (chunks unload way before that)

/**
 * The physics world for one planet. Every loaded building is in it: its standing part doesn't move (fixed), its
 * loose shards do (dynamic). Plus the player.
 */
export class ShardPhysics {
	/** @param {number} gravity units/s^2, downward */
	constructor(gravity) {
		this.world = new RAPIER.World({ x: 0, y: -gravity, z: 0 });
		this.world.timestep = STEP;
		this.leftover = 0; // time not stepped yet, less than one STEP
		this.events = new RAPIER.EventQueue(true); // Rapier writes "these two started touching" in here (only for bombs)
		this.touches = []; // [colliderHandle, colliderHandle] pairs that started touching during the last step()

		// The ground: a flat slab with its top at y = 0 that follows the player around (see movePlayer()), so it never
		// runs out. Not one giant slab: at 10000 wide, rounding errors let the player sink right through it.
		// Hills are their own colliders on top of this (addTerrain()), and are never below 0, so this is still the floor.
		this.ground = this.world.createCollider(RAPIER.ColliderDesc.cuboid(GROUND_SIZE, 1, GROUND_SIZE).setTranslation(0, -1, 0));
		this.groundHandles = new Set([this.ground.handle]); // the flat slab + every chunk's hills, for groundTouching()

		// building -> { standing, standingBody, bodies }: which standing shard its fixed body was made from (null = the
		// whole building, nobody hit it yet), and a body for each loose shard (Map shard -> body).
		this.buildings = new Map();

		// The player: a capsule (a cylinder with half balls on the ends) PLAYER_HEIGHT tall. It has no body, Rapier's
		// character controller moves it: it slides along walls, steps up onto low things and says when you're on the ground.
		this.player = this.world.createCollider(RAPIER.ColliderDesc.capsule(PLAYER_HEIGHT / 2 - PLAYER_RADIUS, PLAYER_RADIUS));
		this.controller = this.world.createCharacterController(SKIN);
		this.controller.enableAutostep(STEP_HEIGHT, PLAYER_RADIUS, true); // true = rubble counts as a step too
		this.controller.enableSnapToGround(SNAP_DOWN);
	}

	/**
	 * Put a building nobody has hit yet into the physics, so the player can't walk through it.
	 * @param {object} building record from SurfaceWorld.chunks
	 * @param {{ faces: THREE.Vector3[][] }[]} pieces its solids, from getSolids()
	 */
	addBuilding(building, pieces) {
		const standingBody = this.fixedBody(building, pieces);
		this.buildings.set(building, { standing: null, standingBody, bodies: new Map() });
	}

	/**
	 * Something solid and round that never moves or breaks (the parked rocket), so the player walks around it.
	 * @param {number} x middle of its base
	 * @param {number} y bottom
	 * @param {number} z
	 * @param {number} radius
	 * @param {number} height
	 */
	addSolidCylinder(x, y, z, radius, height) {
		this.world.createCollider(RAPIER.ColliderDesc.cylinder(height / 2, radius).setTranslation(x, y + height / 2, z));
	}

	/**
	 * Try to move the player, stopping at (and sliding along) anything in the way.
	 * @param {THREE.Vector3} feet where the player's feet are, gets moved to where they end up
	 * @param {THREE.Vector3} move how far to try to go this frame
	 * @returns {{ moved: { x: number, y: number, z: number }, grounded: boolean }} how far it actually went, and
	 *   whether it's standing on something now
	 */
	movePlayer(feet, move) {
		const middle = PLAYER_HEIGHT / 2; // the capsule's position is its middle, not its feet
		this.ground.setTranslation({ x: feet.x, y: -1, z: feet.z }); // flat everywhere, so sliding it along changes nothing else
		this.player.setTranslation({ x: feet.x, y: feet.y + middle, z: feet.z });
		this.controller.computeColliderMovement(this.player, move);
		const moved = this.controller.computedMovement();
		feet.set(feet.x + moved.x, feet.y + moved.y, feet.z + moved.z);
		this.player.setTranslation({ x: feet.x, y: feet.y + middle, z: feet.z }); // so falling shards bump into it here
		return { moved, grounded: this.controller.computedGrounded() };
	}

	/**
	 * A ball flying through the air (a bomb). Gravity pulls it down, it bounces off anything it hits.
	 * @param {THREE.Vector3} position where it starts (world space)
	 * @param {THREE.Vector3} velocity units/s
	 * @param {number} radius
	 * @returns {RAPIER.RigidBody} move its mesh to body.translation() every frame
	 */
	addBall(position, velocity, radius) {
		const body = this.world.createRigidBody(
			RAPIER.RigidBodyDesc.dynamic()
				.setTranslation(position.x, position.y, position.z)
				.setLinvel(velocity.x, velocity.y, velocity.z)
				.setCcdEnabled(true) // small and fast: without this it can skip right through a thin wall in one step
		);
		// COLLISION_EVENTS: tell us when it touches something (see buildingTouching()).
		this.world.createCollider(RAPIER.ColliderDesc.ball(radius).setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS), body);
		return body;
	}

	/**
	 * Did this ball touch a building (what's standing or its rubble) during the last step()?
	 * @param {RAPIER.RigidBody} body from addBall()
	 * @returns {object|null} the building record, or null (nothing, or only the ground/player/another ball)
	 */
	buildingTouching(body) {
		const mine = body.collider(0).handle;
		for (const [a, b] of this.touches) {
			if (a !== mine && b !== mine) continue;
			const other = this.world.getCollider(a === mine ? b : a);
			const building = other?.parent()?.userData?.building; // building bodies remember their building
			if (building) return building;
		}
		return null;
	}

	/** Did this ball touch the ground (flat or a hill) during the last step()? */
	groundTouching(body) {
		const mine = body.collider(0).handle;
		return this.touches.some(([a, b]) => (a === mine && this.groundHandles.has(b)) || (b === mine && this.groundHandles.has(a)));
	}

	/**
	 * One chunk's hills: a grid of heights (a "heightfield"), centered on the chunk.
	 * @param {Float32Array} heights (cells + 1)^2 of them, column by column: heights[col * (cells + 1) + row], where
	 *   col goes along x and row along z
	 * @param {number} cells squares per side
	 * @param {number} size side length (units)
	 * @param {{ x: number, z: number }} center the chunk's middle (world space)
	 * @returns {RAPIER.Collider} give it to removeTerrain() when the chunk unloads
	 */
	addTerrain(heights, cells, size, center) {
		const desc = RAPIER.ColliderDesc.heightfield(cells, cells, heights, { x: size, y: 1, z: size });
		const collider = this.world.createCollider(desc.setTranslation(center.x, 0, center.z));
		this.groundHandles.add(collider.handle);
		return collider;
	}

	/** Take a chunk's hills out (its chunk unloaded). */
	removeTerrain(collider) {
		this.groundHandles.delete(collider.handle);
		this.world.removeCollider(collider, true);
	}

	/**
	 * The first thing straight below a point (roof, ground, rubble...), not counting the player.
	 * @param {number} x
	 * @param {number} y start this high
	 * @param {number} z
	 * @param {number} depth look this far down
	 * @returns {number|null} how high that surface is, or null if nothing's there
	 */
	surfaceBelow(x, y, z, depth) {
		const ray = new RAPIER.Ray({ x, y, z }, { x: 0, y: -1, z: 0 });
		// true = solid: starting inside something counts as hitting it right away. this.player = skip the player's capsule.
		const hit = this.world.castRay(ray, depth, true, undefined, undefined, this.player);
		return hit ? y - hit.timeOfImpact : null;
	}

	/** Take a body (and its colliders) out of the world. */
	removeBody(body) {
		this.world.removeRigidBody(body);
	}

	/** A body that never moves, made of these pieces (in the building's space), placed where the building is. */
	fixedBody(building, pieces) {
		const { x, y, z } = building.model.position;
		const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z));
		body.userData = { building }; // so a bomb that hits it knows which building to break
		this.addPieces(body, pieces, { x: 0, y: 0, z: 0 });
		return body;
	}

	/**
	 * Bring the physics in line with a building's shards after a hit: bodies for new shards, remove the ones for shards
	 * that got split up, and rebuild the standing part if it changed.
	 * @param {object} building record from SurfaceWorld.chunks, with shards from shatter()
	 * @param {{ center: THREE.Vector3, reach: number, speed: number }} [blast] the hit (in the building's space): new
	 *   shards fly away from center, at speed right next to it, slower farther out, not at all past reach
	 */
	sync(building, blast) {
		if (!this.buildings.has(building)) this.buildings.set(building, { standing: null, standingBody: null, bodies: new Map() });
		const entry = this.buildings.get(building);
		const origin = building.model.position; // shards are in the building's space, physics is in world space

		// Shards that aren't there anymore (they got split into smaller ones) lose their body.
		const current = new Set(building.shards);
		for (const [shard, body] of entry.bodies) {
			if (current.has(shard)) continue;
			this.world.removeRigidBody(body);
			entry.bodies.delete(shard);
		}

		const standing = building.shards.find((shard) => !shard.broken) ?? null;
		if (standing !== entry.standing) {
			if (entry.standingBody) this.world.removeRigidBody(entry.standingBody);
			entry.standingBody = null;
			if (standing) entry.standingBody = this.fixedBody(building, standing.pieces);
			entry.standing = standing;
			// Shards that settled on the old standing part are asleep and won't notice it changed, so wake them up.
			for (const body of entry.bodies.values()) body.wakeUp();
		}

		for (const shard of building.shards) {
			if (!shard.broken || entry.bodies.has(shard)) continue; // standing, or already has a body
			const { position, quaternion } = shard.model; // where its mesh is in the building (its middle)
			const body = this.world.createRigidBody(
				RAPIER.RigidBodyDesc.dynamic()
					.setTranslation(origin.x + position.x, origin.y + position.y, origin.z + position.z)
					.setRotation(quaternion)
					.setLinearDamping(DAMPING)
					.setAngularDamping(SPIN_DAMPING)
					.setCcdEnabled(true) // checks the whole path each step, so fast shards can't sink deep into thin walls and get shot back out
			);
			// Pieces were saved where they were when the shard was made, around shard.center. The body's middle is that center.
			if (this.addPieces(body, shard.pieces, shard.center) > 0) {
				entry.bodies.set(shard, body);
				body.userData = { building }; // rubble counts as the building too, for bombs
				if (blast) {
					const away = position.clone().sub(blast.center); // from the hit to the shard's middle
					const speed = blast.speed * Math.max(0, 1 - away.length() / blast.reach);
					away.normalize().multiplyScalar(speed);
					body.setLinvel({ x: away.x, y: away.y, z: away.z }, true);
				}
			} else {
				this.world.removeRigidBody(body); // only paper-thin slivers: nothing to collide with
				shard.model.visible = false;      // hide it instead of leaving it hanging in the air
			}
		}
	}

	/**
	 * One collider per piece (they're all convex, which is what Rapier's convex hulls need).
	 * Paper-thin slivers get skipped: they have no clear "outside" direction, so Rapier pushes on them in random
	 * directions and they can fling the shards around them.
	 * @returns {number} how many colliders it added
	 */
	addPieces(body, pieces, center) {
		let added = 0;
		for (const piece of pieces) {
			if (thicknessOf(piece.faces) < MIN_THICKNESS) continue;
			const corners = piece.faces.flat().flatMap((p) => [p.x - center.x, p.y - center.y, p.z - center.z]);
			const desc = RAPIER.ColliderDesc.convexHull(new Float32Array(corners));
			if (!desc) continue; // flat, no hull
			this.world.createCollider(desc, body);
			added++;
		}
		return added;
	}

	/** Take a building out of the physics (its chunk got unloaded). */
	removeBuilding(building) {
		const entry = this.buildings.get(building);
		if (!entry) return;
		if (entry.standingBody) this.world.removeRigidBody(entry.standingBody);
		for (const body of entry.bodies.values()) this.world.removeRigidBody(body);
		this.buildings.delete(building);
	}

	/**
	 * Move time forward, then put every moving shard's mesh where its body is.
	 * @param {number} dt seconds since last frame
	 */
	step(dt) {
		this.leftover = Math.min(this.leftover + dt, MAX_STEPS * STEP);
		this.touches = [];
		while (this.leftover >= STEP) {
			this.world.step(this.events);
			this.events.drainCollisionEvents((a, b, started) => {
				if (started) this.touches.push([a, b]); // only new touches, not "stopped touching"
			});
			this.leftover -= STEP;
		}

		for (const [building, { bodies }] of this.buildings) {
			const origin = building.model.position;
			for (const [shard, body] of bodies) {
				if (body.isSleeping()) continue; // Rapier stops moving things that have settled, so nothing to copy
				const t = body.translation();
				const r = body.rotation();
				shard.model.position.set(t.x - origin.x, t.y - origin.y, t.z - origin.z);
				shard.model.quaternion.set(r.x, r.y, r.z, r.w);
			}
		}
	}

	/** Free Rapier's memory (it isn't garbage collected). */
	free() {
		this.world.free();
		this.events.free();
		this.buildings.clear();
	}
}

/**
 * About how thick a convex solid is: its volume over its surface area, times 2. Exact for a big flat slab,
 * a cube of side s gives s/3. Slivers that are thin in any direction come out small.
 */
function thicknessOf(faces) {
	let area = 0;
	for (const face of faces) {
		for (let i = 1; i + 1 < face.length; i++) {
			area += face[i].clone().sub(face[0]).cross(face[i + 1].clone().sub(face[0])).length() / 2;
		}
	}
	return area > 0 ? 2 * volumeOf(faces) / area : 0;
}
