// flat world gravity (maybe different depending on world), jumping, ground checks

/**
 * Move falling shards one frame, and stop the ones that reach the ground (y = 0). They don't bump into each other.
 * @param {{ model: THREE.Mesh, velocity: THREE.Vector3, bottom: number }[]} falling
 * @param {number} gravity units/s^2, downward
 * @param {number} dt seconds since last frame
 * @returns {object[]} the ones still falling
 */
export function updateFalling(falling, gravity, dt) {
	return falling.filter((shard) => {
		shard.velocity.y -= gravity * dt; // gravity changes the speed...
		shard.model.position.addScaledVector(shard.velocity, dt); // ...and the speed changes the position

		const lowest = shard.model.position.y + shard.bottom; // y of its lowest corner
		if (lowest > 0) return true;

		shard.model.position.y -= lowest; // it went a bit into the ground this frame, lift it back out
		shard.velocity.set(0, 0, 0);
		return false; // landed
	});
}
