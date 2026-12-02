// Breaking a building into shards (a "Voronoi fracture").
// Pure math, no rendering: a piece of a shard is a list of faces, a face is a loop of corner points (THREE.Vector3).
// Corners on a building's original surface also carry their texture coordinate as point.uv. Corners of cut faces don't have one.
// Faces wind counterclockwise seen from outside, so they can become real meshes later (physics step).

import * as THREE from 'three';

const SHELL_COUNT = 32;     // seeds in the shell around a hit, see pickShellSeeds()
// Limits for hitting loose shards again (or clicking would never stop adding pieces).
const MIN_SPLIT_SIZE = 1.5; // shards with every side shorter than this don't split any further
const MAX_SPLIT = 3;        // a loose shard splits into at most this many
const MAX_LOOSE = 400;      // a building with this many loose shards stops splitting them

/**
 * Pick the shard centers ("seeds"): random spots inside the box, within reach of the impact. They get more
 * crowded toward the impact, so shards are smallest there.
 * @param {THREE.Vector3} min box corner (smallest x, y, z)
 * @param {THREE.Vector3} max opposite corner
 * @param {THREE.Vector3} impact where it got hit, same space as min/max
 * @param {number} count how many shards
 * @param {number} reach how far from the impact things break
 * @param {() => number} [rng] random generator, Math.random by default
 * @returns {THREE.Vector3[]} seeds, all inside the box (at least 1, can be a bit fewer than count)
 */
export function pickShardSeeds(min, max, impact, count, reach, rng = Math.random) {
	const seeds = [];
	for (let i = 0; i < count; i++) {
		// Random direction from the impact, random distance. The impact is on the surface, so about half land
		// outside the box: retry those.
		for (let tries = 0; tries < 20; tries++) {
			const candidate = impact.clone().addScaledVector(randomDirection(rng), reach * rng());
			if (!insideBox(candidate, min, max)) continue;
			seeds.push(candidate);
			break;
		}
	}
	if (seeds.length === 0) seeds.push(impact.clone().clamp(min, max)); // super unlucky: just use the impact itself
	return seeds;
}

/**
 * Seeds on a rough sphere around a hit, outside its reach. They don't make shards, they keep the hit local: without
 * them the outermost shards would own everything out to the far end of the building.
 * @param {THREE.Vector3} impact
 * @param {number} reach
 * @param {() => number} [rng] random generator, Math.random by default
 * @returns {THREE.Vector3[]}
 */
export function pickShellSeeds(impact, reach, rng = Math.random) {
	const seeds = [];
	const goldenAngle = Math.PI * (3 - Math.sqrt(5)); // turning by this each step spreads points evenly over a sphere ("Fibonacci sphere")
	for (let i = 0; i < SHELL_COUNT; i++) {
		const y = 1 - 2 * (i + 0.5) / SHELL_COUNT; // top to bottom, 1..-1
		const ring = Math.sqrt(1 - y * y);         // radius of the sphere at that height
		const direction = new THREE.Vector3(ring * Math.cos(goldenAngle * i), y, ring * Math.sin(goldenAngle * i));
		seeds.push(impact.clone().addScaledVector(direction, reach * (1.35 + rng() * 0.3))); // uneven distance -> jagged edge
	}
	return seeds;
}

/**
 * Hit a building: break the parts within reach of the impact. Works on a whole building and on one that's already cracked.
 * Every part gets cut by the same seeds, so a crack carries on from one part into the next (wall -> roof).
 * That means one shard can be a few pieces, like a chunk of wall with the bit of roof above it.
 * @param {{ broken: boolean, pieces: { mesh: THREE.Mesh, faces: THREE.Vector3[][] }[] }[]} shards broken = false is
 *   the part of the building that's still standing (a new building is one of those, with all its solids as pieces)
 * @param {THREE.Vector3} impact
 * @param {number} reach
 * @param {THREE.Vector3[]} seeds from pickShardSeeds()
 * @param {THREE.Vector3[]} shell from pickShellSeeds()
 * @returns {object[]} the new shards, same shape
 */
