// Saves (GDD 11.3): the core only produces and parses strings; storage is M3.
// Loaded text is untrusted (pasted imports, edited storage) and is validated.
import { z } from "zod";
import { balance } from "../data/index.ts";
import { MilestoneSchema } from "../data/unlock.ts";
import { recruitTime } from "./apprentices.ts";
import {
	MAX_BUILDINGS,
	MAX_FLOOR_NAME,
	MAX_FLOORS,
	SAVE_VERSION,
	type State,
	TICK,
} from "./state.ts";
import { floorSpace, isInert, spaceOf } from "./tower.ts";
import { UNLOCK_KEYS } from "./unlocks.ts";

export const MAX_SAVE_LENGTH = 1024 * 1024; // characters; both formats are ~1 byte each
const MAX_TIME = 8.64e15; // ms, the largest valid Date
const MAX_ISSUES = 5;
const MAX_ERROR_LENGTH = 300;

export type LoadResult =
	| { ok: true; state: State }
	| { ok: false; error: string; newer?: true }; // newer: keep it, never overwrite

const names = (list: string[]) => z.enum(list as [string, ...string[]]);
const Resource = names(balance.resources.map((r) => r.resource));
const BuildingType = names(balance.buildings.map((b) => b.building));
const Recipe = names(balance.recipes.map((r) => r.recipe));
const Upgrade = names(balance.upgrades.map((u) => u.upgrade));
const recipeBuilding = new Map(
	balance.recipes.map((r) => [r.recipe, r.building]),
);
const maxLevel = new Map(balance.upgrades.map((u) => [u.upgrade, u.maxLevel]));
const g = balance.globals;

const amount = z.number().nonnegative(); // z.number() also rejects NaN and ±Infinity
// Saves never break: a value over a sheet bound (the sheet may lower it later)
// loads at the bound.
const upTo = (max: number) => amount.transform((x) => Math.min(x, max));
const count = z.number().int().nonnegative();
// Partial: a missing key means 0. A plain z.record with enum keys is exhaustive in Zod 4.
const counts = (key: z.ZodEnum, value = amount) => z.partialRecord(key, value);

// Orbit holds exactly the space-0 buildings, every floor exists and none is
// over its space (GDD 4.1).
const checkFloors = (
	run: { floors: string[]; buildings: { type: string; floor: number }[] },
	ctx: z.RefinementCtx,
) => {
	const used = Array<number>(run.floors.length + 1).fill(0);
	for (const b of run.buildings) {
		const space = spaceOf(b.type);
		if (b.floor > run.floors.length || (b.floor === 0) !== (space === 0)) {
			ctx.addIssue({
				code: "custom",
				message: `${b.type} cannot be on floor ${b.floor}`,
			});
			return;
		}
		used[b.floor] += space;
	}
	for (let f = 1; f < used.length; f++)
		if (used[f] > floorSpace(f))
			ctx.addIssue({ code: "custom", message: `floor ${f} is over its space` });
};

const SaveSchema = z.strictObject({
	version: z.literal(SAVE_VERSION),
	// A save from the future pauses until real time catches up (clock rule).
	time: count.multipleOf(TICK).max(MAX_TIME),
	unlocked: z.array(names(UNLOCK_KEYS)),
	run: z
		.strictObject({
			elapsed: amount,
			stock: counts(Resource),
			buildings: z
				.array(
					z
						.strictObject({
							type: BuildingType,
							recipe: Recipe.nullable(),
							floor: count,
							pause: upTo(g["Switch or move downtime"].value),
							spark: upTo(g["Spark pause"].value),
						})
						.refine(
							(b) =>
								b.recipe === null || recipeBuilding.get(b.recipe) === b.type,
							{
								message: "recipe does not belong to this building",
							},
						)
						.refine((b) => b.recipe === null || !isInert(b.type), {
							message: "this building does not run yet",
						}),
				)
				.max(MAX_BUILDINGS),
			upgrades: counts(Upgrade, count).transform((ups) =>
				Object.fromEntries(
					Object.entries(ups).map(([u, level]) => [
						u,
						Math.min(level ?? 0, maxLevel.get(u) ?? 0),
					]),
				),
			),
			produced: counts(z.enum([...Resource.options, "Mana"])),
			handMined: counts(Resource),
			milestones: z.partialRecord(MilestoneSchema, z.literal(true)),
			jarMana: amount,
			overchannel: z.number().min(1).max(g["Overchannel max"].value),
			recruited: count,
			recruitQueue: count,
			recruitProgress: amount.max(recruitTime),
			floors: z.array(z.string().max(MAX_FLOOR_NAME)).min(1).max(MAX_FLOORS),
			surge: upTo(g["Surge meter size"].value),
			sparks: count,
		})
		.superRefine(checkFloors),
});

