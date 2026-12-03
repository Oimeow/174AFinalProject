// Tasks the planet's NPC hands out. One at a time: accept it, do it, come back for RAM.
// Plain functions on the saved state (see state.js), so a task survives reloading the page. Every change saves.

import { saveState } from '../state.js';
import { chunkSeed, createRandom } from './random.js';
import { CLEAN_JOB_LIMIT } from '../constants.js';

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
 *
 * `needs` = what the world has to fill in before the offer is shown (see SurfaceWorld.fillTargets):
 *   'building'  -> task.target, one building near the NPC
 *   'neighbors' -> task.target plus task.neighbors, the buildings right next to it
 *   'roofs'     -> task.targets, a few buildings in a row (task.goal = how many it found)
 *   'spot'      -> task.target, a point out in the open (no building)
 *   'towns'     -> task.towns, some nearby towns (see towns.js), each { id, name, x, y, z, chunks, buildings, goal, progress }
 * A target is plain numbers: { x, y, z, height } plus { cx, cz, index, kind } when it's a building.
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

	// Knock down one building the NPC picked. It gets a marker (beam + orange tint).
	hitJob: {
		needs: 'building',
		create(rng) {
			return { type: 'hitJob', goal: 1, reward: 2, progress: 0, pick: rng() }; // pick: which nearby building, 0..1
		},
		offers: [
			(t) => `"There's a ${targetWord(t)} out there that has to go. I'll mark it for you."`,
			(t) => `"Someone owes me money, and their ${targetWord(t)} is about to pay for it. I'll mark it."`,
			(t) => `"That ${targetWord(t)} is an eyesore. I'll light it up for you, you knock it down."`,
		],
		reminders: [
			(t) => `"Follow the light. That ${targetWord(t)} isn't going to knock itself down."`,
			() => `"It's still standing. Look for the beam."`,
		],
		objective: (t) => `Knock down the marked ${targetWord(t)}`,
	},

	// Hit job, but the buildings right next to it (tinted blue) have to stay mostly standing.
	cleanJob: {
		needs: 'neighbors',
		create(rng) {
			return { type: 'cleanJob', goal: 1, reward: 3, progress: 0, pick: rng() };
		},
		offers: [
			(t) => `"That ${targetWord(t)} has to go, but the neighbors are friends of mine. Don't wreck the ones next to it."`,
			(t) => `"Careful work, this one. The marked ${targetWord(t)} goes, the buildings around it stay standing."`,
			(t) => `"Precision job. Take down the ${targetWord(t)} I mark, and keep your bombs off its neighbors."`,
		],
		reminders: [
			(t) => `"The ${targetWord(t)} with the light on it. Go easy on the blue ones."`,
			() => `"Remember: the neighbors stay standing."`,
		],
		objective: (t) => `Knock down the marked ${targetWord(t)}, leave the blue ones standing`,
	},

	// Stand on a few marked roofs, one after the other (the grapple helps). progress = how many roofs so far.
	rooftop: {
		needs: 'roofs',
		create(rng) {
			return { type: 'rooftop', goal: 3, reward: 2, progress: 0, pick: rng() }; // goal drops if fewer roofs are around
		},
		offers: [
			(t) => `"Let's see what that grapple can do. Get up on the ${nameFor(null, t.goal)} I mark, one after the other."`,
			(t) => `"I'm looking for a spot for a new antenna. Go stand on each of the ${t.goal} roofs I mark."`,
			(t) => `"Roof run! ${t.goal} rooftops, in order. I'll mark the next one each time."`,
		],
		reminders: [
			(t) => `"${t.goal - t.progress} roofs to go. Follow the light."`,
			() => `"Up you go. Grapple onto the marked roof."`,
		],
		objective: (t) => `Get on the marked roof: ${t.progress}/${t.goal}`,
	},

	// Walk out to a spot in the open, away from town.
	scout: {
		needs: 'spot',
		create(rng) {
			return { type: 'scout', goal: 1, reward: 1, progress: 0, pick: rng() };
		},
		offers: [
			() => `"My drone went down somewhere out in the hills. I'll mark where it last pinged. Go find it."`,
			() => `"Something crashed out past town last night. Go take a look, I'll mark the spot."`,
			() => `"I need someone to check on the hills. Walk out to the marker for me."`,
		],
		reminders: [
			() => `"It's out in the hills. Just follow the light."`,
			() => `"Still haven't been out there? Follow the beam."`,
		],
		objective: () => 'Reach the marker',
	},

	// Knock down a share of one nearby town (counted by buildings in its chunks).
	townJob: {
		needs: 'towns',
		townCount: 1,
		create(rng) {
			// share: the world turns it into a goal once it knows how big the town is (see setTaskTowns)
			return { type: 'townJob', share: 0.05 + rng() * 0.05, goal: 0, reward: 3, progress: 0, pick: rng() };
		},
		offers: [
			(t) => `"The folks in ${townName(t)} have been getting on my nerves. Knock down ${t.goal} of their buildings, about ${percent(t)}% of the place."`,
			(t) => `"${townName(t)} is getting torn down anyway. Give them a head start: ${t.goal} buildings."`,
			(t) => `"I'll mark ${townName(t)} for you. Knock down ${t.goal} buildings there, that's about ${percent(t)}% of it."`,
		],
		reminders: [
			(t) => `"${townName(t)} still has ${t.goal - t.progress} buildings with your name on them."`,
			(t) => `"Follow the beam to ${townName(t)}."`,
		],
		objective: (t) => `Knock down buildings in ${townName(t)}: ${t.progress}/${t.goal}`,
	},

	// A few buildings in each of a few different towns.
	townTour: {
		needs: 'towns',
		townCount: 3,
		create(rng) {
			return { type: 'townTour', perTown: 2, goal: 0, reward: 4, progress: 0, pick: rng() }; // goal = perTown * towns
		},
		offers: [
			(t) => `"Let's spread the word. Knock down ${t.perTown} buildings in each of ${townList(t)}."`,
			(t) => `"${t.towns.length} towns, ${t.perTown} buildings each: ${townList(t)}. Go make some noise."`,
			(t) => `"Take a little tour for me: ${townList(t)}. ${t.perTown} buildings in every one."`,
		],
		reminders: [
			(t) => `"Still ${t.towns.filter((town) => town.progress < town.goal).length} towns to go."`,
			(t) => `"Next stop: ${nextTown(t)?.name}. Follow the beam."`,
		],
		objective: (t) => t.towns.map((town) => `${town.name} ${town.progress}/${town.goal}`).join('  ·  '),
	},
};

