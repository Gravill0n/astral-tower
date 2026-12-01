import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { balance } from "../data/index.ts";
import { apprentices } from "./apprentices.ts";
import { phaseAt } from "./clock.ts";
import { buildingCost, buyBuilding, nextCost } from "./cost.ts";
import { manaFlow } from "./mana.ts";
import { cap } from "./production.ts";
import { loadSave } from "./save.ts";
import {
	MAX_FLOOR_NAME,
	MAX_FLOORS,
	newGame,
	type State,
	TICK,
} from "./state.ts";
import { step } from "./step.ts";
import {
	buyFloor,
	duplicateBuilding,
	FLOOR_ROW,
	floorSpace,
	floorUse,
	isInert,
	LIVE_MODULES,
	moveBuilding,
	newBuilding,
	removeBuilding,
	renameFloor,
	restoreBuilding,
	setRecipe,
	spaceOf,
	stepDown,
	stepUp,
} from "./tower.ts";
import { updateUnlocks } from "./unlocks.ts";
import { shellView } from "./view.ts";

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

const downtime = balance.globals["Switch or move downtime"].value;
const DRILL = "Star Drill";
const EMBER = "Mine Ember ore";
const FROST = "Mine Frost ore";

// Drills on Ember ore with both Ember and Frost recipes open.
const drills = (n: number, recipe: string | null = EMBER) => {
	const s = newGame(0);
	s.unlocked.push(`recipes/${EMBER}`, `recipes/${FROST}`);
	for (let i = 0; i < n; i++) s.run.buildings.push(newBuilding(DRILL, recipe));
	return s;
};

describe("setRecipe (gdd 4.3, 5.3)", () => {
	it("switching onto a recipe starts the downtime", () => {
		const s = drills(1);
		expect(setRecipe(s, 0, FROST)).toBe(true);
		expect(s.run.buildings[0]).toMatchObject({
			recipe: FROST,
			pause: downtime,
		});
	});

	it("going from Idle onto a recipe starts the downtime too", () => {
		const s = drills(1, null);
		expect(setRecipe(s, 0, EMBER)).toBe(true);
		expect(s.run.buildings[0].pause).toBe(downtime);
	});

	it("Idle takes effect at once", () => {
		const s = drills(1);
		expect(setRecipe(s, 0, null)).toBe(true);
		expect(s.run.buildings[0]).toMatchObject({ recipe: null, pause: 0 });
	});

	it("the current recipe is a no-op with no downtime", () => {
		const s = drills(1);
		expect(setRecipe(s, 0, EMBER)).toBe(true);
		expect(s.run.buildings[0].pause).toBe(0);
	});

	it("refuses another type's recipe, a locked or unknown recipe and a bad index", () => {
		const s = drills(1);
		s.unlocked.push("recipes/Emberbrass");
		const before = structuredClone(s);
		expect(setRecipe(s, 0, "Emberbrass")).toBe(false);
		expect(setRecipe(s, 0, "Mine Glimmer ore")).toBe(false);
		expect(setRecipe(s, 0, "Nope")).toBe(false);
		for (const i of [1, -1, 0.5, Number.NaN])
			expect(setRecipe(s, i, FROST)).toBe(false);
		expect(s).toEqual(before);
	});
});

describe("stepDown / stepUp (gdd 5.3)", () => {
	it("− moves the most recently placed building on the recipe to Idle", () => {
		const s = drills(3);
		expect(stepDown(s, EMBER)).toBe(true);
		expect(s.run.buildings.map((b) => b.recipe)).toEqual([EMBER, EMBER, null]);
		expect(s.run.buildings[2].pause).toBe(0);
	});

	it("+ takes an Idle building of that type onto the recipe, with downtime", () => {
		const s = drills(2);
		s.run.buildings[0].recipe = null;
		expect(stepUp(s, DRILL, FROST)).toBe(true);
		expect(s.run.buildings[0]).toMatchObject({
			recipe: FROST,
			pause: downtime,
		});
	});

	it("refuses with nothing to move or a recipe of another type, state untouched", () => {
		const s = drills(1);
		s.unlocked.push("recipes/Emberbrass");
		const before = structuredClone(s);
		expect(stepDown(s, FROST)).toBe(false);
		expect(stepUp(s, DRILL, FROST)).toBe(false);
		expect(s).toEqual(before);
		s.run.buildings[0].recipe = null;
		const idle = structuredClone(s);
		expect(stepUp(s, DRILL, "Emberbrass")).toBe(false);
		expect(stepUp(s, "Crucible", EMBER)).toBe(false);
		expect(s).toEqual(idle);
	});

	it("keeps the section total equal to buildings owned", () => {
		const s = drills(4);
		stepDown(s, EMBER);
		stepDown(s, EMBER);
		stepUp(s, DRILL, FROST);
		const on = (r: string | null) =>
			s.run.buildings.filter((b) => b.recipe === r).length;
		expect([on(EMBER), on(FROST), on(null)]).toEqual([2, 1, 1]);
	});
});

