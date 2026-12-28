import type { Kit, LiveBattle, OpenRoom, Person, ServerMessage } from '@netstorm/net';
import type { Room } from './room.js';

/** What is told at most to one who looks at the list: nobody reads further, and it goes to everybody
 * who looks at every change. */
export const MAX_LISTED = 30;
export const MAX_NAMED = 100;

const FIRST: Record<Person['doing'], number> = { free: 0, room: 1, battle: 2 };

/** What one connection is to the hall. */
export interface Guest {
  id: number;
  /** What the others know him by; null for one who has never asked who is there. */
  name: string | null;
  theme: Kit['theme'] | null;
  standing: string | null;
  room: Room | null;
}

/** The open rooms, live watchable battles, the latest first, and who is online: those free to play
 * first, and the nameless after the rest. */
export function hallOf(
  rooms: Iterable<{ room: Room; rules: number }>,
  guests: Iterable<Guest>,
): Extract<ServerMessage, { t: 'hall' }> {
  const open: OpenRoom[] = [];
  const live: LiveBattle[] = [];

  for (const { room, rules } of rooms) {
    const { offer, live: active } = room;

    if (offer) {
      open.push({ ...offer, rules });
    }

    if (active) {
      live.push({ ...active, rules });
    }
  }

  const people = [...guests].map(({ id, name, theme, standing, room }): Person => {
    const busy = room?.begun ? 'battle' : 'room';
    return {
      id,
      name: name ?? '',
      doing: room ? busy : 'free',
      ...(theme && { theme }),
      ...(standing && { standing }),
    };
  });
  people.sort((a, b) => Number(!a.name) - Number(!b.name) || FIRST[a.doing] - FIRST[b.doing]);
  return {
    t: 'hall',
    rooms: open.reverse().slice(0, MAX_LISTED),
    live: live.reverse().slice(0, MAX_LISTED),
    people: people.slice(0, MAX_NAMED),
    online: people.length,
  };
}
