// Shell view model (GDD 2 Modules, 3.3–3.5, 12.1): the plain figures the top
// bar, sidebar and clock strip show. Pure: reads State and balance only, and
// returns new objects, so the UI never holds the state the core mutates.
import { balance } from "../data/index.ts";
import {
	APPRENTICE_QUARTERS,
	apprentices,
	PER_QUARTERS,
	recruitTime,
} from "./apprentices.ts";
import { type Phase, phaseAt } from "./clock.ts";
import {
	affordable,
	atLeast,
	buildingCost,
	buildRoom,
	bulkCost,
	maxAffordable,
	nextCost,
	recruitCost,
} from "./cost.ts";
import { foundryView } from "./foundry.ts";
import { JAR_CAPACITY, MANA_JAR, manaFlow } from "./mana.ts";
import { effectiveOverchannel } from "./overchannel.ts";
import {
	bonusesFor,
	cap,
	lineRates,
	multipliers,
	upgradeBonus,
} from "./production.ts";
import { MAX_BUILDINGS, MAX_FLOORS, type State } from "./state.ts";
import { type NextTick, nextTick } from "./step.ts";
import { FLOOR_ROW, floorUse, isInert, newBuilding, spaceOf } from "./tower.ts";

export type Screen =
	| "overview"
	| "buildings"
	| "foundry"
	| "gardens"
	| "guild"
	| "library"
	| "bestiary"
	| "supernova"
	| "stats"
	| "settings";

export type Nav =
	| { status: "open" }
	| { status: "locked"; condition: string }
	| { status: "hidden" };

// Modules in unlock order, each opened by its building's unlock (GDD 2). Named
// in code; a test asserts each exists in the Buildings tab.
export const GATES = {
	gardens: "Garden bed",
	guild: "Dock",
	library: "Library shelf",
	bestiary: "Hollow chamber",
} as const;

const gates = Object.entries(GATES).map(([module, building]) => {
	const row = balance.buildings.find((b) => b.building === building);
	if (!row) throw new Error(`Buildings: no ${building}`);
	return {
		module: module as keyof typeof GATES,
		key: `buildings/${building}`,
		text: row.unlock.text,
	};
});
const cycleMs = balance.globals["Clock cycle"].value * 60_000;
const COMING_UP = 3; // phase changes listed on the Overview, a layout choice

// Unlocked modules are open, the first locked one shows its condition, later
// ones stay hidden. Supernova opens with the Library (GDD 2).
const nav = (state: State): Record<Screen, Nav> => {
	const done = new Set(state.unlocked);
	const open: Nav = { status: "open" };
	const out: Record<Screen, Nav> = {
		overview: open,
		buildings: open,
		foundry: open,
		gardens: open,
		guild: open,
		library: open,
		bestiary: open,
		supernova: open,
		stats: open,
		settings: open,
	};
	let next = true;
	for (const g of gates) {
		if (done.has(g.key)) continue;
		out[g.module] = next
			? { status: "locked", condition: g.text }
			: { status: "hidden" };
		next = false;
	}
	if (out.library.status !== "open") out.supernova = { status: "hidden" };
	return out;
};

// Seconds from `time` to the end of its phase.
const leftS = (time: number, phase: Phase) => {
	const pos = ((time % cycleMs) + cycleMs) % cycleMs;
	return (phase.ends * 60_000 - pos) / 1000;
};

export const shellView = (state: State) => {
	const phase = phaseAt(state.time);
	const grid = manaFlow(state, phase);
	const crew = apprentices(state);
	const left = leftS(state.time, phase);
	const floors = floorUse(state);
	const next = nextTick(state); // one copy ticked per publish, shared
	return {
		mana: {
			made: grid.made,
			drawn: grid.drawn,
			net: grid.made - grid.drawn,
			short: grid.factor < 1,
		},
		apprentices: { free: crew.free, needed: crew.needed },
		space: {
			used: floors.reduce((n, f) => n + f.used, 0),
			total: floors.reduce((n, f) => n + f.total, 0),
			floors: floors.length,
		},
		clock: { phase, leftS: left, next: phaseAt(state.time + left * 1000) },
		// Overview Coming up (GDD 12.3): phase changes only until later events exist.
		comingUp: upcoming(state, COMING_UP).map((u) => ({
			phase: u.phase,
			inS: (u.at - state.time) / 1000,
		})),
		nav: nav(state),
		tower: towerView(state, next),
		foundry: foundryView(state, next, grid.factor),
		needs: needs(state, grid),
		goal: goal(state),
	};
};

// Needs you (GDD 12.3): only the item types live modules produce, each with
// the screen its one button opens.
type Need =
	| { kind: "apprentices"; short: number; to: Screen }
	| { kind: "mana"; short: number; to: Screen }
	| { kind: "cap"; resource: string; cap: number; to: Screen };

