// ram collected, current world, popups, etc
// Plain HTML laid over the canvas :D

import { PC_RAM_GOAL } from '../constants.js';

const STYLE = `
.hud { position: fixed; inset: 0; pointer-events: none; font-family: system-ui, sans-serif; color: #fff; }
.hud-bar { position: relative; display: flex; justify-content: space-between; align-items: center;
	height: 40px; padding: 0 16px; background: rgba(0, 0, 0, 0.5);
	font-size: 16px; font-weight: 600; letter-spacing: 0.05em; }
.hud-seed { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); /* dead center of the bar */
	font-size: 13px; opacity: 0.7; } /* smaller + dimmer: debug info, not gameplay info */
.hud-crosshair { position: absolute; left: 50%; top: 50%; width: 6px; height: 6px; transform: translate(-50%, -50%);
	border-radius: 50%; background: #fff; box-shadow: 0 0 0 1.5px rgba(0, 0, 0, 0.6); } /* dark ring so it shows on white too */
.hud-prompt { position: absolute; left: 50%; bottom: 25%; transform: translateX(-50%);
	padding: 8px 14px; border-radius: 6px; background: rgba(0, 0, 0, 0.6); font-size: 16px; font-weight: 600; }
.hud-dialog-backdrop { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
	background: rgba(0, 0, 0, 0.35); pointer-events: auto; } /* auto: blocks clicks from reaching the game behind it */
.hud-objective { position: absolute; left: 16px; top: 52px; padding: 6px 12px; border-radius: 6px;
	background: rgba(0, 0, 0, 0.5); font-size: 15px; font-weight: 600; }
.hud-dialog { position: relative; width: min(560px, calc(100% - 32px)); box-sizing: border-box; padding: 32px 32px 24px;
	display: flex; flex-direction: column; gap: 16px;
	background: rgba(15, 18, 28, 0.92); border: 2px solid #3399ff; border-radius: 12px; }
.hud-dialog-close { position: absolute; top: 8px; right: 12px; font-size: 22px; line-height: 1; color: #fff; opacity: 0.6;
	background: none; border: none; cursor: pointer; }
.hud-dialog-text { margin: 0; font-size: 19px; line-height: 1.5; }
.hud-dialog-detail { margin: 0; font-size: 16px; font-weight: 600; color: #7fd4ff; }
.hud-dialog-buttons { display: flex; justify-content: center; gap: 12px; margin-top: 8px; }
.hud-dialog-button { min-width: 120px; padding: 10px 18px; border-radius: 8px; border: 2px solid #3399ff; cursor: pointer;
	background: rgba(51, 153, 255, 0.15); color: #fff; font: inherit; font-size: 16px; font-weight: 600; }
.hud-dialog-button:hover { background: rgba(51, 153, 255, 0.35); }
.hud-marker { position: absolute; transform: translate(-50%, -50%); display: flex; flex-direction: column; align-items: center;
	color: #ffcc33; font-size: 14px; font-weight: 700; text-shadow: 0 0 3px #000, 0 0 3px #000; } /* same yellow as the beam */
.hud-marker-arrow { font-size: 18px; line-height: 1; }
.hud-toast { position: absolute; left: 50%; top: 22%; transform: translateX(-50%); text-align: center;
	text-shadow: 0 0 6px rgba(0, 0, 0, 0.8); opacity: 0; transition: opacity 0.6s; }
.hud-toast.shown { opacity: 1; }
.hud-toast-title { font-size: 30px; font-weight: 700; letter-spacing: 0.04em; }
.hud-toast-detail { margin-top: 4px; font-size: 16px; font-weight: 600; opacity: 0.85; }
.hud-right { display: flex; gap: 18px; }
.hud-fade { position: absolute; inset: 0; background: #fff; opacity: 0; transition: opacity 1s linear; } /* takeoff fade */
.hud [hidden] { display: none !important; } /* otherwise display: flex above would override the hidden attribute */
`;

