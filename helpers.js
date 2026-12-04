import * as THREE from 'three';
import { Star, Planet } from './src/spaceObjects';
import { Ship } from './src/ship';

/**
 * Generate a homogeneous translation matrix
 * @param {number} tx amount to translate on x
 * @param {number} ty amount to translate on y
 * @param {number} tz amount to translate on z
 * @returns {THREE.Matrix4} Translation matrix
 */
export function genMatrixTranslate(tx, ty, tz) {
	return new THREE.Matrix4(1, 0, 0, tx,
							0, 1, 0, ty,
							0, 0, 1, tz,
							0, 0, 0, 1);
}

/**
 * Generate a homogeneous scaling matrix
 * @param {number} sx amount to scale on x
 * @param {number} sy amount to scale on y
 * @param {number} sz amount to scale on z
 * @returns {THREE.Matrix4} Scaling matrix
 */
export function genMatrixScale(sx, sy, sz) {
	return new THREE.Matrix4(sx, 0, 0, 0,
							0, sy, 0, 0,
							0, 0, sz, 0,
							0, 0, 0, 1);
}

/**
 * Generate a homogeneous rotation matrix
 * @param {string} axis 'x', 'y', or 'z' axis
 * @param {number} rads rotation in radians
 * @returns {THREE.Matrix4} Rotation matrix
 */
export function genMatrixRot(axis, rads) {	// axis is char 'x' 'y' or 'z'
	let cos_rad = Math.cos(rads);
	let sin_rad = Math.sin(rads);

	if (axis == 'x') {
		return new THREE.Matrix4(
			1, 	0, 			0, 				0,
			0, 	cos_rad, 	-1 * sin_rad,	0,
			0, 	sin_rad, 	cos_rad,		0,
			0, 	0, 			0, 				1
		)
	}
	else if (axis == 'y') {
		return new THREE.Matrix4(
			cos_rad, 		0, 	sin_rad, 	0,
			0, 				1,	0, 			0,
			-1 * sin_rad, 	0, 	cos_rad,	0,
			0, 				0, 	0, 			1
		)
	}
	else if (axis == 'z') {
		return new THREE.Matrix4(
			cos_rad,	-1 * sin_rad,	0,	0,
			sin_rad, 	cos_rad, 		0, 	0,
			0, 			0, 				1, 	0,
			0, 			0, 				0, 	1
		)
	}
	else
		throw("genMatrixRot: Something went wrong. Is axis a char? (It should be)");
}

/**
 * Generates a Mesh with Phong material
 * @param {number} radius size of the planet
 * @param {*} color color of the planet, as accepted by MeshPhongMaterial
 * @param {THREE.Texture} bumpMap a bumpmap; optional
 * @returns {THREE.Mesh} Spherical mesh
 */
export function genPlanet(radius, color, bumpMap = new THREE.Texture()) {

	let nSegments = 64;
	let geometry = new THREE.SphereGeometry(radius, nSegments, nSegments);
	let material = new THREE.MeshPhongMaterial(
		{color: color, bumpMap: bumpMap
		// shininess/specularity may be considered in the futuer
		});

	return new THREE.Mesh(geometry, material);
}

/**
 * Generates a star, acting as a point light source
 * @param {number} radius radius of the star 
 * @param {*} color color of the star
 * @returns {THREE.Mesh} Spherical mesh with a point light inside
 */
export function genStar(radius, color) {
	let nSegments = 64;
	let geometry = new THREE.SphereGeometry(radius, nSegments, nSegments);
	let material = new THREE.MeshBasicMaterial({color: color});

	let star = new THREE.Mesh(geometry, material);
	let light = new THREE.PointLight(color, 1, 0, 0);
	
	star.add(light);

	return star;
}

/**
 * Orbit an object around the origin
 * @param {THREE.mesh} object object to orbit
 * @param {number} distance distance from the origin 
 * @param {string} axis 'x' or 'y' or 'z', denoting the axis of rotation 
 * @param {number} velocity orbital velocity in rads/sec 
 * @param {THREE.Timer} timer an existing THREE timer object
 */
export function orbit(object, distance, axis, velocity, timer) {
	
	let translate = genMatrixTranslate(distance, 0, 0);
	let rotate = genMatrixRot(axis, velocity * timer.getElapsed());

	let transform = new THREE.Matrix4();
	transform.multiplyMatrices(translate, transform);
	transform.multiplyMatrices(rotate, transform);

	object.matrix.copy(transform);
	object.matrixAutoUpdate = false;
}

