/**
 * What the panels tell of the selected unit, and what can be done with it.
 */
import {
  OUTPOST,
  priestError,
  GIFT_UPGRADE,
  GIFT_RANK,
  GIFT_STORM,
  sacrificing,
  MAX_ALTAR_UPGRADES,
  giftsOf,
  opensWorkshop,
  knowsAll,
  WORKSHOP_SLOTS,
  canProduce,
  MAX_UPGRADES,
  canUpgrade,
  upgradeCost,
  TPS,
  holdsCaptive,
  RUNES,
  DEVASTATION,
  prayable,
  shotInterval,
  blastDamage,
  type WorldView,
  type UnitDef,
  type Theme,
  type DeepReadonly,
  type Building,
  type Entity,
  type Priest,
  type Transport,
} from '@netstorm/sim';
import type { UiState } from '../input/ui-state.js';
import { m } from '../paraglide/messages.js';
import { sideName } from '../render/owner-colours.js';
import { FURIES } from './knowledge-model.js';
import { unitName, className } from './messages.js';

/** The Furies with a Temple. */
const PRIEST_FURIES = ['wind', 'rain', 'thunder'] as const;

/** What the player's Priest can be sent to build, in the order it is offered: "Use your High Priest
 * to build Temples, Workshops, and Altars." Any of the three Temples, his own Fury's first, while he
 * has none; the Workshops of the Furies he has Knowledge of. The Outpost is offered to a side that
 * has it: in the original, in multiplayer only. Nothing the mission has `refused` is offered. */
export function priestBuilds(
  world: WorldView,
  me: number,
  refused: ReadonlySet<string>,
): Readonly<UnitDef>[] {
  const own = world.players.get(me)?.theme;
  const furies = [...PRIEST_FURIES].sort((a, b) => Number(b === own) - Number(a === own));

  return [
    ...furies.map((fury) => `${fury}vortex`),
    ...furies.map((fury) => `${fury}factory`),
    'sunfactory',
    'altar',
    OUTPOST,
  ].flatMap((id) => {
    const def = world.defs.get(id);
    const denied = refused.has(id) || (id === OUTPOST && !world.players.get(me)?.tech.has(OUTPOST));
    return def && !denied && priestError(world, me, def) === null ? def : [];
  });
}

/** The Workshop of the player's own Fury while he may not build it, and why. The original has it in
 * the Priest's menu and brings up "May Not Build" when it is chosen (tell `NoTechTheme`). How to come
 * by the Knowledge is ours: a gift is of the Altar's very Level, and not every Level has a unit of
 * the Fury besides its Generator. The campaign has no such gifts. */
function lockedWorkshop(
  world: WorldView,
  me: number,
  refused: ReadonlySet<string>,
): SelectedAction[] {
  const player = world.players.get(me);
  const fury = PRIEST_FURIES.find((theme) => theme === player?.theme);
  const def = fury && world.defs.get(`${fury}factory`);

  if (
    !player
    || !fury
    || !def
    || refused.has(def.id)
    || priestError(world, me, def) !== 'no knowledge'
  ) {
    return [];
  }

  const named = { fury: FURIES[fury]!() };
  const opens = (level: number) =>
    giftsOf(world, { upgrades: level - 1 }).some((id) => opensWorkshop(world.def(id), fury));
  let level = player.altarLevel;

  while (level <= MAX_ALTAR_UPGRADES && !opens(level)) {
    level++;
  }

  const byGift =
    level === player.altarLevel ? m.locked_gift(named) : m.locked_altar({ ...named, level });
  return [
    {
      kind: 'locked',
      label: m.action_build({ name: unitName(def.id, def.name) }),
      why: world.multiplayer ? byGift : m.locked_mission(named),
    },
  ];
}

/** Ask for an alliance; wait for the answer; agree to the one asked for; break the one there is. */
export type PactStep = 'ask' | 'asked' | 'agree' | 'break';

