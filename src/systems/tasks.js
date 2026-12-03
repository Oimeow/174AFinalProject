// Tasks the planet's NPC hands out. One at a time: accept it, do it, come back for RAM.
// Plain functions on the saved state (see state.js), so a task survives reloading the page. Every change saves.

import { saveState } from '../state.js';
import { chunkSeed, createRandom } from './random.js';

export const TASKS_PER_PLANET = 3; // after this many, the NPC has nothing left for you

/** One of a list, picked by a 0..1 number (rng() or a task's saved line). */
const pick = (list, roll) => list[Math.floor(roll * list.length)];

// What the NPC calls each building kind (one, many). null = any building.
const KIND_WORDS = { tower: ['tower', 'towers'], cottage: ['house', 'houses'] };
const wordsFor = (kind) => KIND_WORDS[kind] ?? ['building', 'buildings'];

/** "1 tower", "3 towers". */
function nameFor(kind, count) {
	const [one, many] = wordsFor(kind);
	return `${count} ${count === 1 ? one : many}`;
}

// Demolition comes in 3 flavors. Towers take about 4 bombs to knock down, cottages about 2, so towers pay more each.
const DEMOLITION_KINDS = [
	{ kind: null, min: 2, max: 4, reward: (goal) => goal - 1 },      // any building: 1..3 GB
	{ kind: 'tower', min: 1, max: 2, reward: (goal) => goal * 2 },   // 2..4 GB
	{ kind: 'cottage', min: 3, max: 5, reward: (goal) => goal - 2 }, // 1..3 GB
];

/**
 * Every kind of task. Each one makes a new task (from the planet's seeded random) and has the NPC's lines for it.
 * Each line list has a few versions; the task's saved `line` (0..1) picks one, so the reminder matches the offer's mood.
 */
const TASK_TYPES = {
	// Knock down N buildings (or only towers / only houses).
	demolition: {
		create(rng) {
			const { kind, min, max, reward } = pick(DEMOLITION_KINDS, rng());
			const goal = min + Math.floor(rng() * (max - min + 1));
			return { type: 'demolition', kind, goal, reward: reward(goal), progress: 0 };
		},
		offers: [
			(t) => `"This block's getting rebuilt. Knock down ${nameFor(t.kind, t.goal)} and I'll make it worth your while."`,
			(t) => `"Nobody's lived around here in years. Flatten ${nameFor(t.kind, t.goal)} for me."`,
			(t) => `"I need ${nameFor(t.kind, t.goal)} gone before the developers show up. You in?"`,
		],
		reminders: [
			(t) => `"Still waiting on those ${nameFor(t.kind, t.goal)}. You've got ${t.progress} so far."`,
			(t) => `"${t.progress} down, ${t.goal - t.progress} to go."`,
		],
		objective: (t) => `Knock down ${wordsFor(t.kind)[1]}: ${t.progress}/${t.goal}`,
	},

	// Knock down N buildings using at most `budget` bombs. Throwing one more than that fails it.
	bombBudget: {
		create(rng) {
			const goal = 1 + Math.floor(rng() * 2); // 1..2 buildings
			return { type: 'bombBudget', goal, budget: goal * 2 + 1, bombsUsed: 0, reward: goal + 1, progress: 0 }; // 2..3 GB
		},
		offers: [
			(t) => `"Bombs cost money, and I'm short on it. Knock down ${nameFor(null, t.goal)} with ${t.budget} bombs or fewer."`,
			(t) => `"Let's see how careful you are. ${nameFor(null, t.goal)}, ${t.budget} bombs, not one more."`,
			(t) => `"I've only got ${t.budget} bombs to spare. Make them count: ${nameFor(null, t.goal)}."`,
		],
		reminders: [
			(t) => `"${bombsLeft(t)} bombs left and ${t.goal - t.progress} to go. Make them count."`,
			(t) => `"Careful now. You've got ${bombsLeft(t)} bombs left."`,
		],
		objective: (t) => `Knock down buildings: ${t.progress}/${t.goal}  ·  Bombs left: ${bombsLeft(t)}`,
	},
};

