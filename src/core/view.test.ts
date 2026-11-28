import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { balance } from "../data/index.ts";
import {
	APPRENTICE_QUARTERS,
	apprentices,
	recruit,
	recruitTime,
} from "./apprentices.ts";
import { phaseAt } from "./clock.ts";
import {
	buildingCost,
	bulkCost,
	buyBuilding,
	nextCost,
	recruitCost,
} from "./cost.ts";
import { manaFlow } from "./mana.ts";
import { cap, mineByHand } from "./production.ts";
import { loadSave } from "./save.ts";
import { newGame } from "./state.ts";
import { step } from "./step.ts";
import {
	buyFloor,
	duplicateBuilding,
	FLOOR_ROW,
	floorUse,
	isInert,
	moveBuilding,
	newBuilding,
	removeBuilding,
	renameFloor,
	restoreBuilding,
	stepDown,
	stepUp,
} from "./tower.ts";
import {
	GATES,
	STAR_DRILL,
	shellView,
	type TowerView,
	towerView,
	upcoming,
} from "./view.ts";

const MIN = 60_000;
const cycle = balance.globals["Clock cycle"].value * MIN;
const first = balance.clock[0];
const last = balance.clock[balance.clock.length - 1];
const hour = 1_000 * cycle; // some later cycle start
const g = balance.globals;
const row = (name: string) => {
	const r = balance.buildings.find((b) => b.building === name);
	if (!r) throw new Error(`Buildings: no ${name}`);
	return r;
};

describe("shellView top bar (gdd 12.1)", () => {
	it("starts a new game at base mana, starting apprentices and empty floor", () => {
		const v = shellView(newGame(hour + 3 * MIN));
		expect(v.mana).toEqual({
			made: g["Base mana generation"].value,
			drawn: 0,
			net: g["Base mana generation"].value,
			short: false,
		});
		expect(v.apprentices).toEqual({
			free: g["Starting apprentices"].value,
			needed: 0,
		});
		expect(v.space).toEqual({
			used: 0,
			total: g["Starting floor space"].value,
			floors: 1,
		});
	});

	it("sums the space of owned buildings", () => {
		const s = newGame(hour);
		const a = balance.buildings[1];
		const b = balance.buildings[2];
		s.run.buildings.push(newBuilding(a.building));
		s.run.buildings.push(newBuilding(b.building));
		expect(shellView(s).space.used).toBe(a.space + b.space);
	});

	it("sums floorUse over every built floor (gdd 4.1)", () => {
		const s = newGame(hour);
		s.run.floors.push("");
		s.run.buildings.push({
			...newBuilding(row("Crucible").building),
			floor: 2,
		});
		const floors = floorUse(s);
		expect(shellView(s).space).toEqual({
			used: floors.reduce((n, f) => n + f.used, 0),
			total: floors.reduce((n, f) => n + f.total, 0),
			floors: 2,
		});
	});

	it("marks a mana shortage", () => {
		const s = newGame(hour);
		const r = balance.recipes.find((x) => x.mana > 0);
		if (!r) throw new Error("Recipes: need one drawing mana");
		const n = Math.ceil((g["Base mana generation"].value * 2) / r.mana);
		for (let i = 0; i < n; i++)
			s.run.buildings.push(newBuilding(r.building, r.recipe));
		for (const x of r.inputs) s.run.stock[x.resource] = 1e9;
		s.run.recruited = 1e6; // never short of apprentices
		const v = shellView(s);
		expect(v.mana.short).toBe(true);
		expect(v.mana.net).toBeCloseTo(v.mana.made - v.mana.drawn);
	});
});

describe("shellView clock (gdd 3.5)", () => {
	it("gives the current phase, seconds left and the next phase", () => {
		const v = shellView(newGame(hour + first.starts * MIN + 61_000));
		expect(v.clock.phase).toBe(first);
		expect(v.clock.leftS).toBe((first.ends - first.starts) * 60 - 61);
		expect(v.clock.next).toBe(balance.clock[1]);
	});

	it("wraps from the last phase to the first", () => {
		const t = hour + last.ends * MIN - 1_000;
		const v = shellView(newGame(t));
		expect(v.clock.phase).toBe(phaseAt(t));
		expect(v.clock.phase).toBe(last);
		expect(v.clock.leftS).toBe(1);
		expect(v.clock.next).toBe(first);
	});
});

