import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { balance } from "../data/index.ts";
import { MilestoneSchema } from "../data/unlock.ts";
import names from "./names-v1.json";
import {
	exportSave,
	loadSave,
	MAX_SAVE_LENGTH,
	migrate,
	saveToString,
} from "./save.ts";
import {
	MAX_BUILDINGS,
	MAX_FLOORS,
	newGame,
	SAVE_VERSION,
	type State,
	TICK,
} from "./state.ts";
import { step } from "./step.ts";
import { UNLOCK_KEYS } from "./unlocks.ts";

const recipe = balance.recipes[0];
const otherRecipe = balance.recipes.find((r) => r.building !== recipe.building);
const resource = balance.resources[0].resource;
const upgrade = balance.upgrades[0].upgrade;
const steadyHands = balance.upgrades.find((u) => u.upgrade === "Steady hands");
if (!steadyHands) throw new Error("Upgrades: no Steady hands");
const g = balance.globals;
const spaceOf = (type: string) =>
	balance.buildings.find((b) => b.building === type)?.space ?? 0;
const floor = spaceOf(recipe.building) === 0 ? 0 : 1;
const CRUCIBLE = "Crucible";
const DRILL = "Star Drill";
const placed = (type: string, at: number) => ({
	type,
	recipe: null,
	floor: at,
	pause: 0,
	spark: 0,
});

const populated = (): State => {
	const state = newGame(1_700_000_000_000);
	state.unlocked.push(`buildings/${recipe.building}`);
	state.run.elapsed = 1234;
	state.run.stock[resource] = 12.5;
	state.run.buildings.push(
		{ type: recipe.building, recipe: recipe.recipe, floor, pause: 5, spark: 0 },
		{ type: recipe.building, recipe: null, floor, pause: 0, spark: 2 },
	);
	state.run.floors = ["Terrace", ""];
	state.run.surge = 42.5;
	state.run.sparks = 3;
	state.run.upgrades[upgrade] = 2;
	state.run.produced[resource] = 40.25;
	state.run.produced.Mana = 300;
	state.run.handMined[resource] = 7;
	state.run.milestones.manaShortage = true;
	state.run.jarMana = 10;
	state.run.recruited = 1;
	state.run.recruitQueue = 2;
	state.run.recruitProgress = 3.5;
	return state;
};

// A valid save with one edit applied to its parsed JSON.
const tampered = (edit: (raw: { run: Record<string, unknown> }) => void) => {
	const raw = JSON.parse(saveToString(populated()));
	edit(raw);
	return JSON.stringify(raw);
};

const expectRejected = (text: string) => {
	const result = loadSave(text);
	expect(result.ok).toBe(false);
	if (!result.ok) expect(result.error).toMatch(/\S/);
};

describe("save round trip", () => {
	it.each([
		["new game", () => newGame(0)],
		["populated", populated],
		[
			"the v2 two-floor fixture",
			() =>
				JSON.parse(
					readFileSync(
						new URL("./saves/v2-two-floors.json", import.meta.url),
						"utf8",
					),
				) as State,
		],
	])("%s survives saveToString and exportSave", (_, make) => {
		const state = make();
		expect(loadSave(saveToString(state))).toEqual({ ok: true, state });
		expect(loadSave(exportSave(state))).toEqual({ ok: true, state });
	});

	it("exports base64 of UTF-8 JSON", () => {
		const state = populated();
		const text = exportSave(state);
		expect(text).toMatch(/^[A-Za-z0-9+/]+=*$/);
		expect(Buffer.from(text, "base64").toString("utf8")).toBe(
			saveToString(state),
		);
	});

	it("accepts surrounding whitespace in a pasted string", () => {
		const state = populated();
		expect(loadSave(`  ${exportSave(state)}\n`)).toEqual({ ok: true, state });
		expect(loadSave(`\n${saveToString(state)} `)).toEqual({ ok: true, state });
	});
});

