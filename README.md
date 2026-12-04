# RAMageddon

Final project for UCLA COM SCI 174A by:

Damian Toma (dtoma@ucla.edu | 606964154 | Oimeow) 
Jay Thapar (jayt02@ucla.edu | 806679434 | Jay-Thpr)
Kevin Wong (rectangles@ucla.edu | 806222091 | kwong05)

## Setup
```
$ npm install
$ npx vite
```
This will install 3js and Rapier (physics engine) and start the game.

## Playing the game
There are two contexts that you'll play in: in space and on the surface of a planet.

### Space
### Controls
Use `W` and `S` to control acceleration. This will consume fuel.

Use `LeftArrow` and `Rightarrow` to point the spaceship.

You can use the mouse to control the camera, which follows the spaceship.

To land on a planet, approach and stay near it using the above controls. The screen will fade to white before transitioning to the planet's surface.

Being too close to the Sun will restart the game.

### Surface
Use `WASD` and the mouse to move the player. Holding down `SHIFT` while moving will cause the player to run instead of walk.

Use `E` to interact wtih NPCs.

Use `MOUSE1` to launch explosives, `F` to shatter/punch nearby objects, and `Q` to grapple onto a nearby building, 

When close to your spaceship, you can return to space with `L`.