const CRUCIBLE = "Crucible";
const crucibleRow = balance.buildings.find((b) => b.building === CRUCIBLE);
if (!crucibleRow) throw new Error("no Crucible row");

// n Crucibles on floor 1 and a second, empty floor; Crucibles unlocked.
const crucibles = (n: number) => {
	const s = newGame(0);
	s.run.floors.push("");
	s.unlocked.push(`buildings/${CRUCIBLE}`, "recipes/Emberbrass");
	for (let i = 0; i < n; i++)
		s.run.buildings.push(newBuilding(CRUCIBLE, "Emberbrass"));
	return s;
};

describe("moveBuilding (gdd 4.3)", () => {
	it("moves to a floor with room and starts the downtime", () => {
		const s = crucibles(1);
		expect(moveBuilding(s, 0, 2)).toBe(true);
		expect(s.run.buildings[0]).toMatchObject({ floor: 2, pause: downtime });
	});

	it("refuses a full, unbuilt or same floor, Orbit and a bad index, state untouched", () => {
		const s = crucibles(1);
		for (let i = 0; i < floorSpace(2); i++)
			s.run.buildings.push({ ...newBuilding(CRUCIBLE), floor: 2 });
		s.run.buildings.push(newBuilding(DRILL, EMBER));
		const drill = s.run.buildings.length - 1;
		const before = structuredClone(s);
		for (const f of [2, 3, 1, 0, -1, 1.5, Number.NaN])
			expect(moveBuilding(s, 0, f)).toBe(false);
		expect(moveBuilding(s, drill, 1)).toBe(false);
		expect(moveBuilding(s, 99, 2)).toBe(false);
		expect(s).toEqual(before);
	});
});

describe("duplicateBuilding (gdd 4.3)", () => {
	it("builds the same type and recipe on the same floor at the normal cost", () => {
		const s = crucibles(1);
		s.run.buildings[0].floor = 2;
		const [c] = nextCost(buildingCost(crucibleRow), 1);
		s.run.stock[c.resource] = c.qty;
		expect(duplicateBuilding(s, 0)).toBe(true);
		expect(s.run.buildings[1]).toEqual({
			...newBuilding(CRUCIBLE, "Emberbrass"),
			floor: 2,
		});
		expect(s.run.stock[c.resource]).toBe(0);
	});

	it("starts with no downtime or spark, whatever the original has", () => {
		const s = crucibles(1);
		Object.assign(s.run.buildings[0], { pause: 5, spark: 3 });
		s.run.stock[crucibleRow.costs[0].resource] = 1e9;
		expect(duplicateBuilding(s, 0)).toBe(true);
		expect(s.run.buildings[1]).toMatchObject({ pause: 0, spark: 0 });
	});

	it("keeps an Idle building Idle", () => {
		const s = crucibles(1);
		s.run.buildings[0].recipe = null;
		s.run.stock[crucibleRow.costs[0].resource] = 1e9;
		expect(duplicateBuilding(s, 0)).toBe(true);
		expect(s.run.buildings[1].recipe).toBeNull();
	});

	it("refuses without space, stock or a valid index, state untouched", () => {
		const poor = crucibles(1);
		const poorBefore = structuredClone(poor);
		expect(duplicateBuilding(poor, 0)).toBe(false);
		expect(duplicateBuilding(poor, 5)).toBe(false);
		expect(poor).toEqual(poorBefore);

		const full = crucibles(start);
		full.run.stock[crucibleRow.costs[0].resource] = 1e9;
		const fullBefore = structuredClone(full);
		expect(duplicateBuilding(full, 0)).toBe(false);
		expect(full).toEqual(fullBefore);
	});
});