describe("shellView nav (gdd 2 Modules)", () => {
	it("opens the Foundry and locks only the next module", () => {
		const { nav } = shellView(newGame(hour));
		expect(nav.foundry).toEqual({ status: "open" });
		expect(nav.gardens).toEqual({
			status: "locked",
			condition: row(GATES.gardens).unlock.text,
		});
		expect(nav.gardens).toEqual({
			status: "locked",
			condition: "Build the first Apprentice quarters",
		});
		for (const m of ["guild", "library", "bestiary", "supernova"] as const)
			expect(nav[m]).toEqual({ status: "hidden" });
	});

	it("moves the lock to the next module once a gate unlocks", () => {
		const s = newGame(hour);
		s.unlocked.push(`buildings/${GATES.gardens}`);
		const { nav } = shellView(s);
		expect(nav.gardens).toEqual({ status: "open" });
		expect(nav.guild).toEqual({
			status: "locked",
			condition: row(GATES.guild).unlock.text,
		});
		expect(nav.library).toEqual({ status: "hidden" });
	});

	it("opens Supernova with the Library", () => {
		const s = newGame(hour);
		for (const m of ["gardens", "guild", "library"] as const)
			s.unlocked.push(`buildings/${GATES[m]}`);
		const { nav } = shellView(s);
		expect(nav.library).toEqual({ status: "open" });
		expect(nav.supernova).toEqual({ status: "open" });
		expect(nav.bestiary.status).toBe("locked");
	});

	it("always opens Overview, Buildings, Stats and Settings", () => {
		const { nav } = shellView(newGame(hour));
		for (const m of ["overview", "buildings", "stats", "settings"] as const)
			expect(nav[m]).toEqual({ status: "open" });
	});

	it("names gate buildings that exist in the Buildings tab", () => {
		for (const name of Object.values(GATES)) expect(row(name)).toBeDefined();
	});
});

describe("upcoming (gdd 12.3 Coming up)", () => {
	it("lists the next phase changes in time order", () => {
		const s = newGame(hour + last.starts * MIN + 30_000);
		const { clock } = shellView(s);
		const next = upcoming(s, 3);
		expect(next).toHaveLength(3);
		expect(next[0]).toEqual({
			phase: clock.next,
			at: s.time + clock.leftS * 1000,
		});
		expect(next.map((x) => x.phase)).toEqual(balance.clock.slice(0, 3));
		for (const x of next) expect(phaseAt(x.at)).toBe(x.phase);
		expect(next[1].at - next[0].at).toBe((first.ends - first.starts) * MIN);
	});

	it("gives shellView the seconds until each, the first being the time left", () => {
		const s = newGame(hour + last.starts * MIN + 30_000);
		const v = shellView(s);
		expect(v.comingUp).toEqual(
			upcoming(s, 3).map((x) => ({
				phase: x.phase,
				inS: (x.at - s.time) / 1000,
			})),
		);
		expect(v.comingUp[0].inS).toBe(v.clock.leftS);
	});
});

