#!/usr/bin/env python3
"""Ship the frames of the client's animations.

scripts/unshp.py numbers the frames of a type by their line in its .type file ("slots") and keeps,
in index.json, where each cropped picture lies from the hot spot of its frame. This copies the
slots the client animates into its public folder and lists them in its sprite manifest under the
pseudo-gif "@": manifest[type]["@"][slot] = "path#x,y", the offset riding on the path.

Usage: anim-frames.py <original/all-assets/sprites> <packages/client/public>
"""
import json
import pathlib
import shutil
import sys

# How many slots of each type the client uses, from the first. See texture-selection.ts.
SLOTS = {
    "sunwalker": 64,  # eight frames of walking for each of eight headings
    "dude": 64,  # the little people, as the Golem
    "priest": 167,  # walking, then floating and the chant of each stage of a sacrifice
    "geyser": 50,  # the eruption, then the rock with its pool
    "emptygeyser": 1,  # the rock run dry
    "sunflyer": 8,
    "windflyer": 22,  # the Dust Devil turning, then forming at the Devil Maker (13-21)
    "rainflyer": 16,
    "rainballoon": 20,
    "nugget": 9,
    "rainwalker": 20,  # walking east and west, then north and south
    "raincannon": 12,  # three frames of firing for each facing
    "windwalker": 36,  # four frames for each of four headings, then twenty of turning
    "bulf": 80,  # eight frames for each of four headings, then twenty-four of turning each way
    "windvortex": 14,  # the whirl, then the Temple under it
    "rainvortex": 15,  # the Temple, then the pool in it
    "thundervortex": 8,
    "thundercannon": 36,  # for each facing: the gun, six frames of charge laid over it, two of fire
    "suncannon": 28,  # the facings, the frames of turning, the frames of fire
    "sunbattery": 8,
    "windbattery": 1,  # the other Generators: one picture each, so they hang on their hot spot
    "rainbattery": 1,
    "thunderbattery": 1,
    "thunderarcher": 2,
    "sunarcher": 33,  # the arm of the Disc Thrower in sixteen bearings, wound and flung, then its base
    "sunaviary": 31,  # the dome opening, the Whirligig rising out of it, the windows lit
    "rainblocker": 1,
    "growingrainblocker": 14,  # the Ice Tower growing back
    "windaviary": 6,
    "rainaviary": 13,
    "dais": 193,  # the ring of an Altar of each of the three Levels, through the runes, then alight
    "rune": 5,  # the sign on each plate of that ring: wind, sun, rain, thunder, storm
    "daisextraframes": 90,  # an Altar's Upgrade: Level 1 to 2, then 2 to 3
    "playerbanner": 8,  # the flag of each player over his units (F7)
    "altar": 89,  # its horns, the captive struggling between them, then the sacrifice
    "windarcher": 100,  # five frames of a shot for each of twenty bearings
    "anim": 88,  # the explosions: two large ones, a middling one and a small one
    "bolt": 20,  # the missiles, a frame for each bearing
    "raincannonmissile": 29,
    "thundercannonmissile": 12,
    "sundisc": 3,
    "sunflyerbomb": 23,  # six frames of the bomb falling, then its blast
    "lightning": 1,
    "healeffect": 9,  # what a Spell leaves on what it touches
    "gravitationeffect": 10,
    "flare": 7,  # a sparkle over a unit that casts a Spell
    "meteoreffect": 15,
    "forcefield": 30,  # the ring that forms around a Priest struck down
    "manabolt": 4,  # the bolt of Storm Power of each Fury: wind, rain, thunder, sun
    "mana": 4,  # the same four in grey: Energy a unit under the cursor lacks
    "bridge": 59,  # a frame for every way a cell of bridge joins, whole, cracked and hard
    "bridgeconnector": 4,  # the ground a bridge lands on, by where the island lies: N, E, S, W
    "fringe": 83,  # the rock that hangs under the southern rim of an island
    "sunfactory": 16,  # the Workshops: Levels I to IV, a group of frames each
    "windfactory": 4,
    "rainfactory": 12,
    "thunderfactory": 4,
    "sunfence": 9,  # the post of a Sun Barricade, looping
    "rainfence": 3,  # the post of an Acid Barricade, spinning while it is joined
    "sunblocker": 1,  # one picture each, so that they too hang on their hot spot
    "thunderblocker": 1,
    "thunderfence": 1,
    "windblocker": 4,  # the Wind Tower, a picture for each way it faces
    "outpost": 1,
    "buried": 1,  # an Obelisk
    "sunballoon": 1,
    "windballoon": 1,
    "residence": 24,  # six frames, lit and unlit, for each of Sun, Thunder, Wind and Rain
    "edgefarm": 173,  # the frames of isle.type, a farm on each rim frame, for each Fury
    "fenceshield": 2,  # a cell of a Sun Barricade's field: north-south, east-west
    "range": 55,  # its groups D (38-42) and F (50-54) are the cells of an Acid Barricade's field
}

