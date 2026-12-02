// Breaking a building into shards (a "Voronoi fracture").
// Pure math, no rendering: a piece of a shard is a list of faces, a face is a loop of corner points (THREE.Vector3).
// Corners on a building's original surface also carry their texture coordinate as point.uv. Corners of cut faces don't have one.
// Faces wind counterclockwise seen from outside, so they can become real meshes later (physics step).

import * as THREE from 'three';

const SHELL_COUNT = 32;     // seeds in the shell around a hit, see pickShellSeeds()
const CUT_RANGE = 2;        // standing parts this many reaches from a hit get cut too, see breakShards()
// Limits for hitting loose shards again (or clicking would never stop adding pieces).
const MIN_SPLIT_SIZE = 1.5; // shards with every side shorter than this don't split any further
const MAX_SPLIT = 3;        // a loose shard splits into at most this many
const MAX_LOOSE = 400;      // a building with this many loose shards stops splitting them

/**
 * Turn a solid block into thin upright panels, one per upright side, with nothing inside. No floor or ceiling.
 * @param {THREE.Vector3[][]} faces convex solid
 * @param {number} thickness of the panels
 * @returns {THREE.Vector3[][][]} the panels, each one a convex solid
 */
export function hollowOut(faces, thickness) {
	const panels = [];
	let rest = faces;
	for (const face of faces) {
		const normal = faceNormal(face);
		if (Math.abs(normal.y) > 0.01) continue; // not upright (floor, ceiling, slope)

		// Cut along a plane a bit inside this side: the outer part is the panel, then carry on with what's left.
		const offset = normal.dot(face[0]) - thickness;
		panels.push(clipConvex(rest, normal.clone().negate(), -offset));
		rest = clipConvex(rest, normal, offset);
	}
	return panels; // whatever is left in the middle becomes air
}

/**
 * Carve one convex solid out of another, like a door out of a wall. What's left usually isn't convex anymore, so it
 * comes back as convex pieces: for every face of the cutter, slice off what's outside it, then carry on with the rest
 * (same trick as hollowOut()). What's left at the end is inside the cutter, so it goes away.
 * @param {THREE.Vector3[][]} faces convex solid
 * @param {THREE.Vector3[][]} cutter convex solid to carve out of it
 * @returns {THREE.Vector3[][][]} the pieces left over (just the solid itself if the cutter doesn't reach into it)
 */
export function carve(faces, cutter) {
	const overlap = boundsOf([{ faces }]).intersect(boundsOf([{ faces: cutter }])).getSize(new THREE.Vector3());
	if (Math.min(overlap.x, overlap.y, overlap.z) < 1e-6) return [faces]; // boxes apart or only touching: can't overlap

	const pieces = [];
	let rest = faces;
	for (const side of cutter) {
		const normal = faceNormal(side);
		if (normal.lengthSq() === 0) continue; // sliver face, no direction
		const offset = normal.dot(side[0]); // the cutter's side: normal·p = offset, outside is normal·p > offset
		const outside = clipConvex(rest, normal.clone().negate(), -offset);
		if (outside.length > 0 && volumeOf(outside) > 1e-9) pieces.push(outside); // skip flat leftovers
		rest = clipConvex(rest, normal, offset);
		if (rest.length === 0) break; // nothing left to carve
	}
	return pieces;
}

/**
 * Everything a hit can break: the pieces within reach, where they are now.
 * @param {object[]} shards
 * @param {THREE.Vector3} impact
 * @param {number} reach
 * @returns {{ mesh: THREE.Mesh, faces: THREE.Vector3[][] }[]}
 */
export function piecesInReach(shards, impact, reach) {
	return shards.flatMap((shard) => isFar(shard, impact, reach) ? [] : movedPieces(shard))
		.filter((piece) => boundsOf([piece]).distanceToPoint(impact) <= reach);
}

/**
 * About how much material (cubic units) is within reach: each piece's volume, times how much of its box is in the
 * cube around the hit. Not exact for tilted pieces, but good enough to decide how many shards to make.
 * @param {object[]} pieces from piecesInReach()
 * @param {THREE.Vector3} impact
 * @param {number} reach
 */
export function volumeInReach(pieces, impact, reach) {
	const cube = new THREE.Box3().setFromCenterAndSize(impact, new THREE.Vector3().setScalar(2 * reach));
	const boxVolume = (box) => {
		const size = box.getSize(new THREE.Vector3()); // 0 if the box is empty
		return size.x * size.y * size.z;
	};
	let total = 0;
	for (const piece of pieces) {
		const bounds = boundsOf([piece]);
		const whole = boxVolume(bounds);
		if (whole > 0) total += volumeOf(piece.faces) * boxVolume(bounds.intersect(cube)) / whole;
	}
	return total;
}

