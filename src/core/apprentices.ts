// Apprentices (GDD 3.4): one shared pool, automatic assignment, shortage factor.
import { balance } from "../data/index.ts";
import {
	affordable,
	atLeast,
	bulkCost,
	EPSILON,
	recruitCost,
	spend,
} from "./cost.ts";
import { upgradeBonus } from "./production.ts";
import type { State } from "./state.ts";

// Named in code; a test asserts it exists in the Buildings tab.
export const APPRENTICE_QUARTERS = "Apprentice quarters";
const quartersRow = balance.buildings.find(
	(b) => b.building === APPRENTICE_QUARTERS,
);
if (!quartersRow?.provides)
	throw new Error(`Buildings: ${APPRENTICE_QUARTERS} has no provides`);
const perQuarters = quartersRow.provides;
// Upgrade effect named in code; a test asserts it exists in the Upgrades tab.
export const PER_QUARTERS = "Apprentices per quarters";
const start = balance.globals["Starting apprentices"].value;
const need = new Map(balance.buildings.map((b) => [b.building, b.apprentices]));

// count = Starting + recruited; room = Starting + quarters × (provides + Bunk beds);
// needed = Σ apprentices of non-Idle buildings; free = count (seam: crews in
// flight, M6). factor = free ÷ needed capped at 1, for buildings needing any.
export const apprentices = (state: State) => {
	const { buildings, recruited } = state.run;
	const count = start + recruited;
	let quarters = 0;
	let needed = 0;
	for (const b of buildings) {
		if (b.type === APPRENTICE_QUARTERS) quarters++;
		if (b.recipe !== null) needed += need.get(b.type) ?? 0;
	}
	const free = count;
	return {
		count,
		room:
			start +
			quarters *
				(perQuarters + upgradeBonus(state, PER_QUARTERS, APPRENTICE_QUARTERS)),
		needed,
		free,
		factor: atLeast(free, needed) ? 1 : free / needed,
	};
};

export const recruitTime = balance.globals["Recruit time"].value;

// All-or-nothing: paid now, at growth^(recruited + queued); queued recruits
// count against room so the queue never exceeds it.
export const recruit = (state: State, n: number): boolean => {
	const run = state.run;
	const { count, room } = apprentices(state);
	if (!Number.isInteger(n) || n <= 0 || count + run.recruitQueue + n > room)
		return false;
	const costs = bulkCost(recruitCost, run.recruited + run.recruitQueue, n);
	if (!affordable(run.stock, costs)) return false;
	spend(run.stock, costs);
	run.recruitQueue += n;
	return true;
};

// One recruit at a time, each Recruit time s; leftover time carries to the next
// and is dropped once the queue is empty. O(1): k whole recruits at once, with
// the same tolerance as atLeast(progress, k × Recruit time).
export const advanceRecruits = (state: State, dt: number): void => {
	const run = state.run;
	if (run.recruitQueue === 0) return;
	run.recruitProgress += dt;
	const k = Math.min(
		run.recruitQueue,
		Math.floor(run.recruitProgress / recruitTime + EPSILON),
	);
	run.recruitProgress = Math.max(0, run.recruitProgress - k * recruitTime);
	run.recruitQueue -= k;
	run.recruited += k;
	if (run.recruitQueue === 0) run.recruitProgress = 0;
};