const needs = (state: State, grid: ReturnType<typeof manaFlow>): Need[] => {
	const out: Need[] = [];
	const crew = apprentices(state);
	if (crew.factor < 1)
		out.push({
			kind: "apprentices",
			short: crew.needed - crew.free,
			to: "buildings",
		});
	// Demand beyond what is made and the jars give (GDD 3.6).
	if (grid.factor < 1)
		out.push({
			kind: "mana",
			short: grid.demand - grid.made - grid.discharge,
			to: "foundry",
		});
	for (const { resource } of balance.resources) {
		const c = cap(state, resource);
		if (Number.isFinite(c) && atLeast(state.run.stock[resource] ?? 0, c))
			out.push({ kind: "cap", resource, cap: c, to: "foundry" });
	}
	return out;
};

// First-run goal card (GDD 12.3): until the Library opens, the first live
// Buildings row not yet done, in sheet order. The floor row is done with floor 2.
const goalRows = balance.buildings.filter((b) => !isInert(b.building));
const goal = (state: State): string | null => {
	const done = new Set(state.unlocked);
	if (done.has(`buildings/${GATES.library}`)) return null;
	const floors = state.run.floors.length;
	for (const row of goalRows) {
		const type = row.building;
		const isFloor = type === FLOOR_ROW;
		if (isFloor ? floors > 1 : state.run.buildings.some((b) => b.type === type))
			continue;
		if (!done.has(`buildings/${type}`)) return `Next goal: ${row.unlock.text}`;
		return isFloor ? `Build floor ${floors + 1}` : `Build your first ${type}`;
	}
	return null;
};

export type ShellView = ReturnType<typeof shellView>;

// The next n phase changes after state.time, with their wall-clock start (ms).
export const upcoming = (
	state: State,
	n: number,
): { phase: Phase; at: number }[] => {
	const out: { phase: Phase; at: number }[] = [];
	let at = state.time + leftS(state.time, phaseAt(state.time)) * 1000;
	for (let i = 0; i < n; i++) {
		const phase = phaseAt(at);
		out.push({ phase, at });
		at += (phase.ends - phase.starts) * 60_000;
	}
	return out;
};

// Floor 0 · Orbit's building (GDD 4.1). Named in code; a test asserts it exists.
export const STAR_DRILL = "Star Drill";
const drillRow = balance.buildings.find((b) => b.building === STAR_DRILL);
if (!drillRow) throw new Error(`Buildings: no ${STAR_DRILL}`);
const drillCost = buildingCost(drillRow);
const drillRecipes = balance.recipes.filter((r) => r.building === STAR_DRILL);
const BULK = [1, 10]; // GDD 3.2 ×1 and ×10; ×max follows
const hand = balance.globals["Hand mining"];
const handUnit = hand.unit ?? "";

const floorRow = balance.buildings.find((b) => b.building === FLOOR_ROW);
if (!floorRow) throw new Error(`Buildings: no ${FLOOR_ROW}`);
const floorCost = buildingCost(floorRow);
const modules = new Map(balance.buildings.map((b) => [b.building, b.module]));
const crews = new Map(
	balance.buildings.map((b) => [b.building, b.apprentices]),
);
const costs = new Map(
	balance.buildings.map((b) => [b.building, buildingCost(b)]),
);
const downtime = balance.globals["Switch or move downtime"].value;
const withRecipes = new Set(balance.recipes.map((r) => r.building));

// The stack above Orbit (GDD 4.1, 4.3): the next floor to buy, then the built
// floors top to bottom, each with its chips and grid cells in save order.
const floorsView = (state: State) => {
	const run = state.run;
	const count = run.floors.length;
	const use = floorUse(state);
	const floors = run.floors
		.map((name, i) => {
			const floor = i + 1;
			const cells = run.buildings.flatMap((b, index) =>
				b.floor === floor
					? [
							{
								index,
								type: b.type,
								recipe: b.recipe,
								space: spaceOf(b.type),
								pause: b.pause,
								// Only buildings on a recipe need apprentices (GDD 3.4).
								apprentices: b.recipe === null ? 0 : (crews.get(b.type) ?? 0),
								// Recipe, "Idle", or null for buildings with no recipe.
								role:
									b.recipe ??
									(withRecipes.has(b.type) && !isInert(b.type) ? "Idle" : null),
								opensWith: isInert(b.type)
									? (modules.get(b.type) ?? null)
									: null,
							},
						]
					: [],
			);
			const chips: { type: string; count: number }[] = [];
			for (const c of cells) {
				const chip = chips.find((x) => x.type === c.type);
				if (chip) chip.count++;
				else chips.push({ type: c.type, count: 1 });
			}
			const { used, total } = use[i];
			return {
				floor,
				name,
				label: name ? `Floor ${floor} · ${name}` : `Floor ${floor}`,
				used,
				total,
				free: total - used,
				chips,
				cells,
			};
		})
		.reverse();
	const open = state.unlocked.includes(`buildings/${FLOOR_ROW}`);
	const costs = nextCost(floorCost, count - 1);
	return {
		next:
			count < MAX_FLOORS
				? {
						floor: count + 1,
						costs,
						locked: open ? null : floorRow.unlock.text,
						ok: open && affordable(run.stock, costs),
					}
				: null,
		floors,
		// The floor expanded by default: the lowest with free space.
		open: floors.findLast((f) => f.free > 0)?.floor ?? null,
	};
};

