import { describe, expect, it } from "vitest";
import { balance } from "../data/index.ts";
import { phaseAt } from "./clock.ts";
import { buyUpgrade } from "./cost.ts";
import { FOUNDRY_TYPES, type FoundryView, foundryView } from "./foundry.ts";
import { MANA_JAR } from "./mana.ts";
import { setOverchannel } from "./overchannel.ts";
import { cap } from "./production.ts";
import { newGame, type State, TICK } from "./state.ts";
import { nextTick, tick } from "./step.ts";
import { isInert, newBuilding } from "./tower.ts";
import { shellView } from "./view.ts";

const DRILL = "Star Drill";
const CRUCIBLE = "Crucible";
const GLASS = "Glassblower";
const recipe = (name: string) => {
	const row = balance.recipes.find((r) => r.recipe === name);
	if (!row) throw new Error(`Recipes: no ${name}`);
	return row;
};
const mine = recipe("Mine Ember ore");
const brass = recipe("Emberbrass");
const alternate = recipe("Frostglass (alternate)");

// 4 drills on Ember ore and 3 Crucibles, with the given ore in stock.
const chain = (ore = 0): State => {
	const s = newGame(0);
	s.unlocked.push(
		`buildings/${DRILL}`,
		`buildings/${CRUCIBLE}`,
		`recipes/${mine.recipe}`,
		`recipes/${brass.recipe}`,
	);
	for (let i = 0; i < 4; i++)
		s.run.buildings.push(newBuilding(DRILL, mine.recipe));
	for (let i = 0; i < 3; i++)
		s.run.buildings.push(newBuilding(CRUCIBLE, brass.recipe));
	s.run.stock[mine.output] = ore;
	return s;
};
const section = (v: FoundryView, type: string) => {
	const x = v.sections.find((s) => s.type === type);
	if (!x) throw new Error(`no ${type} section`);
	return x;
};
const row = (v: FoundryView, name: string) => {
	const r = v.sections.flatMap((s) => s.rows).find((x) => x.recipe === name);
	if (!r) throw new Error(`no ${name} row`);
	return r;
};
// Stock and produced change of one real tick, per second.
const realTick = (state: State) => {
	const s = structuredClone(state);
	tick(s, phaseAt(s.time));
	const per = (
		a: Record<string, number>,
		b: Record<string, number>,
		k: string,
	) => ((a[k] ?? 0) - (b[k] ?? 0)) / (TICK / 1000);
	return {
		net: (k: string) => per(s.run.stock, state.run.stock, k),
		made: (k: string) => per(s.run.produced, state.run.produced, k),
	};
};

describe("FOUNDRY_TYPES (gdd 5.3)", () => {
	it("lists every live Foundry type with recipes", () => {
		const types = balance.buildings
			.filter(
				(b) =>
					b.module === "Foundry" &&
					balance.recipes.some((r) => r.building === b.building),
			)
			.map((b) => b.building);
		expect([...FOUNDRY_TYPES].sort()).toEqual([...types].sort());
		for (const t of FOUNDRY_TYPES) expect(isInert(t)).toBe(false);
	});
});