describe("loadSave rejects hostile input without throwing", () => {
	it.each([
		["empty", ""],
		["not JSON", "{nope"],
		["garbage base64", "@@@not*base64@@@"],
		["base64 of non-JSON", btoa("hello")],
		["base64 of invalid UTF-8", btoa("\xff\xfe{}")],
		["JSON null", "null"],
		["JSON array", "[]"],
		["JSON number", "42"],
	])("%s", (_, text) => expectRejected(text));

	it("rejects a non-string", () => {
		expect(loadSave(undefined as unknown as string).ok).toBe(false);
	});

	it("rejects input over the size limit before parsing", () => {
		const big = saveToString(populated()).padEnd(MAX_SAVE_LENGTH + 1, " ");
		expect(loadSave(big)).toEqual({ ok: false, error: expect.any(String) });
	});

	it("rejects a version newer than SAVE_VERSION", () => {
		const raw = JSON.parse(saveToString(newGame(0)));
		raw.version = SAVE_VERSION + 1;
		const result = loadSave(JSON.stringify(raw));
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error).toMatch(/newer/);
		expect(result).toMatchObject({ newer: true });
	});

	it.each([
		[
			"__proto__ in a record",
			'"stock":{}',
			'"stock":{"__proto__":{"polluted":1}}',
		],
		[
			"__proto__ at the top",
			'{"version"',
			'{"__proto__":{"polluted":1},"version"',
		],
	])("rejects %s", (_, from, to) => {
		const text = saveToString(newGame(0)).replace(from, to);
		expect(text).toContain("__proto__");
		expectRejected(text);
		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
	});

	it.each([
		[
			"constructor key",
			(r) => Object.assign(r.run.stock as object, { constructor: 1 }),
		],
		[
			"unknown resource",
			(r) => Object.assign(r.run.stock as object, { Unobtainium: 1 }),
		],
		[
			"unknown produced key",
			(r) => Object.assign(r.run.produced as object, { Nope: 1 }),
		],
		[
			"unknown upgrade",
			(r) => Object.assign(r.run.upgrades as object, { Nope: 1 }),
		],
		[
			"unknown milestone",
			(r) => Object.assign(r.run.milestones as object, { nope: true }),
		],
		[
			"milestone not true",
			(r) => Object.assign(r.run.milestones as object, { manaShortage: false }),
		],
		[
			"unknown building",
			(r) => {
				r.run.buildings = [{ type: "Nope", recipe: null }];
			},
		],
		[
			"unknown recipe",
			(r) => {
				r.run.buildings = [{ type: recipe.building, recipe: "Nope" }];
			},
		],
		[
			"recipe of another building",
			(r) => {
				r.run.buildings = [
					{ type: recipe.building, recipe: otherRecipe?.recipe },
				];
			},
		],
		[
			"inert building with a recipe",
			(r) => {
				r.run.buildings = [{ ...placed("Composter", 1), recipe: "Rich soil" }];
			},
		],
		[
			"extra building field",
			(r) => {
				r.run.buildings = [{ type: recipe.building, recipe: null, x: 1 }];
			},
		],
		[
			"extra run field",
			(r) => {
				r.run.cheat = 1;
			},
		],
		[
			"missing run field",
			(r) => {
				delete r.run.stock;
			},
		],
		[
			"negative stock",
			(r) => Object.assign(r.run.stock as object, { [resource]: -1 }),
		],
		[
			"string stock",
			(r) => Object.assign(r.run.stock as object, { [resource]: "1" }),
		],
		[
			"non-integer upgrade level",
			(r) => Object.assign(r.run.upgrades as object, { [upgrade]: 1.5 }),
		],
		[
			"non-integer recruited",
			(r) => {
				r.run.recruited = 0.5;
			},
		],
		[
			"negative recruit queue",
			(r) => {
				r.run.recruitQueue = -1;
			},
		],
		[
			"null jar mana",
			(r) => {
				r.run.jarMana = null;
			},
		],
		[
			"buildings not an array",
			(r) => {
				r.run.buildings = {};
			},
		],
	] satisfies [string, (raw: { run: Record<string, unknown> }) => void][])(
		"rejects %s",
		(_, edit) => expectRejected(tampered(edit)),
	);

	it("rejects an infinite number (1e999 parses to Infinity)", () => {
		expectRejected(
			saveToString(newGame(0)).replace('"jarMana":0', '"jarMana":1e999'),
		);
	});

	it.each([
		["negative", -TICK],
		["not a whole tick", TICK + 1],
		["a string", "0"],
	])("rejects a time that is %s", (_, time) => {
		const raw = JSON.parse(saveToString(newGame(0)));
		raw.time = time;
		expectRejected(JSON.stringify(raw));
	});

	it.each([
		[
			"recruit progress over Recruit time",
			(r) => {
				r.run.recruitProgress = balance.globals["Recruit time"].value + 1;
			},
		],
		[
			"overchannel below 100%",
			(r) => {
				r.run.overchannel = 0.5;
			},
		],
		[
			"overchannel over Overchannel max",
			(r) => {
				r.run.overchannel = balance.globals["Overchannel max"].value + 0.01;
			},
		],
		[
			"more than MAX_BUILDINGS buildings",
			(r) => {
				r.run.buildings = Array.from({ length: MAX_BUILDINGS + 1 }, () => ({
					type: recipe.building,
					recipe: null,
				}));
			},
		],
	] satisfies [string, (raw: { run: Record<string, unknown> }) => void][])(
		"rejects %s",
		(_, edit) => expectRejected(tampered(edit)),
	);

	it("rejects a time past the largest valid Date", () => {
		const raw = JSON.parse(saveToString(newGame(0)));
		raw.time = 8.64e15 + TICK;
		expectRejected(JSON.stringify(raw));
		raw.time = 8.64e15;
		expect(loadSave(JSON.stringify(raw)).ok).toBe(true);
	});

	it("keeps the error short for a save with thousands of issues", () => {
		const text = tampered((r) => {
			r.run.buildings = Array.from({ length: 30_000 }, () => ({ type: "?" }));
		});
		expect(text.length).toBeLessThan(MAX_SAVE_LENGTH);
		const result = loadSave(text);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error.length).toBeLessThanOrEqual(400);
	});

	it("clamps an upgrade level over its maxLevel to maxLevel", () => {
		const text = tampered((r) =>
			Object.assign(r.run.upgrades as object, {
				[steadyHands.upgrade]: steadyHands.maxLevel + 1,
			}),
		);
		const result = loadSave(text);
		if (!result.ok) throw new Error(result.error);
		expect(result.state.run.upgrades[steadyHands.upgrade]).toBe(
			steadyHands.maxLevel,
		);
	});

	it("accepts an upgrade at exactly its maxLevel", () => {
		const text = tampered((r) =>
			Object.assign(r.run.upgrades as object, {
				[steadyHands.upgrade]: steadyHands.maxLevel,
			}),
		);
		expect(loadSave(text).ok).toBe(true);
	});

	it("rejects an extra top-level field", () => {
		const raw = JSON.parse(saveToString(newGame(0)));
		raw.extra = 1;
		expectRejected(JSON.stringify(raw));
	});

	it("rejects unlocked that is not a string list", () => {
		const raw = JSON.parse(saveToString(newGame(0)));
		raw.unlocked = [1];
		expectRejected(JSON.stringify(raw));
	});

	it("rejects an unknown unlock key", () => {
		const raw = JSON.parse(saveToString(newGame(0)));
		raw.unlocked = ["buildings/Nope"];
		expectRejected(JSON.stringify(raw));
	});
});

