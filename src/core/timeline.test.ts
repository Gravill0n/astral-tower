// Run 1 timeline (GDD 2): a scripted player plays a new game in one-second
// steps with only the actions the UI calls, and reaches every 0:00–2:00 unlock
// in order within 3 h. Logs actual vs target times: balance input for M12.
import { describe, expect, it } from "vitest";
import { balance } from "../data/index.ts";
import { phaseAt } from "./clock.ts";
import {
	affordable,
	atLeast,
	buildingCost,
	buyBuilding,
	nextCost,
} from "./cost.ts";
import { manaFlow } from "./mana.ts";
import { mineByHand } from "./production.ts";
import { newGame, type State, TICK } from "./state.ts";
import { step } from "./step.ts";
import {
	buyFloor,
	FLOOR_ROW,
	floorUse,
	isInert,
	setRecipe,
	spaceOf,
} from "./tower.ts";
import { shellView } from "./view.ts";

const H = 3_600_000;
const start = Date.UTC(2026, 10, 26, 12); // a whole hour: The Lantern

const DRILL = "Star Drill";
const BENCH = "Runewright's Bench";
const CIRCLE = "Enchanting Circle";
const QUARTERS = "Apprentice quarters";
const JAR = "Mana Jar";
const FRAME = "Floor frame";

// GDD 2 Run 1 unlock timeline, in order: [what, target minute, reached?].
type Check = (s: State) => boolean;
const key =
	(k: string): Check =>
	(s) =>
		s.unlocked.includes(k);
const TIMELINE: [string, number, Check][] = [
	["Star Drill", 5, key(`buildings/${DRILL}`)],
	["Crucible", 15, key("buildings/Crucible")],
	["Emberbrass", 15, key("recipes/Emberbrass")],
	["Runewright's Bench", 30, key(`buildings/${BENCH}`)],
	["Runeplates", 30, key("recipes/Runeplates")],
	["Attuner", 45, key("buildings/Attuner")],
	["Mine Mana crystals", 45, key("recipes/Mine Mana crystals")],
	["Attune crystals", 45, key("recipes/Attune crystals")],
	["Mine Frost ore", 60, key("recipes/Mine Frost ore")],
	["Glassblower", 60, key("buildings/Glassblower")],
	["Lenses", 60, key("recipes/Lenses")],
	["Mine Glimmer ore", 80, key("recipes/Mine Glimmer ore")],
	["Loom", 80, key("buildings/Loom")],
	["Charm coils", 80, key("recipes/Charm coils")],
	["Enchanting Circle", 100, key(`buildings/${CIRCLE}`)],
	["Floor frame", 100, key(`recipes/${FRAME}`)],
	["Tower floor", 100, key(`buildings/${FLOOR_ROW}`)],
	["Floor 2 built", 100, (s) => s.run.floors.length >= 2],
	["Apprentice quarters owned", 120, (s) => owned(s, QUARTERS) > 0],
	["Garden bed", 120, key("buildings/Garden bed")],
	["nav.gardens open", 120, (s) => shellView(s).nav.gardens.status === "open"],
];
// Not in the 0:00–2:00 order: the Overchannel pacing gap (GDD 2: 3:45).
const JAR_TARGET = 225;

const rowOf = (type: string) => {
	const row = balance.buildings.find((b) => b.building === type);
	if (!row) throw new Error(`Buildings: no ${type}`);
	return row;
};
const recipeOf = (name: string) => {
	const r = balance.recipes.find((x) => x.recipe === name);
	if (!r) throw new Error(`Recipes: no ${name}`);
	return r;
};
const owned = (s: State, type: string) =>
	s.run.buildings.filter((b) => b.type === type).length;
const next = (s: State, type: string) =>
	nextCost(buildingCost(rowOf(type)), owned(s, type));
const has = (s: State, k: string) => s.unlocked.includes(k);

// What the player builds, in priority order, up to a count each (GDD 2 order).
// Drills first, as many as the lines draw plus spare Ember ore for buying.
// Once the Enchanting Circle stands, Attuners fill floor 1, which unlocks the
// Tower floor.
const SPARE_DRILLS = 4; // a policy choice
const wants = (s: State): [string, number][] =>
	[
		[DRILL, drillsNeeded(s) + SPARE_DRILLS],
		["Attuner", 2],
		[QUARTERS, 1],
		[CIRCLE, 1],
		["Loom", 2],
		["Glassblower", 2],
		[BENCH, 4],
		["Crucible", 4],
		...(owned(s, CIRCLE) > 0 ? [["Attuner", Number.POSITIVE_INFINITY]] : []),
	] as [string, number][];

// Lowest built floor with room for `type` (Orbit for space 0), or undefined.
const floorFor = (s: State, type: string) => {
	const space = spaceOf(type);
	if (space === 0) return 0;
	const i = floorUse(s).findIndex((f) => f.total - f.used >= space);
	return i < 0 ? undefined : i + 1;
};
const freeSpace = (s: State) =>
	floorUse(s).reduce((n, f) => n + f.total - f.used, 0);

