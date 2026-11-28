import { describe, expect, it } from "vitest";
import { balance } from "../data/index.ts";
import { newGame } from "./state.ts";
import { floorUse, newBuilding, spaceOf } from "./tower.ts";

const start = balance.globals["Starting floor space"].value;
const later = balance.buildings.find(
	(b) => b.building === "Tower floor",
)?.provides;

describe("floorUse (gdd 4.1)", () => {
	it("gives floor 1 the starting space and later floors the Tower floor's", () => {
		const s = newGame(0);
		s.run.floors.push("", "");
		expect(floorUse(s)).toEqual([
			{ used: 0, total: start },
			{ used: 0, total: later },
			{ used: 0, total: later },
		]);
	});

	it("counts each building's space on its own floor and leaves Orbit out", () => {
		const s = newGame(0);
		s.run.floors.push("");
		s.run.buildings.push(newBuilding("Star Drill"));
		s.run.buildings.push({ ...newBuilding("Crucible"), floor: 2 });
		s.run.buildings.push({ ...newBuilding("Runewright's Bench"), floor: 2 });
		expect(floorUse(s).map((f) => f.used)).toEqual([
			0,
			spaceOf("Crucible") + spaceOf("Runewright's Bench"),
		]);
	});
});