describe("towerView Orbit (gdd 4.1, 4.3 Floor 0 · Orbit)", () => {
	const drill = row(STAR_DRILL);
	const hand = g["Hand mining"];
	const mine = balance.recipes.filter((r) => r.building === STAR_DRILL)[0];
	const minedBy = (n: number) => {
		const s = newGame(hour);
		for (let i = 0; i < n; i++) mineByHand(s);
		return s;
	};

	it("names an Orbit drill that exists in the Buildings tab", () => {
		expect(drill.space).toBe(0);
	});

	it("shows a new game: no drills, Mine by hand, the locked drill", () => {
		const { orbit } = towerView(newGame(hour));
		expect(orbit.count).toBe(0);
		expect(orbit.locked).toBe(drill.unlock.text);
		expect(orbit.locked).toBe("Mine 10 Ember ore by hand");
		expect(orbit.next).toEqual(nextCost(buildingCost(drill), 0));
		expect(orbit.buy.map((b) => [b.n, b.ok])).toEqual([
			[1, false],
			[10, false],
			[0, false],
		]);
		expect(orbit.hand).toEqual({
			qty: hand.value,
			unit: hand.unit,
			stock: 0,
			cap: cap(newGame(hour), hand.unit ?? ""),
		});
		expect(orbit.rows).toEqual([]);
		expect(orbit.idle).toBe(0);
	});

	it("unlocks and affords the first drill after enough hand mining", () => {
		const s = minedBy(10);
		const { orbit } = towerView(s);
		expect(orbit.hand.stock).toBe(10 * hand.value);
		expect(orbit.locked).toBeNull();
		expect(orbit.buy[0]).toMatchObject({ n: 1, ok: true });
		expect(orbit.buy[2].n).toBe(1);
	});

	it("puts a new drill on the first ore, mining at its recipe rate", () => {
		const s = minedBy(10);
		buyBuilding(s, STAR_DRILL, 1);
		const { orbit } = towerView(s);
		expect(orbit.count).toBe(1);
		expect(orbit.hand.stock).toBe(10 * hand.value - drill.costs[0].qty);
		expect(orbit.rows[0]).toMatchObject({
			recipe: mine.recipe,
			ore: mine.output,
			drills: 1,
			paused: 0,
		});
		expect(orbit.rows[0].rate).toBeCloseTo(mine.outQty / mine.time);
		expect(orbit.next).toEqual(nextCost(buildingCost(drill), 1));
	});

	it("steps a drill to Idle at once and back with the switch pause", () => {
		const s = minedBy(10);
		buyBuilding(s, STAR_DRILL, 1);
		stepDown(s, mine.recipe);
		let { orbit } = towerView(s);
		expect(orbit.rows[0]).toMatchObject({ drills: 0, paused: 0, rate: 0 });
		expect(orbit.idle).toBe(1);
		stepUp(s, STAR_DRILL, mine.recipe);
		({ orbit } = towerView(s));
		expect(orbit.idle).toBe(0);
		expect(orbit.rows[0]).toMatchObject({
			drills: 1,
			paused: 1,
			pauseS: g["Switch or move downtime"].value,
			rate: 0,
		});
	});

	it("×max shows the count buyBuilding then buys exactly", () => {
		const s = newGame(hour);
		s.unlocked.push(`buildings/${STAR_DRILL}`);
		s.run.stock[drill.costs[0].resource] = 400;
		const max = towerView(s).orbit.buy[2];
		expect(max.n).toBeGreaterThan(1);
		expect(max.costs).toEqual(bulkCost(buildingCost(drill), 0, max.n));
		expect(buyBuilding(s, STAR_DRILL, max.n)).toBe(true);
		expect(towerView(s).orbit.count).toBe(max.n);
		expect(towerView(s).orbit.buy[2]).toMatchObject({ n: 0, ok: false });
	});

	it("reads the state without changing it, and rides in shellView", () => {
		const s = minedBy(10);
		buyBuilding(s, STAR_DRILL, 1);
		const before = structuredClone(s);
		const v = towerView(s);
		expect(s).toEqual(before);
		expect(shellView(s).tower).toEqual(v);
	});
});

