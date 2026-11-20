// define all global constants in here
// gravitational (?), speed (?), interaction distance (?)
// can have separate constants within this file for space and surface world, should be pretty short of a file anyways
// Scale: a person is 2 units tall.

// ---- Surface world ----

// movement
export const EYE_HEIGHT = 1.85;          // eyes sit just below the top of the head
export const WALK_SPEED = 5;             // units/s (~2.5 body lengths per second ? )
export const MOUSE_SENSITIVITY = 0.002;  // radians of turn per pixel of mouse movement (approx, seems like it works well)

// world chunks
export const CHUNK_SIZE = 32;            // units per side of one square chunk
export const VIEW_DISTANCE = 2;          // chunks loaded in each direction around the player (2 -> a 5x5 grid)
export const CHUNK_MARGIN = 1;           // buildings stay this far inside their chunk's edge -> 2-unit streets between chunks

// city layout (noise)
export const CITY_NOISE_SCALE = 250;     // units per noise "blob", bigger = bigger cities and bigger empty gaps
export const CITY_EMPTY_BELOW = -0.3;    // noise (-1..1) below this -> no buildings at all
export const CITY_FULL_ABOVE = 0.6;      // noise above this -> full downtown

// building generation
export const MAX_BUILDINGS_PER_CHUNK = 14; // downtown; outskirts get fewer, open land gets 0
export const BUILDING_MIN_WIDTH = 2;     // units (1 person)
export const BUILDING_MAX_WIDTH = 8;     // units (4 people)
export const BUILDING_MIN_HEIGHT = 2;    // units
export const BUILDING_MAX_HEIGHT = 16;   // units (8 people)

// destruction
export const TARGET_RANGE = 25;          // how far away (units) you can aim at a building
export const SHARD_COUNT = 30;           // pieces a building breaks into
