# RAMageddon

Final project for UCLA COM SCI 174A by:

Damian Toma (dtoma@ucla.edu | 606964154 | Oimeow) 
Jay Thapar (jayt02@ucla.edu | 806679434 | Jay-Thpr)
Kevin Wong (rectangles@ucla.edu | 806222091 | kwong05)

Check out https://github.com/Oimeow/174AFinalProject for our repo!

## Setup
```
$ npm install
$ npx vite
```
This will install 3js and Rapier (physics engine) and start the game. Then open the localhost link Vite prints.

## Playing the game
There are two contexts that you'll play in: in space and on the surface of a planet.

### Goal
Your PC needs 16 GB of RAM. Land on planets, do jobs for the people living there to earn RAM, and keep enough fuel to make your escape. You win once you are at least 600 units away from the Sun with 16 GB of RAM and at least 500 fuel.

Your progress is saved between pages. The **Reset save** button in the top right of the space page wipes it and starts over.

### Space
#### Controls
Click the screen to capture the mouse, and press `Esc` to release it.

Use `W` and `S` to control acceleration. This will consume fuel.

Use `LeftArrow` and `RightArrow` to point the spaceship.

You can use the mouse to control the camera, which follows the spaceship. Press `C` to reset the camera behind the ship.

To land on a planet, approach and stay near it using the above controls. The screen will fade to white before transitioning to the planet's surface. When you leave a planet, you start just behind it, facing away, so `W` flies you off.

Being too close to the Sun will restart the game.

### Surface
#### Controls
Click the screen to capture the mouse, and press `Esc` to release it.

Use `WASD` and the mouse to move the player. Holding down `SHIFT` while moving will cause the player to run instead of walk. Press `Space` to jump.

Use `E` to interact with NPCs.

Use `Left Click` to throw explosives and `F` to shatter/punch nearby objects.

Use `Q` to grapple onto the highlighted building, and `Q` again to let go. While hooked, `Space` lets go early with a jump.

Stand in the ring around your rocket and press `L` to take off back to space. If you haven't handed in your task, you'll be asked to confirm, since leaving fails it.

#### Tasks and RAM
Talk to the planet's NPC with `E` to get a task. You get one task at a time, and each planet has 3. Finish it, then go back to the NPC to collect your RAM.

Tasks include:
- Knocking down a number of buildings (sometimes only towers or only houses, sometimes with a limited number of bombs)
- Destroying one marked building
- Destroying a marked building without wrecking the blue buildings next to it
- Standing on a few marked rooftops (the grapple helps)
- Walking out to a marker
- Knocking down buildings in nearby towns

A tall beam shows where your task wants you to go.

A task fails if you use too many bombs, damage the protected blue buildings, wreck a roof you still needed, or take off before handing it in. A failed task is offered again the next time you talk to the NPC.

The NPC will also trade 1 GB of RAM for 250 fuel (a quarter of a tank) whenever your tank isn't full.