describe("towerView floors (gdd 4.1, 4.3 stack, rows, grid)", () => {
	const floorRow = row(FLOOR_ROW);
	const frames = floorRow.costs[0];
	const start = g["Starting floor space"].value;
	const fixture = () => {
		const loaded = loadSave(
			readFileSync(
				new URL("./saves/v2-two-floors.json", import.meta.url),
				"utf8",
			),
		);
		if (!loaded.ok) throw new Error(loaded.error);
		return loaded.state;
	};

	it("shows a new game: floor 1 empty and open, floor 2 locked behind its unlock", () => {
		const v = towerView(newGame(hour));
		expect(v.floors).toHaveLength(1);
		expect(v.floors[0]).toMatchObject({
			floor: 1,
			label: "Floor 1",
			used: 0,
			total: start,
			free: start,
			chips: [],
			cells: [],
		});
		expect(v.open).toBe(1);
		expect(v.next).toEqual({
			floor: 2,
			costs: nextCost(buildingCost(floorRow), 0),
			locked: floorRow.unlock.text,
			ok: false,
		});
	});

	it("offers Buy floor once floor 1 is full and frames are in stock; buying adds an empty floor 2", () => {
		const s = newGame(hour);
		for (let i = 0; i < start; i++)
			s.run.buildings.push(newBuilding("Crucible"));
		s.run.stock[frames.resource] = frames.qty;
		step(s, s.time + 1000);
		const v = towerView(s);
		expect(v.next).toMatchObject({ floor: 2, locked: null, ok: true });
		expect(v.open).toBeNull();
		expect(buyFloor(s)).toBe(true);
		const after = towerView(s);
		expect(after.floors.map((f) => f.floor)).toEqual([2, 1]);
		expect(after.floors[0]).toMatchObject({
			label: "Floor 2",
			used: 0,
			free: floorRow.provides,
		});
		expect(after.open).toBe(2);
		expect(after.next).toMatchObject({
			floor: 3,
			costs: nextCost(buildingCost(floorRow), 1),
			ok: false,
		});
		expect(shellView(s).space.floors).toBe(2);
	});

	it("labels a renamed floor, and restores the default name when cleared", () => {
		const s = newGame(hour);
		s.run.floors.push("");
		renameFloor(s, 2, "Terrace");
		expect(towerView(s).floors[0]).toMatchObject({
			name: "Terrace",
			label: "Floor 2 · Terrace",
		});
		renameFloor(s, 2, "x".repeat(40));
		expect(towerView(s).floors[0].name).toHaveLength(24);
		renameFloor(s, 2, "");
		expect(towerView(s).floors[0]).toMatchObject({
			name: "",
			label: "Floor 2",
		});
	});

	it("lists the fixture's chips, cells and space; free space equals empty cells", () => {
		const s = fixture();
		const v = towerView(s);
		const use = floorUse(s);
		expect(v.floors.map((f) => f.label)).toEqual([
			"Floor 2 · Terrace",
			"Floor 1",
		]);
		for (const f of v.floors) {
			expect(f.used).toBe(use[f.floor - 1].used);
			expect(f.free).toBe(f.total - f.used);
			expect(f.cells.reduce((n, c) => n + c.space, 0)).toBe(f.used);
			const onFloor = s.run.buildings.filter((b) => b.floor === f.floor);
			expect(f.chips.reduce((n, c) => n + c.count, 0)).toBe(onFloor.length);
		}
		const two = v.floors[0];
		expect(two.chips).toContainEqual({ type: "Garden bed", count: 1 });
		const bed = two.cells.find((c) => c.type === "Garden bed");
		expect(bed).toMatchObject({ space: 1, role: null, opensWith: "Gardens" });
		expect(s.run.buildings[bed?.index ?? -1].type).toBe("Garden bed");
		const one = v.floors[1];
		expect(one.chips[0]).toEqual({
			type: "Crucible",
			count: s.run.buildings.filter(
				(b) => b.floor === 1 && b.type === "Crucible",
			).length,
		});
		const bench = one.cells.find((c) => c.type === "Runewright's Bench");
		expect(bench).toMatchObject({
			space: row("Runewright's Bench").space,
			role: "Runeplates",
		});
		expect(
			one.cells.find((c) => c.type === "Crucible" && c.role === "Idle"),
		).toBeDefined();
		expect(one.cells.find((c) => c.type === "Mana Jar")).toMatchObject({
			role: null,
			opensWith: null,
		});
		expect(v.open).toBe(v.floors.findLast((f) => f.free > 0)?.floor ?? null);
	});

	it("reads the state without changing it", () => {
		const s = fixture();
		const before = structuredClone(s);
		towerView(s);
		expect(s).toEqual(before);
	});
});

