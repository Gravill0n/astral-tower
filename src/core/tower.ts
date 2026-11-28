// Floors and placement (GDD 4.1). Floor 0 is Orbit: space-0 buildings only,
// no space limit. Floors 1…n hold everything else.
import { balance } from "../data/index.ts";
import {
	affordable,
	buildingCost,
	buyBuilding,
	nextCost,
	spend,
} from "./cost.ts";
import {
	type Building,
	MAX_FLOOR_NAME,
	MAX_FLOORS,
	type State,
} from "./state.ts";
import { updateUnlocks } from "./unlocks.ts";

// A sheet row for buying floors, not a placed building.
export const FLOOR_ROW = "Tower floor";
const floorRow = balance.buildings.find((b) => b.building === FLOOR_ROW);
if (!floorRow?.provides)
	throw new Error("Buildings: Tower floor has no provides");
const laterFloorSpace = floorRow.provides;

// Space of floor n ≥ 1.
export const floorSpace = (floor: number): number =>
	floor === 1 ? balance.globals["Starting floor space"].value : laterFloorSpace;

// Modules that run in this milestone; each later one adds its own (user
// decision). Other modules' buildings are inert: owned and placed, never run.
export const LIVE_MODULES: readonly string[] = ["Foundry", "Tower", "Shared"];
const inert = new Set(
	balance.buildings
		.filter((b) => !LIVE_MODULES.includes(b.module))
		.map((b) => b.building),
);
export const isInert = (type: string): boolean => inert.has(type);

const spaces = new Map(balance.buildings.map((b) => [b.building, b.space]));
export const spaceOf = (type: string): number => spaces.get(type) ?? 0;

// A new building on Orbit (space 0) or floor 1, with no downtime.
export const newBuilding = (
	type: string,
	recipe: string | null = null,
): Building => ({
	type,
	recipe,
	floor: spaceOf(type) === 0 ? 0 : 1,
	pause: 0,
	spark: 0,
});

// Space of each built floor: index i is floor i + 1. Orbit has no limit.
export const floorUse = (state: State): { used: number; total: number }[] => {
	const out = state.run.floors.map((_, i) => ({
		used: 0,
		total: floorSpace(i + 1),
	}));
	for (const b of state.run.buildings)
		if (b.floor > 0) out[b.floor - 1].used += spaceOf(b.type);
	return out;
};

// Floors for n new `type` buildings: all on `floor` when given, else each on
// the lowest floor with room; space-0 ones always on Orbit. null when they do
// not all fit.
export const placeFor = (
	state: State,
	type: string,
	n: number,
	floor?: number,
): number[] | null => {
	const space = spaceOf(type);
	if (space === 0) return Array<number>(n).fill(0);
	const free = floorUse(state).map((f) => f.total - f.used);
	const out: number[] = [];
	for (let k = 0; k < n; k++) {
		const i =
			floor === undefined ? free.findIndex((f) => f >= space) : floor - 1;
		if (!(free[i] >= space)) return null;
		free[i] -= space;
		out.push(i + 1);
	}
	return out;
};

// Adds a floor for nextCost(Tower floor, floors − 1): floor 2 is the first
// bought. False and state untouched when locked, unaffordable or at MAX_FLOORS.
export const buyFloor = (state: State): boolean => {
	const floors = state.run.floors;
	if (
		!state.unlocked.includes(`buildings/${FLOOR_ROW}`) ||
		floors.length >= MAX_FLOORS
	)
		return false;
	const costs = nextCost(buildingCost(floorRow), floors.length - 1);
	if (!affordable(state.run.stock, costs)) return false;
	spend(state.run.stock, costs);
	floors.push("");
	updateUnlocks(state);
	return true;
};

