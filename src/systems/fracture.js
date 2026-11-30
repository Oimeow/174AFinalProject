// Breaking a building into shards (a "Voronoi fracture").
// Pure math, no rendering: a piece of a shard is a list of faces, a face is a loop of corner points (THREE.Vector3).
// Faces wind counterclockwise seen from outside, so they can become real meshes later (physics step).

import * as THREE from 'three';

const NEAR_FRACTION = 0.7; // share of seeds crowded around the impact; the rest are spread over the whole box
const NEAR_SPREAD = 0.35;  // how far the crowd reaches, as a fraction of the box's longest side

/**
 * Pick the shard centers ("seeds"). Most crowd around the impact, so shards are small there and get
 * bigger farther away.
 * @param {THREE.Vector3} min box corner (smallest x, y, z)
 * @param {THREE.Vector3} max opposite corner
 * @param {THREE.Vector3} impact where it got hit, same space as min/max
 * @param {number} count how many shards
 * @param {() => number} [rng] random generator, Math.random by default
 * @returns {THREE.Vector3[]} seeds, all inside the box
 */
export function pickShardSeeds(min, max, impact, count, rng = Math.random) {
	const size = new THREE.Vector3().subVectors(max, min);
	const spread = Math.max(size.x, size.y, size.z) * NEAR_SPREAD;
	const anywhere = () => new THREE.Vector3(
		THREE.MathUtils.lerp(min.x, max.x, rng()),
		THREE.MathUtils.lerp(min.y, max.y, rng()),
		THREE.MathUtils.lerp(min.z, max.z, rng())
	);

	const seeds = [];
	for (let i = 0; i < count; i++) {
		if (i >= count * NEAR_FRACTION) {
			seeds.push(anywhere()); // far seeds -> the big chunks
			continue;
		}

		// Near seeds: random direction from the impact, distance skewed short (a 0..1 number squared leans toward 0,
		// so most land close). The impact is on the surface, so about half land outside the box: retry those.
		let point = null;
		for (let tries = 0; tries < 20 && !point; tries++) {
			const candidate = impact.clone().addScaledVector(randomDirection(rng), spread * rng() ** 2);
			if (insideBox(candidate, min, max)) point = candidate;
		}
		seeds.push(point ?? impact.clone().clamp(min, max)); // super unlucky: just use the impact itself
	}
	return seeds;
}

/**
 * Split a whole building into one shard per seed: a shard is everything closer to its seed than to any other.
 * Every solid gets cut by the same seeds, so a crack carries on from one part into the next (wall -> roof).
 * That means one shard can be a few pieces, like a chunk of wall with the bit of roof above it.
 * @param {{ mesh: THREE.Mesh, faces: THREE.Vector3[][] }[]} solids convex shapes, from getSolids()
 * @param {THREE.Vector3[]} seeds from pickShardSeeds()
 * @returns {{ mesh: THREE.Mesh, faces: THREE.Vector3[][] }[][]} shards -> pieces (mesh = the part it broke off of)
 */
export function voronoiSolids(solids, seeds) {
	return seeds
		.map((seed) => solids
			.map(({ mesh, faces }) => ({ mesh, faces: voronoiCell(faces, seed, seeds) }))
			.filter((piece) => piece.faces.length > 0)) // this seed's shard doesn't reach that solid
		.filter((shard) => shard.length > 0); // a seed in the empty air next to the roof might not get anything
}

/**
 * The part of a convex shape that's closer to seed than to any other seed.
 * Start with the whole shape, then for every other seed slice along the halfway plane between the two
 * seeds and throw away the far side.
 */
function voronoiCell(faces, seed, seeds) {
	for (const other of seeds) {
		const normal = new THREE.Vector3().subVectors(other, seed); // points from this seed toward the other
		if (normal.lengthSq() < 1e-12) continue; // same seed (or same spot): no plane between them
		normal.normalize();
		const midpoint = seed.clone().add(other).multiplyScalar(0.5);
		faces = clipConvex(faces, normal, normal.dot(midpoint));
		if (faces.length === 0) break; // nothing left to cut
	}
	return faces;
}

/**
 * Cut a convex shape with a plane, keeping the part where normal·p <= offset (the side facing away from normal).
 * Each face gets trimmed; the points where the plane crossed edges form one new face that seals the cut.
 */
function clipConvex(faces, normal, offset) {
	const kept = [];
	const cutPoints = [];

	for (const face of faces) {
		const trimmed = [];
		for (let i = 0; i < face.length; i++) {
			const a = face[i];
			const b = face[(i + 1) % face.length]; // next corner, wrapping back to the first
			const da = normal.dot(a) - offset;      // signed distance to the plane: <= 0 means keep
			const db = normal.dot(b) - offset;

			if (da <= 0) trimmed.push(a);
			if ((da <= 0) !== (db <= 0)) {
				// This edge crosses the plane: find where. da / (da - db) is how far along a->b the sign flips.
				const crossing = a.clone().lerp(b, da / (da - db));
				trimmed.push(crossing);
				cutPoints.push(crossing);
			}
		}
		if (trimmed.length >= 3) kept.push(trimmed); // fewer than 3 corners = the face got cut off entirely
	}

	const cap = uniquePoints(cutPoints); // each crossing shows up twice (two faces share every edge)
	if (cap.length >= 3) kept.push(sortAround(cap, normal));
	return kept;
}

/** Order points that lie on a plane into a loop, counterclockwise seen from the side the normal points to. */
function sortAround(points, normal) {
	const center = points.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(points.length);
	// Two directions lying in the plane (u, v, normal form a right-handed set), to measure angles with.
	const u = new THREE.Vector3().subVectors(points[0], center).normalize();
	const v = new THREE.Vector3().crossVectors(normal, u);
	const angle = (p) => {
		const offset = new THREE.Vector3().subVectors(p, center);
		return Math.atan2(offset.dot(v), offset.dot(u));
	};
	return points.sort((a, b) => angle(a) - angle(b));
}

/** Drop points that are (almost) the same as one already kept. */
function uniquePoints(points) {
	const unique = [];
	for (const p of points) {
		if (!unique.some((q) => q.distanceToSquared(p) < 1e-10)) unique.push(p);
	}
	return unique;
}

/** A random direction, equally likely to point anywhere (uniform on a sphere). */
function randomDirection(rng) {
	const z = rng() * 2 - 1;                 // height on the sphere, -1..1
	const angle = rng() * Math.PI * 2;       // around the vertical axis
	const ring = Math.sqrt(1 - z * z);       // radius of the circle at that height
	return new THREE.Vector3(ring * Math.cos(angle), z, ring * Math.sin(angle));
}

function insideBox(p, min, max) {
	return p.x >= min.x && p.x <= max.x && p.y >= min.y && p.y <= max.y && p.z >= min.z && p.z <= max.z;
}