const TOWN_JOB_LEAST = 3;
const TOWN_JOB_MOST = 10;
const TOWN_JOB_BIG = 7; // this many buildings or more pays 4 GB instead of 3
const townName = (task) => task.towns?.[0]?.name ?? 'that town';
const percent = (task) => Math.round((task.goal / task.towns[0].buildings) * 100); // of the actual goal (it may be capped)
const nextTown = (task) => task.towns.find((town) => town.progress < town.goal);
/** "Ashford, Elmdale and Oakton" */
function townList(task) {
	const names = task.towns.map((town) => town.name);
	return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
}

const bombsLeft = (task) => task.budget - task.bombsUsed;
const targetWord = (task) => wordsFor(task.target?.kind)[0];

/** A planet's record (makes one the first time). failed = why the last task there failed, or null. */
function progressOf(state, planetSeed) {
	state.surfaceProgress[planetSeed] ??= { done: 0, failed: null };
	return state.surfaceProgress[planetSeed];
}

/**
 * What the NPC offers right now. For tasks with `needs`, the world fills in the targets after this (fillTargets).
 * @param {object} state
 * @param {number} planetSeed
 * @param {boolean} [hasBuildings] false if there's no building near the NPC to mark: no building tasks then
 * @param {boolean} [hasTowns] false if there aren't enough towns around for town tasks
 * @returns {object|null} a new task, or null if you're already on one or the planet has none left
 */