# Single slots of types of which the client uses nothing else.
PICKED = {
    "fortgump": [3],  # the crystal beside an amount of Storm Power
    # The medallion of each Spell.
    **dict.fromkeys(
        [
            "bombexplodesmall",
            "bombexplodemedium",
            "bombexplodelarge",
            "bombspecialone",
            "bombgraviton",
            "bombhardener",
            "bombheal",
            "bombinvisible",
            "bombparalyze",
            "bombtreason",
            "bomblightingwave",
            "bomblightingzap",
            "bombmeteor",
            "bombtwister",
            "bombiitwister",
            "bombiiitwister",
            "bombimano",
            "bombiimano",
            "bombiiimano",
        ],
        [1],
    ),
}

# The frame lines of each .type file that names shadows: the shadow of slot n is slot n plus this.
SHADOWS = {"sunwalker": 66, "dude": 65, "priest": 168, "geyser": 51, "emptygeyser": 2, "sunflyer": 9, "windflyer": 23, "rainflyer": 17, "rainballoon": 21, "nugget": 10, "rainwalker": 21, "raincannon": 13, "windwalker": 37, "bulf": 81, "windvortex": 21, "rainvortex": 29, "thundervortex": 16, "suncannon": 29, "sunbattery": 9, "windbattery": 2, "rainbattery": 2, "thunderbattery": 2, "thunderarcher": 3, "sunaviary": 32, "rainblocker": 2, "growingrainblocker": 15, "windaviary": 7, "rainaviary": 14, "windarcher": 101, "sunfactory": 17, "windfactory": 5, "rainfactory": 13, "thunderfactory": 5, "sunfence": 10, "rainfence": 5, "sunblocker": 2, "thunderblocker": 2, "windblocker": 5, "outpost": 2, "buried": 3, "sunballoon": 2, "windballoon": 2}


def main() -> None:
    source, public = map(pathlib.Path, sys.argv[1:3])
    index = json.loads((source / "index.json").read_text())
    manifest_path = public / "data" / "sprites.json"
    manifest = json.loads(manifest_path.read_text())

    for kind, count in {**SLOTS, **dict.fromkeys(PICKED, 0)}.items():
        slots = {}

        shadows = range(SHADOWS[kind], SHADOWS[kind] + count) if kind in SHADOWS else []

        for slot in PICKED.get(kind, [*range(count), *shadows]):
            frame = index[kind].get(str(slot))

            if frame is None:  # a blank line of the .type file
                continue

            target = public / "sprites" / frame["file"]
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source / frame["file"], target)
            slots[str(slot)] = f"sprites/{frame['file']}#{frame['x']},{frame['y']}"

        manifest.setdefault(kind, {})["@"] = slots

    manifest_path.write_text(json.dumps(manifest, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
