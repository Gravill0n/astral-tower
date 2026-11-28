import { describe, expect, it } from "vitest";
import { balance } from "../data/index.ts";
import { phaseAt } from "./clock.ts";
import { FOUNDRY_TYPES, type FoundryView, foundryView } from "./foundry.ts";
import { cap } from "./production.ts";
import { newGame, type State, TICK } from "./state.ts";
import { tick } from "./step.ts";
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