export function offerFor(state, planetSeed, hasBuildings = true, hasTowns = true) {
	if (state.task) return null; // one at a time
	const { done } = progressOf(state, planetSeed);
	if (done >= TASKS_PER_PLANET) return null;

	// The planet's nth task always comes out the same (same idea as chunk seeds), so a failed task comes back the same.
	const rng = createRandom(chunkSeed(planetSeed, done, 0));
	const needsBuilding = (type) => ['building', 'neighbors', 'roofs'].includes(TASK_TYPES[type].needs);
	const types = Object.keys(TASK_TYPES)
		.filter((type) => hasBuildings || !needsBuilding(type))
		.filter((type) => hasTowns || TASK_TYPES[type].needs !== 'towns');
	const type = pick(types, rng());
	const task = TASK_TYPES[type].create(rng);
	task.line = rng(); // which version of the NPC's lines this task uses
	return task;
}

/** @returns {string|undefined} what the world has to fill in for this task ('building', 'neighbors', 'roofs', 'spot', 'towns') */
export const needsOf = (task) => TASK_TYPES[task.type].needs;

/** @returns {number} how many towns a town task wants (0 for other tasks) */
export const townsWanted = (task) => TASK_TYPES[task.type].townCount ?? 0;

/**
 * Give a town task its towns (the world found them) and work out the goals.
 * @param {object} task
 * @param {{ id: string, name: string, x: number, y: number, z: number, chunks: string[], buildings: number }[]} towns
 */
export function setTaskTowns(task, towns) {
	// A town job's share of the town, kept to 3..10 buildings (a big city's 10% would be a lot of bombs)
	const goalFor = (buildings) => (task.type === 'townJob'
		? Math.min(TOWN_JOB_MOST, Math.max(TOWN_JOB_LEAST, Math.round(buildings * task.share)))
		: task.perTown);
	task.towns = towns.map(({ id, name, x, y, z, chunks, buildings }) => ({ id, name, x, y, z, chunks, buildings, goal: goalFor(buildings), progress: 0 }));
	task.goal = task.towns.reduce((sum, town) => sum + town.goal, 0);
	if (task.type === 'townJob') task.reward = task.goal >= TOWN_JOB_BIG ? 4 : 3;
}

/** @returns {boolean} the building record is the one the target points at (same chunk, same spot in its list) */
export const isTarget = (target, building) =>
	!!target && building?.cx === target.cx && building.cz === target.cz && building.index === target.index;

/** @returns {object|null} where the marker goes right now: the roof you're on your way to, or the one target */
export function markerTargetOf(task) {
	if (task.towns) { // town tasks: the downtown of the next town that still needs work
		const town = nextTown(task);
		return town ? { x: town.x, y: town.y, z: town.z, height: 0, label: town.name } : null;
	}
	return (task.targets ? task.targets[task.progress] : task.target) ?? null;
}

/** Start a task (the player pressed Accept). */
export function acceptTask(state, task, planetSeed) {
	state.task = task;
	progressOf(state, planetSeed).failed = null; // they're giving it another go
	saveState(state);
}

/**
 * A building just got knocked down (isDestroyed for the first time). Counts toward demolition, bomb budget, hit job,
 * clean job. Knocking down a roof you still had to get on fails a roof run.
 * @param {object} state
 * @param {object} building its record, for .kind ('tower' or 'cottage') and which one it is (.cx, .cz, .index)
 * @param {number} planetSeed
 * @returns {string|null} why the task failed because of this, or null
 */
export function taskBuildingDestroyed(state, building, planetSeed) {
	const task = state.task;
	if (!task || isTaskDone(task)) return null;
	if (task.type === 'rooftop') {
		const stillNeeded = task.targets.slice(task.progress).some((roof) => isTarget(roof, building));
		return stillNeeded ? failTask(state, planetSeed, 'wrecked') : null;
	}
	if (task.towns) { // town tasks: counts if it's in one of the towns (and that town still needs some)
		const town = task.towns.find((t) => t.chunks.includes(`${building.cx},${building.cz}`));
		if (!town || town.progress >= town.goal) return null;
		town.progress++;
		task.progress++;
		saveState(state);
		return null;
	}
	if (!['demolition', 'bombBudget', 'hitJob', 'cleanJob'].includes(task.type)) return null;
	if (task.kind && building?.kind !== task.kind) return null; // "towers only" doesn't count houses
	if (task.target && !isTarget(task.target, building)) return null; // hit/clean job: only the marked one
	task.progress++;
	saveState(state);
	return null;
}