export class Hud {
	constructor() {
		// pointer-events - none so lets clicks pass through to the canvas, so pointer lock still works.
		this.root = document.createElement('div');
		this.root.className = 'hud';
		this.root.innerHTML = `
			<style>${STYLE}</style>
			<div class="hud-bar">
				<span class="hud-planet"></span>
				<span class="hud-seed" hidden></span>
				<span class="hud-right"><span class="hud-fuel" hidden></span><span class="hud-ram"></span></span>
			</div>
			<div class="hud-crosshair"></div>
			<div class="hud-marker" hidden><span class="hud-marker-text"></span><span class="hud-marker-arrow">▲</span></div>
			<div class="hud-objective" hidden></div>
			<div class="hud-toast"><div class="hud-toast-title"></div><div class="hud-toast-detail"></div></div>
			<div class="hud-prompt" hidden></div>
			<div class="hud-dialog-backdrop" hidden>
				<div class="hud-dialog">
					<button class="hud-dialog-close" aria-label="Close">✕</button>
					<p class="hud-dialog-text"></p>
					<p class="hud-dialog-detail" hidden></p>
					<div class="hud-dialog-buttons"></div>
				</div>
			</div>
			<div class="hud-fade"></div>
		`;
		this.planetEl = this.root.querySelector('.hud-planet');
		this.ramEl = this.root.querySelector('.hud-ram');
		this.fuelEl = this.root.querySelector('.hud-fuel');
		this.fadeEl = this.root.querySelector('.hud-fade');
		this.seedEl = this.root.querySelector('.hud-seed');
		this.promptEl = this.root.querySelector('.hud-prompt');
		this.objectiveEl = this.root.querySelector('.hud-objective');
		this.dialogEl = this.root.querySelector('.hud-dialog-backdrop');
		this.dialogTextEl = this.root.querySelector('.hud-dialog-text');
		this.dialogDetailEl = this.root.querySelector('.hud-dialog-detail');
		this.dialogButtonsEl = this.root.querySelector('.hud-dialog-buttons');
		this.toastEl = this.root.querySelector('.hud-toast');
		this.toastTimer = null;
		this.markerEl = this.root.querySelector('.hud-marker');
		this.markerTextEl = this.root.querySelector('.hud-marker-text');
		this.markerArrowEl = this.root.querySelector('.hud-marker-arrow');

		this.promptText = null;
		this.objectiveText = null;
		this.onDialogClose = null;
		this.root.querySelector('.hud-dialog-close').addEventListener('click', () => this.closeDialog());

		this.setPlanet('PLANET');
		this.setRam(0);
	}

	/** Put the HUD on the page. */
	show() {
		document.body.appendChild(this.root);
	}

	/** Take the HUD off the page. */
	hide() {
		this.root.remove();
	}

	/** @param {string} name planet name shown on the left */
	setPlanet(name) {
		this.planetEl.textContent = `🪐 ${name}`;
	}

	/** @param {number|null} seed world seed shown in the middle (for debugging), or null to hide it */
	setSeed(seed) {
		this.seedEl.hidden = seed === null; // not !seed, since 0 is a valid seed
		this.seedEl.textContent = `SEED ${seed}`;
	}

	/** @param {number} gb RAM collected so far, shown on the right out of what the PC needs */
	setRam(gb) {
		this.ramEl.textContent = `${gb} / ${PC_RAM_GOAL} GB RAM`;
	}

	/** @param {{ fuelLevel: number, maxFuelLevel: number }|null} fuel the ship's fuel, shown next to the RAM; null hides it */
	setFuel(fuel) {
		this.fuelEl.hidden = !fuel;
		if (fuel) this.fuelEl.textContent = `⛽ ${Math.round(fuel.fuelLevel)} / ${fuel.maxFuelLevel}`;
	}

	/**
	 * Fade the whole screen to white (the takeoff ends with this, like the landing in space starts with it).
	 * @param {number} seconds how long the fade takes
	 * @param {() => void} then runs once it's fully white
	 */
	fadeToWhite(seconds, then) {
		this.fadeEl.style.transitionDuration = `${seconds}s`;
		this.fadeEl.style.opacity = '1'; // the CSS transition animates it
		setTimeout(then, seconds * 1000);
	}