describe("towerView build panel (gdd 4.3, 3.2)", () => {
	const fixture = () => {
		const loaded = loadSave(
			readFileSync(
				new URL("./saves/v2-two-floors.json", import.meta.url),
				"utf8",
			),
		);
		if (!loaded.ok) throw new Error(loaded.error);
		return loaded.state;
	};
	const onFloor = (v: TowerView, floor: number) => {
		const f = v.floors.find((x) => x.floor === floor);
		if (!f) throw new Error(`no floor ${floor}`);
		return f;
	};
	const option = (v: TowerView, floor: number, type: string) => {
		const o = onFloor(v, floor).build.find((x) => x.type === type);
		if (!o) throw new Error(`no option ${type}`);
		return o;
	};
	// Floor 1 with `free` space left, Crucibles and the Circle unlocked.
	const leaving = (free: number) => {
		const s = newGame(hour);
		for (const k of [
			"buildings/Crucible",
			"recipes/Emberbrass",
			"buildings/Enchanting Circle",
			"recipes/Floor frame",
		])
			s.unlocked.push(k);
		const start = g["Starting floor space"].value;
		for (let i = 0; i < start - free; i++)
			s.run.buildings.push(newBuilding("Crucible", "Emberbrass"));
		return s;
	};

	it("lists every Buildings row but Tower floor and Star Drill, with space and next cost", () => {
		const s = fixture();
		const v = towerView(s);
		const types = balance.buildings
			.map((b) => b.building)
			.filter((b) => b !== FLOOR_ROW && b !== STAR_DRILL);
		for (const f of v.floors) {
			expect(f.build.map((o) => o.type)).toEqual(types);
			for (const o of f.build) {
				const r = row(o.type);
				const owned = s.run.buildings.filter((b) => b.type === o.type).length;
				expect(o.space).toBe(r.space);
				expect(o.next).toEqual(nextCost(buildingCost(r), owned));
				expect(o.locked).toBe(
					s.unlocked.includes(`buildings/${o.type}`) ? null : r.unlock.text,
				);
			}
		}
	});

	it("greys a building that does not fit; a Crucible builds on that floor", () => {
		const s = leaving(2);
		const circle = option(towerView(s), 1, "Enchanting Circle");
		expect(circle).toMatchObject({ fits: false, locked: null });
		expect(circle.buy.every((b) => !b.ok)).toBe(true);
		s.run.stock["Ember ore"] = 1e6;
		const crucible = option(towerView(s), 1, "Crucible");
		expect(crucible.fits).toBe(true);
		expect(crucible.buy[0]).toMatchObject({ n: 1, ok: true });
		const before = s.run.buildings.length;
		expect(buyBuilding(s, "Crucible", 1, { floor: 1 })).toBe(true);
		expect(s.run.buildings[before].floor).toBe(1);
		expect(onFloor(towerView(s), 1).free).toBe(1);
	});

	it("×max is the smaller of what is affordable and what fits", () => {
		const s = leaving(2);
		const cost = buildingCost(row("Crucible"));
		const owned = s.run.buildings.length;
		s.run.stock["Ember ore"] = bulkCost(cost, owned, 5)[0].qty;
		let max = option(towerView(s), 1, "Crucible").buy[2];
		expect(max).toMatchObject({ n: 2, ok: true });
		expect(max.costs).toEqual(bulkCost(cost, owned, 2));
		expect(option(towerView(s), 1, "Crucible").buy[1].ok).toBe(false);
		s.run.stock["Ember ore"] = bulkCost(cost, owned, 1)[0].qty;
		max = option(towerView(s), 1, "Crucible").buy[2];
		expect(max).toMatchObject({ n: 1, ok: true });
		s.run.stock["Ember ore"] = 0;
		max = option(towerView(s), 1, "Crucible").buy[2];
		expect(max).toMatchObject({ n: 0, ok: false });
	});

	it("previews the per-building rates a real tick then shows", () => {
		const s = leaving(24);
		s.run.stock["Ember ore"] = 1e4;
		const o = option(towerView(s), 1, "Crucible");
		expect(o.purpose).toEqual({ kind: "makes", outputs: ["Emberbrass"] });
		const r = o.recipes[0];
		expect(r).toMatchObject({ recipe: "Emberbrass", locked: null });
		expect(r.needs).toBe(row("Crucible").apprentices);
		expect(buyBuilding(s, "Crucible", 1, { floor: 1, recipe: r.recipe })).toBe(
			true,
		);
		const mana = shellView(s).mana;
		expect(mana.drawn).toBeCloseTo(r.draws);
		const before = s.run.produced.Emberbrass ?? 0;
		step(s, s.time + 1000);
		expect((s.run.produced.Emberbrass ?? 0) - before).toBeCloseTo(r.makes);
	});

	it("greys locked recipes with their condition", () => {
		const bench = option(towerView(fixture()), 1, "Runewright's Bench");
		const lenses = bench.recipes.find((r) => r.recipe === "Lenses");
		const text = balance.recipes.find((r) => r.recipe === "Lenses")?.unlock
			.text;
		expect(lenses?.locked).toBe(text);
		expect(bench.recipes[0]).toMatchObject({
			recipe: "Runeplates",
			locked: null,
		});
		expect(bench.purpose).toEqual({ kind: "makes", outputs: ["Runeplates"] });
	});

	it("counts a type's comes-with recipes as open before the first one", () => {
		const s = newGame(hour);
		s.unlocked.push("buildings/Attuner");
		const attuner = option(towerView(s), 1, "Attuner");
		const first = balance.recipes.find((r) => r.building === "Attuner");
		expect(first?.unlock.kind).toBe("comesWith");
		expect(attuner.recipes[0]).toMatchObject({
			recipe: first?.recipe,
			locked: null,
		});
		expect(attuner.purpose).toEqual({
			kind: "makes",
			outputs: [first?.output],
		});
	});

	it("words quarters and jars by what they provide", () => {
		const v = towerView(fixture());
		expect(option(v, 1, "Apprentice quarters").purpose).toEqual({
			kind: "room",
			n: row("Apprentice quarters").provides,
		});
		expect(option(v, 1, "Mana Jar").purpose).toEqual({
			kind: "stores",
			n: row("Mana Jar").provides,
		});
	});

	it("an inert Garden bed is buildable, with no recipes; building it changes no mana or apprentices", () => {
		const s = fixture();
		s.run.stock.Planter = 100;
		const bed = option(towerView(s), 2, "Garden bed");
		expect(bed).toMatchObject({
			locked: null,
			fits: true,
			purpose: { kind: "opens", module: "Gardens" },
			recipes: [],
		});
		expect(bed.buy[0].ok).toBe(true);
		const mana = shellView(s).mana;
		const crew = apprentices(s);
		expect(buyBuilding(s, "Garden bed", 1, { floor: 2 })).toBe(true);
		expect(shellView(s).mana).toEqual(mana);
		expect(apprentices(s)).toEqual(crew);
	});

	it("reads the state without changing it", () => {
		const s = fixture();
		const before = structuredClone(s);
		towerView(s);
		expect(s).toEqual(before);
	});
});