describe("saveToString", () => {
	it.each([
		["NaN", Number.NaN],
		["Infinity", Number.POSITIVE_INFINITY],
	])("throws on %s instead of writing an unloadable save", (_, bad) => {
		const state = populated();
		state.run.jarMana = bad;
		expect(() => saveToString(state)).toThrow(/not finite/);
	});
});

// names-v1.json freezes every sheet name a v1 save can hold. A rename or
// removal in the sheet would make old saves fail to load.
describe("save-relevant names (frozen v1 snapshot)", () => {
	const fix =
		"a sheet rename/removal breaks old saves: bump SAVE_VERSION, add a migration, then update src/core/names-v1.json";
	const missing = (frozen: string[], now: string[]) =>
		frozen.filter((n) => !now.includes(n));

	it.each([
		["resources", names.resources, balance.resources.map((r) => r.resource)],
		["buildings", names.buildings, balance.buildings.map((b) => b.building)],
		["upgrades", names.upgrades, balance.upgrades.map((u) => u.upgrade)],
		["milestones", names.milestones, MilestoneSchema.options],
		["unlock keys", names.unlockKeys, UNLOCK_KEYS],
	])("still has every frozen %s", (_, frozen, now) => {
		expect(missing(frozen, now), fix).toEqual([]);
	});

	it("still has every frozen recipe on the same building", () => {
		const now = Object.fromEntries(
			balance.recipes.map((r) => [r.recipe, r.building]),
		);
		const changed = Object.entries(names.recipes).filter(
			([r, b]) => now[r] !== b,
		);
		expect(changed, fix).toEqual([]);
	});
});

