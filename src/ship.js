import * as THREE from "three";
import { TrailRenderer } from "./trailRenderer.js";

const FORWARD = new THREE.Vector3(0, 0, -1);
const RIGHT = new THREE.Vector3(1, 0, 0);
const UP = new THREE.Vector3(0, 1, 0);
const MAX_PITCH = THREE.MathUtils.degToRad(85);
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();

export class Ship
{
    /**
     * @param {THREE.Object3D} mesh visual; defaults to a capsule (long axis Z, nose at -Z)
     * @param {number} thrust force applied by W / S
     * @param {number} mass
     * @param {number} turnRate rad/s for arrow keys
     * @param {number} drag velocity decay per second
     * @param {number} maxSpeed speed limit
     * @param {number} orbitSpeed rad per pixel of mouse drag
     * @param {number} trailColor
     * @param {number} trailLength max trail points
     */
    constructor({ mesh, thrust = 20, mass = 1, turnRate = 1.5, drag = 0, maxSpeed = 30, orbitSpeed = 0.005, initialFuel = 1000, maxFuel = 1000, trailColor = 0xffffff, trailLength = 100 } = {})
    {
        this.thrust = thrust;
        this.mass = mass;
        this.turnRate = turnRate;
        this.drag = drag;
        this.maxSpeed = maxSpeed;
        this.orbitSpeed = orbitSpeed;
        this.fuelLevel = initialFuel;
        this.maxFuelLevel = maxFuel;

        this.mesh = mesh ?? Ship.defaultMesh();

        // Add to scene: scene.add(ship.obj). Everything the ship is made of lives here
        this.obj = new THREE.Group();
        this.obj.add(this.mesh);

        this.position = this.obj.position;
        this.rotation = this.obj.rotation;
        this.quaternion = this.obj.quaternion;
        // Yaw about world up, pitch about local right: never rolls
        this.rotation.order = "YXZ";

        this.yaw = 0;
        this.pitch = 0;
        this.velocity = new THREE.Vector3();
        // World-space AABB of the mesh, refreshed every update()
        this.bounds = new THREE.Box3();

        // Blue = facing, green = direction/speed of travel (both drawn on top)
        this.facingArrow = Ship.makeArrow(0x4488ff);
        this.velocityArrow = Ship.makeArrow(0x44ff66);
        this.facingArrow.setDirection(FORWARD);
        this.facingArrow.setLength(3, 0.5, 0.25);
        this.obj.add(this.facingArrow, this.velocityArrow);

        this.trail = new TrailRenderer(trailColor, trailLength);
        // Trail points are world-space, so stop the line inheriting the ship's transform
        this.trail.line.matrixWorldAutoUpdate = false;
        this.obj.add(this.trail.line);

        // Camera orbit around the ship, relative to the ship's (smoothed) heading; unclamped on every axis
        this.orbitQuat = new THREE.Quaternion();
        this._followQuat = null;

        this.keys = new Set();
        this._down = (e) => this.keys.add(e.code);
        this._up = (e) => this.keys.delete(e.code);
        this._drag = (e) => { if (e.buttons) this.orbit(e.movementX, e.movementY); };
        window.addEventListener("keydown", this._down);
        window.addEventListener("keyup", this._up);
        window.addEventListener("pointermove", this._drag);

        this.updateBounds();
    }

