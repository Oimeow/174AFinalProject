// The middle of the win screen: the RAM stick slides down from the top with "congrats!" under it, Jensen slides up from the bottom.
// Images live in public/, which Vite serves at the site root ("/ram.webp").

/**
 * Show the win screen over the canvas.
 */
export function showCongrats() {
	const screen = document.createElement('div'); // see-through layer over the whole screen, centers what's in it
	screen.style.cssText = `position: fixed; inset: 0; display: flex; flex-direction: column; align-items: center;
		justify-content: center; pointer-events: none; z-index: 5;`;
	screen.innerHTML = `
		<img src="/ram.webp" style="width: 400px">
		<div style="font: bold 100px arial; color: white">congrats!</div>
		<img src="/jensen.png" style="position: absolute; right: 0; bottom: 0; height: 50vh">`;
	document.body.appendChild(screen);

	const ram = screen.children[0];
	const jensen = screen.children[2];
	ram.animate([{ transform: 'translateY(-100vh)' }, { transform: 'none' }], { duration: 1000, easing: 'ease-out' });   // from above
	jensen.animate([{ transform: 'translateY(100vh)' }, { transform: 'none' }], { duration: 1000, easing: 'ease-out' }); // from below
}
