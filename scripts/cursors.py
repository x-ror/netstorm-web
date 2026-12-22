#!/usr/bin/env python3
"""Write the cursors of the original that the client shows over the map.

They are the RT_CURSOR resources of netstorm.game 10.82, 32 by 32 in black and white. The game picks
one by its place in the table at 0x60f0c8 (FUN_004d06d0); the names here say what it is shown for.

Usage: cursors.py <original/game/Netstorm/netstorm.game> <packages/client/public/cursors>
"""
import os
import struct
import sys

from PIL import Image

CURSORS = {0x6e: 'pick', 0x94: 'go', 0x84: 'take', 0x6f: 'into', 0x8d: 'ward', 0x6d: 'never'}
RT_CURSOR, RT_GROUP_CURSOR = 1, 12
SUBDIR = 0x7fffffff


def main() -> None:
    game, out = sys.argv[1:3]
    data = open(game, 'rb').read()
    pe = struct.unpack_from('<I', data, 0x3c)[0]
    count, optional = (struct.unpack_from('<H', data, pe + at)[0] for at in (6, 20))
    sections = [struct.unpack_from('<IIII', data, pe + 24 + optional + 40 * i + 8)
                for i in range(count)]

    def offset(rva: int) -> int:
        return next(rva - at + raw for size, at, _, raw in sections if at <= rva < at + size)

    root = offset(struct.unpack_from('<I', data, pe + 24 + 96 + 16)[0])

    def entries(at: int) -> list:
        named, ids = struct.unpack_from('<HH', data, root + at + 12)
        return [struct.unpack_from('<II', data, root + at + 16 + 8 * i) for i in range(named + ids)]

    def resource(at: int) -> bytes:
        rva, size = struct.unpack_from('<II', data, root + entries(at & SUBDIR)[0][1])
        return data[offset(rva):offset(rva) + size]

    kinds = dict(entries(0))
    pictures = dict(entries(kinds[RT_CURSOR] & SUBDIR))
    groups = dict(entries(kinds[RT_GROUP_CURSOR] & SUBDIR))
    os.makedirs(out, exist_ok=True)

    for number, name in CURSORS.items():
        picture = resource(pictures[struct.unpack_from('<H', resource(groups[number]), 18)[0]])
        hot = struct.unpack_from('<HH', picture)
        header, width, height = struct.unpack_from('<Iii', picture, 4)
        height //= 2  # the colours, then the mask under them
        colours = 4 + header + 8
        row = (width + 31) // 32 * 4
        image = Image.new('RGBA', (width, height))

        for y in range(height):
            for x in range(width):
                at = (height - 1 - y) * row + x // 8
                white, clear = (picture[colours + part * row * height + at] >> (7 - x % 8) & 1
                                for part in (0, 1))
                image.putpixel((x, y), (255 * white,) * 3 + (0 if clear else 255,))

        image.quantize(4).save(os.path.join(out, f'{name}.png'), optimize=True)
        print(name, *hot)


main()