describe("towerView edit panel (gdd 4.3, 12.5)", () => {
	const fixture = () => {
		const loaded = loadSave(
			readFileSync(
				new URL("./saves/v2-two-floors.json", import.meta.url),
				"utf8",
			),
		);
		if (!loaded.ok) throw new Error(loaded.error);
		return loaded.state;
	};
	const BENCH = "Runewright's Bench";
	// The first floor-1 cell of `type`, its floor and its build options.
	const cellOf = (v: TowerView, type: string, floor = 1) => {
		const f = v.floors.find((x) => x.floor === floor);
		const c = f?.cells.find((x) => x.type === type);
		const o = f?.build.find((x) => x.type === type);
		if (!f || !c || !o) throw new Error(`no ${type} on floor ${floor}`);
		return { f, c, o };
	};

	it("gives each cell its recipe, pause and the apprentices it works with", () => {
		const s = fixture();
		const v = towerView(s);
		const { c } = cellOf(v, BENCH);
		expect(c).toMatchObject({
			recipe: "Runeplates",
			pause: 0,
			apprentices: row(BENCH).apprentices,
		});
		const idle = v.floors[1].cells.find(
			(x) => x.type === "Crucible" && x.recipe === null,
		);
		expect(idle?.apprentices).toBe(0);
		const paused = v.floors[1].cells.find((x) => x.pause > 0);
		expect(paused?.pause).toBe(s.run.buildings[paused?.index ?? -1].pause);
		expect(v.downtime).toBe(g["Switch or move downtime"].value);
	});

	it("lists what each recipe makes, uses and draws per building", () => {
		const { o } = cellOf(towerView(fixture()), BENCH);
		const r = o.recipes.find((x) => x.recipe === "Runeplates");
		const sheet = balance.recipes.find((x) => x.recipe === "Runeplates");
		if (!r || !sheet) throw new Error("no Runeplates");
		const cycles = r.makes / sheet.outQty;
		expect(r.uses).toEqual(
			sheet.inputs.map((i) => ({ resource: i.resource, rate: i.qty * cycles })),
		);
		expect(r.by).toEqual(
			sheet.byproducts.map((b) => ({
				resource: b.resource,
				rate: b.qty * cycles,
			})),
		);
		expect(r.draws).toBeGreaterThan(0);
	});

	it("offers every other floor to move to, disabled without room; moving pauses for the downtime", () => {
		const s = fixture();
		const { c } = cellOf(towerView(s), BENCH);
		expect(c.move).toEqual([
			{ floor: 2, label: "Floor 2 · Terrace", ok: true },
		]);
		const space = row(BENCH).space;
		while (floorUse(s)[1].total - floorUse(s)[1].used >= space)
			s.run.buildings.push({ ...newBuilding(BENCH, "Runeplates"), floor: 2 });
		expect(cellOf(towerView(s), BENCH).c.move[0].ok).toBe(false);
		expect(moveBuilding(s, c.index, 2)).toBe(false);
	});

	it("duplicates at the next cost, else gives the reason", () => {
		const s = fixture();
		s.run.stock["Ember ore"] = 1e6;
		s.run.stock.Emberbrass = 1e6;
		let { c, o } = cellOf(towerView(s), "Crucible");
		expect(c.duplicate).toEqual({ costs: o.next, reason: null });
		const before = structuredClone(s.run.stock);
		const count = s.run.buildings.length;
		expect(duplicateBuilding(s, c.index)).toBe(true);
		expect(s.run.buildings[count]).toMatchObject({
			type: "Crucible",
			recipe: "Emberbrass",
			floor: 1,
		});
		for (const p of o.next)
			expect(s.run.stock[p.resource]).toBeCloseTo(
				(before[p.resource] ?? 0) - p.qty,
			);
		s.run.stock["Ember ore"] = 0;
		s.run.stock.Emberbrass = 0;
		({ c } = cellOf(towerView(s), "Crucible"));
		expect(c.duplicate.reason).toBe("stock");
		s.run.stock["Ember ore"] = 1e6;
		s.run.stock.Emberbrass = 1e6;
		while (floorUse(s)[0].total > floorUse(s)[0].used)
			s.run.buildings.push(newBuilding("Crucible", "Emberbrass"));
		({ c } = cellOf(towerView(s), "Crucible"));
		expect(c.duplicate.reason).toBe("space");
	});

	it("refunds the rebuild price on remove; restoring rebuilds it with the stocks of before", () => {
		const s = fixture();
		const { c } = cellOf(towerView(s), BENCH);
		const owned = s.run.buildings.filter((b) => b.type === BENCH).length;
		expect(c.refund).toEqual(nextCost(buildingCost(row(BENCH)), owned - 1));
		const before = structuredClone(s.run.stock);
		const b = s.run.buildings[c.index];
		const gone = { type: b.type, recipe: b.recipe, floor: b.floor };
		expect(removeBuilding(s, c.index)).toBe(true);
		for (const p of c.refund)
			expect(s.run.stock[p.resource]).toBeCloseTo(
				(before[p.resource] ?? 0) + p.qty,
			);
		expect(restoreBuilding(s, gone)).toBe(true);
		expect(s.run.buildings.at(-1)).toMatchObject(gone);
		for (const [k, v] of Object.entries(before))
			expect(s.run.stock[k]).toBeCloseTo(v);
	});

	it("restores an Idle building Idle and an inert one with no recipe", () => {
		const s = fixture();
		const idle = s.run.buildings.findIndex(
			(b) => b.type === "Crucible" && b.recipe === null,
		);
		removeBuilding(s, idle);
		expect(
			restoreBuilding(s, { type: "Crucible", recipe: null, floor: 1 }),
		).toBe(true);
		expect(s.run.buildings.at(-1)?.recipe).toBeNull();
		const v = towerView(s);
		const bed = cellOf(v, "Garden bed", 2);
		expect(bed.c).toMatchObject({ recipe: null, apprentices: 0 });
		expect(bed.o.recipes).toEqual([]);
		removeBuilding(s, bed.c.index);
		expect(
			restoreBuilding(s, { type: "Garden bed", recipe: null, floor: 2 }),
		).toBe(true);
		expect(s.run.buildings.at(-1)).toMatchObject({
			type: "Garden bed",
			recipe: null,
			floor: 2,
		});
	});
});