/**
 * A building just took a hit. Breaking too much of one of a clean job's neighbors fails it.
 * @param {number} damage the building's damage after the hit, 0..1 (see damage.js)
 * @returns {string|null} why the task failed because of this, or null
 */
export function taskBuildingDamaged(state, building, damage, planetSeed) {
	const task = state.task;
	if (task?.type !== 'cleanJob' || isTaskDone(task)) return null;
	const isNeighbor = task.neighbors.some((neighbor) => isTarget(neighbor, building));
	return isNeighbor && damage >= CLEAN_JOB_LIMIT ? failTask(state, planetSeed, 'messy') : null;
}

/**
 * A bomb was just thrown. A bomb budget task counts it, and one past the budget fails the task.
 * @returns {string|null} why the task failed because of this, or null
 */
export function taskBombThrown(state, planetSeed) {
	const task = state.task;
	if (task?.type !== 'bombBudget' || isTaskDone(task)) return null;
	task.bombsUsed++;
	if (task.bombsUsed > task.budget) return failTask(state, planetSeed, 'budget');
	saveState(state);
	return null;
}

/** The player got to the marker (stood on the roof, reached the spot): on to the next one, or done. */
export function taskMarkerReached(state) {
	const task = state.task;
	if (!task || !['rooftop', 'scout'].includes(task.type) || isTaskDone(task)) return;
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

/**
 * The task is gone, no reward. The NPC offers it again (same task) next time you talk.
 * @param {string} reason a key of FAIL_LINES: 'left' = left the planet before handing it in, and so on
 * @returns {string|null} the reason, or null if there was no task to fail
 */
export function failTask(state, planetSeed, reason = 'left') {
	if (!state.task) return null;
	state.task = null;
	progressOf(state, planetSeed).failed = reason;
	saveState(state);
	return reason;
}

/** @returns {number} total GB of RAM collected */
export function ramOf(state) {
	return state.inventory.reduce((sum, item) => sum + (item.gb ?? 0), 0);
}

// ---- What the NPC says, and the HUD line ----

// Why a task failed: what the HUD says right away, and what the NPC says before offering it again.
const FAIL_LINES = {
	left: { hud: null, npc: `"You ran off last time. Want to try again?"` }, // you're on another page by then, no HUD line
	budget: { hud: 'Out of bombs', npc: `"Those bombs aren't free, you know. Want to try again?"` },
	messy: { hud: 'You wrecked a neighbor', npc: `"The neighbors are not happy with me. Want to try again?"` },
	wrecked: { hud: 'You knocked down a roof you needed', npc: `"You were supposed to climb it, not blow it up. Try again?"` },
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
	const retry = FAIL_LINES[progressOf(state, planetSeed).failed]?.npc;
	return retry ? `${retry} ${text}` : text;
}

export const reminderText = (task) => pick(TASK_TYPES[task.type].reminders, task.line ?? 0)(task);
export const doneText = (task) => pick(DONE_LINES, task.line ?? 0)(task);
export const noTasksText = (planetSeed) => NO_TASK_LINES[Math.abs(planetSeed) % NO_TASK_LINES.length];

/** @returns {string} the HUD's goal line */
export function objectiveText(task) {
	return isTaskDone(task) ? 'Task complete, return to the NPC' : TASK_TYPES[task.type].objective(task);
}

/** @returns {string} the HUD line right after a task fails, e.g. "Out of bombs: task failed. ..." */
export const failedText = (reason) => `${FAIL_LINES[reason].hud}: task failed. Talk to the NPC to try again`;
