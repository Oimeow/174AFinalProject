import * as THREE from 'three';
import * as SPACE from './space.js';
import * as SHIP from './ship.js';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import * as helper from '../helpers.js';
import { PC_RAM_GOAL, WIN_PAN_TIME, WIN_VIEW_SCALE } from './constants.js';
import { loadState, saveState } from './state.js';
import { popConfetti } from './ui/confetti.js';
import { showCongrats } from './ui/congrats.js';

const clock = new THREE.Clock();
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera( 100, window.innerWidth / window.innerHeight, 0.1, 10_000 );
scene.add(camera); // need this to make transitionToSurface sane

const renderer = new THREE.WebGLRenderer();
renderer.setSize( window.innerWidth, window.innerHeight );
renderer.setAnimationLoop( animate );
document.body.appendChild( renderer.domElement );

const keys = {};
const controls = new PointerLockControls(camera, document.body);
document.addEventListener('keydown', (e) => {
	keys[e.code] = true;

	if (e.code === 'KeyF' && !e.repeat && controls.isLocked) {
        throwObject();
    }

	if (e.code === 'KeyP' && !e.repeat && controls.isLocked) {
		toggleOrbitingPause();
	}
});
document.addEventListener('keyup', (e) => {
	keys[e.code] = false;
})
document.addEventListener('click', () => { controls.lock(); } );

let space;

// variables for using transitionToSurface
let cameraSphere = helper.createCameraSphere(camera);
let ship;

camera.position.z = 5;
camera.position.y = 1;

function start() {
	camera.position.set(0, 5, 300); // Where the camera is.

	const light = new THREE.PointLight(0xffffff, 1_000, 0, 1);  // falls off like 1/r
	const ambient = new THREE.AmbientLight(0xffffff, 0.2);
	light.position.set(0,0,0);

	scene.add(ambient);
	scene.add(light);

	ship = new SHIP.Ship({
		thrust: 20, mass: 1, turnRate: 1.5, drag: 0
	});
	ship.obj.position.set(20,0,100);
	space = SPACE.randomGenerateSpace(8);

	const returning = !!window.localStorage.getItem("shipPos"); // a save is waiting: we're back from a surface
	helper.restoreSpaceState(space, ship);	// save state management
	if (returning) placeShipOffPlanet();

	scene.add(space.objs);
	scene.add(ship.obj);
}

let orbitingEnabled = true;

const RELAUNCH_GAP = 5; // after takeoff, the ship starts this many units outside the planet's atmosphere

/**
 * Back from a surface: the ship was saved right where it touched the planet. Move it behind the planet (along its
 * orbit), out past the atmosphere's collision box, and point it away, so the planet pulls away and W flies you off.
 */
function placeShipOffPlanet() {
	const planet = space.planets[loadState().currentPlanet?.index];
	if (!planet) return; // no record of which planet: leave the ship where it was saved

	// Which way is "away": straight behind the planet in its orbit. Planets orbit faster than the ship can get going,
	// so parking it on any other side lets the planet run into it and land you again. Position on the orbit is
	// (cos a, 0, sin a) * r, so the planet moves along (-sin a, 0, cos a); behind it is the opposite of that.
	const center = planet.obj.position;
	const away = new THREE.Vector3(Math.sin(planet.angle), 0, -Math.cos(planet.angle));

	// How far out is safe: collisions compare boxes, so clear the corner of the atmosphere's box, not just its sphere.
	const atmosphereBox = new THREE.Box3().setFromObject(planet.atmosphere);
	const clear = atmosphereBox.getBoundingSphere(new THREE.Sphere()).radius;

	const y = ship.obj.position.y;
	ship.obj.position.copy(center).addScaledVector(away, clear + RELAUNCH_GAP).setY(y);

	// The ship's nose is -Z turned by yaw: (-sin yaw, 0, -cos yaw). Solve that for "away".
	// (Setting yaw, not lookAt: ship.update() rebuilds the rotation from yaw every frame.)
	ship.yaw = Math.atan2(-away.x, -away.z);
	ship.velocity.set(0, 0, 0);
}

let landing = false; // touched a planet: the fade to its surface keeps going until it's done, even if you fly out
let canLand = false; // true once you've been clear of every planet (coming back from one puts you touching it)

/**
 * Write down which planet you're landing on, in the save the surface page reads (state.js), so it can build that
 * planet's world (its own seed, colors and gravity) instead of the same one every time.
 * @param {Planet} planet the one the ship touched
 */