describe("save versions (GDD 11.3)", () => {
	const savesDir = new URL("./saves/", import.meta.url);
	const fixtures = readdirSync(savesDir).filter((f) => f.endsWith(".json"));

	it("has fixtures, starting with the v1 new game", () => {
		expect(fixtures).toContain("v1-new-game.json");
	});

	it.each(fixtures)("loads frozen fixture %s", (file) => {
		const result = loadSave(readFileSync(new URL(file, savesDir), "utf8"));
		expect(result).toMatchObject({ ok: true });
	});

	const current = fixtures.filter(
		(f) =>
			JSON.parse(readFileSync(new URL(f, savesDir), "utf8")).version ===
			SAVE_VERSION,
	);

	it("has fixtures at SAVE_VERSION", () => {
		expect(current.length).toBeGreaterThan(0);
	});

	it.each(current)(
		"loads %s unchanged and plays 60 s with no negative stock",
		(file) => {
			const text = readFileSync(new URL(file, savesDir), "utf8");
			const result = loadSave(text);
			if (!result.ok) throw new Error(result.error);
			expect(result.state).toEqual(JSON.parse(text));
			step(result.state, result.state.time + 60_000);
			for (const [name, qty] of Object.entries(result.state.run.stock))
				expect(qty, name).toBeGreaterThanOrEqual(0);
		},
	);

	it.each(fixtures)(
		"%s still saves to a loadable string after 60 s of play",
		(file) => {
			const result = loadSave(readFileSync(new URL(file, savesDir), "utf8"));
			if (!result.ok) throw new Error(result.error);
			step(result.state, result.state.time + 60_000);
			const again = loadSave(saveToString(result.state));
			if (!again.ok) throw new Error(again.error);
		},
	);

	// Synthetic previous shape: the same save before `recruited` existed.
	const PREV = SAVE_VERSION - 1;
	const older = (version = PREV) => {
		const raw = JSON.parse(saveToString(populated()));
		raw.version = version;
		delete raw.run.recruited;
		return raw;
	};
	const addRecruited = (raw: unknown) => {
		const r = raw as { version: number; run: Record<string, unknown> };
		return { ...r, version: SAVE_VERSION, run: { ...r.run, recruited: 1 } };
	};

	it("migrate runs each step in version order", () => {
		const order: number[] = [];
		const steps = {
			[PREV]: (raw: unknown) => {
				order.push(PREV);
				return raw;
			},
		};
		migrate({ version: PREV }, steps);
		migrate({ version: SAVE_VERSION }, steps);
		expect(order).toEqual([PREV]);
	});

	it("migrate chains steps oldest first, each fed the previous output", () => {
		const order: number[] = [];
		const fromA = { version: PREV, by: "a" };
		let bGot: unknown;
		const steps = {
			[PREV - 1]: () => {
				order.push(PREV - 1);
				return fromA;
			},
			[PREV]: (raw: unknown) => {
				order.push(PREV);
				bGot = raw;
				return { version: SAVE_VERSION };
			},
		};
		expect(migrate({ version: PREV - 1 }, steps)).toEqual({
			version: SAVE_VERSION,
		});
		expect(order).toEqual([PREV - 1, PREV]);
		expect(bGot).toBe(fromA);
	});

	it("loads an old save through an injected migration", () => {
		expect(loadSave(JSON.stringify(older()), { [PREV]: addRecruited })).toEqual(
			{
				ok: true,
				state: populated(),
			},
		);
	});

	it("rejects an old save with no migration for its version", () => {
		expectRejected(JSON.stringify(older(0)));
	});

	it.each([
		[
			"throws",
			() => {
				throw new Error("boom");
			},
		],
		["yields invalid state", () => ({ version: SAVE_VERSION })],
		["forgets to bump the version", (raw: unknown) => raw],
	])("rejects when the migration %s", (_, step) => {
		const result = loadSave(JSON.stringify(older()), { [PREV]: step });
		expect(result.ok).toBe(false);
	});

	it.each([
		["missing", undefined],
		["not an integer", 0.5],
		["a string", "1"],
		["below 1", -1],
	])("rejects a version that is %s", (_, version) => {
		const raw = JSON.parse(saveToString(newGame(0)));
		raw.version = version;
		expectRejected(JSON.stringify(raw));
	});
});

