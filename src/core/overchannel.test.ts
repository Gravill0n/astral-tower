import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { balance } from "../data/index.ts";
import { phaseAt } from "./clock.ts";
import { MANA_JAR, manaFlow } from "./mana.ts";
import {
	advanceSurge,
	overchannelOn,
	SURGE_FILL,
	setOverchannel,
	tidySpark,
} from "./overchannel.ts";
import { newGame, type State, TICK } from "./state.ts";
import { step, TICK_S, tick } from "./step.ts";
import { newBuilding } from "./tower.ts";

const g = balance.globals;
const max = g["Overchannel max"].value;
const size = g["Surge meter size"].value;
const rate = g["Surge fill at max Overchannel"].value;
const sparkPause = g["Spark pause"].value;
const steady = balance.upgrades.find((u) => u.effect === SURGE_FILL);
if (!steady) throw new Error(`Upgrades: no ${SURGE_FILL} effect`);

const start = 1_000 * 3_600_000;
const RECIPE = "Mine Ember ore";

// Invented fixture: a jar and `drills` drills on Ember ore at `oc`.
const forge = (oc = max, drills = 2): State => {
	const s = newGame(start);
	s.run.buildings.push(newBuilding(MANA_JAR));
	for (let i = 0; i < drills; i++)
		s.run.buildings.push(newBuilding("Star Drill", RECIPE));
	s.run.overchannel = oc;
	return s;
};
const toSpark = Math.ceil(size / rate);

describe("overchannelOn / setOverchannel (gdd 5.4)", () => {
	it("is on only while a Mana Jar is owned", () => {
		const s = newGame(start);
		expect(overchannelOn(s)).toBe(false);
		s.run.buildings.push(newBuilding(MANA_JAR));
		expect(overchannelOn(s)).toBe(true);
	});

	it("is refused when off", () => {
		const s = newGame(start);
		expect(setOverchannel(s, max)).toBe(false);
		expect(s.run.overchannel).toBe(1);
	});

	it("clamps to [1, Overchannel max] and refuses a non-number", () => {
		const s = forge(1);
		expect(setOverchannel(s, max + 1)).toBe(true);
		expect(s.run.overchannel).toBe(max);
		expect(setOverchannel(s, 0)).toBe(true);
		expect(s.run.overchannel).toBe(1);
		expect(setOverchannel(s, Number.NaN)).toBe(false);
		expect(s.run.overchannel).toBe(1);
	});

	it("without a Mana Jar, draw and speed use 1 whatever run.overchannel holds", () => {
		const at = (oc: number) => {
			const s = forge(oc);
			s.run.buildings.shift(); // no jar
			const flow = manaFlow(s, phaseAt(s.time));
			tick(s, phaseAt(s.time));
			return { demand: flow.demand, stock: s.run.stock };
		};
		expect(at(max)).toEqual(at(1));
	});

	it("with a Mana Jar, draw scales with the overchannel", () => {
		const demand = (oc: number) => {
			const s = forge(oc);
			return manaFlow(s, phaseAt(s.time)).demand;
		};
		expect(demand(max)).toBeCloseTo(demand(1) * max);
	});
});

describe("advanceSurge (gdd 5.4)", () => {
	it("fills at the max rate at Overchannel max", () => {
		const s = forge();
		advanceSurge(s, TICK_S);
		expect(s.run.surge).toBeCloseTo(rate * TICK_S);
	});

	it("never fills at 100%", () => {
		const s = forge(1);
		step(s, start + 10 * toSpark * TICK);
		expect([s.run.surge, s.run.sparks]).toEqual([0, 0]);
	});

	it("fills linearly between 100% and max", () => {
		const s = forge((1 + max) / 2);
		advanceSurge(s, TICK_S);
		expect(s.run.surge).toBeCloseTo((rate * TICK_S) / 2);
	});

	it("is slowed by Steady hands per level", () => {
		const s = forge();
		s.run.upgrades[steady.upgrade] = 2;
		advanceSurge(s, TICK_S);
		expect(s.run.surge).toBeCloseTo(rate * TICK_S * (1 + 2 * steady.perLevel));
	});

	it("surge never goes below 0", () => {
		const s = forge();
		// Past maxLevel the factor (1 + level × perLevel) would turn negative.
		s.run.upgrades[steady.upgrade] = Math.ceil(-1 / steady.perLevel) + 1;
		advanceSurge(s, TICK_S);
		expect(s.run.surge).toBe(0);
	});

	it("fills only while some building runs", () => {
		const s = forge(max, 0);
		s.run.buildings.push(newBuilding("Star Drill")); // Idle
		s.run.buildings.push({ ...newBuilding("Star Drill", RECIPE), pause: 5 });
		advanceSurge(s, TICK_S);
		expect(s.run.surge).toBe(0);
	});

	it("sparks a running building after Surge meter size ÷ rate seconds", () => {
		const s = forge();
		step(s, start + (toSpark - 1) * TICK);
		expect(s.run.sparks).toBe(0);
		step(s, start + toSpark * TICK);
		expect(s.run.sparks).toBe(1);
		expect(s.run.surge).toBeCloseTo(0);
		const sparked = s.run.buildings.filter((b) => b.spark > 0);
		expect(sparked).toHaveLength(1);
		expect(sparked[0]).toMatchObject({ type: "Star Drill", spark: sparkPause });
	});

	it("pauses the sparked building for Spark pause seconds, then clears", () => {
		const s = forge(max, 1);
		step(s, start + toSpark * TICK);
		const drill = s.run.buildings[1];
		expect(drill.spark).toBe(sparkPause);
		const ore = s.run.stock["Ember ore"];
		step(s, start + (toSpark + sparkPause) * TICK);
		expect(drill.spark).toBe(0);
		expect(s.run.stock["Ember ore"]).toBe(ore);
		step(s, start + (toSpark + sparkPause + 1) * TICK);
		expect(s.run.stock["Ember ore"]).toBeGreaterThan(ore);
	});

	it("gives the same state stepped per second or in one call", () => {
		const end = start + (3 * toSpark + sparkPause) * TICK;
		const once = forge(max, 3);
		step(once, end);
		const perSecond = forge(max, 3);
		for (let t = start + TICK; t <= end; t += TICK) step(perSecond, t);
		expect(once.run.sparks).toBeGreaterThanOrEqual(2);
		expect(perSecond).toEqual(once);
	});
});

describe("tidySpark (gdd 5.4)", () => {
	it("clears a spark at once", () => {
		const s = forge();
		s.run.buildings[1].spark = sparkPause;
		expect(tidySpark(s, 1)).toBe(true);
		expect(s.run.buildings[1].spark).toBe(0);
	});

	it("is refused for a bad index or a building with no spark", () => {
		const s = forge();
		expect(tidySpark(s, 99)).toBe(false);
		expect(tidySpark(s, 1)).toBe(false);
	});
});

describe("determinism", () => {
	it("uses no Math.random or Date.now", () => {
		const src = readFileSync(
			new URL("./overchannel.ts", import.meta.url),
			"utf8",
		);
		expect(src).not.toMatch(/Math\.random|Date\.now/);
	});
});