export function breakShards(shards, impact, reach, seeds, shell) {
	const result = [];
	const looseCount = shards.filter((shard) => shard.broken).length;
	let splitsLeft = MAX_LOOSE - looseCount; // how many more shards splitting loose ones can add
	for (const shard of shards) {
		const { broken } = shard;
		if (broken && shard.model) {
			// Quick check with the ball around it, so far away shards cost almost nothing.
			const ball = shard.model.geometry.boundingSphere.clone().applyMatrix4(shard.model.matrix);
			if (ball.distanceToPoint(impact) > reach) {
				result.push(shard);
				continue;
			}
		}
		const pieces = broken ? movedPieces(shard) : shard.pieces;
		const inReach = pieces.filter((piece) => boundsOf([piece]).distanceToPoint(impact) <= reach);

		if (inReach.length === 0) {
			result.push(shard); // the same object, so its mesh gets kept too
			continue;
		}

		if (broken) {
			// Already a loose shard: leave it if it's tiny, otherwise split it between the few seeds closest to it.
			const bounds = boundsOf(pieces);
			const size = bounds.getSize(new THREE.Vector3());
			if (splitsLeft <= 0 || Math.max(size.x, size.y, size.z) < MIN_SPLIT_SIZE) {
				result.push(shard);
				continue;
			}
			const center = bounds.getCenter(new THREE.Vector3());
			const closest = [...seeds] // copy, because sort changes the array
				.sort((a, b) => a.distanceToSquared(center) - b.distanceToSquared(center))
				.slice(0, MAX_SPLIT);
			for (const seed of closest) {
				const cell = cutPieces(pieces, seed, closest);
				if (cell.length > 0) result.push({ broken: true, pieces: cell });
			}
			splitsLeft -= closest.length - 1; // 1 shard became closest.length
			continue;
		}

		// Still standing: what the seeds own breaks off, what the shell owns stays standing (as does anything out of reach).
		const allSeeds = [...seeds, ...shell];
		const standing = pieces.filter((piece) => !inReach.includes(piece));
		for (const seed of seeds) {
			const cell = cutPieces(inReach, seed, allSeeds);
			if (cell.length > 0) result.push({ broken: true, pieces: cell });
		}
		for (const seed of shell) standing.push(...cutPieces(inReach, seed, allSeeds));
		if (standing.length > 0) result.push({ broken: false, pieces: standing });
	}
	return result;
}

/** A loose shard's pieces where they are now. shard.pieces stays where they were when the shard was made, only its mesh moves. */
function movedPieces(shard) {
	// Move the middle to the origin, then do what the mesh did: turn around it and go to where it is now.
	const toNow = shard.model.matrix.clone().multiply(
		new THREE.Matrix4().makeTranslation(-shard.center.x, -shard.center.y, -shard.center.z)
	);
	return shard.pieces.map(({ mesh, faces }) => ({
		mesh,
		faces: faces.map((face) => face.map((point) => {
			const moved = point.clone().applyMatrix4(toNow);
			moved.uv = point.uv; // clone() doesn't copy it
			return moved;
		})),
	}));
}

/** What one seed owns of every piece. mesh is carried over, so a shard knows which part it broke off of. */
function cutPieces(pieces, seed, seeds) {
	return pieces
		.map(({ mesh, faces }) => ({ mesh, faces: voronoiCell(faces, seed, seeds) }))
		.filter((piece) => piece.faces.length > 0); // the seed's cell doesn't reach that piece
}

/**
 * The box around some pieces.
 * @param {{ faces: THREE.Vector3[][] }[]} pieces
 * @returns {THREE.Box3}
 */
export function boundsOf(pieces) {
	const bounds = new THREE.Box3();
	for (const piece of pieces) {
		for (const face of piece.faces) {
			for (const point of face) bounds.expandByPoint(point);
		}
	}
	return bounds;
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
				const t = da / (da - db);
				const crossing = a.clone().lerp(b, t);
				if (a.uv && b.uv) crossing.uv = a.uv.clone().lerp(b.uv, t); // same spot along the edge in the texture
				trimmed.push(crossing);
				cutPoints.push(crossing);
			}
		}
		if (trimmed.length >= 3) kept.push(trimmed); // fewer than 3 corners = the face got cut off entirely
	}

	// Each crossing shows up twice (two faces share every edge). clone() drops the uv: this face is the building's inside.
	const cap = uniquePoints(cutPoints).map((p) => p.clone());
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
