import { describe, expect, it } from "vitest";
import { balance } from "../data/index.ts";
import {
	atLeast,
	buildingCost,
	bulkCost,
	buyBuilding,
	buyUpgrade,
	maxAffordable,
	nextCost,
	recruitCost,
	spend,
	upgradeCost,
} from "./cost.ts";
import { MAX_BUILDINGS, newGame } from "./state.ts";
import { floorUse, newBuilding, spaceOf } from "./tower.ts";

const drill = balance.buildings.find((b) => b.building === "Star Drill");
const bench = balance.buildings.find(
	(b) => b.building === "Runewright's Bench",
);
const bits = balance.upgrades.find((u) => u.upgrade === "Drill bits");
if (!drill || !bench || !bits) throw new Error("balance rows missing");

// Expected values recomputed from the rows, independent of cost.ts.
const unit = (base: number, growth: number, owned: number) =>
	Math.round(base * growth ** owned);
const sum = (base: number, growth: number, owned: number, n: number) => {
	let total = 0;
	for (let i = 0; i < n; i++) total += unit(base, growth, owned + i);
	return total;
};

describe("atLeast", () => {
	it("absorbs float drift below the cost", () => {
		expect(atLeast(30 - 1e-12, 30)).toBe(true);
		expect(atLeast(30, 30)).toBe(true);
		expect(atLeast(29.99, 30)).toBe(false);
		expect(atLeast(0, 0)).toBe(true);
	});

	it("scales the tolerance with large costs", () => {
		expect(atLeast(1e9 * (1 - 1e-12), 1e9)).toBe(true);
	});
});

describe("spend", () => {
	it("never leaves a stock below zero", () => {
		const stock = { "Ember ore": 30 - 1e-12 };
		spend(stock, [{ resource: "Ember ore", qty: 30 }]);
		expect(stock["Ember ore"]).toBe(0);
	});
});

describe("cost shapes", () => {
	it("adapts Buildings, Upgrades and the Recruit globals", () => {
		expect(buildingCost(bench)).toEqual({
			costs: bench.costs,
			growth: bench.growth,
		});
		expect(upgradeCost(bits)).toEqual({
			costs: [{ resource: bits.cost, qty: bits.baseQty }],
			growth: bits.growth,
		});
		const g = balance.globals;
		expect(recruitCost).toEqual({
			costs: [
				{ resource: g["Recruit cost"].unit, qty: g["Recruit cost"].value },
			],
			growth: g["Recruit cost growth"].value,
		});
	});
});

describe("nextCost and bulkCost", () => {
	it("rounds base × growth^owned for each of two resources", () => {
		const item = buildingCost(bench);
		expect(nextCost(item, 7)).toEqual(
			bench.costs.map((c) => ({
				resource: c.resource,
				qty: unit(c.qty, bench.growth, 7),
			})),
		);
	});

	it("sums the n rounded per-unit costs", () => {
		const item = buildingCost(bench);
		expect(bulkCost(item, 3, 10)).toEqual(
			bench.costs.map((c) => ({
				resource: c.resource,
				qty: sum(c.qty, bench.growth, 3, 10),
			})),
		);
	});
});

describe("maxAffordable", () => {
	const ore = drill.costs[0];
	if (!ore) throw new Error("drill cost missing");
	const item = buildingCost(drill);

	it("returns the largest affordable count", () => {
		const stock = { [ore.resource]: sum(ore.qty, drill.growth, 2, 7) };
		expect(maxAffordable(item, 2, stock)).toBe(7);
		stock[ore.resource] -= 1;
		expect(maxAffordable(item, 2, stock)).toBe(6);
		expect(maxAffordable(item, 2, {})).toBe(0);
	});

	it("returns 0 when one of two resources is short by 1", () => {
		const [first, second] = bench.costs;
		const stock = {
			[first.resource]: first.qty,
			[second.resource]: second.qty - 1,
		};
		const before = { ...stock };
		expect(maxAffordable(buildingCost(bench), 0, stock)).toBe(0);
		expect(stock).toEqual(before);
	});

	it("respects the limit", () => {
		const stock = { [ore.resource]: sum(ore.qty, drill.growth, 0, 50) };
		expect(maxAffordable(item, 0, stock, 3)).toBe(3);
	});
});