// MIGRATIONS[v] turns a version v save into version v + 1 (it must set the new
// version). Never edit a step once shipped; a shape change bumps SAVE_VERSION,
// adds a step and adds a fixture in saves/.
export type Migrations = Record<number, (raw: unknown) => unknown>;
export const MIGRATIONS: Migrations = {
	// v2 (M4): Orbit takes the space-0 buildings; the others fill the lowest
	// floor with room in save order, adding floors so nothing is lost. Inert
	// buildings (not running until their module) lose their recipe. Anything
	// malformed passes through for the schema to reject.
	1: (raw) => {
		const save = raw as { run?: { buildings?: unknown } | null };
		const buildings = save.run?.buildings;
		if (!Array.isArray(buildings) || buildings.length > MAX_BUILDINGS)
			return { ...save, version: 2 };
		const free = [floorSpace(1)]; // free[i] is floor i + 1's free space
		const placed = buildings.map((b: { type?: unknown; recipe?: unknown }) => {
			const space = spaceOf(String(b?.type));
			let floor = 0;
			if (space > 0) {
				floor = free.findIndex((f) => f >= space) + 1;
				if (floor === 0) floor = free.push(floorSpace(free.length + 1));
				free[floor - 1] -= space;
			}
			const recipe = isInert(String(b?.type)) ? null : b?.recipe;
			return { ...b, recipe, floor, pause: 0, spark: 0 };
		});
		return {
			...save,
			version: 2,
			run: {
				...save.run,
				buildings: placed,
				floors: free.map(() => ""),
				surge: 0,
				sparks: 0,
			},
		};
	},
};

// Brings a parsed save up to SAVE_VERSION. Throws on a bad version or a gap.
export const migrate = (raw: unknown, migrations = MIGRATIONS): unknown => {
	const version = (raw as { version?: unknown } | null)?.version;
	if (!Number.isInteger(version)) throw new Error("Save has no version");
	for (let v = version as number; v < SAVE_VERSION; v++) {
		const step = migrations[v];
		if (!step) throw new Error(`Save version ${v} is not supported`);
		raw = step(raw);
	}
	return raw;
};

// Throws if any number is NaN or ±Infinity: JSON would write it as null and
// loadSave would reject the save, so fail loudly here instead (a core bug).
export const saveToString = (state: State): string =>
	JSON.stringify(state, (key, value) => {
		if (typeof value === "number" && !Number.isFinite(value))
			throw new Error(`Save: ${key || "value"} is not finite (${value})`);
		return value;
	});

// Base64 of the UTF-8 JSON, for copy and paste.
export const exportSave = (state: State): string => {
	const bytes = new TextEncoder().encode(saveToString(state));
	let binary = "";
	for (const b of bytes) binary += String.fromCharCode(b);
	return btoa(binary);
};

const decodeBase64 = (text: string): string =>
	new TextDecoder("utf-8", { fatal: true }).decode(
		Uint8Array.from(atob(text), (c) => c.charCodeAt(0)),
	);

// Accepts saveToString or exportSave output. Never throws.
export const loadSave = (text: string, migrations = MIGRATIONS): LoadResult => {
	if (typeof text !== "string") return { ok: false, error: "Save is not text" };
	if (text.length > MAX_SAVE_LENGTH)
		return { ok: false, error: "Save is too large" };
	let raw: unknown;
	try {
		const trimmed = text.trim();
		const json = trimmed.startsWith("{") ? trimmed : decodeBase64(trimmed);
		raw = JSON.parse(json, (key, value) => {
			if (key === "__proto__") throw new Error("forbidden key");
			return value;
		});
	} catch {
		return { ok: false, error: "Save is not readable" };
	}
	const version = (raw as { version?: unknown } | null)?.version;
	if (typeof version === "number" && version > SAVE_VERSION) {
		return {
			ok: false,
			error: "Save is from a newer version of the game",
			newer: true,
		};
	}
	try {
		raw = migrate(raw, migrations);
	} catch (e) {
		return {
			ok: false,
			error: e instanceof Error ? e.message : "Save could not be migrated",
		};
	}
	const result = SaveSchema.safeParse(raw);
	if (!result.success) {
		// Bounded: a hostile save can carry thousands of issues.
		const issues = result.error.issues.slice(0, MAX_ISSUES);
		const error = `Save is invalid: ${z.prettifyError({ issues })}`;
		return { ok: false, error: error.slice(0, MAX_ERROR_LENGTH) };
	}
	return { ok: true, state: result.data as State };
};