    /** @returns {THREE.Mesh} capsule lying along Z. */
    static defaultMesh()
    {
        const geo = new THREE.CapsuleGeometry(0.5, 1.5, 8, 16);
        geo.rotateX(Math.PI / 2);
        return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x8899aa }));
    }

    /**
     * @param {number} color
     * @returns {THREE.ArrowHelper} arrow that ignores depth testing.
     */
    static makeArrow(color)
    {
        const a = new THREE.ArrowHelper(FORWARD, new THREE.Vector3(), 1, color);
        for (const m of [a.line.material, a.cone.material]) m.depthTest = false;
        a.renderOrder = 999;
        return a;
    }

    /** @returns {THREE.Vector3} unit vector the nose points along (new instance). */
    getForward() { return FORWARD.clone().applyQuaternion(this.quaternion); }

    /** @returns {THREE.Vector3} ship's local up (new instance). */
    getUp() { return UP.clone().applyQuaternion(this.quaternion); }

    /**
     * Advance simulation.
     * @param {number} dt seconds
     */
    update(dt)
    {
        console.log("current fuel:", this.fuelLevel);
        const k = this.keys;
        this.yaw += (k.has("ArrowLeft") - k.has("ArrowRight")) * this.turnRate * dt;
        this.pitch = 0;
        this.rotation.set(this.pitch, this.yaw, 0, "YXZ");

        const throttle = k.has("KeyW") - k.has("KeyS");
        if (throttle && (this.fuelLevel > 0.0)) {   // throttle cannot be used if there is no fuel
            this.velocity.addScaledVector(this.getForward(), (throttle * this.thrust / this.mass) * dt);
            
            this.fuelLevel -= Math.abs(throttle * this.thrust) * dt;    // consume fuel as throttle is used
            if (this.fuelLevel < 0) this.fuelLevel = 0; // just to keep the numbers clean
        }

        if (this.drag) this.velocity.multiplyScalar(Math.exp(-this.drag * dt));
        if (this.velocity.lengthSq() > this.maxSpeed ** 2) this.velocity.setLength(this.maxSpeed);
        this.position.addScaledVector(this.velocity, dt);

        const speed = this.velocity.length();
        this.velocityArrow.visible = speed > 0.05;
        if (this.velocityArrow.visible)
        {
            // Arrow is a child of obj, so give it a ship-local direction
            _v.copy(this.velocity).applyQuaternion(_q.copy(this.quaternion).invert()).normalize();
            this.velocityArrow.setDirection(_v);
            this.velocityArrow.setLength(1 + speed * 0.3, 0.4, 0.2);
        }

        this.trail.update(this.position);

        if (k.has("KeyC")) this.resetOrbit();
        this.updateBounds();
    }

    /**
     * Refuel the ship with a given amount
     * @param {Number} fuelAmt the amount of fuel to add to the ship 
     */
    refuel(fuelAmt) {
        this.fuelLevel += fuelAmt;
        if (this.fuelLevel > this.maxFuelLevel) this.fuelLevel = this.maxFuelLevel;
    }

    /** Recompute this.bounds from the mesh's current world transform. */
    updateBounds()
    {
        this.obj.updateMatrixWorld(true);
        this.bounds.setFromObject(this.mesh);
    }

    /**
     * Rotate the camera around the ship, in camera-local axes, so any direction is equally free.
     * @param {number} dx pixels dragged right
     * @param {number} dy pixels dragged down
     */
    orbit(dx, dy)
    {
        this.orbitQuat
            .multiply(_q.setFromAxisAngle(UP, -dx * this.orbitSpeed))
            .multiply(_q.setFromAxisAngle(RIGHT, -dy * this.orbitSpeed))
            .normalize();
    }

    /** Put the camera back behind the ship. */
    resetOrbit() { this.orbitQuat.identity(); }

    /**
     * Where a chase camera should sit.
     * @param {number} distance behind the ship
     * @param {number} height above the ship (ship-local up)
     * @returns {THREE.Vector3} world position
     */
    getCameraWorldAnchorPos(distance = 6, height = 2)
    {
        return _v.set(0, height, distance).applyQuaternion(this.quaternion).add(this.position).clone();
    }

    /**
     * Orbit camera: always centered on the ship, follows its heading smoothly, drag to rotate freely.
     * @param {THREE.Camera} camera
     * @param {number} dt seconds
     * @param {number} distance
     * @param {number} height sets the default elevation angle
     * @param {number} smooth higher = tighter heading follow
     */
    updateCamera(camera, dt, { distance = 6, height = 2, smooth = 4 } = {})
    {
        if (!this._followQuat) this._followQuat = this.quaternion.clone();
        else this._followQuat.slerp(this.quaternion, 1 - Math.exp(-smooth * dt));

        // Default elevation tilts the camera up and back, looking down at the ship
        const elevation = Math.atan2(height, distance);
        camera.quaternion
            .copy(this._followQuat)
            .multiply(_q.setFromAxisAngle(RIGHT, -elevation))
            .multiply(this.orbitQuat);
        camera.position
            .set(0, 0, Math.hypot(distance, height))
            .applyQuaternion(camera.quaternion)
            .add(this.position);
    }

    /** Remove key and mouse listeners. */
    dispose()
    {
        window.removeEventListener("keydown", this._down);
        window.removeEventListener("keyup", this._up);
        window.removeEventListener("pointermove", this._drag);
    }
}