	/** @param {string|null} text the current task's goal, top left (like "Knock down buildings: 0/3"), or null to hide */
	setObjective(text) {
		if (text === this.objectiveText) return; // called every frame; skip when nothing changed
		this.objectiveText = text;
		this.objectiveEl.hidden = !text;
		if (text) this.objectiveEl.textContent = text;
	}

	/** @param {string|null} text hint above the bottom of the screen, or null to hide it */
	setPrompt(text) {
		if (text === this.promptText) return; // called every frame; skip when nothing changed
		this.promptText = text;
		this.promptEl.hidden = !text;
		if (text) this.promptEl.textContent = text;
	}

	/**
	 * The task marker's label: distance, plus an arrow pointing at it. Called every frame.
	 * @param {{ x: number, y: number, text: string, angle: number }|null} marker x, y in pixels from the top left;
	 *   angle = which way the arrow points, radians clockwise from straight up. null hides it
	 */
	setMarker(marker) {
		this.markerEl.hidden = !marker;
		if (!marker) return;
		this.markerEl.style.left = `${marker.x}px`;
		this.markerEl.style.top = `${marker.y}px`;
		if (this.markerTextEl.textContent !== marker.text) this.markerTextEl.textContent = marker.text;
		this.markerArrowEl.style.transform = `rotate(${marker.angle}rad)`;
	}

	/**
	 * Big text in the upper middle that fades in, stays a few seconds, and fades out. Like "Entering Ashford".
	 * @param {string} title
	 * @param {string} [detail] a smaller line under it
	 * @param {number} [seconds] how long it stays before fading out
	 */
	showToast(title, detail = '', seconds = 3) {
		this.toastEl.querySelector('.hud-toast-title').textContent = title;
		this.toastEl.querySelector('.hud-toast-detail').textContent = detail;
		this.toastEl.classList.add('shown'); // the CSS transition fades it in
		clearTimeout(this.toastTimer); // a new toast restarts the clock
		this.toastTimer = setTimeout(() => this.toastEl.classList.remove('shown'), seconds * 1000);
	}

	get isDialogOpen() {
		return !this.dialogEl.hidden;
	}

	/**
	 * Show the dialog box.
	 * @param {object} options
	 * @param {string} options.text what the NPC says
	 * @param {string} [options.detail] a highlighted line under it, like "Reward: 2 GB RAM"
	 * @param {{ label: string, onClick?: () => void }[]} [options.buttons] each one runs its onClick, then closes the
	 *   dialog. If the onClick opened another dialog (like "here's your fuel"), that one stays up instead
	 * @param {() => void} [options.onClose] runs whenever the dialog closes (any button, or the ✕)
	 */
	openDialog({ text, detail = null, buttons = [{ label: 'OK' }], onClose = null }) {
		this.dialogTextEl.textContent = text;
		this.dialogDetailEl.hidden = !detail;
		this.dialogDetailEl.textContent = detail ?? '';
		// New buttons every time (replaceChildren drops the old ones and their click handlers).
		this.dialogButtonsEl.replaceChildren(...buttons.map(({ label, onClick }) => {
			const button = document.createElement('button');
			button.className = 'hud-dialog-button';
			button.textContent = label;
			button.addEventListener('click', () => {
				const id = this.dialogId;
				if (onClick) onClick();
				if (this.dialogId === id) this.closeDialog(); // still the same dialog: nothing new was opened
			});
			return button;
		}));
		this.onDialogClose = onClose;
		this.dialogEl.hidden = false;
		this.dialogId = (this.dialogId ?? 0) + 1; // which dialog this is, so a button can tell if it opened a new one
	}

	closeDialog() {
		this.dialogEl.hidden = true;
		if (this.onDialogClose) this.onDialogClose();
		this.onDialogClose = null;
	}
}
