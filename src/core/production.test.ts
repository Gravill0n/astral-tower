import { describe, expect, it } from "vitest";
import { balance } from "../data/index.ts";
import { MANA_JAR } from "./mana.ts";
import {
	bonusesFor,
	cap,
	lineRates,
	MANA_OUTPUT,
	mineByHand,
	multipliers,
	runLines,
	SPEED,
	STORAGE_CAP,
	targetOf,
} from "./production.ts";
import { newGame, type State } from "./state.ts";
import { TICK_S, tick } from "./step.ts";
import { newBuilding } from "./tower.ts";

const buff = (source: string) => {
	const row = balance.buffs.find((b) => b.source === source);
	if (!row) throw new Error(`Buffs: no ${source}`);
	return row;
};
const haste = buff("Haste rune");
const bounty = buff("Bounty rune");
const crucible = balance.recipes.find((r) => r.inputs.length > 0 && r.mana > 0);
if (!crucible) throw new Error("Recipes: no line with inputs and mana");

describe("multipliers (gdd 3.6)", () => {
	it("is 1 for every kind with no bonuses", () => {
		expect(multipliers([])).toEqual({ speed: 1, mana: 1, output: 1, yield: 1 });
	});

	it("adds same-kind bonuses", () => {
		const m = multipliers([haste, bounty]);
		expect(m.speed).toBeCloseTo(1 + (haste.speed ?? 0));
		expect(m.mana).toBeCloseTo(1 + (haste.mana ?? 0) + (bounty.mana ?? 0));
		expect(m.output).toBeCloseTo(1 + (bounty.output ?? 0));
		expect(m.yield).toBe(1);
	});
});

describe("lineRates (gdd 3.6)", () => {
	const ones = {
		overchannel: 1,
		mana: 1,
		apprentice: 1,
		apprenticeSpeed: 1,
		starlight: true,
	};

	it("runs at 1/time with no bonuses or shortages", () => {
		const r = lineRates(crucible, multipliers([]), ones);
		expect(r.cycles).toBeCloseTo(1 / crucible.time);
		expect(r.mana).toBeCloseTo(crucible.mana);
		expect(r.output).toBeCloseTo(crucible.outQty);
	});

	it("multiplies speed kinds and factors together", () => {
		const m = multipliers([haste]);
		const f = {
			overchannel: 1.5,
			mana: 0.5,
			apprentice: 0.8,
			apprenticeSpeed: 0.9,
			starlight: true,
		};
		const r = lineRates(crucible, m, f);
		expect(r.cycles).toBeCloseTo(
			(1 / crucible.time) * m.speed * 1.5 * 0.5 * 0.8 * 0.9,
		);
	});

	it("draws mana by overchannel, mana bonuses and apprentice shortage", () => {
		const m = multipliers([haste, bounty]);
		const r = lineRates(crucible, m, {
			...ones,
			overchannel: 1.5,
			mana: 0.5,
			apprentice: 0.8,
		});
		expect(r.mana).toBeCloseTo(crucible.mana * 1.5 * m.mana * 0.8);
		expect(lineRates(crucible, multipliers([{ speed: 1 }]), ones).mana).toBe(
			crucible.mana,
		);
	});

	it("adds output per cycle without more inputs", () => {
		const m = multipliers([bounty]);
		const r = lineRates(crucible, m, ones);
		expect(r.output).toBeCloseTo(crucible.outQty * (1 + (bounty.output ?? 0)));
		expect(r.cycles).toBeCloseTo(1 / crucible.time);
	});
});

describe("bonusesFor", () => {
	it("has no sources with no upgrades", () => {
		expect(bonusesFor(newGame(0), newBuilding("Crucible"))).toEqual([]);
	});
});