/**
 * Collision detection between two objects using bounding boxes
 * @param {THREE.Object3D} object1 one item
 * @param {THREE.Object3D} object2 another item
 * @returns {boolean} 'true' or 'false'
 */
export function isColliding(object1, object2) {

	object1.updateMatrixWorld(true);
	object2.updateMatrixWorld(true);

	let bb1 = new THREE.Box3().setFromObject(object1);
	let bb2 = new THREE.Box3().setFromObject(object2);

	if (bb1.intersectsBox(bb2)) {
		return true;
	}
	return false;

}


/**
 * Creates a white, transparent sphere around the camera. 
 * 
 * This can be used for transition effects (transitionToSurface) or to help with collision detection (identifyCollidingPlanet)
 * 
 * @param {THREE.Camera} camera the camera
 * @returns a THREE sphere mesh
 */
export function createCameraSphere(camera) {
	let SphereGeometry = new THREE.SphereGeometry(2, 16, 16);
	let SphereMaterial = new THREE.MeshBasicMaterial({
		color: 0xFFFFFF, transparent: true,
		opacity: 0.0,
		side: THREE.DoubleSide
	});
	let fadeSphere = new THREE.Mesh(SphereGeometry, SphereMaterial);
	camera.add(fadeSphere);

	return fadeSphere;
}

/**
 * Returns a list of planets whose atmosphere is colliding with the camera's sphere, as determined by isColliding
 * 
 * We do not cconsider collisions with stars in this function.
 * 
 * @param {THREE.Mesh} cameraSphere the sphere mesh associated with the camera
 * @param {Planet[]} planetsList a list of planets, as provided by space.planets
 * 
 * @returns {Planet[]} a list of planets in which we collide
 */
export function listCollidingPlanets(cameraSphere, planetsList) {
	let collidingList = [];

	for (let planet of planetsList) {
		if (isColliding(planet.atmosphere, cameraSphere)) {
			collidingList.push(planet);
		}		
	}

	return collidingList;
}

/**
 * Save the state of the current space and the player's current position. This will be restored later.
 * 
 * @param {THREE.Scene} space the THREE.Scene object containing stars and planets, as returned by space.randomGenerateSpace()
 * @param {Ship} ship the ship
 */
export function saveSpaceState(space, ship) {
	window.localStorage.setItem("star", JSON.stringify({
		"radius": space.star.radius,
		"color" : space.star.mesh.material.color,
		"mass"	: space.star.mass
	}));

	let savedPlanets = [];
	for (let planet of space.planets) {
		savedPlanets.push(
			{
				"radius": planet.radius,
				"color": planet.mesh.material.color,
				"orbitRadius": planet.orbitRadius,
				"omega": planet.omega,
				"angle": planet.angle,
				"position": planet.obj.position, 
				"mass" : planet.mass
			});
		
	}
	window.localStorage.setItem("planets", JSON.stringify(savedPlanets));

	let dir = ship.getForward();
	window.localStorage.setItem("shipPos", JSON.stringify(
		{	"x": ship.obj.position.x,
			"y": ship.obj.position.y,
			"z": ship.obj.position.z,
			"dir": dir
		}))
	
	window.localStorage.setItem("shipFuel", JSON.stringify({
		"fuelLevel" : ship.fuelLevel,
		"maxFuelLevel": ship.maxFuelLevel
	}))
}

/**
 * Restore the space's state and player's position in space, then delete the stored data. 
 * 
 * This can be safely called without checking conditions.
 * 
 * @param {THREE.Scene} space the THREE.Scene object containing stars and planets, as returned by space.randomGenerateSpace()
 * @param {Ship} ship the ship
 */