function rememberPlanet(planet) {
	const state = loadState();
	state.currentPlanet = {
		index: space.planets.indexOf(planet), // which planet in the system: its world's seed comes from this
		color: planet.mesh.material.color.getHex(),
		radius: planet.radius,
		mass: planet.mass,
	};
	saveState(state);
}

let won = false; // set once the win condition is met: from then on the camera plays the victory pan instead of following the ship
let winClock = 0; // seconds since winning
let celebrated = false; // confetti has gone off (once, when the pan lands)
const panFrom = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }; // where the camera was when you won
const panTo = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };   // up above, looking down at the star

/**
 * Start the victory pan: let go of the mouse, and work out where the camera starts and where it ends up
 * (high above the star, far enough back to see every planet's orbit).
 */
function startWin() {
	won = true;
	controls.unlock();

	panFrom.position.copy(camera.position);
	panFrom.quaternion.copy(camera.quaternion);

	const outer = space.planets.at(-1).orbitRadius * WIN_VIEW_SCALE; // the last planet is the farthest out
	panTo.position.set(0, outer, outer); // up and back at 45 degrees, so you see the orbits as ellipses, not flat lines
	const star = space.star.obj.position;
	panTo.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(panTo.position, star, camera.up)); // same math camera.lookAt does
}

/**
 * Move the camera a bit further along the pan. Eases in and out so it doesn't jerk at either end.
 * @param {number} dt seconds since last frame
 */
function updateWin(dt) {
	winClock += dt;
	const t = Math.min(winClock / WIN_PAN_TIME, 1);
	const ease = t * t * (3 - 2 * t); // smoothstep: slow, fast, slow
	camera.position.lerpVectors(panFrom.position, panTo.position, ease);
	camera.quaternion.slerpQuaternions(panFrom.quaternion, panTo.quaternion, ease);

	if (t === 1 && !celebrated) { // pan just finished
		celebrated = true;
		popConfetti();
		showCongrats();
	}
}

function toggleOrbitingPause() {
	orbitingEnabled = !orbitingEnabled;
}

start();

function animate() {
	const dt = clock.getDelta();  // delta time

	if (orbitingEnabled) { SPACE.updateSpace(space, dt); }

	// won: just the pan from here on (no flying, landing or fuel), planets keep orbiting for the view
	if (won) {
		updateWin(dt);
		renderer.render(scene, camera);
		return;
	}

	// ship cam logic
	ship.update(dt);
	ship.updateCamera(camera, dt);

	// transition to surface if colliding with a planet
	let collidingPlanetsList = helper.listCollidingPlanets(ship.mesh, space.planets);
	let isCollidingWithSun = helper.isColliding(ship.mesh, space.star.obj);
	let red = new THREE.Color(1, 0, 0);
	const touchingPlanet = collidingPlanetsList.length > 0;
	if (!touchingPlanet) canLand = true;
	if (touchingPlanet && canLand && !landing) { // one touch is enough
		landing = true;
		rememberPlanet(collidingPlanetsList[0]);
	}
	if (landing) {
		helper.transitionToSurface(space, ship, cameraSphere, dt, 0.1);
	}
	// kill the game if the player does an Icarus
	else if (isCollidingWithSun && !(cameraSphere.material.color.equals(red))) {
		cameraSphere.material.opacity = 1.0;
		cameraSphere.material.color = red;
		window.localStorage.clear();
		window.navigation.reload();
		
		window.open("https://en.wikipedia.org/wiki/Icarus#:~:text=Icarus%20ignored%20Daedalus%27%20instructions%20not%20to%20fly%20too%20close%20to%20the%20Sun%2C%20causing%20the%20beeswax%20in%20his%20wings%20to%20melt%2E%20Icarus%20fell%20from%20the%20sky%2C%20plunged%20into%20the%20sea%2C%20and%20drowned%2E");
	}
	// don't influence view otherwise
	else {
		cameraSphere.material.opacity = 0.0;	
	}

	// print the fuel level
	document.getElementById("fuelInfo").textContent = 
	"Fuel Remaining: " + 
	Math.round(ship.fuelLevel) + " / " + 
	ship.maxFuelLevel;

	// fuel level changes colors when <= 25%
	if ((ship.fuelLevel / ship.maxFuelLevel) <= 0.25) {
		document.getElementById("fuelInfo").style.color = "red";
	}
	else {
		document.getElementById("fuelInfo").style.color = "white";
	}


	if (helper.returnWinCondition(space.star, ship, 600, 500, PC_RAM_GOAL)) {
	// if (true) {
		startWin(); // runs once: next frame takes the `won` branch at the top
	}

	renderer.render( scene, camera );
}

window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
});