describe("v1 to v2 migration (GDD 4.1, 11.3)", () => {
	const savesDir = new URL("./saves/", import.meta.url);
	const v1Files = readdirSync(savesDir).filter((f) => f.startsWith("v1-"));
	const floorSpace = (i: number) =>
		i === 1
			? balance.globals["Starting floor space"].value
			: (balance.buildings.find((b) => b.building === "Tower floor")
					?.provides ?? 0);

	it.each(v1Files)("packs %s onto floors, keeping type and recipe", (file) => {
		const raw = JSON.parse(readFileSync(new URL(file, savesDir), "utf8"));
		const result = loadSave(JSON.stringify(raw));
		if (!result.ok) throw new Error(result.error);
		const { run } = result.state;
		expect(
			run.buildings.map((b) => ({ type: b.type, recipe: b.recipe })),
		).toEqual(raw.run.buildings);
		expect(run.floors.length).toBeGreaterThanOrEqual(1);
		expect(run.floors.every((n) => n === "")).toBe(true);
		for (const b of run.buildings) {
			expect(b.floor === 0, b.type).toBe(spaceOf(b.type) === 0);
			expect([b.pause, b.spark]).toEqual([0, 0]);
		}
		run.floors.forEach((_, i) => {
			const used = run.buildings
				.filter((b) => b.floor === i + 1)
				.reduce((sum, b) => sum + spaceOf(b.type), 0);
			expect(used).toBeLessThanOrEqual(floorSpace(i + 1));
		});
		expect([run.surge, run.sparks]).toEqual([0, 0]);
	});

	it("adds free floors when floor 1 is too small, so nothing is lost", () => {
		const raw = JSON.parse(saveToString(newGame(0)));
		raw.version = 1;
		raw.run.buildings = [
			{ type: DRILL, recipe: null },
			...Array.from({ length: floorSpace(1) + 2 }, () => ({
				type: CRUCIBLE,
				recipe: null,
			})),
		];
		delete raw.run.floors;
		delete raw.run.surge;
		delete raw.run.sparks;
		const result = loadSave(JSON.stringify(raw));
		if (!result.ok) throw new Error(result.error);
		const { run } = result.state;
		expect(run.floors).toEqual(["", ""]);
		expect(run.buildings.map((b) => b.floor)).toEqual([
			0,
			...Array(floorSpace(1)).fill(1),
			2,
			2,
		]);
	});

	it("clears the recipe of an inert building, keeping type and floor", () => {
		const raw = JSON.parse(
			readFileSync(new URL("v1-new-game.json", savesDir), "utf8"),
		);
		raw.run.buildings.push({ type: "Composter", recipe: "Rich soil" });
		const result = loadSave(JSON.stringify(raw));
		if (!result.ok) throw new Error(result.error);
		expect(result.state.run.buildings.at(-1)).toMatchObject({
			type: "Composter",
			recipe: null,
			floor: 1,
		});
	});

	it("leaves a malformed v1 save for the schema to reject", () => {
		const raw = JSON.parse(saveToString(newGame(0)));
		raw.version = 1;
		raw.run.buildings = "nope";
		expectRejected(JSON.stringify(raw));
		expectRejected(JSON.stringify({ version: 1, run: null }));
	});
});

