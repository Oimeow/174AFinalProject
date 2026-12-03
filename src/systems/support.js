// What holds a building up: after a hit, any part that isn't connected to the ground anymore breaks off and falls.
// Pieces are the same as in fracture.js: { mesh, faces }, a face is a loop of corner points.

import { boundsOf, faceNormal } from './fracture.js';

const TOUCH_GAP = 0.01;      // pieces closer than this count as touching (cuts aren't perfectly exact)
const MIN_CONTACT = 0.01;    // two pieces need at least this much shared area to hold each other up (square units)
const GROUND_HEIGHT = 0.01;  // pieces reaching this low are sitting on the ground

/**
 * Split off the parts of the standing shard that nothing connects to the ground anymore. Each one becomes a
 * loose shard of its own (with no mesh yet), so it falls in one piece.
 * @param {object[]} shards from breakShards()
 * @param {object} [before] the standing shard before the hit: if it came through untouched, there's nothing to check
 * @returns {object[]} same shards, with the standing one split up if it needs to be
 */
export function dropFloating(shards, before) {
	const standing = shards.find((shard) => !shard.broken);
	if (!standing || standing === before) return shards; // nothing standing left, or the hit didn't reach it

	const [grounded, ...floating] = groupsOf(standing.pieces);
	const rest = shards.filter((shard) => shard !== standing);
	if (floating.length === 0) return shards; // still one connected building

	// grounded can be empty, when the hit broke everything that touched the ground.
	const kept = grounded.length > 0 ? [{ broken: false, pieces: grounded }] : [];
	return [...rest, ...kept, ...floating.map((pieces) => ({ broken: true, pieces }))];
}

/**
 * Sort pieces into groups that touch each other. The first group is the one on the ground (empty if none is).
 * @param {{ faces: THREE.Vector3[][] }[]} pieces
 * @returns {object[][]}
 */
function groupsOf(pieces) {
	const info = pieces.map(describe);

	// Who touches who. Box check first: it's cheap and rules out almost every pair.
	const links = pieces.map(() => []);
	for (let i = 0; i < pieces.length; i++) {
		for (let j = i + 1; j < pieces.length; j++) {
			if (!info[i].box.intersectsBox(info[j].box)) continue;
			if (!touching(info[i], info[j])) continue;
			links[i].push(j);
			links[j].push(i);
		}
	}

	// Flood out from every piece on the ground: whatever it reaches stays up.
	const group = new Array(pieces.length).fill(-1); // which group each piece is in, -1 = not found yet
	const spread = (start, id) => {
		const todo = [start];
		group[start] = id;
		while (todo.length > 0) {
			for (const next of links[todo.pop()]) {
				if (group[next] !== -1) continue;
				group[next] = id;
				todo.push(next);
			}
		}
	};
	info.forEach((piece, i) => {
		if (group[i] === -1 && piece.box.min.y <= GROUND_HEIGHT) spread(i, 0);
	});
	// Everything else: one group per bunch of pieces that hang together.
	let count = 1;
	group.forEach((id, i) => {
		if (id === -1) spread(i, count++);
	});

	const groups = Array.from({ length: count }, () => []);
	pieces.forEach((piece, i) => groups[group[i]].push(piece));
	return groups;
}

/** What touching() needs about a piece, worked out once: its box, and each face's direction and plane. */
function describe(piece) {
	const box = boundsOf([piece]).expandByScalar(TOUCH_GAP / 2); // so pieces just touching still overlap
	const faces = piece.faces
		.map((points) => {
			const normal = faceNormal(points);
			return { points, normal, offset: normal.dot(points[0]) }; // the face's plane: normal·p = offset
		})
		.filter((face) => face.normal.lengthSq() > 0); // slivers with no area don't hold anything up
	return { box, faces, corners: piece.faces.flat() };
}

/**
 * Do two convex pieces touch with some area (not just at an edge or a corner), or overlap?
 * Uses each face's direction as a test axis: squash both pieces onto it, and if there's a gap they're apart.
 */
function touching(a, b) {
	let shallowest = Infinity; // smallest overlap over all the axes
	for (const { normal } of [...a.faces, ...b.faces]) {
		const overlap = overlapAlong(a.corners, b.corners, normal);
		if (overlap < -TOUCH_GAP) return false; // gap along this axis: they don't touch
		shallowest = Math.min(shallowest, overlap);
	}
	if (shallowest > TOUCH_GAP) return true; // they overlap (like a beam built into a wall)

	// Just touching: find two faces lying on the same plane, back to back, and check how much they share.
	for (const fa of a.faces) {
		for (const fb of b.faces) {
			if (fa.normal.dot(fb.normal) > -0.999) continue;        // not facing each other
			if (Math.abs(fa.offset + fb.offset) > TOUCH_GAP) continue; // facing each other, but not on the same plane
			if (sharedArea(fa, fb) >= MIN_CONTACT) return true;
		}
	}
	return false;
}

/** How much the two sets of points overlap when squashed onto one direction (negative = gap between them). */
function overlapAlong(pointsA, pointsB, axis) {
	const range = (points) => {
		let min = Infinity;
		let max = -Infinity;
		for (const p of points) {
			const d = axis.dot(p);
			min = Math.min(min, d);
			max = Math.max(max, d);
		}
		return [min, max];
	};
	const [minA, maxA] = range(pointsA);
	const [minB, maxB] = range(pointsB);
	return Math.min(maxA, maxB) - Math.max(minA, minB);
}

/** Area of the overlap of two faces on the same plane: trim fb to inside fa's edges, then measure what's left. */
function sharedArea(fa, fb) {
	let shape = fb.points;
	const n = fa.normal;
	const corners = fa.points;
	for (let i = 0; i < corners.length && shape.length >= 3; i++) {
		const start = corners[i];
		const edge = corners[(i + 1) % corners.length].clone().sub(start);
		const inward = n.clone().cross(edge); // in the plane, pointing into fa (its corners go counterclockwise around n)
		shape = trimPolygon(shape, inward, inward.dot(start));
	}
	return shape.length >= 3 ? polygonArea(shape) : 0;
}

/** Keep the part of a flat polygon where direction·p >= offset. */
function trimPolygon(points, direction, offset) {
	const kept = [];
	for (let i = 0; i < points.length; i++) {
		const p = points[i];
		const q = points[(i + 1) % points.length];
		const dp = direction.dot(p) - offset;
		const dq = direction.dot(q) - offset;
		if (dp >= 0) kept.push(p);
		if ((dp >= 0) !== (dq >= 0)) kept.push(p.clone().lerp(q, dp / (dp - dq))); // edge crosses the line: add where
	}
	return kept;
}

/** Area of a flat convex polygon: add up the triangles from its first corner. */
function polygonArea(points) {
	let twice = 0;
	for (let i = 1; i + 1 < points.length; i++) {
		const toA = points[i].clone().sub(points[0]);
		const toB = points[i + 1].clone().sub(points[0]);
		twice += toA.cross(toB).length();
	}
	return twice / 2;
}