describe("foundryView (gdd 5.1, 5.3)", () => {
	it("nets equal one real tick's stock change, and rows match its output", () => {
		const s = chain(100);
		const v = foundryView(s);
		const real = realTick(s);
		const net = (r: string) => v.ratios.find((x) => x.resource === r)?.net;
		expect(net(mine.output)).toBeCloseTo(real.net(mine.output));
		expect(net(brass.output)).toBeCloseTo(real.net(brass.output));
		expect(row(v, brass.recipe).total.makes).toBeCloseTo(
			real.made(brass.output),
		);
		expect(row(v, mine.recipe).total.makes).toBeCloseTo(real.made(mine.output));
		const [input] = brass.inputs;
		expect(row(v, brass.recipe).total.uses).toEqual([
			{
				resource: input.resource,
				rate: expect.closeTo(
					-real.net(input.resource) + real.made(input.resource),
				),
			},
		]);
		expect(row(v, brass.recipe).output).toEqual({
			resource: brass.output,
			net: expect.closeTo(real.net(brass.output)),
			stock: 0,
			cap: cap(s, brass.output),
		});
	});

	it("runs Crucibles below uptime 1 when ore runs short", () => {
		const s = chain(0);
		s.run.buildings[0].pause = 5; // one drill in downtime
		const v = foundryView(s);
		const r = row(v, brass.recipe);
		expect(r.uptime).toBeLessThan(1);
		expect(r.limit).toBe(mine.output);
		expect(r.total.makes).toBeCloseTo(realTick(s).made(brass.output));
		expect(r.total.makes).toBeCloseTo(r.per.makes * 3 * r.uptime);
		expect(row(v, mine.recipe).uptime).toBe(1);
	});

	it("orders sections as in gdd 5.3, one per unlocked type", () => {
		const s = chain();
		s.unlocked.push(`buildings/${GLASS}`);
		const v = foundryView(s);
		expect(v.sections.map((x) => x.type)).toEqual([DRILL, CRUCIBLE, GLASS]);
	});

	it("counts rows plus Idle as the buildings owned, with header figures", () => {
		const s = chain(100);
		s.run.buildings.push(newBuilding(CRUCIBLE));
		s.run.floors.push("");
		s.run.buildings[4].floor = 2;
		const v = foundryView(s);
		const x = section(v, CRUCIBLE);
		expect(x.count).toBe(4);
		expect(x.idle).toBe(1);
		expect(x.rows.reduce((n, r) => n + r.count, 0) + x.idle).toBe(x.count);
		expect(x.floors).toEqual([1, 2]);
		expect(x.drawn).toBeCloseTo(row(v, brass.recipe).total.mana);
		expect(row(v, brass.recipe).total.apprentices).toBe(3);
		expect(section(v, DRILL).floors).toEqual([0]);
	});

	it("lists a locked recipe with its sheet unlock text", () => {
		const s = chain();
		s.unlocked.push(`buildings/${GLASS}`);
		const x = section(foundryView(s), GLASS);
		expect(x.locked).toContainEqual({
			recipe: alternate.recipe,
			text: alternate.unlock.text,
		});
		expect(x.rows.map((r) => r.recipe)).not.toContain(alternate.recipe);
	});

	it("gives the formula parts from the sheet", () => {
		const r = row(foundryView(chain()), brass.recipe);
		expect(r.formula).toEqual({
			inputs: brass.inputs,
			output: brass.output,
			outQty: brass.outQty,
			time: brass.time,
			byproducts: brass.byproducts,
		});
	});

	it("leaves out resources with no stock, production or change", () => {
		const v = foundryView(newGame(0));
		expect(v.sections).toEqual([]);
		expect(v.ratios).toEqual([]);
	});

	it("leaves state deeply equal", () => {
		const s = chain(100);
		const before = structuredClone(s);
		foundryView(s);
		expect(s).toEqual(before);
	});

	it("rides in shellView as foundry", () => {
		const s = chain(100);
		expect(shellView(s).foundry).toEqual(foundryView(s));
	});
});