describe("removeBuilding (gdd 4.3)", () => {
	it("refunds the price to rebuild, so remove then rebuild changes no stock", () => {
		const s = crucibles(3);
		s.run.buildings[1].floor = 2;
		const [c] = nextCost(buildingCost(crucibleRow), 2);
		s.run.stock[c.resource] = 7;
		expect(removeBuilding(s, 1)).toBe(true);
		expect(s.run.buildings).toHaveLength(2);
		expect(s.run.stock[c.resource]).toBe(7 + c.qty);
		expect(buyBuilding(s, CRUCIBLE, 1, { floor: 2 })).toBe(true);
		expect(s.run.stock[c.resource]).toBe(7);
	});

	it("refunds in full above the cap", () => {
		const s = crucibles(1);
		const [c] = nextCost(buildingCost(crucibleRow), 0);
		s.run.stock[c.resource] = cap(s, c.resource);
		expect(removeBuilding(s, 0)).toBe(true);
		expect(s.run.stock[c.resource]).toBe(cap(s, c.resource) + c.qty);
	});

	it("Undo after Remove keeps the remaining downtime and spark (gdd 4.3, 12.5)", () => {
		const s = drills(1);
		s.unlocked.push(`buildings/${DRILL}`);
		expect(setRecipe(s, 0, FROST)).toBe(true);
		s.run.buildings[0].spark = 7;
		const gone = { ...s.run.buildings[0] };
		expect(gone.pause).toBe(downtime);
		expect(removeBuilding(s, 0)).toBe(true);
		expect(restoreBuilding(s, gone)).toBe(true);
		expect(s.run.buildings.at(-1)).toEqual(gone);
	});

	it("refuses a bad index, state untouched", () => {
		const s = crucibles(1);
		const before = structuredClone(s);
		for (const i of [1, -1, 0.5, Number.NaN])
			expect(removeBuilding(s, i)).toBe(false);
		expect(s).toEqual(before);
	});
});

const GARDEN_BED = "Garden bed";
const COMPOSTER = "Composter";
const DOCK = "Dock";
const RICH_SOIL = "Rich soil";

// Three floors, two running drills, and stock for any inert building.
const inertBase = () => {
	const s = newGame(0);
	s.run.floors.push("", "");
	s.unlocked.push(
		`recipes/${EMBER}`,
		...[GARDEN_BED, COMPOSTER, DOCK].map((t) => `buildings/${t}`),
	);
	s.run.buildings.push(newBuilding(DRILL, EMBER), newBuilding(DRILL, EMBER));
	Object.assign(s.run.stock, {
		"Ember ore": 50,
		"Star slag": 150,
		Planter: 5,
		Emberbrass: 100,
		Frostglass: 50,
		Runeplates: 80,
		"Charm coils": 30,
	});
	return s;
};