describe("v2 floor bounds (GDD 4.1)", () => {
	it.each([
		[
			"a building on a floor that does not exist",
			(r) => {
				r.run.buildings = [placed(CRUCIBLE, 3)];
			},
		],
		[
			"a non-integer floor",
			(r) => {
				r.run.buildings = [placed(CRUCIBLE, 0.5)];
			},
		],
		[
			"a Crucible on floor 0",
			(r) => {
				r.run.buildings = [placed(CRUCIBLE, 0)];
			},
		],
		[
			"a drill on floor 1",
			(r) => {
				r.run.buildings = [placed(DRILL, 1)];
			},
		],
		[
			"more space on a floor than it has",
			(r) => {
				r.run.buildings = Array.from(
					{ length: balance.globals["Starting floor space"].value + 1 },
					() => placed(CRUCIBLE, 1),
				);
			},
		],
		[
			"a floor name over 24 characters",
			(r) => {
				r.run.floors = ["x".repeat(25), ""];
			},
		],
		[
			"no floors",
			(r) => {
				r.run.floors = [];
				r.run.buildings = [];
			},
		],
		[
			"more than MAX_FLOORS floors",
			(r) => {
				r.run.floors = Array(MAX_FLOORS + 1).fill("");
			},
		],
		[
			"a negative pause",
			(r) => {
				r.run.buildings = [{ ...placed(CRUCIBLE, 1), pause: -1 }];
			},
		],
		[
			"a negative surge",
			(r) => {
				r.run.surge = -1;
			},
		],
		[
			"non-integer sparks",
			(r) => {
				r.run.sparks = 0.5;
			},
		],
	] satisfies [string, (raw: { run: Record<string, unknown> }) => void][])(
		"rejects %s",
		(_, edit) => expectRejected(tampered(edit)),
	);

	it("accepts a full floor and a 24-character name", () => {
		const text = tampered((r) => {
			r.run.floors = ["x".repeat(24)];
			r.run.buildings = Array.from(
				{ length: balance.globals["Starting floor space"].value },
				() => placed(CRUCIBLE, 1),
			);
		});
		expect(loadSave(text).ok).toBe(true);
	});

	const downtime = g["Switch or move downtime"].value;
	const sparkPause = g["Spark pause"].value;
	const meter = g["Surge meter size"].value;
	const timers = (pause: number, spark: number, surge: number) =>
		tampered((r) => {
			r.run.buildings = [{ ...placed(CRUCIBLE, 1), pause, spark }];
			r.run.surge = surge;
		});

	it.each([
		["just over their maxima", downtime + 1, sparkPause + 1, meter + 1],
		["at 1e300", 1e300, 1e300, 1e300],
	])("clamps timers %s to the maxima", (_, pause, spark, surge) => {
		const result = loadSave(timers(pause, spark, surge));
		if (!result.ok) throw new Error(result.error);
		expect(result.state.run.buildings[0]).toMatchObject({
			pause: downtime,
			spark: sparkPause,
		});
		expect(result.state.run.surge).toBe(meter);
	});

	it("accepts timers at exactly their maxima", () => {
		const result = loadSave(timers(downtime, sparkPause, meter));
		if (!result.ok) throw new Error(result.error);
		expect(result.state.run.buildings[0]).toMatchObject({
			pause: downtime,
			spark: sparkPause,
		});
		expect(result.state.run.surge).toBe(meter);
	});

	it("loads more Docks than Max Docks as they are (nothing is lost)", () => {
		const text = tampered((r) => {
			r.run.buildings = Array.from({ length: g["Max Docks"].value + 1 }, () =>
				placed("Dock", 1),
			);
		});
		const result = loadSave(text);
		if (!result.ok) throw new Error(result.error);
		expect(result.state.run.buildings).toHaveLength(g["Max Docks"].value + 1);
	});

	it("accepts an inert building with no recipe", () => {
		const text = tampered((r) => {
			r.run.buildings = [placed("Composter", 1)];
		});
		expect(loadSave(text).ok).toBe(true);
	});
});