describe("bottleneck and ratio helper (gdd 5.3)", () => {
	const bench = recipe("Runeplates");
	const frame = recipe("Floor frame");
	const attune = recipe("Attune crystals");
	// `drills` on Ember ore, 3 Crucibles, no ore in stock.
	const starved = (drills: number): State => {
		const s = chain(0);
		s.run.buildings = s.run.buildings.slice(4 - drills);
		return s;
	};

	it("is null when every row runs at full uptime", () => {
		const v = foundryView(chain(100));
		expect(v.bottleneck).toBeNull();
		for (const r of v.sections.flatMap((x) => x.rows))
			expect(r.helper).toBeNull();
	});

	it("never picks a row stopped by its output cap", () => {
		const s = chain(100);
		s.run.stock[brass.output] = cap(s, brass.output);
		const v = foundryView(s);
		expect(row(v, brass.recipe).limit).toBe("cap");
		expect(v.bottleneck).toBeNull();
		expect(row(v, brass.recipe).helper).toBeNull();
	});

	it("glows the drills feeding starved Crucibles, with the drills to add", () => {
		const v = foundryView(starved(1));
		expect(v.bottleneck).toBe(mine.recipe);
		// Hand calculation from the sheet: 3 Crucibles' ore demand less 1
		// drill's supply, over 1 drill's rate (every factor is 1 here).
		const [ore] = brass.inputs;
		const drill = mine.outQty / mine.time;
		const demand = (3 * ore.qty) / brass.time;
		expect(row(v, brass.recipe).helper).toEqual({
			building: DRILL,
			count: expect.closeTo((demand - drill) / drill),
		});
	});

	it("gives a drill count that brings the Crucibles to full uptime", () => {
		const n = foundryView(starved(1))
			.sections.flatMap((x) => x.rows)
			.find((r) => r.recipe === brass.recipe)?.helper?.count;
		if (n === undefined) throw new Error("no helper");
		const up = (drills: number) =>
			row(foundryView(starved(drills)), brass.recipe).uptime;
		expect(up(1 + Math.ceil(n))).toBeCloseTo(1);
		expect(up(Math.ceil(n))).toBeLessThan(1);
	});

	it("gives no helper when supply already meets demand", () => {
		const s = starved(1);
		const next = nextTick(s);
		next.made[mine.output] = 100; // supply far above the Crucibles' demand
		const r = row(foundryView(s, next), brass.recipe);
		expect(r.uptime).toBeLessThan(1);
		expect(r.helper).toBeNull();
	});

	it("glows the Crucibles feeding a starved Bench", () => {
		const s = chain(100);
		s.unlocked.push(`buildings/${bench.building}`);
		for (let i = 0; i < 4; i++)
			s.run.buildings.push(newBuilding(bench.building, bench.recipe));
		const v = foundryView(s);
		expect(row(v, bench.recipe).limit).toBe(brass.output);
		expect(v.bottleneck).toBe(brass.recipe);
		expect(row(v, bench.recipe).helper?.building).toBe(CRUCIBLE);
	});

	it("glows the starved row itself when its input has no running producer", () => {
		const s = chain(100);
		s.unlocked.push(`buildings/${GLASS}`);
		s.run.buildings.push(newBuilding(GLASS, "Frostglass"));
		const v = foundryView(s);
		expect(v.bottleneck).toBe("Frostglass");
	});

	it("breaks ties by Recipes-tab order, not section order", () => {
		const s = newGame(0);
		for (const r of [frame, attune]) {
			s.unlocked.push(`buildings/${r.building}`);
			s.run.buildings.push(newBuilding(r.building, r.recipe));
		}
		const v = foundryView(s);
		expect(row(v, frame.recipe).uptime).toBe(0);
		expect(row(v, attune.recipe).uptime).toBe(0);
		expect(v.bottleneck).toBe(frame.recipe);
	});
});

describe("overchannel in foundryView (gdd 5.4)", () => {
	const g = balance.globals;
	const jarred = () => {
		const s = chain(100);
		s.run.buildings.push(newBuilding(MANA_JAR));
		return s;
	};

	it("is off without a Mana Jar, whatever the run holds", () => {
		const s = chain(100);
		s.run.overchannel = 1.5;
		const oc = foundryView(s).overchannel;
		expect(oc.on).toBe(false);
		expect(oc.value).toBe(1);
	});

	it("gives value, max, meter and the fill rate of one real tick", () => {
		const s = jarred();
		s.run.surge = 10;
		setOverchannel(s, g["Overchannel max"].value);
		const oc = foundryView(s).overchannel;
		expect(oc).toMatchObject({
			on: true,
			value: g["Overchannel max"].value,
			max: g["Overchannel max"].value,
			surge: 10,
			meter: g["Surge meter size"].value,
		});
		const copy = structuredClone(s);
		tick(copy, phaseAt(copy.time));
		expect(oc.rate).toBeCloseTo((copy.run.surge - 10) / (TICK / 1000));
		expect(oc.rate).toBeCloseTo(g["Surge fill at max Overchannel"].value);
	});

	it("lists sparked buildings with their index and time left", () => {
		const s = jarred();
		s.run.buildings[5].spark = 24;
		expect(foundryView(s).overchannel.sparks).toEqual([
			{ index: 5, type: CRUCIBLE, recipe: brass.recipe, left: 24 },
		]);
	});
});