describe("inert later-module buildings (gdd 4.2, user decision)", () => {
	it("reads inert-ness from the Buildings module column", () => {
		for (const b of balance.buildings)
			expect(isInert(b.building)).toBe(!LIVE_MODULES.includes(b.module));
		expect(isInert(GARDEN_BED)).toBe(true);
		expect(isInert(CRUCIBLE)).toBe(false);
	});

	it.each([GARDEN_BED, COMPOSTER, DOCK])(
		"a %s takes space and raises its next cost but stays Idle",
		(type) => {
			const s = inertBase();
			const row = balance.buildings.find((b) => b.building === type);
			if (!row) throw new Error(`no ${type} row`);
			const used = floorUse(s)[0].used;
			expect(buyBuilding(s, type, 1, { recipe: RICH_SOIL })).toBe(true);
			const b = s.run.buildings[2];
			expect(b.recipe).toBeNull();
			expect(floorUse(s)[0].used).toBe(used + spaceOf(type));
			expect(s.run.stock[row.costs[0].resource]).toBe(
				inertBase().run.stock[row.costs[0].resource] -
					nextCost(buildingCost(row), 0)[0].qty,
			);
			s.unlocked.push(`recipes/${RICH_SOIL}`);
			const before = structuredClone(s);
			expect(setRecipe(s, 2, RICH_SOIL)).toBe(false);
			expect(stepUp(s, type, RICH_SOIL)).toBe(false);
			expect(s).toEqual(before);
		},
	);

	it.each([GARDEN_BED, COMPOSTER, DOCK])(
		"after 60 ticks a %s changes nothing but floor space",
		(type) => {
			const without = inertBase();
			const withIt = inertBase();
			expect(buyBuilding(withIt, type, 1)).toBe(true);
			withIt.run.stock = structuredClone(without.run.stock); // refund the cost
			step(without, 60 * TICK);
			step(withIt, 60 * TICK);
			expect(withIt.run.stock).toEqual(without.run.stock);
			expect(withIt.run.stock[RICH_SOIL]).toBeUndefined();
			expect(withIt.run.produced).toEqual(without.run.produced);
			expect(apprentices(withIt)).toEqual(apprentices(without));
			// Floor space includes the floor stack's chips and cells.
			const view = (s: State) => {
				const v = shellView(s);
				return { ...v, space: null, tower: { ...v.tower, floors: null } };
			};
			expect(view(withIt)).toEqual(view(without));
		},
	);

	it("module gates follow only their own unlock keys", () => {
		const s = inertBase();
		s.run.floors = [""];
		s.unlocked = [`recipes/${EMBER}`, "buildings/Apprentice quarters"];
		s.run.floors.push("");
		Object.assign(s.run.stock, { Runeplates: 1000, Lenses: 100 });
		const nav = () => shellView(s).nav;
		expect(nav().gardens.status).toBe("locked");
		expect(buyBuilding(s, "Apprentice quarters", 1)).toBe(true);
		expect(nav().gardens.status).toBe("open");
		expect(nav().guild.status).toBe("locked");
		for (const type of [GARDEN_BED, COMPOSTER]) {
			s.run.stock["Star slag"] = 150;
			updateUnlocks(s);
			const before = nav();
			expect(buyBuilding(s, type, 1)).toBe(true);
			expect(nav()).toEqual(before);
		}
		s.run.floors.push("");
		updateUnlocks(s);
		expect(nav().guild.status).toBe("open");
		const before = nav();
		expect(buyBuilding(s, DOCK, 1)).toBe(true);
		expect(nav()).toEqual(before);
	});

	it("caps Docks at Max Docks, state untouched", () => {
		const max = balance.globals["Max Docks"].value;
		const s = inertBase();
		Object.assign(s.run.stock, { Runeplates: 1e6, "Charm coils": 1e6 });
		expect(buyBuilding(s, DOCK, max + 1)).toBe(false);
		expect(buyBuilding(s, DOCK, max)).toBe(true);
		const before = structuredClone(s);
		expect(buyBuilding(s, DOCK, 1)).toBe(false);
		expect(duplicateBuilding(s, 2)).toBe(false);
		expect(s).toEqual(before);
	});

	it("moves, duplicates and removes as usual", () => {
		const s = inertBase();
		expect(buyBuilding(s, GARDEN_BED, 1)).toBe(true);
		expect(moveBuilding(s, 2, 2)).toBe(true);
		expect(duplicateBuilding(s, 2)).toBe(true);
		expect(s.run.buildings[3]).toMatchObject({ recipe: null, floor: 2 });
		expect(removeBuilding(s, 3)).toBe(true);
		expect(s.run.buildings).toHaveLength(3);
	});

	it("the Garden bed in the v2 two-floor fixture loads and draws nothing", () => {
		const text = readFileSync(
			new URL("./saves/v2-two-floors.json", import.meta.url),
			"utf8",
		);
		const loaded = loadSave(text);
		if (!loaded.ok) throw new Error(loaded.error);
		const s = loaded.state;
		expect(s.run.buildings.some((b) => b.type === GARDEN_BED)).toBe(true);
		const bare = structuredClone(s);
		bare.run.buildings = bare.run.buildings.filter(
			(b) => b.type !== GARDEN_BED,
		);
		const phase = phaseAt(s.time);
		expect(manaFlow(s, phase)).toEqual(manaFlow(bare, phase));
		expect(apprentices(s)).toEqual(apprentices(bare));
	});
});