// Mana a new `type` building draws on its first unlocked recipe.
const drawOf = (s: State, type: string) =>
	balance.recipes.find(
		(r) => r.building === type && has(s, `recipes/${r.recipe}`),
	)?.mana ?? 0;
const spareMana = (s: State) => {
	const g = manaFlow(s, phaseAt(s.time));
	return g.made - g.demand;
};

type Pair = { resource: string; qty: number };

// Greedy buys in wants order, never inert buildings. An unaffordable want is
// saved for: nothing lower that spends one of its resources is bought
// meanwhile. A building whose draw the grid cannot cover is skipped. Space for
// the Enchanting Circle is kept free until it is built. Returns the cost of the
// first unaffordable want past the drills: the goal benches work towards.
const buy = (s: State): Pair[] | undefined => {
	if (atLeast(s.run.stock[FRAME] ?? 0, 1) && s.run.floors.length < 2)
		buyFloor(s);
	const saving = new Set<string>();
	let goal: Pair[] | undefined;
	for (const [type, max] of wants(s)) {
		if (isInert(type) || !has(s, `buildings/${type}`)) continue;
		while (owned(s, type) < max) {
			const costs = next(s, type);
			if (costs.some((c) => saving.has(c.resource))) break;
			const keep =
				type !== CIRCLE && owned(s, CIRCLE) === 0 ? spaceOf(CIRCLE) : 0;
			if (spaceOf(type) > 0 && freeSpace(s) - spaceOf(type) < keep) break;
			if (spareMana(s) < drawOf(s, type)) break;
			const floor = floorFor(s, type);
			if (floor === undefined) break;
			if (!buyBuilding(s, type, 1, { floor })) {
				if (!affordable(s.run.stock, costs)) {
					for (const c of costs) saving.add(c.resource);
					if (type !== DRILL) goal ??= costs;
				}
				break;
			}
		}
	}
	return goal;
};

// Output per second of one building on `recipe`.
const rate = (recipe: string) =>
	recipeOf(recipe).outQty / recipeOf(recipe).time;

// Demand per second of `resource` from running non-drill lines.
const demand = (s: State, resource: string) => {
	let n = 0;
	for (const b of s.run.buildings) {
		if (b.recipe === null || b.type === DRILL) continue;
		for (const i of recipeOf(b.recipe).inputs)
			if (i.resource === resource) n += i.qty / recipeOf(b.recipe).time;
	}
	return n;
};

// Short of what the goal calls for, or with no goal, the next wanted buys
// and unlocks. Floor frames are always wanted until floor 2 stands.
const deficit = (s: State, resource: string, goal?: Pair[]) => {
	let want = 0;
	if (goal) want = goal.find((c) => c.resource === resource)?.qty ?? 0;
	else {
		for (const [type, max] of wants(s))
			if (has(s, `buildings/${type}`) && owned(s, type) < max)
				for (const c of next(s, type))
					if (c.resource === resource) want = Math.max(want, c.qty);
	}
	if (owned(s, CIRCLE) > 0 && s.run.floors.length < 2)
		for (const i of recipeOf(FRAME).inputs)
			if (i.resource === resource) want += i.qty;
	let short = Math.max(0, want - (s.run.stock[resource] ?? 0));
	// "Produce N" unlocks count what is made, not what is kept.
	if (!goal)
		for (const r of balance.buildings)
			if (r.unlock.kind === "produce" && r.unlock.resource === resource)
				short = Math.max(
					short,
					r.unlock.count - (s.run.produced[resource] ?? 0),
				);
	return short;
};

// Puts `counts[recipe]` buildings of `type` on each recipe: surplus ones go
// Idle first, then Idle ones take the missing recipes.
const assign = (s: State, type: string, counts: Map<string, number>) => {
	const list = s.run.buildings
		.map((b, i) => ({ b, i }))
		.filter((x) => x.b.type === type);
	for (const [recipe, n] of counts) {
		const on = list.filter((x) => x.b.recipe === recipe);
		for (const x of on.slice(n)) setRecipe(s, x.i, null);
	}
	for (const [recipe, n] of counts) {
		let have = list.filter((x) => x.b.recipe === recipe).length;
		for (const x of list)
			if (have < n && x.b.recipe === null && setRecipe(s, x.i, recipe)) have++;
	}
};

// Drills each unlocked ore's lines draw.
const ORES = ["Ember ore", "Mana crystals", "Frost ore", "Glimmer ore"];
const drillsFor = (s: State, ore: string) =>
	has(s, `recipes/Mine ${ore}`)
		? Math.ceil(demand(s, ore) / rate(`Mine ${ore}`))
		: 0;
function drillsNeeded(s: State) {
	return ORES.reduce((n, ore) => n + drillsFor(s, ore), 0);
}