const recipe = (name: string) => {
	const row = balance.recipes.find((r) => r.recipe === name);
	if (!row) throw new Error(`Recipes: no ${name}`);
	return row;
};
const ones = {
	overchannel: 1,
	mana: 1,
	apprentice: 1,
	apprenticeSpeed: 1,
	starlight: true,
};
const withLines = (r: ReturnType<typeof recipe>, n: number): State => {
	const s = newGame(0);
	for (let i = 0; i < n; i++)
		s.run.buildings.push(newBuilding(r.building, r.recipe));
	return s;
};
const mine = recipe("Mine Ember ore");
const ore = mine.output;
const brass = recipe("Emberbrass");
const [brassIn] = brass.inputs;
const [slag] = brass.byproducts;
const attune = recipe("Attune crystals");

describe("runLines (gdd 5.1, 3.1)", () => {
	it("N drills for T s yield N × T × outQty / time", () => {
		const s = withLines(mine, 3);
		for (let i = 0; i < 10; i++) runLines(s, 1, ones);
		const want = (3 * 10 * mine.outQty) / mine.time;
		expect(s.run.stock[ore]).toBeCloseTo(want);
		expect(s.run.produced[ore]).toBeCloseTo(want);
	});

	it("skips Idle buildings", () => {
		const s = newGame(0);
		s.run.buildings.push(newBuilding(mine.building));
		runLines(s, 10, ones);
		expect(s.run.stock).toEqual({});
	});

	it("skips paused and sparked buildings, which draw no mana", () => {
		const s = withLines(brass, 2);
		s.run.buildings[0].pause = 1;
		s.run.buildings[1].spark = 1;
		s.run.stock[brassIn.resource] = 100;
		const flow = runLines(s, brass.time, ones);
		expect(flow.drawn).toBe(0);
		expect(s.run.stock).toEqual({ [brassIn.resource]: 100 });
	});

	it("runs a line short of inputs at the input-limited share", () => {
		const s = withLines(brass, 1);
		s.run.stock[brassIn.resource] = brassIn.qty / 2; // half of one cycle
		runLines(s, brass.time, ones);
		expect(s.run.stock[brassIn.resource]).toBe(0);
		expect(s.run.stock[brass.output]).toBeCloseTo(brass.outQty / 2);
		expect(s.run.stock[slag.resource]).toBeCloseTo(slag.qty / 2);
	});

	it("never takes a stock below 0 with no inputs", () => {
		const s = withLines(brass, 4);
		runLines(s, 10, ones);
		expect(s.run.stock[brassIn.resource] ?? 0).toBe(0);
		expect(s.run.stock[brass.output] ?? 0).toBe(0);
	});

	it("stops a line whose main output is at cap, consuming nothing", () => {
		const s = withLines(brass, 1);
		s.run.stock[brass.output] = cap(s, brass.output);
		s.run.stock[brassIn.resource] = 100;
		runLines(s, brass.time, ones);
		expect(s.run.stock[brassIn.resource]).toBe(100);
		expect(s.run.produced).toEqual({});
	});

	it("fills to the cap and sets fillAnyStorage", () => {
		const s = withLines(mine, 1);
		s.run.stock[ore] = cap(s, ore) - mine.outQty / 2;
		runLines(s, mine.time, ones);
		expect(s.run.stock[ore]).toBeCloseTo(cap(s, ore));
		expect(s.run.produced[ore]).toBeCloseTo(mine.outQty / 2);
		expect(s.run.milestones.fillAnyStorage).toBe(true);
	});

	it("stops a line whose main output is a float drift below cap", () => {
		const s = withLines(brass, 1);
		s.run.stock[brass.output] = cap(s, brass.output) * (1 - 1e-12);
		s.run.stock[brassIn.resource] = cap(s, brassIn.resource);
		runLines(s, brass.time, ones);
		expect(s.run.stock[brassIn.resource]).toBe(cap(s, brassIn.resource));
		expect(s.run.produced).toEqual({});
	});

	it("discards a byproduct at cap and keeps running", () => {
		const s = withLines(brass, 1);
		s.run.stock[slag.resource] = cap(s, slag.resource);
		s.run.stock[brassIn.resource] = 100;
		runLines(s, brass.time, ones);
		expect(s.run.stock[brass.output]).toBeCloseTo(brass.outQty);
		expect(s.run.stock[slag.resource]).toBe(cap(s, slag.resource));
		expect(s.run.produced[slag.resource]).toBeCloseTo(slag.qty);
		expect(s.run.milestones.fillAnyStorage).toBe(true);
	});

	it("feeds earlier lines' output to later lines in Recipes-tab order", () => {
		const s = withLines(brass, 1);
		s.run.buildings.push(newBuilding(mine.building, mine.recipe));
		runLines(s, 1, ones);
		expect(s.run.produced[brass.output]).toBeGreaterThan(0);
	});

	it("returns mana made by Mana lines and keeps it out of stock", () => {
		const s = withLines(attune, 2);
		const [crystal] = attune.inputs;
		s.run.stock[crystal.resource] = 100;
		const flow = runLines(s, attune.time, ones);
		expect(flow.made).toBeCloseTo(2 * attune.outQty);
		expect(s.run.stock[crystal.resource]).toBeCloseTo(100 - 2 * crystal.qty);
		expect(s.run.stock[attune.output]).toBeUndefined();
		expect(s.run.produced[attune.output]).toBeUndefined();
	});

	it("reports mana drawn × uptime", () => {
		const s = withLines(brass, 1);
		s.run.stock[brassIn.resource] = brassIn.qty / 2;
		const flow = runLines(s, brass.time, ones);
		expect(flow.drawn).toBeCloseTo(brass.mana / 2);
	});

	it("scales speed by the factors", () => {
		const s = withLines(mine, 1);
		runLines(s, mine.time, { ...ones, overchannel: 2, mana: 0.5 });
		expect(s.run.stock[ore]).toBeCloseTo(mine.outQty);
	});

	it("runs from tick with overchannel from the run (needs a Mana Jar)", () => {
		const s = withLines(mine, 1);
		s.run.buildings.push(newBuilding(MANA_JAR));
		s.run.overchannel = 2;
		for (let t = 0; t < mine.time; t += TICK_S) tick(s, balance.clock[0]);
		expect(s.run.stock[ore]).toBeCloseTo(2 * mine.outQty);
	});
});