const bombsLeft = (task) => task.budget - task.bombsUsed;

/** A planet's record (makes one the first time). failed = why the last task there failed, or null. */
function progressOf(state, planetSeed) {
	state.surfaceProgress[planetSeed] ??= { done: 0, failed: null };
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
	const type = pick(Object.keys(TASK_TYPES), rng());
	const task = TASK_TYPES[type].create(rng);
	task.line = rng(); // which version of the NPC's lines this task uses
	return task;
}

/** Start a task (the player pressed Accept). */
export function acceptTask(state, task, planetSeed) {
	state.task = task;
	progressOf(state, planetSeed).failed = null; // they're giving it another go
	saveState(state);
}

/**
 * A building just got knocked down (isDestroyed for the first time). Counts toward demolition and bomb budget.
 * @param {object} state
 * @param {object} building its record, for .kind ('tower' or 'cottage')
 */
export function taskBuildingDestroyed(state, building) {
	const task = state.task;
	if (!task || !(task.type === 'demolition' || task.type === 'bombBudget') || isTaskDone(task)) return;
	if (task.kind && building?.kind !== task.kind) return; // "towers only" doesn't count houses
	task.progress++;
	saveState(state);
}

/**
 * A bomb was just thrown. A bomb budget task counts it, and one past the budget fails the task.
 * @returns {boolean} true if this throw failed the task
 */
export function taskBombThrown(state, planetSeed) {
	const task = state.task;
	if (task?.type !== 'bombBudget' || isTaskDone(task)) return false;
	task.bombsUsed++;
	if (task.bombsUsed > task.budget) {
		failTask(state, planetSeed, 'budget');
		return true;
	}
	saveState(state);
	return false;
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

/**
 * The task is gone, no reward. The NPC offers it again (same task) next time you talk.
 * @param {string} reason 'left' = left the planet before handing it in, 'budget' = threw too many bombs
 */
export function failTask(state, planetSeed, reason = 'left') {
	if (!state.task) return;
	state.task = null;
	progressOf(state, planetSeed).failed = reason;
	saveState(state);
}

/** @returns {number} total GB of RAM collected */
export function ramOf(state) {
	return state.inventory.reduce((sum, item) => sum + (item.gb ?? 0), 0);
}

// ---- What the NPC says, and the HUD line ----

// Said before the offer when the last try failed, by why it failed.
const RETRY_LINES = {
	left: `"You ran off last time. Want to try again?"`,
	budget: `"Those bombs aren't free, you know. Want to try again?"`,
};

const DONE_LINES = [
	(t) => `"Thanks for the help. Here's ${t.reward} GB RAM for your troubles."`,
	(t) => `"Nice work. ${t.reward} GB RAM, as promised."`,
	(t) => `"Good job! Here's your ${t.reward} GB RAM."`,
];

const NO_TASK_LINES = [
	`"That's all I've got. Try another planet."`,
	`"Nothing left for you here. Maybe the next planet needs a hand."`,
];

export function offerText(task, state, planetSeed) {
	const text = pick(TASK_TYPES[task.type].offers, task.line ?? 0)(task);
	const retry = RETRY_LINES[progressOf(state, planetSeed).failed];
	return retry ? `${retry} ${text}` : text;
}

export const reminderText = (task) => pick(TASK_TYPES[task.type].reminders, task.line ?? 0)(task);
export const doneText = (task) => pick(DONE_LINES, task.line ?? 0)(task);
export const noTasksText = (planetSeed) => NO_TASK_LINES[Math.abs(planetSeed) % NO_TASK_LINES.length];

/** @returns {string} the HUD's goal line */
export function objectiveText(task) {
	return isTaskDone(task) ? 'Task complete, return to the NPC' : TASK_TYPES[task.type].objective(task);
}

/** @returns {string} the HUD line right after a bomb budget task fails */
export const budgetFailedText = () => 'Out of bombs: task failed. Talk to the NPC to try again';
