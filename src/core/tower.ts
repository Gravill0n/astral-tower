// Floors and placement (GDD 4.1). Floor 0 is Orbit: space-0 buildings only,
// no space limit. Floors 1…n hold everything else.
import { balance } from "../data/index.ts";
import type { Building, State } from "./state.ts";

// A sheet row for buying floors, not a placed building.
export const FLOOR_ROW = "Tower floor";
const floorRow = balance.buildings.find((b) => b.building === FLOOR_ROW);
if (!floorRow?.provides)
	throw new Error("Buildings: Tower floor has no provides");
const laterFloorSpace = floorRow.provides;

// Space of floor n ≥ 1.
export const floorSpace = (floor: number): number =>
	floor === 1 ? balance.globals["Starting floor space"].value : laterFloorSpace;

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
