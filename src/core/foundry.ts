// Foundry screen view model (GDD 5.1, 5.3): sections by building type, recipe
// rows with uptime, and net rates. Pure: rates come from one real tick on a
// copy (nextTick), so rows and Ratios always match what the tower will do.
import { balance } from "../data/index.ts";
import { apprentices, PER_QUARTERS } from "./apprentices.ts";
import { phaseAt } from "./clock.ts";
import {
	bulkCost,
	EPSILON,
	maxAffordable,
	nextCost,
	upgradeCost,
} from "./cost.ts";
import { manaFlow } from "./mana.ts";
import {
	effectiveOverchannel,
	overchannelOn,
	surgeRate,
} from "./overchannel.ts";
import {
	bonusesFor,
	cap,
	lineRates,
	MANA,
	multipliers,
	runs,
	targetOf,
} from "./production.ts";
import type { State } from "./state.ts";
import { type NextTick, nextTick } from "./step.ts";
import { newBuilding } from "./tower.ts";

// Sections in GDD 5.3 order, the Starlight Collector last (plan). Named in
// code; a test asserts these are the Foundry types with recipes.
export const FOUNDRY_TYPES = [
	"Star Drill",
	"Crucible",
	"Glassblower",
	"Loom",
	"Runewright's Bench",
	"Attuner",
	"Enchanting Circle",
	"Starlight Collector",
] as const;

const crews = new Map(
	balance.buildings.map((b) => [b.building, b.apprentices]),
);
const recipeOrder = new Map(balance.recipes.map((r, i) => [r.recipe, i]));
const order = (recipe: string) => recipeOrder.get(recipe) ?? 0;
const g = balance.globals;
const foundryResources = balance.resources
	.filter((r) => r.module === "Foundry")
	.map((r) => r.resource);

// Upgrades card (GDD 5.6, 12.2): upgrades on Foundry or Shared buildings, plus
// these targets that are no building. Named in code; the card test lists them.
const CARD_TARGETS = new Set(["All storage", "Overchannel"]);
const CARD_MODULES = new Set(["Foundry", "Shared"]);
const moduleOf = new Map(balance.buildings.map((b) => [b.building, b.module]));
const cardUpgrades = balance.upgrades.filter((u) => {
	const building = targetOf(u.target);
	return building
		? CARD_MODULES.has(moduleOf.get(building) ?? "")
		: CARD_TARGETS.has(u.target);
});
const BULK = [1, 10]; // GDD 3.2 ×1 and ×10; ×max follows (as view.ts)

// "Star Drills +10% speed": a count per level for apprentices, else a percent.
// Rounded to strip float noise (0.1 × 100), for display only.
const effectText = (u: (typeof cardUpgrades)[number]) => {
	const pct = u.effect !== PER_QUARTERS;
	const x = Math.round(u.perLevel * (pct ? 100 : 1) * 1e6) / 1e6;
	const sign = x < 0 ? "−" : "+";
	return `${u.target} ${sign}${Math.abs(x)}${pct ? "%" : ""} ${u.effect.toLowerCase()}`;
};

// ×1 / ×10 / ×max, all stopping at the max level; ok mirrors buyUpgrade.
const upgradesView = (state: State) =>
	cardUpgrades.map((u) => {
		const open = state.unlocked.includes(`upgrades/${u.upgrade}`);
		const level = state.run.upgrades[u.upgrade] ?? 0;
		const left = Math.max(0, u.maxLevel - level);
		const cost = upgradeCost(u);
		const afford = open ? maxAffordable(cost, level, state.run.stock, left) : 0;
		const buy = (n: number) => ({
			n,
			costs: bulkCost(cost, level, n),
			ok: n > 0 && n <= afford,
		});
		return {
			upgrade: u.upgrade,
			effect: effectText(u),
			level,
			max: u.maxLevel,
			next: nextCost(cost, level),
			buy: [...BULK.map((n) => buy(Math.min(n, left))), buy(afford)],
			locked: open ? null : u.unlock.text,
		};
	});