export interface Selected {
  id: number;
  type: string;
  /** What the encyclopedia is to tell of: the unit, or the spell an Obelisk holds. */
  about: string;
  /** The Fury of the unit; null for one of no Fury. */
  theme: Theme | null;
  name: string;
  owner: { name: string; side: 'own' | 'enemy' } | null;
  hp: { value: number; max: number; share: number; band: 'high' | 'mid' | 'low' } | null;
  facts: { text: string; muted?: boolean }[];
  /** Storm Power the player may send to the owner of the unit, null where that is not to be. */
  send: { to: number; amounts: { amount: number; short: boolean }[]; all: number } | null;
  /** What the player may do about an alliance with the owner of the unit, null for nothing. */
  pact: { to: number; step: PactStep } | null;
  actions: SelectedAction[];
}

// What the original offers to send: sendMoney1 and sendMoney2 of its setup.cfg, and 1000
// (FUN_00502140).
// biome-ignore lint/style/noMagicNumbers: see above
const SENT_AMOUNTS = [200, 600, 1000] as const;

export type SelectedAction =
  | { kind: 'cast'; label: string; cost: number }
  | { kind: 'pray'; spell: string; label: string }
  | { kind: 'build'; type: string; label: string; cost: number }
  /** What cannot be had yet, and what it takes. */
  | { kind: 'locked'; label: string; why: string }
  | { kind: 'drop'; label: string }
  | { kind: 'altar'; label: string }
  | { kind: 'salvage'; label: string; key: string }
  | { kind: 'produce'; type: string; label: string }
  | { kind: 'upgrade'; label: string; cost: number }
  | { kind: 'meltdown'; label: string }
  | { kind: 'gift'; gift: string; label: string };

const HALF = 0.5;
const QUARTER = 0.25;

const GOALS: Record<string, () => string> = {
  idle: m.goal_idle,
  collect: m.goal_collect,
  pickup: m.goal_pickup,
  home: m.goal_home,
  capture: m.goal_capture,
  altar: m.goal_altar,
  obelisk: m.goal_obelisk,
};

const PRIEST_STATES: Record<string, () => string> = {
  normal: m.priest_normal,
  down: m.priest_down,
  carried: m.priest_carried,
  chained: m.priest_chained,
};

/** A Workshop's level and Production Slots and, for the player's own, the units of its Fury he
 * knows that it could take into a free slot, and its Upgrade. */
/** "Glory be to the Furies! You may choose a Level n unit as your reward, or Upgrade" (tell
 * `SacrificeMenu`): in multiplayer, a unit of the Altar's Level the player does not know, 5000
 * Storm Power, or the Altar's Upgrade, to Level 3 at most and on the home island only (the
 * simulation says no elsewhere). The campaign has no choice: 5000 Storm Power. */
function altar(
  world: WorldView,
  me: number,
  b: DeepReadonly<Building>,
  say: (text: string, muted?: boolean) => void,
  actions: SelectedAction[],
): void {
  const level = b.upgrades + 1;
  const name = (gift: string) => {
    if (gift === GIFT_UPGRADE) {
      return m.gift_upgrade({ level: level + 1 });
    }

    if (gift === GIFT_RANK) {
      return m.gift_rank();
    }

    return gift === GIFT_STORM
      ? m.gift_storm()
      : unitName(gift, world.defs.get(gift)?.name ?? gift);
  };

  if (!world.multiplayer) {
    say(m.altar_fact({ level, gift: m.gift_storm() }));
    return;
  }

  say(m.altar_fact({ level, gift: name(b.gift) }));
  const player = world.players.get(me);

  if (b.owner !== me || b.upgrading > 0 || sacrificing(world, b.id) || !player) {
    return;
  }

  const upgrade = b.upgrades < MAX_ALTAR_UPGRADES ? [GIFT_UPGRADE] : [];
  const gifts = [
    ...giftsOf(world, b).filter((id) => !player.tech.has(id)),
    GIFT_STORM,
    ...(knowsAll(world, me) ? [GIFT_RANK] : upgrade),
  ];

  for (const gift of gifts.filter((id) => id !== b.gift)) {
    actions.push({ kind: 'gift', gift, label: m.action_gift({ gift: name(gift) }) });
  }
}

