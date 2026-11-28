// Shell view model (GDD 2 Modules, 3.3–3.5, 12.1): the plain figures the top
// bar, sidebar and clock strip show. Pure: reads State and balance only, and
// returns new objects, so the UI never holds the state the core mutates.
import { balance } from "../data/index.ts";
import { apprentices } from "./apprentices.ts";
import { type Phase, phaseAt } from "./clock.ts";
import {
	affordable,
	buildingCost,
	bulkCost,
	maxAffordable,
	nextCost,
} from "./cost.ts";
import { manaFlow } from "./mana.ts";
import { cap } from "./production.ts";
import { MAX_BUILDINGS, MAX_FLOORS, type State, TICK } from "./state.ts";
import { tick } from "./step.ts";
import { FLOOR_ROW, floorUse, isInert, spaceOf } from "./tower.ts";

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
		tower: towerView(state),
	};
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

// Units each resource gains from buildings in the next tick, from a real tick
// on a copy, so shortages, pauses and caps match what the tower will do.
const madeNextTick = (state: State) => {
	const copy = structuredClone(state);
	tick(copy, phaseAt(copy.time));
	const out: Record<string, number> = {};
	for (const [k, v] of Object.entries(copy.run.produced))
		out[k] = (v - (state.run.produced[k] ?? 0)) / (TICK / 1000);
	return out;
};

const floorRow = balance.buildings.find((b) => b.building === FLOOR_ROW);
if (!floorRow) throw new Error(`Buildings: no ${FLOOR_ROW}`);
const floorCost = buildingCost(floorRow);
const modules = new Map(balance.buildings.map((b) => [b.building, b.module]));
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
								space: spaceOf(b.type),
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

// Buildings screen view model (GDD 4.3): the floor stack and the Orbit.
export const towerView = (state: State) => {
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
	const made = madeNextTick(state);
	const stockOf = (r: string) => ({
		stock: run.stock[r] ?? 0,
		cap: cap(state, r),
	});
	return {
		...floorsView(state),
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
