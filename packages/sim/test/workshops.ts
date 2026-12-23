import { canMake, Terrain, takesSlot, type Building, type World } from '../src/index.js';

const CORNER_Y = 246; // a row of islets along the bottom of the map, out of every test's way
const CORNER_STEP = 10;
const STRIP = 8; // cells of land between the home island and a Workshop it has no room for
const SHOP_W = 8;
const SHOP_H = 7;

/**
 * Let every player build what he knows, as tests written before Production Slots expect: a Sun
 * Workshop, and every Workshop he has making all the units he knows that it can make, past the
 * slots a Workshop really has. The Sun Workshop stands on ground joined to his Temple, as far from
 * it as there is room, for a unit is laid only where bridge or island leads to its Workshop. Where
 * there is no room it has an islet at the end of a strip of land, and one without a Temple an islet
 * at the bottom of the map.
 */
export function equipWorkshops(w: World): World {
  for (const player of w.players.values()) {
    if (!w.buildingsOf(player.id).some((b) => b.type === 'sunfactory')) {
      const temple = w.templeOf(player.id);
      let place = temple ? (roomFor(w, player.id, temple) ?? annex(w, player.id, temple)) : null;

      if (!place) {
        place = [(player.id - 1) * CORNER_STEP, CORNER_Y];
        w.addIsland(...place, SHOP_W, SHOP_H, player.id);
      }

      w.spawnBuilding('sunfactory', player.id, ...place);
    }

    for (const b of w.buildingsOf(player.id)) {
      const maker = w.def(b.type);

      if (maker.cls !== 'Production') {
        continue;
      }

      b.slots = [...player.tech].filter((id) => {
        const def = w.defs.get(id);
        return def !== undefined && takesSlot(def) && canMake(maker, def);
      });
    }
  }

  return w;
}

/** The free place for a Workshop farthest from the player's Temple on ground joined to it. */
function roomFor(w: World, player: number, temple: Building): [number, number] | null {
  const joined = w.attachedGround(player);
  let best: [number, number] | null = null;
  let farthest = 0;

  for (let i = 0; i < w.terrain.length; i++) {
    const [x, y] = [i % 256, Math.floor(i / 256)];
    const far = Math.abs(x - temple.x) + Math.abs(y - temple.y);
    const fits = (at: number) =>
      joined?.[at] === 1
      && w.terrain[at] === Terrain.Island
      && w.owner[at] === player
      && !w.occupant[at];

    if (
      far > farthest
      && fits(i)
      && [...Array(SHOP_W * SHOP_H).keys()].every((n) =>
        fits(i + (n % SHOP_W) + Math.floor(n / SHOP_W) * 256),
      )
    ) {
      best = [x, y];
      farthest = far;
    }
  }

  return best;
}

/** An islet for a Workshop off the home island, at the end of a strip of land going south from its
 * lowest row, or north from its highest where something lies in the south. */
function annex(w: World, player: number, temple: Building): [number, number] | null {
  const island = [...w.terrain.keys()].filter(
    (i) => w.terrain[i] === Terrain.Island && w.owner[i] === player,
  );
  const joined = w.attachedGround(player);
  const home = island.filter((i) => joined?.[i] === 1);
  const empty = (x0: number, y0: number, width: number, height: number) =>
    [...Array(width * height).keys()].every((n) => {
      const [x, y] = [x0 + (n % width), y0 + Math.floor(n / width)];
      return w.inside(x, y) && w.terrain[w.at(x, y)] === Terrain.Sky;
    });

  for (const south of [true, false]) {
    const shore = home.at(south ? -1 : 0) ?? w.at(temple.x, temple.y);
    const [x, y] = [shore % 256, Math.floor(shore / 256)];
    const top = south ? y + 1 : y - STRIP;
    const place: [number, number] = [x, south ? y + 1 + STRIP : y - STRIP - SHOP_H];

    if (empty(x, top, 1, STRIP) && empty(...place, SHOP_W, SHOP_H)) {
      w.addIsland(x, top, 1, STRIP, player);
      w.addIsland(...place, SHOP_W, SHOP_H, player);
      return place;
    }
  }

  return null;
}