function workshop(
  world: WorldView,
  me: number,
  b: DeepReadonly<Building>,
  denied: ReadonlySet<string>,
  say: (text: string, muted?: boolean) => void,
  actions: SelectedAction[],
): void {
  const room = WORKSHOP_SLOTS + b.upgrades;
  const names = b.slots.map((type) => unitName(type, world.defs.get(type)?.name ?? type));
  say(m.workshop_level({ level: b.upgrades + 1, used: b.slots.length, room }));
  say(names.length ? m.workshop_makes({ names: names.join(', ') }) : m.workshop_empty());

  if (b.owner !== me || b.rising > 0) {
    return;
  }

  // Generators first, as the original lists them, then the units.
  const offered = [...(world.players.get(me)?.tech ?? [])]
    .filter((id) => !denied.has(id))
    .flatMap((id) => world.defs.get(id) ?? [])
    .filter((def) =>
      [null, 'no free slot'].includes(
        canProduce(world, { player: me, workshop: b.id, type: def.id }),
      ),
    )
    .sort(
      (a, c) =>
        Number(c.group === 'battery') - Number(a.group === 'battery')
        || a.level - c.level
        || a.cost - c.cost,
    );

  if (b.slots.length < room) {
    say(offered.length ? m.slot_final() : m.slot_no_knowledge(), true);

    for (const def of offered) {
      actions.push({
        kind: 'produce',
        type: def.id,
        label: m.action_produce({ name: unitName(def.id, def.name) }),
      });
    }
  } else if (offered.length) {
    say(m.slots_full(), true);
  }

  if (
    b.upgrades < MAX_UPGRADES
    && canUpgrade(world, { player: me, workshop: b.id }) !== 'bad target'
  ) {
    actions.push({
      kind: 'upgrade',
      label: m.action_upgrade({ level: b.upgrades + 2 }),
      cost: upgradeCost(world.def(b.type)),
    });
  }
}

export function selected(world: WorldView, me: number, ui: UiState): Selected | null {
  const entity = ui.selected === null ? undefined : world.entities.get(ui.selected);

  if (!entity) {
    return null;
  }

  const ownerId = 'owner' in entity ? entity.owner : null;
  const owner = ownerId === null ? undefined : world.players.get(ownerId);
  const facts: Selected['facts'] = [];
  const actions: SelectedAction[] = [];
  const sheet: Sheet = {
    world,
    me,
    denied: ui.denied,
    say: (text, muted = false) => facts.push(muted ? { text, muted } : { text }),
    actions,
  };

  switch (entity.kind) {
    case 'building':
      tellBuilding(sheet, entity);
      break;
    case 'transport':
      tellTransport(sheet, entity);
      break;
    case 'priest':
      tellPriest(sheet, entity);
      break;
    default:
      tellOther(sheet, entity);
      break;
  }

  if ('hp' in entity && entity.paralyzed > 0) {
    sheet.say(m.paralyzed({ seconds: Math.ceil(entity.paralyzed / TPS) }));
  }

  if ('hp' in entity && entity.invisible > 0) {
    sheet.say(m.invisible({ seconds: Math.ceil(entity.invisible / TPS) }));
  }

  offerCommon(sheet, entity);
  const share = 'hp' in entity && entity.hpMax > 0 ? entity.hp / entity.hpMax : 0;
  const type = 'type' in entity ? entity.type : entity.kind;
  return {
    id: entity.id,
    type,
    about: entity.kind === 'obelisk' ? entity.spell : type,
    theme: 'type' in entity ? (world.defs.get(entity.type)?.theme ?? null) : null,
    name: entityName(world, entity),
    owner:
      owner && ownerId !== null
        ? {
            name: sideName(owner),
            side: ownerId === me || !world.hostile(me, ownerId) ? 'own' : 'enemy',
          }
        : null,
    hp:
      'hp' in entity
        ? { value: Math.ceil(entity.hp), max: entity.hpMax, share, band: healthBand(share) }
        : null,
    facts,
    send: ui.watching ? null : sendable(world, me, ownerId),
    pact: ui.watching ? null : pactWith(world, me, ownerId),
    actions: ui.watching ? [] : actions,
  };
}

/** What is being told of the selected unit: its facts, and the actions offered with it. */
interface Sheet {
  world: WorldView;
  me: number;
  /** Units the mission does not allow. */
  denied: ReadonlySet<string>;
  say: (text: string, muted?: boolean) => void;
  actions: SelectedAction[];
}

