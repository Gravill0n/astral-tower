// Floors and placement (GDD 4.1). Floor 0 is Orbit: space-0 buildings only,
// no space limit. Floors 1…n hold everything else.
import { balance } from "../data/index.ts";
import type { Building } from "./state.ts";

const floorRow = balance.buildings.find((b) => b.building === "Tower floor");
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
