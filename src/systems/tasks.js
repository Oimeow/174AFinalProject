// Tasks the planet's NPC hands out. One at a time: accept it, do it, come back for RAM.
// Plain functions on the saved state (see state.js), so a task survives reloading the page. Every change saves.

import { saveState } from '../state.js';
import { chunkSeed, createRandom } from './random.js';

export const TASKS_PER_PLANET = 3; // after this many, the NPC has nothing left for you

/**
 * Every kind of task. Each one makes a new task and has the NPC's lines for it.
 * Only demolition so far; more get added here (salvage, delivery...).
 */
const TASK_TYPES = {
	demolition: {
		/** @param {() => number} rng seeded random, so a planet always gets the same task */
		create(rng) {
			const goal = 2 + Math.floor(rng() * 3); // 2..4 buildings
			return { type: 'demolition', goal, reward: goal - 1, progress: 0 }; // 1..3 GB
		},
		offer: (task) => `"This block's getting rebuilt. Knock down ${task.goal} buildings and I'll make it worth your while."`,
		reminder: (task) => `"Still waiting on those ${task.goal} buildings. You've got ${task.progress} so far."`,
		objective: (task) => `Knock down buildings: ${task.progress}/${task.goal}`,
	},
};

/** A planet's record (makes one the first time). */
function progressOf(state, planetSeed) {
	state.surfaceProgress[planetSeed] ??= { done: 0, ranOff: false };
	return state.surfaceProgress[planetSeed];
}

/**
 * What the NPC offers right now.
 * @param {object} state
 * @param {number} planetSeed
 * @returns {object|null} a new task, or null if you're already on one or the planet has none left
 */
export function offerFor(state, planetSeed) {
	if (state.task) return null; // one at a time
	const { done } = progressOf(state, planetSeed);
	if (done >= TASKS_PER_PLANET) return null;

	// The planet's nth task always comes out the same (same idea as chunk seeds), so a failed task comes back the same.
	const rng = createRandom(chunkSeed(planetSeed, done, 0));
	const types = Object.keys(TASK_TYPES);
	const type = types[Math.floor(rng() * types.length)];
	return TASK_TYPES[type].create(rng);
}

/** Start a task (the player pressed Accept). */
export function acceptTask(state, task, planetSeed) {
	state.task = task;
	progressOf(state, planetSeed).ranOff = false; // they came back for it
	saveState(state);
}

/** A building just got knocked down (isDestroyed for the first time). Counts toward a demolition task. */
export function taskBuildingDestroyed(state) {
	const task = state.task;
	if (task?.type !== 'demolition' || isTaskDone(task)) return;
	task.progress++;
	saveState(state);
}

/** @returns {boolean} progress reached the goal: go back to the NPC */
export function isTaskDone(task) {
	return task.progress >= task.goal;
}

/**
 * Hand in a finished task: the RAM goes into the inventory, and the planet moves on to its next task.
 * @returns {number} GB given
 */
export function claimReward(state, planetSeed) {
	const { reward } = state.task;
	state.inventory.push({ gb: reward, planet: planetSeed });
	progressOf(state, planetSeed).done++;
	state.task = null;
	saveState(state);
	return reward;
}

/** Leaving the planet with a task not handed in: it's gone, no reward. The NPC offers it again next visit. */
export function failTask(state, planetSeed) {
	if (!state.task) return;
	state.task = null;
	progressOf(state, planetSeed).ranOff = true;
	saveState(state);
}

/** @returns {number} total GB of RAM collected */
export function ramOf(state) {
	return state.inventory.reduce((sum, item) => sum + (item.gb ?? 0), 0);
}

// ---- What the NPC says, and the HUD line ----

export function offerText(task, state, planetSeed) {
	const text = TASK_TYPES[task.type].offer(task);
	return progressOf(state, planetSeed).ranOff ? `"You ran off last time. Want to try again?" ${text}` : text;
}

export const reminderText = (task) => TASK_TYPES[task.type].reminder(task);
export const doneText = (task) => `"Thanks for the help. Here's ${task.reward} GB RAM for your troubles."`;
export const noTasksText = () => `"That's all I've got. Try another planet."`;

/** @returns {string} the HUD's goal line */
export function objectiveText(task) {
	return isTaskDone(task) ? 'Task complete, return to the NPC' : TASK_TYPES[task.type].objective(task);
}
