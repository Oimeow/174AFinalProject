// Real physics for broken shards (Rapier): they fall, bump into each other, tip over, slide and land on what's still standing.

import RAPIER from '@dimforge/rapier3d-compat';

await RAPIER.init(); // loads Rapier's compiled code, once, before anything here gets used

const STEP = 1 / 60;  // Rapier works best with the same step every time, so frames get split into these
const MAX_STEPS = 4;  // per frame at most, so a slow frame doesn't snowball into more and more work

/**
 * The physics world for one planet. Only broken buildings are in it: their standing part doesn't move (fixed), their
 * loose shards do (dynamic). Buildings nobody hit aren't in it yet.
 */
export class ShardPhysics {
	/** @param {number} gravity units/s^2, downward */
	constructor(gravity) {
		this.world = new RAPIER.World({ x: 0, y: -gravity, z: 0 });
		this.world.timestep = STEP;
		this.leftover = 0; // time not stepped yet, less than one STEP

		// The ground: a huge flat slab with its top at y = 0.
		this.world.createCollider(RAPIER.ColliderDesc.cuboid(10000, 1, 10000).setTranslation(0, -1, 0));

		// building -> { standing, standingBody, bodies }: which standing shard its fixed body was made from, and a
		// body for each loose shard (Map shard -> body).
		this.buildings = new Map();
	}

	/**
	 * Bring the physics in line with a building's shards after a hit: bodies for new shards, remove the ones for shards
	 * that got split up, and rebuild the standing part if it changed.
	 * @param {object} building record from SurfaceWorld.chunks, with shards from shatter()
	 */
	sync(building) {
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
			if (standing) {
				// Fixed = never moves. Its pieces are already in the building's space, so the body just goes where the building is.
				const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(origin.x, origin.y, origin.z));
				this.addPieces(body, standing.pieces, { x: 0, y: 0, z: 0 });
				entry.standingBody = body;
			}
			entry.standing = standing;
		}

		for (const shard of building.shards) {
			if (!shard.broken || entry.bodies.has(shard)) continue; // standing, or already has a body
			const { position, quaternion } = shard.model; // where its mesh is in the building (its middle)
			const body = this.world.createRigidBody(
				RAPIER.RigidBodyDesc.dynamic()
					.setTranslation(origin.x + position.x, origin.y + position.y, origin.z + position.z)
					.setRotation(quaternion)
			);
			// Pieces were saved where they were when the shard was made, around shard.center. The body's middle is that center.
			if (this.addPieces(body, shard.pieces, shard.center) > 0) {
				entry.bodies.set(shard, body);
			} else {
				this.world.removeRigidBody(body); // only paper-thin slivers: nothing to collide with, leave it be
			}
		}
	}

	/**
	 * One collider per piece (they're all convex, which is what Rapier's convex hulls need).
	 * @returns {number} how many colliders it added (slivers with no volume get skipped)
	 */
	addPieces(body, pieces, center) {
		let added = 0;
		for (const piece of pieces) {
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

	/** Free Rapier's memory (it isn't garbage collected). */
	free() {
		this.world.free();
		this.buildings.clear();
	}
}