describe("towerView recruit (gdd 3.4 Recruiting, 12.2)", () => {
	const plates = recruitCost.costs[0].resource;
	const withQuarters = () => {
		const s = newGame(hour);
		s.run.buildings.push({ ...newBuilding(APPRENTICE_QUARTERS), floor: 1 });
		return s;
	};

	it("a new game has no room: every Recruit disabled with the room reason", () => {
		const s = newGame(hour);
		s.run.stock[plates] = 1e6;
		const { recruit: r } = towerView(s);
		const start = g["Starting apprentices"].value;
		expect(r).toMatchObject({ count: start, room: start, queued: 0 });
		expect(r.reason).toBe("room");
		expect(r.buy.map((b) => [b.n, b.ok])).toEqual([
			[1, false],
			[10, false],
			[0, false],
		]);
	});

	it("with room but no Runeplates: the stock reason and the Globals cost", () => {
		const { recruit: r } = towerView(withQuarters());
		expect(r.room).toBeGreaterThan(r.count);
		expect(r.reason).toBe("stock");
		expect(r.next).toEqual(nextCost(recruitCost, 0));
		expect(r.buy[0]).toMatchObject({ n: 1, ok: false });
	});

	it("×1 queues one at the next cost, counts down, then arrives", () => {
		const s = withQuarters();
		s.run.stock[plates] = nextCost(recruitCost, 0)[0].qty;
		let r = towerView(s).recruit;
		expect(r.reason).toBeNull();
		expect(r.buy[0]).toMatchObject({
			ok: true,
			costs: nextCost(recruitCost, 0),
		});
		expect(recruit(s, 1)).toBe(true);
		r = towerView(s).recruit;
		expect(r).toMatchObject({ queued: 1, leftS: recruitTime });
		expect(r.next).toEqual(nextCost(recruitCost, 1));
		expect(s.run.stock[plates]).toBe(0);
		const count = r.count;
		step(s, s.time + 1000);
		expect(towerView(s).recruit.leftS).toBe(recruitTime - 1);
		step(s, s.time + recruitTime * 1000);
		r = towerView(s).recruit;
		expect(r).toMatchObject({ count: count + 1, queued: 0, leftS: 0 });
		expect(shellView(s).apprentices.free).toBe(count + 1);
	});

	it("×max is the smaller of room and stock, and recruit takes exactly it", () => {
		const s = withQuarters();
		s.run.stock[plates] = 1e6;
		let r = towerView(s).recruit;
		const max = r.buy[2];
		expect(max.n).toBe(r.room - r.count);
		expect(max.costs).toEqual(bulkCost(recruitCost, 0, max.n));
		expect(recruit(s, max.n)).toBe(true);
		r = towerView(s).recruit;
		expect(r.queued).toBe(max.n);
		expect(r.reason).toBe("room");
		expect(r.buy.every((b) => !b.ok)).toBe(true);
	});
});