// Build panel rows (GDD 4.3): every Buildings row but Tower floor and the
// Orbit's drill, in sheet order.
const catalog = balance.buildings
	.filter((b) => b.building !== FLOOR_ROW && b.building !== STAR_DRILL)
	.map((row) => ({
		row,
		cost: buildingCost(row),
		recipes: isInert(row.building)
			? []
			: balance.recipes.filter((r) => r.building === row.building),
	}));

// Types the build panel offers, for validating `?build=` (GDD 5.3 Build more).
export const BUILD_TYPES: ReadonlySet<string> = new Set(
	catalog.map((c) => c.row.building),
);

type Purpose =
	| { kind: "makes"; outputs: string[] }
	| { kind: "room"; n: number } // more apprentices
	| { kind: "stores"; n: number } // mana
	| { kind: "opens"; module: string }
	| null;

// The floor-independent part of each option: lock, purpose, recipes with a
// full-speed per-building preview (the rates lineRates gives a running one),
// and how many stock and the building limits allow, up to what fits on the
// floor with the most room (so the ×max count never loops to MAX_BUILDINGS).
const buildCatalog = (state: State, maxFree: number) => {
	const done = new Set(state.unlocked);
	const run = state.run;
	const factors = {
		overchannel: effectiveOverchannel(state),
		mana: 1,
		apprentice: 1,
		apprenticeSpeed: 1,
		starlight: true,
	};
	return catalog.map(({ row, cost, recipes }) => {
		const type = row.building;
		const owned = run.buildings.filter((b) => b.type === type).length;
		const open = done.has(`buildings/${type}`);
		const options = recipes.map((r) => {
			const m = multipliers(bonusesFor(state, newBuilding(type, r.recipe)));
			const rates = lineRates(r, m, factors);
			const per = (p: { resource: string; qty: number }) => ({
				resource: p.resource,
				rate: p.qty * rates.cycles,
			});
			return {
				recipe: r.recipe,
				output: r.output,
				// Open once unlocked, or when it comes with this type: building
				// one unlocks it (buyBuilding picks recipes after owning).
				locked:
					done.has(`recipes/${r.recipe}`) ||
					(r.unlock.kind === "comesWith" && r.unlock.building === type)
						? null
						: r.unlock.text,
				makes: rates.cycles * rates.output,
				draws: rates.mana,
				uses: r.inputs.map(per),
				by: r.byproducts.map(per),
				needs: row.apprentices,
			};
		});
		const purpose: Purpose = isInert(type)
			? { kind: "opens", module: row.module }
			: recipes.length > 0
				? {
						kind: "makes",
						outputs: [
							...new Set(options.filter((o) => !o.locked).map((o) => o.output)),
						],
					}
				: type === APPRENTICE_QUARTERS
					? {
							kind: "room",
							n:
								(row.provides ?? 0) +
								upgradeBonus(state, PER_QUARTERS, APPRENTICE_QUARTERS),
						}
					: type === MANA_JAR
						? {
								kind: "stores",
								n:
									(row.provides ?? 0) *
									(1 + upgradeBonus(state, JAR_CAPACITY, MANA_JAR)),
							}
						: null;
		return {
			type,
			space: row.space,
			locked: open ? null : row.unlock.text,
			purpose,
			next: nextCost(cost, owned),
			recipes: options,
			cost,
			owned,
			afford: open
				? maxAffordable(
						cost,
						owned,
						run.stock,
						Math.min(
							buildRoom(state, type),
							row.space === 0
								? Number.POSITIVE_INFINITY
								: Math.floor(maxFree / row.space),
						),
					)
				: 0,
		};
	});
};