describe("runLines uptime and limit (gdd 5.1)", () => {
	it("reports uptime 1 and no limit for a fed line", () => {
		const s = withLines(mine, 2);
		expect(runLines(s, 1, ones).lines).toEqual([
			{ recipe: mine.recipe, uptime: 1, limit: null },
		]);
	});

	it("reports the input-limited share and the scarce input", () => {
		const s = withLines(brass, 1);
		s.run.stock[brassIn.resource] = brassIn.qty / 4; // a quarter of one cycle
		const [line] = runLines(s, brass.time, ones).lines;
		expect(line.uptime).toBeCloseTo(1 / 4);
		expect(line.limit).toBe(brassIn.resource);
	});

	it("reports uptime 0 for a starved line and cap for one at its cap", () => {
		const starved = withLines(brass, 1);
		expect(runLines(starved, 1, ones).lines).toEqual([
			{ recipe: brass.recipe, uptime: 0, limit: brassIn.resource },
		]);
		const full = withLines(mine, 1);
		full.run.stock[ore] = cap(full, ore);
		expect(runLines(full, 1, ones).lines).toEqual([
			{ recipe: mine.recipe, uptime: 0, limit: "cap" },
		]);
	});

	it("leaves out recipes with no running building", () => {
		const s = withLines(brass, 1);
		s.run.buildings[0].pause = 1;
		expect(runLines(s, 1, ones).lines).toEqual([]);
	});

	it("is what tick returns", () => {
		const s = withLines(mine, 1);
		expect(tick(s, balance.clock[0])).toEqual([
			{ recipe: mine.recipe, uptime: 1, limit: null },
		]);
	});
});

const upgrade = (name: string) => {
	const row = balance.upgrades.find((u) => u.upgrade === name);
	if (!row) throw new Error(`Upgrades: no ${name}`);
	return row;
};

