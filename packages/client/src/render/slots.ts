/** A frame of a unit type: the type and its slot, the number of the frame's line in the .type file. */
export type Slot = readonly [type: string, slot: number];

/* biome-ignore-start lint/style/noMagicNumbers: slot counts of the .type files */
/** Slots shipped of each type, from the first; the same table as in scripts/anim-frames.py. */
export const SLOT_COUNTS: Readonly<Record<string, number>> = {
  sunwalker: 64,
  dude: 64, // the little people of a unit (nimbians.ts)
  priest: 167,
  geyser: 50,
  emptygeyser: 1, // the rock run dry
  sunflyer: 8,
  windflyer: 22,
  rainflyer: 16,
  rainballoon: 20,
  nugget: 9,
  rainwalker: 20,
  raincannon: 12,
  windwalker: 36,
  bulf: 80,
  windvortex: 14,
  rainvortex: 15,
  thundervortex: 8,
  thundercannon: 36,
  suncannon: 28,
  sunbattery: 8,
  // The other Generators: one picture each, so that they too hang on their hot spot.
  windbattery: 1,
  rainbattery: 1,
  thunderbattery: 1,
  thunderarcher: 2,
  sunarcher: 33,
  sunaviary: 31,
  rainblocker: 1,
  growingrainblocker: 14, // the Ice Tower growing back
  windaviary: 6,
  rainaviary: 13,
  dais: 193, // the ring of an Altar of each of the three Levels, through the runes, then alight
  rune: 5, // the sign on each plate of that ring: wind, sun, rain, thunder, storm
  daisextraframes: 90, // an Altar's Upgrade: Level 1 to 2, then 2 to 3
  playerbanner: 8, // the flag of each player over his units (F7)
  altar: 89,
  windarcher: 100, // five frames for each of twenty bearings
  anim: 88,
  bolt: 20,
  raincannonmissile: 29,
  thundercannonmissile: 12,
  sundisc: 3,
  sunflyerbomb: 23,
  lightning: 1,
  healeffect: 9,
  gravitationeffect: 10,
  flare: 7, // a sparkle over a unit that casts a Spell
  meteoreffect: 15,
  forcefield: 30,
  manabolt: 4,
  mana: 4, // the same in grey: Energy a unit under the cursor lacks
  bridge: 59,
  bridgeconnector: 4, // the ground a bridge lands on, by where the island lies: N, E, S, W
  fringe: 83,
  sunfactory: 16, // the Workshops: Levels I to IV, see WORKSHOP_GROUP in animations.ts
  windfactory: 4,
  rainfactory: 12,
  thunderfactory: 4,
  sunfence: 9, // the post of a Sun Barricade, looping
  rainfence: 3, // the post of an Acid Barricade, spinning while it is joined
  sunblocker: 1, // one picture each, so that they too hang on their hot spot
  thunderblocker: 1,
  thunderfence: 1,
  windblocker: 4, // the Wind Tower, a picture for each way it faces
  outpost: 1,
  buried: 1, // an Obelisk
  sunballoon: 1,
  windballoon: 1,
  residence: 24, // six frames, lit and unlit, for each of Sun, Thunder, Wind and Rain
  edgefarm: 173, // the frames of isle.type, a farm on each rim frame, for each Fury
  fenceshield: 2, // a cell of a Sun Barricade's field: north-south, east-west
  range: 55, // its groups D (38-42) and F (50-54) are the cells of an Acid Barricade's field
};
/** The slot of a Spell's type that shows its medallion. */
export const MEDALLION = 1;
/** The Spells, whose medallions are shipped; the same list as in scripts/anim-frames.py. */
export const SPELL_TYPES = [
  'bombexplodesmall',
  'bombexplodemedium',
  'bombexplodelarge',
  'bombspecialone',
  'bombgraviton',
  'bombhardener',
  'bombheal',
  'bombinvisible',
  'bombparalyze',
  'bombtreason',
  'bomblightingwave',
  'bomblightingzap',
  'bombmeteor',
  'bombtwister',
  'bombiitwister',
  'bombiiitwister',
  'bombimano',
  'bombiimano',
  'bombiiimano',
] as const;
/** The frame lines of each .type file that names shadows: the shadow of slot n is slot n plus
 * this. The same table as in scripts/anim-frames.py. */
export const SHADOW_BASE: Readonly<Record<string, number>> = {
  sunwalker: 66,
  dude: 65,
  priest: 168,
  geyser: 51,
  emptygeyser: 2,
  sunflyer: 9,
  windflyer: 23,
  rainflyer: 17,
  rainballoon: 21,
  nugget: 10,
  rainwalker: 21,
  raincannon: 13,
  windwalker: 37,
  bulf: 81,
  windvortex: 21,
  rainvortex: 29,
  thundervortex: 16,
  suncannon: 29,
  sunbattery: 9,
  windbattery: 2,
  rainbattery: 2,
  thunderbattery: 2,
  thunderarcher: 3,
  sunaviary: 32,
  rainblocker: 2,
  growingrainblocker: 15,
  windaviary: 7,
  rainaviary: 14,
  windarcher: 101,
  sunfactory: 17,
  windfactory: 5,
  rainfactory: 13,
  thunderfactory: 5,
  sunfence: 10,
  rainfence: 5,
  sunblocker: 2,
  thunderblocker: 2,
  windblocker: 5,
  outpost: 2,
  buried: 3,
  sunballoon: 2,
  windballoon: 2,
};
/* biome-ignore-end lint/style/noMagicNumbers: see above */
