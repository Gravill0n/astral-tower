import { describe, expect, it } from "vitest";
import { balance } from "../data/index.ts";
import { MAX_FLOOR_NAME, MAX_FLOORS, newGame } from "./state.ts";
import {
	buyFloor,
	FLOOR_ROW,
	floorUse,
	newBuilding,
	renameFloor,
	spaceOf,
} from "./tower.ts";
import { updateUnlocks } from "./unlocks.ts";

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

const floorRow = balance.buildings.find((b) => b.building === FLOOR_ROW);
if (!floorRow) throw new Error("no Tower floor row");
const frames = floorRow.costs[0];

// Fills floor 1 with space-1 Crucibles.
const fillFloor1 = (s: ReturnType<typeof newGame>) => {
	for (let i = 0; i < start; i++) s.run.buildings.push(newBuilding("Crucible"));
};

describe("buyFloor (gdd 4.1, 3.2)", () => {
	it("is locked until floor 1 is full, then floor 2 unlocks Apprentice quarters and floor 3 the Dock", () => {
		const s = newGame(0);
		s.run.stock[frames.resource] = 1e9;
		expect(buyFloor(s)).toBe(false);
		fillFloor1(s);
		updateUnlocks(s);
		expect(buyFloor(s)).toBe(true);
		expect(s.unlocked).toContain(`buildings/${FLOOR_ROW}`);
		expect(s.run.floors).toEqual(["", ""]);
		expect(s.unlocked).toContain("buildings/Apprentice quarters");
		expect(s.unlocked).not.toContain("buildings/Dock");
		expect(buyFloor(s)).toBe(true);
		expect(s.unlocked).toContain("buildings/Dock");
	});

	it("costs the Tower floor row × growth^(floors − 1)", () => {
		const s = newGame(0);
		s.unlocked.push(`buildings/${FLOOR_ROW}`);
		s.run.floors.push("", "");
		const price = Math.round(frames.qty * floorRow.growth ** 2);
		s.run.stock[frames.resource] = price;
		expect(buyFloor(s)).toBe(true);
		expect(s.run.stock[frames.resource]).toBe(0);
		expect(s.run.floors).toHaveLength(4);
	});

	it("refuses without the unlock, the Floor frames or past MAX_FLOORS, state unchanged", () => {
		const s = newGame(0);
		s.run.stock[frames.resource] = 1e9;
		const before = structuredClone(s);
		expect(buyFloor(s)).toBe(false);
		expect(s).toEqual(before);

		const poor = newGame(0);
		poor.unlocked.push(`buildings/${FLOOR_ROW}`);
		const poorBefore = structuredClone(poor);
		expect(buyFloor(poor)).toBe(false);
		expect(poor).toEqual(poorBefore);

		s.unlocked.push(`buildings/${FLOOR_ROW}`);
		s.run.floors = Array(MAX_FLOORS).fill("");
		s.run.stock[frames.resource] = Number.MAX_VALUE;
		expect(buyFloor(s)).toBe(false);
		expect(s.run.floors).toHaveLength(MAX_FLOORS);
	});
});

describe("renameFloor (gdd 4.1)", () => {
	it("trims the name and stores it on that floor", () => {
		const s = newGame(0);
		s.run.floors.push("");
		expect(renameFloor(s, 2, "  Forge  ")).toBe(true);
		expect(s.run.floors).toEqual(["", "Forge"]);
	});

	it("caps the name at MAX_FLOOR_NAME without splitting a character", () => {
		const s = newGame(0);
		expect(renameFloor(s, 1, "x".repeat(MAX_FLOOR_NAME + 10))).toBe(true);
		expect(s.run.floors[0]).toBe("x".repeat(MAX_FLOOR_NAME));
		renameFloor(s, 1, `${"x".repeat(MAX_FLOOR_NAME - 1)}🌟`);
		expect(s.run.floors[0]).toBe("x".repeat(MAX_FLOOR_NAME - 1));
	});

	it("resets to the default when empty", () => {
		const s = newGame(0);
		renameFloor(s, 1, "Forge");
		expect(renameFloor(s, 1, "   ")).toBe(true);
		expect(s.run.floors[0]).toBe("");
	});

	it("refuses Orbit and floors not built", () => {
		const s = newGame(0);
		for (const i of [0, 2, -1, 1.5, Number.NaN])
			expect(renameFloor(s, i, "Forge")).toBe(false);
		expect(s.run.floors).toEqual([""]);
	});
});
