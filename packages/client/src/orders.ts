import {
  atAltar,
  captiveOf,
  centreOf,
  hasRoom,
  holdsCaptive,
  RUNE_PLACES,
  type Command,
  type DeepReadonly,
  type Entity,
  type WorldView,
} from '@netstorm/sim';

type View = DeepReadonly<Entity>;

/**
 * What a click would do, told by the cursor (FUN_004299d0, FUN_00517e50 of netstorm.game 10.82):
 * pick the unit there; send the selected one there; take what lies there; bring it into or up to
 * something, as a geyser, a Temple or an Altar; ward off the captive; nothing.
 */
export type Sign = 'pick' | 'go' | 'take' | 'into' | 'ward' | 'never';

/** The pictures (scripts/cursors.py), their points and what stands in for them. */
const CURSORS: Record<Sign, string> = {
  pick: 'url(cursors/pick.png) 16 16, pointer',
  go: 'url(cursors/go.png) 16 16, crosshair',
  take: 'url(cursors/take.png) 16 15, grab',
  into: 'url(cursors/into.png) 16 16, cell',
  ward: 'url(cursors/ward.png) 15 15, crosshair',
  never: 'url(cursors/never.png) 16 16, not-allowed',
};

export const cursorOf = (sign: Sign | null): string => (sign ? CURSORS[sign] : 'default');

export interface Order {
  command: Command;
  sign: Sign;
}

const owns = (viewer: number, entity: View | undefined): boolean =>
  !!entity && 'owner' in entity && entity.owner === viewer;

/** An own carrier sent to an Altar, the own or an ally's, with the enemy Priest it holds chains him
 * there. */
function toAltar(
  world: WorldView,
  viewer: number,
  carrier: View,
  altar: View | undefined,
): Order | null {
  if (
    carrier.kind !== 'transport'
    || carrier.carrying === null
    || !holdsCaptive(world, carrier)
    || altar?.kind !== 'building'
    || world.def(altar.type).cls !== 'Altar'
    || world.hostile(altar.owner, viewer)
  ) {
    return null;
  }

  if (!owns(viewer, altar)) {
    const [x, y] = centreOf(altar);
    return {
      command: { t: 'moveTransport', player: viewer, transport: carrier.id, x, y },
      sign: 'into',
    };
  }

  return {
    command: {
      t: 'capturePriest',
      player: viewer,
      transport: carrier.id,
      target: carrier.carrying,
    },
    sign: 'into',
  };
}

/** The own Priest sent to the own Altar with a captive on it goes to the rune he is to ward; null
 * when he is there already, or there is no rune for him. */
function toRune(
  world: WorldView,
  viewer: number,
  priest: View,
  altar: View | undefined,
): Order | null {
  const captive = altar?.kind === 'building' ? captiveOf(world, altar.id) : undefined;
  const place = captive && RUNE_PLACES[captive.runes];

  if (!place || altar?.kind !== 'building' || atAltar(priest.x, priest.y, altar)) {
    return null;
  }

  return {
    command: { t: 'movePriest', player: viewer, x: altar.x + place[0], y: altar.y + place[1] },
    sign: 'ward',
  };
}

/** The order a click on cell (x, y), with `target` there, gives the selected unit of the viewer;
 * null when the click is a selection. */
export function orderAt(
  world: WorldView,
  viewer: number,
  selected: View,
  x: number,
  y: number,
  target: View | undefined,
): Order | null {
  // A click on a captive is one on the Altar that holds him.
  const altar =
    target?.kind === 'priest' && target.chainedAt !== null
      ? world.entities.get(target.chainedAt)
      : target;
  const delivery = toAltar(world, viewer, selected, altar);

  if (delivery) {
    return delivery;
  }

  if (owns(viewer, target) || owns(viewer, altar)) {
    return selected.kind === 'priest' ? toRune(world, viewer, selected, altar) : null;
  }

  // The Priest fetches crystals as a transport does; everything else is for transports only.
  if ((selected.kind === 'transport' || selected.kind === 'priest') && target) {
    const transport = selected.id;

    if (target.kind === 'geyser') {
      return {
        command: { t: 'collect', player: viewer, transport, geyser: target.id },
        sign: 'into',
      };
    }

    if (target.kind === 'crystal') {
      return {
        command: { t: 'pickupCrystal', player: viewer, transport, crystal: target.id },
        sign: 'take',
      };
    }

    if (selected.kind === 'transport' && target.kind === 'obelisk') {
      return {
        command: { t: 'takeSpell', player: viewer, transport, obelisk: target.id },
        sign: 'take',
      };
    }

    // A fallen enemy Priest is carried off to the Altar; where the mission allows it, a friendly
    // one is carried home to safety.
    const friend = target.kind === 'priest' && !world.hostile(viewer, target.owner);

    if (
      selected.kind === 'transport'
      && target.kind === 'priest'
      && (friend ? world.anyCapture : target.state === 'down')
    ) {
      return {
        command: { t: 'capturePriest', player: viewer, transport, target: target.id },
        sign: 'take',
      };
    }
  }

  if (selected.kind === 'priest' && target?.kind !== 'building') {
    return { command: { t: 'movePriest', player: viewer, x, y }, sign: 'go' };
  }

  // "Left-click someplace legal, and the Transport will move there."
  if (selected.kind === 'transport' && target?.kind !== 'building') {
    return {
      command: { t: 'moveTransport', player: viewer, transport: selected.id, x, y },
      sign: 'go',
    };
  }

  return null;
}

/** Whether the unit can carry the order out, as far as is seen without giving it. */
function able(
  world: WorldView,
  unit: Extract<View, { kind: 'transport' | 'priest' }>,
  command: Command,
): boolean {
  if (unit.kind === 'priest' && unit.state !== 'normal') {
    return false;
  }

  switch (command.t) {
    case 'collect':
    case 'pickupCrystal':
      return hasRoom(world, unit);
    case 'capturePriest':
      return unit.carrying === null || unit.carrying === command.target;
    case 'movePriest':
    case 'moveTransport':
      return world.wayOf(unit, ([x, y]) => x === command.x && y === command.y) !== null;
    default:
      return true;
  }
}

/**
 * What the cursor over cell (x, y) tells, with `selected` the viewer's own unit that takes orders,
 * if any; null leaves the plain arrow. It looks for the way there, so ask when something changed.
 */
export function signAt(
  world: WorldView,
  viewer: number,
  selected: View | undefined,
  x: number,
  y: number,
  target: View | undefined,
): Sign | null {
  if (selected && target?.id === selected.id) {
    return selected.kind === 'transport' || selected.kind === 'priest' ? 'never' : 'pick';
  }

  const order = selected && orderAt(world, viewer, selected, x, y, target);

  if (!order) {
    return target ? 'pick' : null;
  }

  if (selected.kind !== 'transport' && selected.kind !== 'priest') {
    return order.sign;
  }

  return able(world, selected, order.command) ? order.sign : 'never';
}
