// Physics for broken shards. Big ones get real physics (Rapier): they fall, bump into each other, tip over, slide and
// land on what's still standing. Small ones just fall straight down until they hit the ground, which is much cheaper.

import RAPIER from '@dimforge/rapier3d-compat';
import { boundsOf, volumeOf } from './fracture.js';

await RAPIER.init(); // loads Rapier's compiled code, once, before anything here gets used

const STEP = 1 / 60;  // Rapier works best with the same step every time, so frames get split into these
const MAX_STEPS = 4;  // per frame at most, so a slow frame doesn't snowball into more and more work
const DAMPING = 0.1;          // a bit of air drag, so shards slow down a little
const SPIN_DAMPING = 0.5;     // more drag on spinning, so thin slabs leaning on each other stop rocking and settle
const MIN_THICKNESS = 0.02;   // pieces thinner than this get no collider (see thicknessOf())
const BIG_VOLUME = 1;         // shards at least this big (cubic units, about a 2x2 slab of wall) get real physics

/**
 * The physics world for one planet. Only broken buildings are in it: their standing part doesn't move (fixed), their
 * loose shards do (dynamic). Buildings nobody hit aren't in it yet.
 */
export class ShardPhysics {
	/** @param {number} gravity units/s^2, downward */
	constructor(gravity) {
		this.world = new RAPIER.World({ x: 0, y: -gravity, z: 0 });
		this.world.timestep = STEP;
		this.gravity = gravity; // for the small shards, which fall without Rapier
		this.leftover = 0; // time not stepped yet, less than one STEP

		// The ground: a huge flat slab with its top at y = 0.
		this.world.createCollider(RAPIER.ColliderDesc.cuboid(10000, 1, 10000).setTranslation(0, -1, 0));

		// building -> { standing, standingBody, bodies, falling }: which standing shard its fixed body was made from,
		// a body for each big loose shard (Map shard -> body), and the small shards still falling.
		this.buildings = new Map();
	}

	/**
	 * Bring the physics in line with a building's shards after a hit: bodies for new shards, remove the ones for shards
	 * that got split up, and rebuild the standing part if it changed.
	 * @param {object} building record from SurfaceWorld.chunks, with shards from shatter()
	 */
	sync(building) {
		if (!this.buildings.has(building)) {
			this.buildings.set(building, { standing: null, standingBody: null, bodies: new Map(), falling: [] });
		}
		const entry = this.buildings.get(building);
		const origin = building.model.position; // shards are in the building's space, physics is in world space

		// Shards that aren't there anymore (they got split into smaller ones) lose their body, or stop falling.
		const current = new Set(building.shards);
		for (const [shard, body] of entry.bodies) {
			if (current.has(shard)) continue;
			this.world.removeRigidBody(body);
			entry.bodies.delete(shard);
		}
		entry.falling = entry.falling.filter((shard) => current.has(shard));

		const standing = building.shards.find((shard) => !shard.broken) ?? null;
		if (standing !== entry.standing) {
			if (entry.standingBody) this.world.removeRigidBody(entry.standingBody);
			entry.standingBody = null;
			if (standing) {
				// Fixed = never moves. Its pieces are already in the building's space, so the body just goes where the building is.
				const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(origin.x, origin.y, origin.z));
				this.addPieces(body, standing.pieces, { x: 0, y: 0, z: 0 });
				entry.standingBody = body;
			}
			entry.standing = standing;
			// Shards that settled on the old standing part are asleep and won't notice it changed, so wake them up.
			for (const body of entry.bodies.values()) body.wakeUp();
		}

		for (const shard of building.shards) {
			if (!shard.broken || entry.bodies.has(shard) || shard.fall) continue; // standing, or already taken care of

			// Small: no body, it just falls straight down (see step()). bottom = how far its lowest corner is below its middle.
			if (shard.pieces.reduce((sum, piece) => sum + volumeOf(piece.faces), 0) < BIG_VOLUME) {
				shard.fall = { speed: 0, bottom: boundsOf(shard.pieces).min.y - shard.center.y };
				entry.falling.push(shard);
				continue;
			}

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
	 * Move time forward, then put every moving shard's mesh where its body is. Small shards fall on their own.
	 * @param {number} dt seconds since last frame
	 */
	step(dt) {
		for (const entry of this.buildings.values()) {
			entry.falling = entry.falling.filter((shard) => !this.fallOneFrame(shard, dt));
		}

		this.leftover = Math.min(this.leftover + dt, MAX_STEPS * STEP);
		while (this.leftover >= STEP) {
			this.world.step();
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

	/**
	 * Move a small shard down one frame (it doesn't bump into anything) and stop it at the ground (y = 0).
	 * @returns {boolean} true once it has landed
	 */
	fallOneFrame(shard, dt) {
		const { model, fall } = shard;
		fall.speed += this.gravity * dt;           // gravity changes the speed...
		model.position.y -= fall.speed * dt;       // ...and the speed changes the position
		const lowest = model.position.y + fall.bottom; // y of its lowest corner
		if (lowest > 0) return false;
		model.position.y -= lowest; // it went a bit into the ground this frame, lift it back out
		return true;
	}

	/** Free Rapier's memory (it isn't garbage collected). */
	free() {
		this.world.free();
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
