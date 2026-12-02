import * as THREE from 'three';
import { Star, Planet } from './spaceObjects.js'

const G = 10.0;
const ROTATIONAL_SCALE = 0.05;

/**
 * Generate a JSON object for the environment.
 * @param {JSON} star given star of the system
 * @param {number} seed seed for random generation (not yet implemented)
 * @param {number} numPlanets number of planets in system
 * @returns THREE.Scene object with star/planets
 */
export function randomGenerateSpace(numPlanets = 8) {
    const space = {
        objs: new THREE.Group(),
        star: null,
        planets: []
    };

    const star = new Star({
        radius: 30,
        color: 0xffcc44,  // nice looking color,
        mass: Math.pow(30, 2)
    });

    space.star = star;
    space.objs.add(star.obj);

    let d_prev = star.radius;
    const dd = star.radius;

    for (let i = 0; i < numPlanets; i++) {
        const dist = d_prev + dd * Math.cbrt(i + 1);
        const radius = randomf(0.6, 0.8) * (dist - d_prev) * 0.3;
        const mass = Math.pow(radius, 3);

        const omega = Math.sqrt(ROTATIONAL_SCALE * G * star.mass / Math.pow(dist, 3));

        const p = new Planet({
            radius: radius,
            mass: mass,
            color: randomHSL(0.5, 1.0, 0.5, 1.0),
            orbitRadius: dist,
            omega: omega,
            initialAngle: Math.random() * 2 * Math.PI
        });

        space.planets.push(p);
        space.objs.add(p.obj);

        if (p.trail !== null) {
            space.objs.add(p.trail.line);
        }

        d_prev = dist;
    }

    return space;
}


/** Calculates the orbits of the planets.
 * @param {JSON} planets planets object
 * @param {number} dt delta tiem since last frame
 */
export function updateSpace(space, dt) {
	space.star.update(dt);

    for (const p of space.planets) {
        p.update(dt * 10);
    }
}


export function getGravity(space, pos) {
    const acceleration = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const bodyPos = new THREE.Vector3();

    const eps = 0.001;  // used in case bodies get too close

    const bodies = [space.star, ...space.planets];  //  "..." unpacks

    for (const body of bodies) {
        body.obj.getWorldPosition(bodyPos);

        dir.subVectors(bodyPos, pos);

        const r = eps + Math.max(dir.length(), body.radius);
        dir.normalize();
        const mag = G * body.mass / (r * r);  // need to include G soon

        acceleration.addScaledVector(dir, mag);
    }

    return acceleration
}


/**
 * Generates a random HSL color on [0,1] x [Smin, Smax] x [Lmin, Lmax] (0 -> 1)
 * @param {number} a min
 * @param {number} b max
 * @returns random color on [a,b] x [a,b] x [a,b]
 */
function randomHSL(Smin, Smax, Lmin, Lmax) {
    const color = new THREE.Color();

    color.setHSL(
        randomf(0,1),
        randomf(Smin, Smax),
        randomf(Lmin, Lmax)
    );

    return color;
}


/**
 * Generates a random float on [a,b]
 * @param {number} a min
 * @param {number} b max
 * @returns random float on [a,b]
 */
function randomf(a, b) {
    return a + Math.random() * (b-a);
}
