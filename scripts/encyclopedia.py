#!/usr/bin/env python3
"""The encyclopedia of the original: the article of every unit and spell in help.english, and its
pages about the game as a whole.

Each article is an anchor named after its type (`sunArcherType`), a quotation (`<q>`) and paragraphs
(`<p>`); anchors in a row share the article after the last of them, as the four Workshops do. Links
keep only their words. A line about a picture in the text (`<!"mana.7">`) is left out with it.
A page (`tacticsHelp`) has a title, and headings among its paragraphs; some are made of several.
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
HEADING = re.compile(r'<h[23]>(.*?)</h[23]>', re.I)
# A paragraph that only leads to another page.
ELSEWHERE = re.compile(r'(Next:|Return to|Learn more about) ')

# The pages about the game as a whole, by the name each has in our client, in the order to be read.
PAGES = {
    'furies': ['themeHelp'],
    'stormpower': ['stormPowerHelp'],
    'energy': ['influenceHelp'],
    'construction': ['vesselPriestHelp'],
    'knowledge': ['technologyHelp'],
    'transports': ['transportHelp'],
    'tactics': ['tacticsHelp', 'shooterHelp'],
    'salvage': ['salvageHelp'],
    'sacrifice': [
        'sacrificeOutline',
        'immobileHelp',
        'pickupHelp',
        'moveyourpriestHelp',
        'performsacrificeHelp',
    ],
    'spells': ['bombHelp'],
    'islands': ['bountyislandHelp'],
}

# Where a page turns into a list of links to the articles.
LISTS = ['Associated with the Wind Fury', 'The various kinds of Spells']

# Pictures in the middle of a sentence, which can do without them, and a heading in plain bold.
PICTURED = [
    ('<b>Building units using Energy</b>', '<h3>Building units using Energy</h3>'),
    (' "Sun," symbolized by <!"mana.7">.', ' "Sun."'),
    (' - <!"mana.3"> - it means', ', it means'),
    (': <!"geyser.*">', '.'),
    (' (Storm Crystal: <!"nugget.*">)', ''),
    ('<!"fortgump.3">', ''),
]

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
    ('In Multiplayer mode you can cause it', 'In a Skirmish you can cause it'),
    ('In Multiplayer mode Sacrificing has', 'In a Skirmish Sacrificing has'),
    ('over an island in Multiplayer play', 'over an island in a Skirmish'),
    ('on islands in multiplayer games and', 'on islands in a Skirmish and'),
    ('only available in multiplayer games', 'only available in a Skirmish'),
    ('a key unit in multiplayer play', 'a key unit in a Skirmish'),
    # Of the pages.
    ('Each Fury has a symbol for its Energy:', ''),
    (
        'Your current total is displayed in the Storm Power Available Window in the upper left of the'
        ' screen.',
        '',
    ),
    ('Watch your Storm Power Available Window crank', 'Watch your Storm Power crank'),
    ('In your left-hand Production Window, units will appear red if', 'The price of a unit is red if'),
    # Left of an older version: everywhere else the help, and the code, give a quarter.
    (
        'will give you half of their Storm Power value! The other half falls',
        'will give you a quarter of their Storm Power value! The rest falls',
    ),
    (
        'provided by Temples and "Generators":',
        'provided by Temples and Generators: Wind, Rain and Thunder.',
    ),
    ('to complete the structure. For example,', 'to complete the structure.'),
    ('tells you that this Thunder Cannon will', 'The icon of a Thunder Cannon tells you that it will'),
    ('satisfy its requirements. For example,', 'satisfy its requirements.'),
    ('tells you that this Sun Cannon will', 'For example, a Sun Cannon will'),
    ('and (in multiplayer mode) Outposts', 'and (in a Skirmish) Outposts'),
    (
        'In Multiplayer mode, your accumulated Knowledge persists from each on-line battle to the next.',
        'In a Skirmish, your accumulated Knowledge persists from each battle to the next.',
    ),
    # What a player of 10.82 starts with (FUN_004be9e0).
    (
        'for the Disc Throwers and Sun Cannons which',
        'for the Disc Throwers, Sun Cannons, Stone Towers and Sun Generators which',
    ),
    ('new Knowledge (in multiplayer mode)', 'new Knowledge (in a Skirmish)'),
    (
        '1. Immobilize the Priest.\n2. Bring the Enemy Priest to your Altar.\n'
        '3. Send your own Priest to the Altar.\n4. Perform the Sacrifice.',
        '',
    ),
    ('The whole process:', ''),
    (
        'In single-player mode, you Sacrifice a Priest to win. In multiplayer mode, you',
        'In the Campaign, you Sacrifice a Priest to win. In a Skirmish, you',
    ),
    ('In multiplayer mode, at the moment', 'In a Skirmish, at the moment'),
    ('in your next on-line encounter', 'in your next battle'),
    (
        'If you gain this Knowledge in Multiplayer mode, it is yours permanently, and will be available'
        ' in future multiplayer battles. But in future battles, it',
        'If you gain this Knowledge in a Skirmish, it is yours permanently. But in future battles, it',
    ),
    ('choose "Drop ...".', 'choose "Drop cargo".'),
    ('more common in multiplayer mode than', 'more common in a Skirmish than'),
    ('appear in multiplayer battle only', 'appear in a Skirmish only'),
]


def plain(markup: str) -> str:
    return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]*>', '', markup))).strip()


def paragraph(markup: str) -> str:
    """Its lines, but those that hold a picture or are nothing but links to other pages."""
    lines = [line for line in BREAK.split(markup) if not PICTURE.search(line)]

    if not any(plain(LINK.sub('', line)) for line in lines):
        return ''

    text = '\n'.join(filter(None, map(plain, lines)))
    return '' if ELSEWHERE.match(text) else text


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


def page(bodies: list[str]) -> dict:
    """The pages of the help as one: the title of the first, and headings where the others begin."""
    whole = ''

    for body in bodies:
        body = re.sub(r'\s+', ' ', body)
        whole += body[: min((body.find(each) for each in LISTS if each in body), default=len(body))]

    for old, new in PICTURED:
        whole = whole.replace(old, new)

    _, title, first, *rest = HEADING.split(whole)
    found = article(first)

    for head, body in zip(rest[::2], rest[1::2]):
        found['text'] += [{'head': plain(head)}, *article(body)['text']]

    return {'title': plain(title), **{key: value for key, value in found.items() if value}}


def main() -> None:
    source, units, out = sys.argv[1:]

    with open(units, encoding='utf-8') as file:
        known = {unit['id'].lower() for unit in json.load(file)} - UNSEEN

    with open(source, encoding='cp1252') as file:
        parts = ANCHOR.split(file.read().replace('\r', ''))

    # Of a page that is there twice the first is meant, as of an article.
    bodies = dict(reversed([*zip(parts[1::2], parts[2::2])]))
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

    for name, sources in PAGES.items():
        found = page([bodies[each] for each in sources])
        text = [part if isinstance(part, dict) else told(part) for part in found['text']]
        articles.append({'types': [name], **found, 'text': [part for part in text if part]})

    if missing := [old for old, _ in REWORDED if old not in reworded]:
        sys.exit(f'not in the help: {missing}')

    with open(out, 'w', encoding='utf-8') as file:
        json.dump(articles, file, ensure_ascii=False, indent=2)
        file.write('\n')


if __name__ == '__main__':
    main()
