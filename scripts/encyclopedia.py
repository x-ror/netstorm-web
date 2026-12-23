#!/usr/bin/env python3
"""The encyclopedia of the original: the article of every unit and spell in help.english.

Each article is an anchor named after its type (`sunArcherType`), a quotation (`<q>`) and paragraphs
(`<p>`); anchors in a row share the article after the last of them, as the four Workshops do. Links
keep only their words. A line about a picture in the text (`<!"mana.7">`) is left out with it.
data/encyclopedia.uk.json has the same articles in Ukrainian, each by the first of its types.

Usage: encyclopedia.py <help.english> <data/units.json> <out.json>
"""

import html
import json
import re
import sys

ANCHOR = re.compile(r'<a name="([^"]+)">')


PICTURE = re.compile(r'<!')
BREAK = re.compile(r'<br\s*/?>', re.I)
# The words of a quotation, and who said them: `"..." -Name`, `"..." from The Book`; two have their
# quotation marks amiss, `"... -Name"` and `... - Name`.
SAID = [
    re.compile(r'^"([^"]*)"\s*(?:-\s?)?(?:from )?(.+)$', re.S),
    re.compile(r'^"?(.*?[.!?])\s*-\s?([A-Z][^"]*)"?$', re.S),
]
LINK = re.compile(r'<a href=[^>]*>.*?</a>', re.I)

# Of the help only what the player can point at in our client is taken: its other pages are about the
# original's own windows, and these types are never selected, or stand for one that is.
UNSEEN = {
    'battleisland', 'bridge', 'buried', 'challengeisland', 'dais', 'emptygeyser',
    'growingrainblocker', 'nugget', 'residence', 'rune',
}  # fmt: skip

# What the help says of its own keys and links, told for our client; each must be there to replace.
REWORDED = [
    (' Here is a table of every unit and its level.', ''),
    ('Click here for to learn How To Capture and Sacrifice a Priest.', ''),
    (
        'To view your High Priest simply press F5. If you wish to select your High Priest, press P or'
        ' R once, to view and select it press it twice.',
        'To select your High Priest press P; press it again to view him.',
    ),
    ('one of three forms, as listed above.', 'one of three forms: Wind, Rain or Thunder.'),
    ('to build it, right-click to aim it in one', 'to build it, press R to aim it in one'),
    ('to build it, right-click to face the', 'to build it, press R to face the'),
    ('to build it, right-click to rotate the Ice Cannon', 'to build it, press R to rotate the Ice Cannon'),
    ('to build it, right-click to rotate the unit', 'to build it, press R to rotate the unit'),
    (
        'Find out about using the Temple for:\nAcquiring Storm Power\nMaking Golems\nGenerating Energy',
        '',
    ),
]


def plain(markup: str) -> str:
    return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]*>', '', markup))).strip()


def paragraph(markup: str) -> str:
    """Its lines, but those that hold a picture or are nothing but links to other pages."""
    lines = [line for line in BREAK.split(markup) if not PICTURE.search(line)]

    if not any(plain(LINK.sub('', line)) for line in lines):
        return ''

    return '\n'.join(filter(None, map(plain, lines)))


def article(body: str) -> dict:
    # The line breaks of the file are spaces; those of the page are <br> and <p>.
    body = re.sub(r'\s+', ' ', body)
    quote = re.search(r'<q>(.*?)</q>', body)
    text = [paragraph(part) for part in re.split(r'<p>', body[quote.end() :] if quote else body)]
    said = '\n'.join(filter(None, map(plain, BREAK.split(quote.group(1))))) if quote else ''
    whose = next(filter(None, (shape.match(said) for shape in SAID)), None)
    words, by = whose.groups() if whose else (said, '')
    return {
        'quote': words.strip().strip('"'),
        **({'by': by.rstrip('., ')} if by else {}),
        'text': [part for part in text if part],
    }


def main() -> None:
    source, units, out = sys.argv[1:]

    with open(units, encoding='utf-8') as file:
        known = {unit['id'].lower() for unit in json.load(file)} - UNSEEN

    with open(source, encoding='cp1252') as file:
        parts = ANCHOR.split(file.read().replace('\r', ''))

    articles, waiting, seen, reworded = [], [], set(), set()

    def told(text: str) -> str:
        for old, new in REWORDED:
            if old in text:
                reworded.add(old)
                text = text.replace(old, new).strip()

        return text

    for name, body in zip(parts[1::2], parts[2::2]):
        waiting.append(name.lower())
        found = article(body)

        if not found['text']:
            continue

        types = [each.removesuffix('type') for each in waiting if each.endswith('type')]
        types = [each for each in types if each in known and each not in seen]
        seen.update(types)
        waiting = []

        if types:
            text = [part for part in map(told, found['text']) if part]
            articles.append({'types': types, **found, 'text': text})

    if missing := [old for old, _ in REWORDED if old not in reworded]:
        sys.exit(f'not in the help: {missing}')

    with open(out, 'w', encoding='utf-8') as file:
        json.dump(articles, file, ensure_ascii=False, indent=2)
        file.write('\n')


if __name__ == '__main__':
    main()
