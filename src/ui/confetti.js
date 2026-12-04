// Confetti for the win screen: colored squares that fall from the top of the screen, spinning.

/**
 * Drop confetti over the whole screen. Each piece deletes itself when it's off the bottom.
 * @param {number} count how many pieces
 */
export function popConfetti(count = 100) {
	for (let i = 0; i < count; i++) {
		const piece = document.createElement('div');
		piece.style.cssText = `position: fixed; top: -20px; left: ${Math.random() * 100}vw; width: 10px; height: 14px;
			background: hsl(${Math.random() * 360}, 90%, 60%); pointer-events: none; z-index: 10;`; // random spot, random color

		document.body.appendChild(piece);
		piece.animate([
			{ transform: 'translateY(0) rotate(0deg)' },
			{ transform: 'translateY(110vh) rotate(720deg)' }, // past the bottom of the screen
		], { duration: 2000 + Math.random() * 2000 }) // 2-4 s, so they don't all fall together
			.onfinish = () => piece.remove();
	}
}