/**
 * Pick the shard centers ("seeds"): random spots inside the material (not in the air inside a building), within reach
 * of the impact. They get more crowded toward the impact, so shards are smallest there.
 * @param {object[]} pieces from piecesInReach()
 * @param {THREE.Vector3} impact where it got hit
 * @param {number} count how many shards
 * @param {number} reach how far from the impact things break
 * @param {() => number} [rng] random generator, Math.random by default
 * @returns {THREE.Vector3[]} seeds (at least 1, can be a bit fewer than count)
 */
export function pickShardSeeds(pieces, impact, count, reach, rng = Math.random) {
	const boxes = pieces.map((piece) => boundsOf([piece])); // checked first, much cheaper than looking at every face
	const insideMaterial = (p) => pieces.some((piece, i) => boxes[i].containsPoint(p) && insideConvex(p, piece.faces));

	const seeds = [];
	for (let i = 0; i < count; i++) {
		// Random direction from the impact, random distance. Walls are thin, so most land in the air: retry those.
		for (let tries = 0; tries < 60; tries++) {
			const candidate = impact.clone().addScaledVector(randomDirection(rng), reach * rng());
			if (!insideMaterial(candidate)) continue;
			seeds.push(candidate);
			break;
		}
	}
	if (seeds.length === 0) seeds.push(impact.clone()); // super unlucky: just use the impact itself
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
		if (isFar(shard, impact, reach)) {
			result.push(shard); // the same object, so its mesh gets kept too
			continue;
		}
		const { broken } = shard;
		const pieces = movedPieces(shard);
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

		// Still standing: what the seeds own breaks off, what the shell owns stays standing (as does anything farther).
		// A shard can stick out a bit past reach, so cut everything a bit farther than that too. Otherwise a part just
		// outside reach (a beam) stays whole while the wall it's built into gets cut, and the broken wall ends up inside it.
		const allSeeds = [...seeds, ...shell];
		const near = pieces.filter((piece) => boundsOf([piece]).distanceToPoint(impact) <= reach * CUT_RANGE);
		const standing = pieces.filter((piece) => !near.includes(piece));
		for (const seed of seeds) {
			const cell = cutPieces(near, seed, allSeeds);
			if (cell.length > 0) result.push({ broken: true, pieces: cell });
		}
		for (const seed of shell) standing.push(...cutPieces(near, seed, allSeeds));
		if (standing.length > 0) result.push({ broken: false, pieces: standing });
	}
	return result;
}

/** Quick check with the ball around a loose shard, so far away ones cost almost nothing. */
function isFar(shard, impact, reach) {
	if (!shard.broken) return false;
	const ball = shard.model.geometry.boundingSphere.clone().applyMatrix4(shard.model.matrix);
	return ball.distanceToPoint(impact) > reach;
}

/** A shard's pieces where they are now. shard.pieces stays where they were when the shard was made, only its mesh moves. */
function movedPieces(shard) {
	if (!shard.broken) return shard.pieces; // still standing, so it hasn't moved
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

/**
 * Which way a face points (length 1), or zero length if it's a sliver with no area.
 * @param {THREE.Vector3[]} face
 * @returns {THREE.Vector3}
 */
export function faceNormal(face) {
	// Sum of the triangles' cross products (one alone could be too thin to be exact).
	const normal = new THREE.Vector3();
	for (let i = 1; i + 1 < face.length; i++) {
		const toA = new THREE.Vector3().subVectors(face[i], face[0]);
		const toB = new THREE.Vector3().subVectors(face[i + 1], face[0]);
		normal.add(toA.cross(toB));
	}
	return normal.lengthSq() < 1e-16 ? normal.set(0, 0, 0) : normal.normalize();
}

/** Inside a convex solid = behind every one of its faces. */
function insideConvex(p, faces) {
	return faces.every((face) => faceNormal(face).dot(new THREE.Vector3().subVectors(p, face[0])) <= 0);
}

/** Volume of a convex solid (cubic units): add up the pyramids from one of its corners to every triangle. */
export function volumeOf(faces) {
	const tip = faces[0][0];
	let volume = 0;
	for (const face of faces) {
		for (let i = 1; i + 1 < face.length; i++) {
			const a = new THREE.Vector3().subVectors(face[0], tip);
			const b = new THREE.Vector3().subVectors(face[i], tip);
			const c = new THREE.Vector3().subVectors(face[i + 1], tip);
			volume += a.dot(b.cross(c)) / 6;
		}
	}
	return volume;
}