export function restoreSpaceState(space, ship) {

	// parse from localStorage
	let savedPlanets = JSON.parse(window.localStorage.getItem("planets"));
	let savedStar = JSON.parse(window.localStorage.getItem("star"));
	let savedShipPos = JSON.parse(window.localStorage.getItem("shipPos"));
	let savedShipFuel = JSON.parse(window.localStorage.getItem("shipFuel"));
	
	// if something doesn't check out, stop work
	if (!(savedPlanets && savedShipPos)) {
		console.log("restoreSpaceState: conditions not met for restoration");
		return;
	}
	
	// rehydrate planets and stars
	let rehydratedPlanets = [];
	for (let i = 0; i < savedPlanets.length; i++) {
		let rehydratedPlanet = new Planet({						// taken from space.js
				radius: Number(savedPlanets[i].radius),
				color: new THREE.Color().setHex(savedPlanets[i].color),
				orbitRadius: Number(savedPlanets[i].orbitRadius),
				omega: Number(savedPlanets[i].omega),
				initialAngle: Number(savedPlanets[i].angle),
				mass: Number(savedPlanets[i].mass)
			});
			
		rehydratedPlanet.updatePosition();
		rehydratedPlanets.push(rehydratedPlanet);

	}
	let rehydratedStar = new Star({	// this ultimately should have no effect, as all space objects use the same star
		radius: Number(savedStar.radius),
		color: new THREE.Color().setHex(savedStar.color),
		mass: Number(savedStar.mass)
	});

	// overwrite existing planet and star values
	space.planets = rehydratedPlanets;
	space.star = rehydratedStar;

	// add objects, overwriting the existing group
	space.objs = new THREE.Group();
	space.objs.add(rehydratedStar.obj);	// add star as object

	// add planets (and trails) as objects
	for (let i = 0; i < rehydratedPlanets.length; i++) {
		space.objs.add(rehydratedPlanets[i].obj);

		if (rehydratedPlanets[i].trail !== null) {
            space.objs.add(rehydratedPlanets[i].trail.line);
        }
	}


	// restore ship position and fuel
	ship.obj.position.set(savedShipPos["x"], savedShipPos["y"], savedShipPos["z"]);
	ship.obj.lookAt(savedShipPos["x"] + savedShipPos["dir"]["x"], 
					savedShipPos["y"] + savedShipPos["dir"]["y"], 
					savedShipPos["z"] + savedShipPos["dir"]["z"])
	if (savedShipFuel) {	// a save from before fuel existed has none: keep the ship's starting fuel
		ship.fuelLevel = savedShipFuel["fuelLevel"];
		ship.maxFuelLevel = savedShipFuel["maxFuelLevel"];
	}

	window.localStorage.removeItem("shipPos");
	window.localStorage.removeItem("star");
	window.localStorage.removeItem("planets");
	window.localStorage.removeItem("shipFuel");
	console.log("restoreSpaceState: localStorage cleared");
}

/**
 * Transition camera from space to the surface of the world
 * 
 * This effect is achieved by repeatedly calling this function, 
 * which fades the camera sphere to white (by increasing opacity) before
 * navigating to the planet's page
 * 
 * Note that this is non-conditional, i.e. repeatedly calling this function will always cause a page load, even if the camera and planet don't fulfill
 * expected conditions
 * 
 * @param {THREE.Scene} space the THREE.Scene object containing stars and planets, as returned by space.randomGenerateSpace()
 * @param {SHIP} ship the ship
 * @param {THREE.Mesh} cameraSphere the camera sphere mesh
 * @param {number} dt delta time in seconds
 * @param {number} invFade a value that controls how long the fade is; larger values will result in slower transitions
 * @param {string} targetPage the page to change to; defaults to ./surface.html
 */
export function transitionToSurface(space, ship, cameraSphere, dt, invFade = 2.0, targetPage = './surface.html') {
	if (cameraSphere.material.opacity < 1.0) {
		cameraSphere.material.opacity += dt / invFade;
	}

	else if (!window.localStorage.getItem("shipPos")) { // if we don't have a stored save, save and navigate
		saveSpaceState(space, ship);
		navigation.navigate(targetPage);	// we can't do speculation rules for non-chromium browsers
	}
}

/**
 * Returns true if win condition is met. This is a combination of distance from the star, fuel remaining, and collected RAM.
 * @param {Star} spaceStar the star in space. You can get this with space.star
 * @param {Ship} ship the ship
 * @param {Number} minDist the minimum distance, away from the star, required to win
 * @param {Number} minFuel the minimum amount of fuel required to win
 * @param {Number} minRam the minimum amount of RAM required to win
 */
export function returnWinCondition(spaceStar, ship, minDist, minFuel, minRam) {
	let starPos = spaceStar.obj.position;
	let shipPos = ship.position;
	let distance = starPos.distanceTo(shipPos);

	let fuel = ship.fuelLevel;
	
	let ram = 0;

	let surfaceState = JSON.parse(window.localStorage.getItem("ramageddon-state"));
	if (!surfaceState) return;
	let inventoryArray = surfaceState.inventory;
	for (let i = 0; i < inventoryArray.length; i++) {
		ram += inventoryArray[i]["gb"];
	}
	
	if ((distance >= minDist) && (fuel >= minFuel) && (ram >= minRam)) {
		return true;
	}

	return false;
}