// One floor's options: fits, and ×1 / ×10 / ×max where ×max is the smaller of
// what is affordable and what fits (GDD 3.2). ok mirrors buyBuilding.
const buildOn = (options: ReturnType<typeof buildCatalog>, free: number) =>
	options.map(({ cost, owned, afford, ...o }) => {
		const fitN =
			o.space === 0 ? Number.POSITIVE_INFINITY : Math.floor(free / o.space);
		const buy = (n: number) => ({
			n,
			costs: bulkCost(cost, owned, n),
			ok: n > 0 && n <= afford && n <= fitN,
		});
		return {
			...o,
			fits: fitN > 0,
			buy: [...BULK.map(buy), buy(Math.min(afford, fitN))],
		};
	});

// Recruiting (GDD 3.4, 12.2): ×1 / ×10 / ×max, where ×max is the smaller of
// the room left and what stock allows. ok mirrors recruit; reason explains ×1.
const recruitView = (state: State) => {
	const run = state.run;
	const { count, room } = apprentices(state);
	const owned = run.recruited + run.recruitQueue;
	const left = Math.max(0, room - count - run.recruitQueue);
	const afford = maxAffordable(recruitCost, owned, run.stock, left);
	const buy = (n: number) => ({
		n,
		costs: bulkCost(recruitCost, owned, n),
		ok: n > 0 && n <= afford,
	});
	return {
		count,
		room,
		queued: run.recruitQueue,
		// Seconds until the next recruit arrives, 0 with an empty queue.
		leftS: run.recruitQueue > 0 ? recruitTime - run.recruitProgress : 0,
		next: nextCost(recruitCost, owned),
		buy: [...BULK.map(buy), buy(afford)],
		reason:
			left < 1 ? ("room" as const) : afford < 1 ? ("stock" as const) : null,
	};
};

// Buildings screen view model (GDD 4.3): the floor stack and the Orbit.
// Drill rates are units gained from buildings in `next`.
export const towerView = (state: State, next: NextTick = nextTick(state)) => {
	const run = state.run;
	const done = new Set(state.unlocked);
	const drills = run.buildings.filter((b) => b.type === STAR_DRILL);
	const owned = drills.length;
	const room = MAX_BUILDINGS - run.buildings.length;
	const open = done.has(`buildings/${STAR_DRILL}`);
	const buy = (n: number) => {
		const costs = bulkCost(drillCost, owned, n);
		return {
			n,
			costs,
			ok: open && n > 0 && n <= room && affordable(run.stock, costs),
		};
	};
	const made = next.made;
	const stockOf = (r: string) => ({
		stock: run.stock[r] ?? 0,
		cap: cap(state, r),
	});
	const stack = floorsView(state);
	const options = buildCatalog(
		state,
		Math.max(0, ...stack.floors.map((f) => f.free)),
	);
	return {
		...stack,
		downtime,
		recruit: recruitView(state),
		floors: stack.floors.map((f) => {
			const build = buildOn(options, f.free);
			return {
				...f,
				build,
				// Edit panel (GDD 4.3): Move to any other floor with room,
				// Duplicate as Build ×1 on this floor, Remove's refund.
				cells: f.cells.map((c) => {
					const o = build.find((x) => x.type === c.type);
					const one = o?.buy[0];
					const owned = run.buildings.filter((b) => b.type === c.type).length;
					const cost = costs.get(c.type);
					return {
						...c,
						move: stack.floors
							.filter((x) => x.floor !== f.floor)
							.map((x) => ({
								floor: x.floor,
								label: x.label,
								ok: x.free >= c.space,
							}))
							.reverse(),
						duplicate: {
							costs: one?.costs ?? [],
							reason: one?.ok
								? null
								: !o?.fits
									? ("space" as const)
									: buildRoom(state, c.type) < 1 || o.locked
										? ("limit" as const)
										: ("stock" as const),
						},
						refund: cost ? nextCost(cost, owned - 1) : [],
					};
				}),
			};
		}),
		orbit: {
			count: owned,
			locked: open ? null : drillRow.unlock.text,
			next: nextCost(drillCost, owned),
			// The last entry is ×max: as many as stock allows (GDD 3.2).
			buy: [
				...BULK.map(buy),
				buy(open ? maxAffordable(drillCost, owned, run.stock, room) : 0),
			],
			hand: { qty: hand.value, unit: handUnit, ...stockOf(handUnit) },
			rows: drillRecipes
				.filter((r) => done.has(`recipes/${r.recipe}`))
				.map((r) => {
					const on = drills.filter((b) => b.recipe === r.recipe);
					const paused = on.filter((b) => b.pause > 0);
					return {
						recipe: r.recipe,
						ore: r.output,
						drills: on.length,
						paused: paused.length,
						pauseS: Math.max(0, ...paused.map((b) => b.pause)),
						rate: made[r.output] ?? 0,
						...stockOf(r.output),
					};
				}),
			idle: drills.filter((b) => b.recipe === null).length,
		},
	};
};

export type TowerView = ReturnType<typeof towerView>;