describe("upgrades in foundryView (gdd 5.6, 3.2)", () => {
	const BITS = "Drill bits";
	const bits = balance.upgrades.find((u) => u.upgrade === BITS);
	if (!bits) throw new Error(`Upgrades: no ${BITS}`);
	const card = (s: State, name: string) => {
		const u = foundryView(s).upgrades.find((x) => x.upgrade === name);
		if (!u) throw new Error(`no ${name} upgrade`);
		return u;
	};
	const unlocked = (brassStock: number) => {
		const s = chain(100);
		s.unlocked.push(`upgrades/${BITS}`);
		s.run.stock[brass.output] = brassStock;
		return s;
	};

	it("lists the Foundry and Shared upgrades in Upgrades-tab order", () => {
		expect(foundryView(chain()).upgrades.map((u) => u.upgrade)).toEqual([
			"Drill bits",
			"Hot crucibles",
			"Fine benches",
			"Attuner coils",
			"Bigger stores",
			"Bunk beds",
			"Bigger jars",
			"Steady hands",
		]);
	});

	it("builds the effect text from the sheet's effect and per level", () => {
		const texts = new Map(
			foundryView(chain()).upgrades.map((u) => [u.upgrade, u.effect]),
		);
		const pct = Math.round(bits.perLevel * 100);
		expect(texts.get(BITS)).toBe(
			`${bits.target} +${pct}% ${bits.effect.toLowerCase()}`,
		);
		expect(texts.get("Steady hands")).toMatch(/^Overchannel −\d+% surge/);
		expect(texts.get("Bunk beds")).toMatch(/^Apprentice quarters \+\d+ /);
	});

	it("shows a locked upgrade's sheet condition, with nothing to buy", () => {
		const u = card(chain(), BITS);
		expect(u.locked).toBe(bits.unlock.text);
		expect(u.buy.every((b) => !b.ok)).toBe(true);
	});

	it("gives level, max, next cost and ×1 / ×10 / ×max that buyUpgrade takes", () => {
		const s = unlocked(1e6);
		s.run.upgrades[BITS] = 2;
		const u = card(s, BITS);
		expect(u).toMatchObject({ level: 2, max: bits.maxLevel, locked: null });
		expect(u.next).toEqual([
			{ resource: bits.cost, qty: Math.round(bits.baseQty * bits.growth ** 2) },
		]);
		// ×10 and ×max stop at the max level.
		const left = bits.maxLevel - 2;
		expect(u.buy.map((b) => b.n)).toEqual([1, Math.min(10, left), left]);
		expect(u.buy.every((b) => b.ok)).toBe(true);
	});

	it("×max is what stock allows, and buying it spends the cost shown", () => {
		const one = Math.round(bits.baseQty);
		const two = Math.round(bits.baseQty * bits.growth);
		const s = unlocked(one + two + 0.5);
		const max = card(s, BITS).buy[2];
		expect(max.n).toBe(2);
		expect(max.costs).toEqual([{ resource: bits.cost, qty: one + two }]);
		expect(buyUpgrade(s, BITS, max.n)).toBe(true);
		expect(s.run.stock[bits.cost]).toBeCloseTo(0.5);
		expect(card(s, BITS).level).toBe(2);
	});

	it("disables every button at max level", () => {
		const s = unlocked(1e9);
		s.run.upgrades[BITS] = bits.maxLevel;
		const u = card(s, BITS);
		expect(u.level).toBe(u.max);
		expect(u.buy.every((b) => !b.ok)).toBe(true);
	});

	it("raises the drill rows' rates in the same view after a buy", () => {
		const s = unlocked(1e6);
		const before = row(foundryView(s), mine.recipe).per.makes;
		buyUpgrade(s, BITS, 1);
		expect(row(foundryView(s), mine.recipe).per.makes).toBeCloseTo(
			before * (1 + bits.perLevel),
		);
	});
});