// `next` and `factor` (the grid's shortage factor) default to fresh ones;
// shellView passes those it already has, so a publish ticks one copy.
export const foundryView = (
	state: State,
	next: NextTick = nextTick(state),
	factor = manaFlow(state, phaseAt(state.time)).factor,
) => {
	const run = state.run;
	const done = new Set(state.unlocked);
	const phase = phaseAt(state.time);
	const crewFactor = apprentices(state).factor;
	const lines = new Map(next.lines.map((l) => [l.recipe, l]));
	const stockOf = (resource: string) => ({
		resource,
		net: next.net[resource] ?? 0,
		stock: run.stock[resource] ?? 0,
		cap: cap(state, resource),
	});
	const sections = FOUNDRY_TYPES.filter((t) => done.has(`buildings/${t}`)).map(
		(type) => {
			const owned = run.buildings.filter((b) => b.type === type);
			const crew = crews.get(type) ?? 0;
			const factors = {
				overchannel: effectiveOverchannel(state),
				mana: factor,
				apprentice: crew > 0 ? crewFactor : 1,
				apprenticeSpeed: 1, // Seam: hunger (M5).
				starlight: phase.starlightCollector,
			};
			const recipes = balance.recipes.filter((r) => r.building === type);
			const on = (recipe: string) => owned.filter((b) => b.recipe === recipe);
			// Open once unlocked, or when it comes with this type (as the build panel).
			const open = (r: (typeof recipes)[number]) =>
				done.has(`recipes/${r.recipe}`) ||
				(r.unlock.kind === "comesWith" && r.unlock.building === type) ||
				on(r.recipe).length > 0;
			const rows = recipes.filter(open).map((r) => {
				const list = on(r.recipe);
				const running = list.filter((b) =>
					runs(b, phase.starlightCollector),
				).length;
				const line = lines.get(r.recipe);
				const uptime = line?.uptime ?? 0;
				const rates = lineRates(
					r,
					multipliers(bonusesFor(state, newBuilding(type, r.recipe))),
					factors,
				);
				// Per building at full uptime; shortages slow draw with speed (3.6).
				const figures = (k: number) => ({
					makes: rates.cycles * rates.output * k,
					uses: r.inputs.map((i) => ({
						resource: i.resource,
						rate: i.qty * rates.cycles * k,
					})),
					mana: rates.mana * (r.mana > 0 ? factor : 1) * k,
				});
				return {
					recipe: r.recipe,
					count: list.length,
					running,
					uptime,
					limit: line?.limit ?? null,
					formula: {
						inputs: r.inputs,
						output: r.output,
						outQty: r.outQty,
						time: r.time,
						byproducts: r.byproducts,
					},
					per: { ...figures(1), apprentices: crew },
					// What the next tick does: running buildings at their uptime.
					total: {
						...figures(running * uptime),
						apprentices: crew * list.length,
					},
					// Mana feeds the grid, with no stock or cap (top bar figures).
					output: r.output === MANA ? null : stockOf(r.output),
					// Set below, once every row's demand is known.
					helper: null as { building: string; count: number } | null,
				};
			});
			return {
				type,
				count: owned.length,
				drawn: rows.reduce((n, r) => n + r.total.mana, 0),
				floors: [...new Set(owned.map((b) => b.floor))].sort((a, b) => a - b),
				rows,
				idle: owned.filter((b) => b.recipe === null).length,
				locked: recipes
					.filter((r) => !open(r))
					.map((r) => ({ recipe: r.recipe, text: r.unlock.text })),
			};
		},
	);
	// Bottleneck and ratio helper (5.3), over rows in Recipes-tab order.
	const all = sections
		.flatMap((s) => s.rows.map((row) => ({ row, type: s.type })))
		.sort((a, b) => order(a.row.recipe) - order(b.row.recipe));
	const producers = (resource: string) =>
		all.filter((x) => x.row.output?.resource === resource);
	const live = (x: (typeof all)[number]) => lines.has(x.row.recipe);
	const starved = all.flatMap(({ row }) =>
		row.limit !== null && row.limit !== "cap" && row.uptime < 1 - EPSILON
			? [{ row, input: row.limit }]
			: [],
	);
	for (const { row, input } of starved) {
		// ponytail: no running producer falls back to the first open one.
		const p = producers(input).find(live) ?? producers(input)[0];
		if (!p || !(p.row.per.makes > 0)) continue;
		const demand = all.reduce(
			(n, { row: r }) =>
				n +
				r.running *
					r.per.uses
						.filter((u) => u.resource === input)
						.reduce((m, u) => m + u.rate, 0),
			0,
		);
		const supply = next.made[input] ?? 0;
		const count = (demand - supply) / p.row.per.makes;
		// Never "+0 × …": nothing to add means no helper.
		if (count > EPSILON) row.helper = { building: p.type, count };
	}
	// Lowest uptime first; a stable sort keeps Recipes-tab order on ties.
	const worst = starved.sort((a, b) => a.row.uptime - b.row.uptime)[0];
	const bottleneck = worst
		? (producers(worst.input).find(live)?.row.recipe ?? worst.row.recipe)
		: null;
	const anyRuns = run.buildings.some((b) => runs(b, phase.starlightCollector));
	return {
		sections,
		bottleneck,
		// Overchannel (5.4): the slider, the Surge meter and sparked buildings.
		overchannel: {
			on: overchannelOn(state),
			value: effectiveOverchannel(state),
			max: g["Overchannel max"].value,
			surge: run.surge,
			meter: g["Surge meter size"].value,
			// What the next tick adds: nothing while no building runs.
			rate: anyRuns ? surgeRate(state) : 0,
			sparks: run.buildings.flatMap((b, index) =>
				b.spark > 0
					? [{ index, type: b.type, recipe: b.recipe, left: b.spark }]
					: [],
			),
		},
		// Every Foundry resource in stock, produced this run, or changing.
		ratios: foundryResources
			.filter(
				(r) =>
					(run.stock[r] ?? 0) > 0 ||
					(run.produced[r] ?? 0) > 0 ||
					Math.abs(next.net[r] ?? 0) > EPSILON,
			)
			.map(stockOf),
		upgrades: upgradesView(state),
	};
};

export type FoundryView = ReturnType<typeof foundryView>;