function tellBuilding(
  { world, me, denied, say, actions }: Sheet,
  entity: DeepReadonly<Building>,
): void {
  combat(world.defs.get(entity.type), entity.hpMax, say);

  if (entity.regrow > 0) {
    say(m.regrow({ seconds: Math.ceil(entity.regrow / TPS) }));
  }

  if (entity.builder !== null) {
    say(m.waits_priest());
  } else if (entity.rising > 0) {
    say(m.rising({ seconds: Math.ceil(entity.rising / TPS) }));
  }

  if (world.defs.get(entity.type)?.cls === 'Production') {
    workshop(world, me, entity, denied, say, actions);
  }

  if (world.defs.get(entity.type)?.cls === 'Altar' && entity.rising === 0) {
    altar(world, me, entity, say, actions);
  }
}

function tellTransport(sheet: Sheet, entity: DeepReadonly<Transport>): void {
  const { world, me, say, actions } = sheet;
  const moving = entity.goal === 'idle' && entity.path.length > 0;
  say(
    `${moving ? m.goal_move() : (GOALS[entity.goal]?.() ?? entity.goal)}${
      entity.carrying === null ? '' : `, ${m.with_cargo()}`
    }`,
  );
  const spell = tellSpell(sheet, entity);

  if (entity.owner === me) {
    if (spell) {
      actions.push(castAction(spell));
    }

    say(holdsCaptive(world, entity) ? m.captive_hint() : m.transport_hint(), true);
  }
}

function tellPriest(sheet: Sheet, entity: DeepReadonly<Priest>): void {
  const { world, me, denied, say, actions } = sheet;
  say(
    `${PRIEST_STATES[entity.state]?.() ?? entity.state}${
      entity.carrying === null ? '' : `, ${m.with_crystal()}`
    }`,
  );

  if (entity.state === 'chained') {
    say(m.runes({ runes: entity.runes, total: RUNES }));
  }

  const spell = tellSpell(sheet, entity);
  const prayer = entity.prayer === null ? undefined : world.defs.get(entity.prayer);

  if (prayer) {
    const name = unitName(prayer.id, prayer.name);
    say(m.praying({ name, seconds: Math.ceil(entity.praying / TPS) }));
  }

  if (entity.owner === me && entity.state === 'normal') {
    say(m.priest_hint(), true);

    if (spell && entity.praying === 0) {
      actions.push(castAction(spell));
    }

    // "Right-click your Priest and choose 'Pray'": in the original, in multiplayer only; not
    // while he holds the Devastation prayed for.
    if (entity.praying === 0 && entity.casting === 0 && entity.spell !== DEVASTATION) {
      for (const id of prayable(world)) {
        const def = world.defs.get(id)!;
        actions.push({
          kind: 'pray',
          spell: id,
          label: m.action_pray({ name: unitName(id, def.name) }),
        });
      }
    }

    for (const def of priestBuilds(world, me, denied)) {
      actions.push({
        kind: 'build',
        type: def.id,
        label: m.action_build({ name: unitName(def.id, def.name) }),
        cost: def.cost,
      });
    }

    actions.push(...lockedWorkshop(world, me, denied));
  }
}

/** What belongs to nobody, and the flyers: nothing is ordered of them. */
function tellOther({ world, say }: Sheet, entity: DeepReadonly<Entity>): void {
  if (entity.kind === 'flyer') {
    say(
      entity.returning
        ? m.flyer_returning()
        : m.flyer_life({ seconds: Math.ceil(entity.life / TPS) }),
    );
  } else if (entity.kind === 'geyser') {
    say(entity.stock > 0 ? m.geyser_stock({ stock: entity.stock }) : m.geyser_depleted());
  } else if (entity.kind === 'obelisk') {
    const spell = world.defs.get(entity.spell);
    say(
      m.obelisk_fact({
        cls: className(spell?.cls ?? ''),
        range: spell?.range ?? 0,
        cost: spell?.cost ?? 0,
      }),
    );
    say(m.obelisk_hint(), true);
  }
}

/** The Spell a unit holds, and whether it is casting it. */
function tellSpell(
  { world, say }: Sheet,
  { spell: id, casting }: DeepReadonly<Transport | Priest>,
): Readonly<UnitDef> | undefined {
  const spell = id === null ? undefined : world.defs.get(id);

  if (spell) {
    const fact = m.spell_fact({ name: unitName(spell.id, spell.name), range: spell.range });
    const state = casting > 0 ? ` — ${m.casting({ seconds: Math.ceil(casting / TPS) })}` : '';
    say(`${fact}${state}`);
  }

  return spell;
}