describe("shellView Overview needs and goal (gdd 12.3)", () => {
	const midGame = () => {
		const loaded = loadSave(
			readFileSync(
				new URL("./saves/v1-mid-game.json", import.meta.url),
				"utf8",
			),
		);
		if (!loaded.ok) throw new Error(loaded.error);
		return loaded.state;
	};

	it("needs nothing in a new game", () => {
		expect(shellView(newGame(hour)).needs).toEqual([]);
	});

	it("lists apprentices short and a mana shortage in the mid-game save", () => {
		const s = midGame();
		const v = shellView(s);
		const crew = apprentices(s);
		const grid = manaFlow(s, phaseAt(s.time));
		expect(grid.factor).toBeLessThan(1);
		expect(v.needs).toContainEqual({
			kind: "apprentices",
			short: crew.needed - crew.free,
			to: "buildings",
		});
		const mana = v.needs.find((n) => n.kind === "mana");
		expect(mana?.to).toBe("foundry");
		// Supply is what the grid delivers: demand × factor.
		expect(mana?.kind === "mana" && mana.short).toBeCloseTo(
			grid.demand * (1 - grid.factor),
		);
	});

	it("adds one cap item per full resource, opening the Foundry", () => {
		const s = newGame(hour);
		const ore = balance.resources[0].resource;
		s.run.stock[ore] = cap(s, ore);
		expect(shellView(s).needs).toEqual([
			{ kind: "cap", resource: ore, cap: cap(s, ore), to: "foundry" },
		]);
	});

	it("starts the goal at the drill's unlock, then the first drill", () => {
		const s = newGame(hour);
		const drill = row(STAR_DRILL);
		expect(shellView(s).goal).toBe(`Next goal: ${drill.unlock.text}`);
		expect(drill.unlock.text).toBe("Mine 10 Ember ore by hand");
		while (!s.unlocked.includes(`buildings/${STAR_DRILL}`)) mineByHand(s);
		expect(shellView(s).goal).toBe(`Build your first ${STAR_DRILL}`);
		s.run.buildings.push(newBuilding(STAR_DRILL));
		expect(shellView(s).goal).toBe(
			`Next goal: ${balance.buildings[1].unlock.text}`,
		);
	});

	it("names the next floor for the Tower floor row", () => {
		const s = newGame(hour);
		for (const b of balance.buildings.slice(0, 7))
			s.run.buildings.push(newBuilding(b.building));
		expect(shellView(s).goal).toBe(`Next goal: ${row(FLOOR_ROW).unlock.text}`);
		s.unlocked.push(`buildings/${FLOOR_ROW}`);
		expect(shellView(s).goal).toBe(`Build floor ${s.run.floors.length + 1}`);
	});

	it("walks the live rows in sheet order, never naming an inert one", () => {
		const s = newGame(hour);
		const inert = balance.buildings.filter((b) => isInert(b.building));
		const seen: string[] = [];
		for (const b of balance.buildings) {
			if (isInert(b.building)) continue;
			seen.push(shellView(s).goal ?? "");
			s.unlocked.push(`buildings/${b.building}`);
			seen.push(shellView(s).goal ?? "");
			if (b.building === FLOOR_ROW) s.run.floors.push("");
			else s.run.buildings.push(newBuilding(b.building));
		}
		for (const text of seen)
			for (const b of inert) expect(text).not.toContain(b.building);
		expect(seen).toContain("Build your first Apprentice quarters");
		expect(shellView(s).goal).toBeNull();
	});

	it("hides the goal once the Library opens", () => {
		const s = newGame(hour);
		s.unlocked.push(`buildings/${GATES.library}`);
		expect(shellView(s).goal).toBeNull();
	});
});
