#!/usr/bin/env python3
"""Ship the sounds the client plays.

The .type files name a sound for what a unit does ("fireSound", "impactSound", "activeSound",
"pickupSound", "dropSound", "moveSound", "buildDoneSound"); the game's own code names a few more.
A file may carry a number after its name ("thunderCannon-1000.wav" for "thunderCannon.wav"): it is
taken for the sound's attenuation in hundredths of a decibel, as DirectSound counts volume (`?`).

This puts the sounds in use into the client's public folder as MP3 (ffmpeg, mono, 48 kbit/s: the
originals are 8-bit 22 kHz WAV, about four times larger) and writes its index:
data/sounds.json = {"files": {name: [path, volume 0..1]}, "units": {type: {what: name}}}.

Usage: sounds.py <original/all-assets/sounds> <data/units.json> <packages/client/public>
"""
from __future__ import annotations

import json
import pathlib
import re
import subprocess
import sys

KEYS = {
    "fireSound": "fire",
    "impactSound": "impact",
    "activeSound": "active",
    "pickupSound": "pickup",
    "dropSound": "drop",
    "moveSound": "move",
    "buildDoneSound": "built",
}
# Sounds the code of netstorm.game gives a unit that its .type file does not name: the Disc Thrower
# as it lets go of its disc (FUN_0047cfb0).
BY_CODE = {"sunArcher": {"fireSound": "saFired"}}
# Sounds the client plays for events of the battle, as the code of netstorm.game does.
EVENTS = [
    "explosion", "bridgeFall", "bridgecrack", "buildDone", "dropPiece", "rotatePiece", "select",
    "thunderCrack", "iceCannonImpact1", "iceCannonImpact2", "iceCannonImpact3", "iceCannonImpact4",
    "enemyPriestCaptured", "ourPriestCaptured", "ourPriestImmobile", "priestFree", "dissolve",
    "priestSacrifice2", "altarBurnCollapse", "somethingCreated", "geyserMined1",
    # The air of the Pyrosphere: a wind that never stops, and now and then something far off.
    "distantWindQuiet", "thunderQuietDistant", "eagleScream", "whale",
    # From the code of netstorm.game: the Vander Tower's lightning, a Sun Cannon's barrel going up or
    # down, an Upgrade under way and done, a Bulf catching fire, a Salvage, an island under attack.
    "shortZap", *[f"sunCannonRaiseLower{n}" for n in range(1, 10)], "jimbuild", "upgradeDone",
    "upgradeComplete", "bulfHurt", "collapse", "islandUnderAttack", "itIsDone2", "priestSacrifice4",
    # An islet falling with its unit (IslandDropper.cpp).
    "islandFall",
    # A Whirlibase and a Man o' War Pool at work on their next flyer (flyer.cpp).
    "apStart", "manOWarBuild",
    # A bolt of Energy leaving a Temple or a Generator for a unit just laid (0x46a5b0).
    "influenceIcon",
    # The Priest calling the Fury of a rune (the table at 0x5fc89c, FUN_00453b70).
    "forWind2", "forSun2", "forRain2", "forThunder2", "forStorm2",
    # A Thunder Cannon at its charge, the arm of a Disc Thrower, a Crossbow turning (GunAnim.cpp).
    "thunderCannonGrowl", "thunderCannonRoar", "saSprung", "saRachet", "sunDiscThrowerWhoosh",
    *[f"sunDiscThrowerRatchet0{n}" for n in range(1, 10)],
    # The captive on the Altar as he struggles (dais.cpp, the table at 0x5fc8d8).
    *[f"chainRattle{n}" for n in range(23, 28)], *[f"priestStruggleFade0{n}" for n in range(1, 4)],
    # A Priest struck down, the hum of his force field, the beam of his chant (Priest.cpp).
    "priestFall", "priestForceField", "beamOver03",
    # A unit lost, a Crystal Crab's theft, a piece or a unit taken in hand, a button.
    "unitLost", "crabSteal", "getPiece", "button",
    # Word from another player: Storm Power sent, a wish to declare a Draw (0x5107a0).
    "newWarnMessage",
]
BITRATE = "48k"
HUNDREDTHS_PER_BEL = 2000  # of amplitude: 20 dB is a factor of ten


def main() -> None:
    source, units, public = map(pathlib.Path, sys.argv[1:4])
    found: dict[str, tuple[pathlib.Path, float]] = {}

    for path in sorted(source.iterdir()):
        named = re.fullmatch(r"(.+?)(?:-(\d+))?\.wav", path.name, re.I)

        if named:
            volume = 10 ** (-int(named[2] or 0) / HUNDREDTHS_PER_BEL)
            found.setdefault(named[1].lower(), (path, round(volume, 3)))

    files: dict[str, list] = {}

    def use(name: str) -> str | None:
        key = re.sub(r"\.wav$", "", name, flags=re.I).lower()

        if key not in found:
            return None

        path, volume = found[key]
        target = public / "sounds" / f"{key}.mp3"
        target.parent.mkdir(parents=True, exist_ok=True)

        if not target.exists():
            subprocess.run(
                ["ffmpeg", "-loglevel", "error", "-y", "-i", str(path), "-ac", "1", "-b:a", BITRATE,
                 str(target)],
                check=True,
            )

        files[key] = [f"sounds/{key}.mp3", volume]
        return key

    by_unit: dict[str, dict[str, str]] = {}

    for unit in json.loads(units.read_text()):
        named = {**unit, **BY_CODE.get(unit["id"], {})}
        sounds = {what: use(named[key]) for key, what in KEYS.items() if named.get(key)}
        sounds = {what: name for what, name in sounds.items() if name}

        if sounds:
            by_unit[unit["id"].lower()] = sounds

    for name in EVENTS:
        if not use(name):
            raise SystemExit(f"no sound {name}")

    out = public / "data" / "sounds.json"
    out.write_text(json.dumps({"files": files, "units": by_unit}, separators=(",", ":")) + "\n")
    print(len(files), "sounds")


if __name__ == "__main__":
    main()
