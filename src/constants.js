// define all global constants in here
// gravitational (?), speed (?), interaction distance (?)
// can have separate constants within this file for space and surface world, should be pretty short of a file anyways
// Scale: a person is 2 units tall.

// ---- Whole game ----

export const PC_RAM_GOAL = 16;           // GB of RAM the PC needs: collecting this much wins
export const WIN_PAN_TIME = 4;           // seconds the camera takes to pull back from the ship to the whole solar system
export const WIN_VIEW_SCALE = 1.1;       // how far out the camera ends up, in "outermost orbits" (bigger = more space around it)

// ---- Surface world ----

// movement
export const EYE_HEIGHT = 1.85;          // eyes sit just below the top of the head
export const PLAYER_HEIGHT = 2;          // the player's body, for bumping into things (feet to top of head)
export const PLAYER_RADIUS = 0.4;        // ...and how wide it is: 0.8 across
export const STEP_HEIGHT = 0.4;          // things lower than this (a building's base, small rubble) you just walk up onto
export const WALK_SPEED = 5;             // units/s (~2.5 body lengths per second ? )
export const SPRINT_SPEED = 15;          // units/s while holding shift
export const FOV = 75;                   // camera's field of view, degrees (top to bottom)
export const SPRINT_FOV = 100;            // ...while sprinting: wider feels faster
export const FOV_EASE = 8;               // how quickly the view widens/narrows (bigger = snappier)
export const JUMP_SPEED = 7;             // units/s upward when you jump, same on every planet (at 5 gravity: ~4.9 high, onto cottage roofs)
export const GRAPPLE_SPEED = 25;         // units/s the grapple pulls you at, full speed right away
export const GRAPPLE_FOV = SPRINT_FOV + 5; // view while being pulled
export const GRAPPLE_STOP = 1.5;         // the pull ends this far (units) from the spot you hooked onto
export const GRAPPLE_KEEP = 0.6;         // share of the pull's speed you keep flying with after letting go (1 = all of it)
export const AIR_DRAG = 1;               // how fast that leftover speed fades in the air (bigger = fades faster, 0 = never)
export const MOUSE_SENSITIVITY = 0.002;  // radians of turn per pixel of mouse movement (approx, seems like it works well)

// world chunks
export const CHUNK_SIZE = 32;            // units per side of one square chunk
export const VIEW_DISTANCE = 2;          // chunks loaded in each direction around the player (2 -> a 5x5 grid)
export const CHUNK_MARGIN = 1;           // buildings stay this far inside their chunk's edge -> 2-unit streets between chunks

// city layout (noise)
export const CITY_NOISE_SCALE = 250;     // units per noise "blob", bigger = bigger cities and bigger empty gaps
export const CITY_EMPTY_BELOW = -0.3;    // noise (-1..1) below this -> no buildings at all
export const CITY_FULL_ABOVE = 0.6;      // noise above this -> full downtown

// terrain (hills out in the open, flat in town so buildings sit level)
export const HILL_HEIGHT = 8;            // tallest hills (units)
export const HILL_SCALE = 60;            // about how wide one hill is (units)
export const HILLS_FULL_BELOW = -0.65;   // city noise (same -1..1 as CITY_EMPTY_BELOW) below this -> full-height hills
export const HILLS_GONE_ABOVE = -0.5;    // ...above this -> flat. Well before the first buildings, so none end up on a slope
export const TERRAIN_CELLS = 16;         // squares per chunk side in the ground mesh (32 / 16 = 2 units each)

// building generation
export const MAX_BUILDINGS_PER_CHUNK = 8; // downtown; outskirts get fewer, open land gets 0
export const BUILDING_GAP = 2;           // at least this much space between buildings (room to walk, and doors don't get blocked)
export const TOWER_CHANCE = 0.25;        // share of buildings that are towers in full downtown; fades to 0 toward the outskirts
// sizes for each kind, in units (a person is 2 tall). Widths are used for both x and z, heights are walls only, no roof
export const COTTAGE = { minWidth: 4, maxWidth: 7, minHeight: 3, maxHeight: 4.5 };
export const TOWER = { minWidth: 6, maxWidth: 9, minHeight: 10, maxHeight: 24 };

// destruction
export const TARGET_RANGE = 25;          // how far away (units) you can aim at a building
export const MIN_REACH = 1;              // how far (units) the weakest hit (strength 0) breaks things
export const MAX_REACH = 8;              // ...and the strongest (strength 1)
export const WEAK_SHARD_VOLUME = 1.5;    // about how big (cubic units) shards from the weakest hit are
export const STRONG_SHARD_VOLUME = 0.7;  // ...and from the strongest (walls are 0.3 thick, so that's about 1.5 x 1.5 of wall)
export const MIN_SHARDS = 5;             // limits on how many shards one hit makes, no matter the volumes above
export const MAX_SHARDS = 120;
export const MAX_BLAST_SPEED = 100;       // how fast (units/s) shards right at the hit fly away from it at strength 1
export const CLICK_STRENGTH = 0.5;       // strength of a click, 0..1
export const DESTROYED_AT = 0.6;         // a building counts as knocked down once this much of it (by volume) is gone
export const CLEAN_JOB_LIMIT = 0.25;     // clean job: breaking this much of a neighbor fails it (a scratch is fine)

// bombs
export const THROW_SPEED = 20;           // units/s a bomb leaves your hand at, toward where you're looking
export const BOMB_RADIUS = 0.2;          // size of the ball
export const BOMB_STRENGTH = 0.5;        // how hard a bomb hits, 0..1 (same scale as CLICK_STRENGTH)