function castAction(spell: Readonly<UnitDef>): SelectedAction {
  return {
    kind: 'cast',
    label: m.action_cast({ name: unitName(spell.id, spell.name) }),
    cost: spell.cost,
  };
}

/** What is offered with more than one kind of unit: to drop what it carries, to salvage it, to let it
 * melt down. */
function offerCommon({ world, me, actions }: Sheet, entity: DeepReadonly<Entity>): void {
  // "Right-click a cargo-carrying Transport, and choose 'Drop ...'."
  if (
    (entity.kind === 'transport' || entity.kind === 'priest')
    && entity.owner === me
    && entity.carrying !== null
  ) {
    actions.push({ kind: 'drop', label: m.action_drop() });

    if (entity.kind === 'transport' && entity.goal !== 'altar' && holdsCaptive(world, entity)) {
      actions.push({ kind: 'altar', label: m.action_to_altar() });
    }
  }

  if ((entity.kind === 'building' || entity.kind === 'transport') && entity.owner === me) {
    actions.push({ kind: 'salvage', label: m.hud_salvage(), key: 'Del' });
    // Offered as in the original: a Generator of a Fury, with more than half of its hit points.
    const def = entity.kind === 'building' ? world.defs.get(entity.type) : undefined;

    if (
      entity.kind === 'building'
      && def?.group === 'battery'
      && def.theme !== 'sun'
      && entity.rising === 0
      && entity.hp * 2 > entity.hpMax
    ) {
      actions.push({ kind: 'meltdown', label: m.action_meltdown() });
    }
  }
}

/** "When your ally is low on cash, you can right-click on a unit owned by them … and choose how
 * much you want to send" (tell, tip38). */
function sendable(world: WorldView, me: number, to: number | null): Selected['send'] {
  const storm = world.players.get(me)?.storm ?? 0;

  if (!world.sending || to === null || to === me || !world.players.has(to)) {
    return null;
  }

  return {
    to,
    amounts: SENT_AMOUNTS.map((amount) => ({ amount, short: amount > storm })),
    all: Math.floor(storm),
  };
}

/** "Request Alliance" or "Break Alliance" of the menu of another player's unit (0x503043). The
 * computer answers no request, so it is asked for none. */
function pactWith(world: WorldView, me: number, to: number | null): Selected['pact'] {
  const mine = world.players.get(me);
  const other = to === null ? undefined : world.players.get(to);

  if (!mine || !other || other === mine) {
    return null;
  }

  if (!world.hostile(me, other.id)) {
    return world.breakable ? { to: other.id, step: 'break' } : null;
  }

  if (!world.alliances || other.ai || other.absent) {
    return null;
  }

  if (other.asks.includes(me)) {
    return { to: other.id, step: 'agree' };
  }

  return { to: other.id, step: mine.asks.includes(other.id) ? 'asked' : 'ask' };
}

/** The colour of a health bar: green, then amber below a half, red below a quarter. */
function healthBand(share: number): 'high' | 'mid' | 'low' {
  if (share > HALF) {
    return 'high';
  }

  return share > QUARTER ? 'mid' : 'low';
}

/** How a building fights, in the numbers the simulation uses. */
function combat(
  def: Readonly<UnitDef> | undefined,
  hpMax: number,
  say: (text: string, muted?: boolean) => void,
): void {
  if (!def) {
    return;
  }

  if (def.dps && def.range) {
    say(m.weapon({ dps: def.dps, interval: shotInterval(def) / TPS, range: def.range }));
  }

  const blast = blastDamage(def, hpMax);

  if (blast) {
    say(m.blast({ blast }), true);
  }
}

export function entityName(world: WorldView, entity: DeepReadonly<Entity>): string {
  switch (entity.kind) {
    case 'building':
    case 'transport':
    case 'flyer':
      return unitName(entity.type, world.defs.get(entity.type)?.name ?? entity.type);
    case 'priest':
      return unitName('priest', 'High Priest');
    case 'geyser':
      return unitName('geyser', 'Storm Geyser');
    case 'crystal':
      return m.crystal_name({ value: entity.value });
    case 'obelisk':
      return m.obelisk_name({
        name: unitName(entity.spell, world.defs.get(entity.spell)?.name ?? entity.spell),
      });
  }
}