// Names floor n ≥ 1 (user input): trimmed, at most MAX_FLOOR_NAME UTF-16 units
// (the save schema's bound) without a split surrogate; "" = the default
// "Floor N". False for Orbit or a floor not built.
export const renameFloor = (
	state: State,
	floor: number,
	name: string,
): boolean => {
	if (!Number.isInteger(floor) || floor < 1 || floor > state.run.floors.length)
		return false;
	state.run.floors[floor - 1] = name
		.trim()
		.slice(0, MAX_FLOOR_NAME)
		.replace(/[\uD800-\uDBFF]$/, "")
		.trimEnd();
	return true;
};

const downtime = balance.globals["Switch or move downtime"].value;

// Puts building `index` on `recipe`, or Idle (null) at once. A change onto a
// recipe starts the downtime (GDD 4.3); its current recipe is a no-op. False
// and state untouched for a bad index, an inert building or a recipe locked or
// of another type.
export const setRecipe = (
	state: State,
	index: number,
	recipe: string | null,
): boolean => {
	const b = state.run.buildings[index];
	if (!b) return false;
	if (recipe === b.recipe) return true;
	if (recipe !== null) {
		const row = balance.recipes.find((r) => r.recipe === recipe);
		if (
			isInert(b.type) ||
			row?.building !== b.type ||
			!state.unlocked.includes(`recipes/${recipe}`)
		)
			return false;
	}
	b.recipe = recipe;
	b.pause = recipe === null ? 0 : downtime;
	return true;
};

// Steppers (GDD 5.3). −: the most recently placed building on `recipe` goes
// Idle. +: the most recently placed Idle `type` building goes onto `recipe`.
export const stepDown = (state: State, recipe: string): boolean =>
	setRecipe(
		state,
		state.run.buildings.findLastIndex((b) => b.recipe === recipe),
		null,
	);

export const stepUp = (state: State, type: string, recipe: string): boolean =>
	setRecipe(
		state,
		state.run.buildings.findLastIndex(
			(b) => b.type === type && b.recipe === null,
		),
		recipe,
	);

// Sends building `index` to another built floor with room; starts the
// downtime. Orbit buildings stay on Orbit.
export const moveBuilding = (
	state: State,
	index: number,
	floor: number,
): boolean => {
	const b = state.run.buildings[index];
	if (!b || b.floor === 0 || b.floor === floor) return false;
	if (!placeFor(state, b.type, 1, floor)) return false;
	b.floor = floor;
	b.pause = downtime;
	return true;
};

// Buys one `type` building with `recipe` (Idle stays Idle) on `floor` at the
// normal cost, with the given downtime and spark left (default none);
// all-or-nothing like buyBuilding. Undo after Remove (GDD 12.5) rebuilds the
// removed one this way, at the price Remove refunded, timers and all.
export const restoreBuilding = (
	state: State,
	{
		type,
		recipe,
		floor,
		pause = 0,
		spark = 0,
	}: Pick<Building, "type" | "recipe" | "floor"> &
		Partial<Pick<Building, "pause" | "spark">>,
): boolean => {
	if (!buyBuilding(state, type, 1, { floor, recipe: recipe ?? undefined }))
		return false;
	const b = state.run.buildings[state.run.buildings.length - 1];
	if (recipe === null) b.recipe = null;
	b.pause = pause;
	b.spark = spark;
	return true;
};

// Buys one more of building `index`'s type, recipe and floor (GDD 4.3), with
// no downtime or spark.
export const duplicateBuilding = (state: State, index: number): boolean => {
	const b = state.run.buildings[index];
	return !!b && restoreBuilding(state, { ...b, pause: 0, spark: 0 });
};

// Removes building `index` and refunds the price to rebuild it,
// nextCost(owned − 1), in full even above a cap (GDD 4.3).
export const removeBuilding = (state: State, index: number): boolean => {
	const b = state.run.buildings[index];
	const row = b && balance.buildings.find((r) => r.building === b.type);
	if (!row) return false;
	const owned = state.run.buildings.filter((o) => o.type === b.type).length;
	state.run.buildings.splice(index, 1);
	const stock = state.run.stock;
	for (const c of nextCost(buildingCost(row), owned - 1))
		stock[c.resource] = (stock[c.resource] ?? 0) + c.qty;
	return true;
};