describe("Foundry upgrades (gdd 5.6, 3.1, 3.6)", () => {
	it("names effects from the Upgrades tab", () => {
		const effects = balance.upgrades.map((u) => u.effect);
		for (const e of [SPEED, MANA_OUTPUT, STORAGE_CAP])
			expect(effects).toContain(e);
	});

	it("resolves every speed and mana output target to a building", () => {
		const names = balance.buildings.map((b) => b.building);
		const keyed = balance.upgrades.filter(
			(u) => u.effect === SPEED || u.effect === MANA_OUTPUT,
		);
		expect(keyed.length).toBeGreaterThan(0);
		for (const u of keyed) expect(names).toContain(targetOf(u.target));
	});

	it("Drill bits speeds drills by level × perLevel, same mana draw", () => {
		const bits = upgrade("Drill bits");
		expect(targetOf(bits.target)).toBe(mine.building);
		const plain = withLines(mine, 1);
		const s = withLines(mine, 1);
		s.run.upgrades[bits.upgrade] = 2;
		const before = runLines(plain, mine.time, ones);
		const after = runLines(s, mine.time, ones);
		expect(s.run.stock[ore]).toBeCloseTo(mine.outQty * (1 + 2 * bits.perLevel));
		expect(after.drawn).toBeCloseTo(before.drawn);
	});

	it("speeds only the target building", () => {
		const s = withLines(brass, 1);
		s.run.upgrades["Drill bits"] = 2;
		expect(bonusesFor(s, s.run.buildings[0])).toEqual([]);
	});

	it("Attuner coils raises the mana made per crystal", () => {
		const coils = upgrade("Attuner coils");
		expect(targetOf(coils.target)).toBe(attune.building);
		const s = withLines(attune, 1);
		const [crystal] = attune.inputs;
		s.run.stock[crystal.resource] = 100;
		s.run.upgrades[coils.upgrade] = 3;
		const flow = runLines(s, attune.time, ones);
		expect(flow.made).toBeCloseTo(attune.outQty * (1 + 3 * coils.perLevel));
		expect(s.run.stock[crystal.resource]).toBeCloseTo(100 - crystal.qty);
	});

	it("Bigger stores raises every cap by level × perLevel", () => {
		const stores = upgrade("Bigger stores");
		const s = newGame(0);
		s.run.upgrades[stores.upgrade] = 2;
		for (const r of balance.resources)
			expect(cap(s, r.resource)).toBeCloseTo(
				r.storageCap * (1 + 2 * stores.perLevel),
			);
	});
});

describe("mineByHand (gdd 4.3, 5.1)", () => {
	const hand = balance.globals["Hand mining"];

	it("adds the Hand-mining quantity and counts it", () => {
		const s = newGame(0);
		mineByHand(s);
		expect(hand.unit).toBeDefined();
		expect(s.run.stock[hand.unit ?? ""]).toBe(hand.value);
		expect(s.run.handMined[hand.unit ?? ""]).toBe(hand.value);
		expect(s.run.produced).toEqual({});
	});

	it("does nothing at cap", () => {
		const s = newGame(0);
		const unit = hand.unit ?? "";
		s.run.stock[unit] = cap(s, unit);
		mineByHand(s);
		expect(s.run.stock[unit]).toBe(cap(s, unit));
		expect(s.run.handMined[unit]).toBeUndefined();
	});

	it("unlocks the Star Drill after its Mine-by-hand count of clicks", () => {
		const drill = balance.buildings.find((b) => b.building === mine.building);
		if (drill?.unlock.kind !== "mineByHand")
			throw new Error("Star Drill: expected a Mine-by-hand unlock");
		const clicks = drill.unlock.count / hand.value;
		expect(Number.isInteger(clicks)).toBe(true);
		const s = newGame(0);
		for (let i = 0; i < clicks - 1; i++) mineByHand(s);
		expect(s.unlocked).not.toContain(`buildings/${mine.building}`);
		mineByHand(s);
		expect(s.unlocked).toContain(`buildings/${mine.building}`);
	});
});