describe("buyBuilding", () => {
	const ore = drill.costs[0];
	if (!ore) throw new Error("drill cost missing");
	const key = `buildings/${drill.building}`;

	it("refuses a locked building and leaves state untouched", () => {
		const state = newGame(0);
		state.run.stock[ore.resource] = 1e9;
		const before = structuredClone(state);
		expect(buyBuilding(state, drill.building, 1)).toBe(false);
		expect(state).toEqual(before);
	});

	it("refuses ×10 when fewer than 10 are affordable", () => {
		const state = newGame(0);
		state.unlocked.push(key);
		state.run.stock[ore.resource] = sum(ore.qty, drill.growth, 0, 10) - 1;
		const before = structuredClone(state);
		expect(buyBuilding(state, drill.building, 10)).toBe(false);
		expect(state).toEqual(before);
	});

	it("refuses a two-resource building when the second resource is short by 1", () => {
		const [first, second] = bench.costs;
		const state = newGame(0);
		state.unlocked.push(`buildings/${bench.building}`);
		state.run.stock[first.resource] = first.qty;
		state.run.stock[second.resource] = second.qty - 1;
		const before = structuredClone(state);
		expect(buyBuilding(state, bench.building, 1)).toBe(false);
		expect(state).toEqual(before);
	});

	it.each([0, -1, 1.5, Number.NaN])("refuses a count of %s", (n) => {
		const state = newGame(0);
		state.unlocked.push(key);
		state.run.stock[ore.resource] = 1e9;
		const before = structuredClone(state);
		expect(buyBuilding(state, drill.building, n)).toBe(false);
		expect(state).toEqual(before);
	});

	it("refuses an unknown building", () => {
		const state = newGame(0);
		state.unlocked.push("buildings/Nope");
		state.run.stock[ore.resource] = 1e9;
		const before = structuredClone(state);
		expect(buyBuilding(state, "Nope", 1)).toBe(false);
		expect(state).toEqual(before);
	});

	it("refuses a purchase past MAX_BUILDINGS and leaves state untouched", () => {
		const state = newGame(0);
		state.unlocked.push(key);
		for (let i = 0; i < MAX_BUILDINGS - 1; i++)
			state.run.buildings.push(newBuilding("Apprentice quarters"));
		state.run.stock[ore.resource] = Number.MAX_VALUE;
		const before = structuredClone(state);
		expect(buyBuilding(state, drill.building, 2)).toBe(false);
		expect(state).toEqual(before);
		expect(buyBuilding(state, drill.building, 1)).toBe(true);
	});

	it("spends the bulk cost and adds n buildings on the first unlocked recipe", () => {
		const state = newGame(0);
		state.unlocked.push(key);
		state.run.buildings.push(newBuilding(drill.building));
		const total = sum(ore.qty, drill.growth, 1, 10);
		state.run.stock[ore.resource] = total + 5;
		expect(buyBuilding(state, drill.building, 10)).toBe(true);
		expect(state.run.stock[ore.resource]).toBe(5);
		expect(state.run.buildings).toHaveLength(11);
		const first = balance.recipes.find((r) => r.building === drill.building);
		expect(state.run.buildings[0].recipe).toBeNull();
		expect(
			state.run.buildings.slice(1).every((b) => b.recipe === first?.recipe),
		).toBe(true);
	});
});