// Drills: Ember ore first (with the spares, for buying), then each ore what
// its lines draw, the rest on Ember ore.
const rebalanceDrills = (s: State) => {
	let left = owned(s, DRILL);
	const counts = new Map<string, number>();
	const ember = Math.min(left, drillsFor(s, "Ember ore") + SPARE_DRILLS);
	left -= ember;
	for (const ore of ORES.slice(1)) {
		const n = Math.min(left, drillsFor(s, ore));
		if (has(s, `recipes/Mine ${ore}`)) counts.set(`Mine ${ore}`, n);
		left -= n;
	}
	// Spare drills idle while Ember ore covers the next buys, to save mana.
	const plenty = deficit(s, "Ember ore") === 0;
	counts.set(
		"Mine Ember ore",
		plenty ? Math.min(ember, drillsFor(s, "Ember ore")) : ember + left,
	);
	assign(s, DRILL, counts);
};

// Benches: shared in proportion to each product's deficit over its rate.
// With no deficit they idle while the goal saves for one of their inputs,
// else make Runeplates, which everything uses.
const PRODUCTS = ["Runeplates", "Lenses", "Charm coils"];
const rebalanceBenches = (s: State, goal?: Pair[]) => {
	const n = owned(s, BENCH);
	const open = PRODUCTS.filter((p) => has(s, `recipes/${p}`));
	const weight = open.map((p) => deficit(s, p, goal) / rate(p));
	const total = weight.reduce((a, b) => a + b, 0);
	const counts = new Map<string, number>();
	let left = n;
	open.forEach((p, i) => {
		const k = total > 0 ? Math.floor((n * weight[i]) / total) : 0;
		counts.set(p, k);
		left -= k;
	});
	// Leftovers to the largest weights, then Runeplates.
	const order = open
		.map((p, i) => ({ p, w: weight[i] }))
		.sort((a, b) => b.w - a.w);
	for (const { p, w } of order)
		if (left > 0 && w > 0) {
			counts.set(p, (counts.get(p) ?? 0) + 1);
			left--;
		}
	const inputs = new Set(
		open.flatMap((p) => recipeOf(p).inputs.map((i) => i.resource)),
	);
	const save = total === 0 && goal?.some((c) => inputs.has(c.resource));
	counts.set("Runeplates", (counts.get("Runeplates") ?? 0) + (save ? 0 : left));
	assign(s, BENCH, counts);
};

const REBALANCE_S = 60; // how often the player retunes, a policy choice

type Log = { reached: Map<string, number>; jar?: number; state: State };

const playRun1 = (): Log => {
	const s = newGame(start);
	const reached = new Map<string, number>();
	let jar: number | undefined;
	const end = s.time + 3 * H;
	const record = () => {
		for (const [name, , met] of TIMELINE)
			if (!reached.has(name) && met(s)) reached.set(name, s.run.elapsed);
		if (
			jar === undefined &&
			has(s, `buildings/${JAR}`) &&
			affordable(s.run.stock, next(s, JAR))
		)
			jar = s.run.elapsed;
	};
	while (reached.size < TIMELINE.length && s.time < end) {
		if (owned(s, DRILL) < 2) mineByHand(s); // one click a second
		const goal = buy(s);
		if (s.run.elapsed % REBALANCE_S === 0) {
			rebalanceDrills(s);
			rebalanceBenches(s, goal);
		}
		record();
		step(s, s.time + TICK);
		record();
		for (const v of Object.values(s.run.stock))
			if (!(v >= 0)) throw new Error(`negative stock at ${s.run.elapsed}`);
		for (const f of floorUse(s))
			if (f.used > f.total)
				throw new Error(`floor overfilled at ${s.run.elapsed}`);
	}
	return { reached, jar, state: s };
};

const pad = (n: number) => String(Math.floor(n)).padStart(2, "0");
const hms = (sec: number | undefined) =>
	sec === undefined
		? "—"
		: `${Math.floor(sec / 3600)}:${pad((sec % 3600) / 60)}:${pad(sec % 60)}`;

describe("run 1 timeline, 0:00–2:00 (GDD 2)", () => {
	const before = performance.now();
	const { reached, jar, state } = playRun1();
	const ms = performance.now() - before;
	// stdout, not console.log: Vitest hides the console of passing tests.
	process.stdout.write(
		`${[
			"unlock                       actual    target",
			...TIMELINE.map(
				([name, min]) =>
					`${name.padEnd(26)} ${hms(reached.get(name)).padStart(8)}  ${hms(min * 60).padStart(8)}`,
			),
			`${"Mana Jar buildable".padEnd(26)} ${hms(jar).padStart(8)}  ${hms(JAR_TARGET * 60).padStart(8)}`,
			`(${Math.round(ms)} ms)`,
		].join("\n")}\n`,
	);

	it("reaches every unlock within 3 h of simulated play", () => {
		expect(TIMELINE.filter(([n]) => !reached.has(n)).map(([n]) => n)).toEqual(
			[],
		);
	});

	it("reaches them in timeline order", () => {
		const times = TIMELINE.map(([n]) => reached.get(n) ?? Infinity);
		expect(times).toEqual([...times].sort((a, b) => a - b));
	});

	it("opens the Gardens through the first Apprentice quarters", () => {
		expect(owned(state, QUARTERS)).toBeGreaterThan(0);
		expect(shellView(state).nav.gardens.status).toBe("open");
	});

	it("runs in under 10 s", () => {
		expect(ms).toBeLessThan(10_000);
	});
});