describe("buyBuilding placement (gdd 4.1, 4.3)", () => {
	const crucible = "Crucible";
	// A game with `type` unlocked, ample stock and `floors` built floors.
	const rich = (type: string, floors = 1) => {
		const state = newGame(0);
		state.unlocked.push(`buildings/${type}`);
		for (const r of balance.resources) state.run.stock[r.resource] = 1e12;
		while (state.run.floors.length < floors) state.run.floors.push("");
		return state;
	};
	// Fills `floor` with Crucibles up to `free` free space.
	const fill = (
		state: ReturnType<typeof newGame>,
		floor: number,
		free: number,
	) => {
		const total = floorUse(state)[floor - 1].total;
		for (let i = 0; i < total - free; i += spaceOf(crucible))
			state.run.buildings.push({ ...newBuilding(crucible), floor });
	};
	const recipesOf = (type: string) =>
		balance.recipes.filter((r) => r.building === type);

	it("refuses a 2-space Bench on a floor with 1 free space, state unchanged", () => {
		const state = rich(bench.building);
		fill(state, 1, 1);
		const before = structuredClone(state);
		expect(buyBuilding(state, bench.building, 1, { floor: 1 })).toBe(false);
		expect(buyBuilding(state, bench.building, 1)).toBe(false);
		expect(state).toEqual(before);
	});

	it("is all or nothing for ×n", () => {
		const state = rich(bench.building);
		fill(state, 1, 3 * bench.space - 1);
		const before = structuredClone(state);
		expect(buyBuilding(state, bench.building, 3)).toBe(false);
		expect(state).toEqual(before);
		expect(buyBuilding(state, bench.building, 2)).toBe(true);
	});

	it("defaults to the lowest floor with room, per building", () => {
		const state = rich(bench.building, 3);
		fill(state, 1, bench.space);
		fill(state, 2, 0);
		expect(buyBuilding(state, bench.building, 2)).toBe(true);
		expect(state.run.buildings.slice(-2).map((b) => b.floor)).toEqual([1, 3]);
	});

	it("places on at.floor, refusing Orbit and missing floors", () => {
		const state = rich(bench.building, 2);
		expect(buyBuilding(state, bench.building, 2, { floor: 2 })).toBe(true);
		expect(state.run.buildings.map((b) => b.floor)).toEqual([2, 2]);
		const before = structuredClone(state);
		for (const floor of [0, 3, 1.5])
			expect(buyBuilding(state, bench.building, 1, { floor })).toBe(false);
		expect(state).toEqual(before);
	});

	it("always puts drills on Orbit", () => {
		const state = rich(drill.building, 2);
		fill(state, 1, 0);
		expect(buyBuilding(state, drill.building, 2, { floor: 2 })).toBe(true);
		expect(state.run.buildings.slice(-2).map((b) => b.floor)).toEqual([0, 0]);
	});

	it("refuses the Tower floor row", () => {
		const state = rich("Tower floor");
		const before = structuredClone(state);
		expect(buyBuilding(state, "Tower floor", 1)).toBe(false);
		expect(state).toEqual(before);
	});

	it("starts on at.recipe when unlocked for that type", () => {
		const state = rich(drill.building);
		const [, second] = recipesOf(drill.building);
		state.unlocked.push(`recipes/${second.recipe}`);
		expect(
			buyBuilding(state, drill.building, 1, { recipe: second.recipe }),
		).toBe(true);
		expect(state.run.buildings[0].recipe).toBe(second.recipe);
	});

	it("falls back to the first unlocked recipe for a locked or foreign at.recipe", () => {
		const state = rich(drill.building);
		const [, second] = recipesOf(drill.building);
		const [foreign] = recipesOf(crucible);
		state.unlocked.push(`recipes/${foreign.recipe}`);
		for (const recipe of [second.recipe, foreign.recipe, "Nope"])
			expect(buyBuilding(state, drill.building, 1, { recipe })).toBe(true);
		const first = recipesOf(drill.building)[0].recipe;
		expect(state.run.buildings.map((b) => b.recipe)).toEqual([
			first,
			first,
			first,
		]);
	});
});

describe("buyUpgrade", () => {
	const key = `upgrades/${bits.upgrade}`;

	it("refuses a locked upgrade", () => {
		const state = newGame(0);
		state.run.stock[bits.cost] = 1e12;
		const before = structuredClone(state);
		expect(buyUpgrade(state, bits.upgrade, 1)).toBe(false);
		expect(state).toEqual(before);
	});

	it("refuses when unaffordable and leaves state untouched", () => {
		const state = newGame(0);
		state.unlocked.push(key);
		state.run.stock[bits.cost] = bits.baseQty - 1;
		const before = structuredClone(state);
		expect(buyUpgrade(state, bits.upgrade, 1)).toBe(false);
		expect(state).toEqual(before);
	});

	it.each([0, -1, 1.5, Number.NaN])("refuses a count of %s", (n) => {
		const state = newGame(0);
		state.unlocked.push(key);
		state.run.stock[bits.cost] = 1e12;
		const before = structuredClone(state);
		expect(buyUpgrade(state, bits.upgrade, n)).toBe(false);
		expect(state).toEqual(before);
	});

	it("refuses an unknown upgrade", () => {
		const state = newGame(0);
		state.unlocked.push("upgrades/Nope");
		state.run.stock[bits.cost] = 1e12;
		const before = structuredClone(state);
		expect(buyUpgrade(state, "Nope", 1)).toBe(false);
		expect(state).toEqual(before);
	});

	it("refuses levels past max level", () => {
		const state = newGame(0);
		state.unlocked.push(key);
		state.run.stock[bits.cost] = 1e12;
		state.run.upgrades[bits.upgrade] = bits.maxLevel - 1;
		const before = structuredClone(state);
		expect(buyUpgrade(state, bits.upgrade, 2)).toBe(false);
		expect(state).toEqual(before);
		const level = bits.maxLevel - 1;
		expect(
			maxAffordable(
				upgradeCost(bits),
				level,
				state.run.stock,
				bits.maxLevel - level,
			),
		).toBe(bits.maxLevel - level);
	});

	it("spends and raises the level", () => {
		const state = newGame(0);
		state.unlocked.push(key);
		const total = sum(bits.baseQty, bits.growth, 2, 3);
		state.run.stock[bits.cost] = total;
		state.run.upgrades[bits.upgrade] = 2;
		expect(buyUpgrade(state, bits.upgrade, 3)).toBe(true);
		expect(state.run.upgrades[bits.upgrade]).toBe(5);
		expect(state.run.stock[bits.cost]).toBe(0);
	});
});
