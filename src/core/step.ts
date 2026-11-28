// Time (GDD 11.1, 11.3): fixed ticks tied to the wall clock, so an open, hidden
// or closed tab runs the identical tick sequence. Phase boundaries fall on whole
// ticks, so no tick straddles a constellation change.
import { balance } from "../data/index.ts";
import { advanceRecruits, apprentices } from "./apprentices.ts";
import { type Phase, phaseAt } from "./clock.ts";
import { atLeast } from "./cost.ts";
import { baseMana, chargeJars, manaFlowRun } from "./mana.ts";
import { advanceSurge, effectiveOverchannel } from "./overchannel.ts";
import { type Line, MANA, runLines } from "./production.ts";
import { type Counts, type State, TICK } from "./state.ts";
import { updateUnlocks } from "./unlocks.ts";

export const TICK_S = TICK / 1000;

const cycleS = balance.globals["Clock cycle"].value * 60;
const capTicks = Math.floor(
	(balance.globals["Offline cap"].value * 3_600_000) / TICK,
);

// One tick of TICK_S seconds in `phase`. Returns its lines' uptimes.
export const tick = (state: State, phase: Phase): Line[] => {
	const dt = TICK_S;
	const run = state.run;
	const dry = manaFlowRun(state, phase);
	const grid = dry.grid;
	// Shortage = supply (base, lines and jar discharge) below demand (GDD 3.3).
	if (grid.factor < 1) run.milestones.manaShortage = true;
	chargeJars(state, grid);
	let lines = dry.lines;
	if (grid.factor === 1) {
		// Full mana: the dry run (one TICK) already ran these lines on copies of
		// this stock; copy back in place so state objects keep their identity.
		Object.assign(run.stock, dry.run.stock);
		Object.assign(run.produced, dry.run.produced);
		Object.assign(run.milestones, dry.run.milestones);
	} else {
		// Seam: hunger (M5).
		lines = runLines(state, dt, {
			overchannel: effectiveOverchannel(state),
			mana: grid.factor,
			apprentice: apprentices(state).factor,
			apprenticeSpeed: 1,
			starlight: phase.starlightCollector,
		});
	}
	// Supplied mana: base + Attuners + Collectors (GDD 3.3).
	run.produced[MANA] = (run.produced[MANA] ?? 0) + baseMana * dt + lines.made;
	advanceRecruits(state, dt);
	// Downtime and spark pauses end on tick boundaries, offline as online.
	for (const b of run.buildings) {
		b.pause = Math.max(0, b.pause - dt);
		b.spark = Math.max(0, b.spark - dt);
	}
	// After the timers, so a spark pauses for exactly Spark pause ticks.
	advanceSurge(state, dt, phase);
	run.elapsed += dt;
	if (atLeast(run.elapsed, cycleS)) run.milestones.clockCycle = true;
	updateUnlocks(state);
	return lines.lines;
};

// Advances `state` in place to the last whole tick before `now`. Returns ms
// simulated and ms skipped beyond the Offline cap. A clock behind `state.time`
// is a no-op: progress pauses until real time catches up. So is a `now` that is
// not finite or beyond MAX_SAFE_INTEGER, which would corrupt `state.time`.
export const step = (
	state: State,
	now: number,
): { simulated: number; skipped: number } => {
	if (!Number.isFinite(now) || now > Number.MAX_SAFE_INTEGER)
		return { simulated: 0, skipped: 0 };
	const ticks = Math.floor((now - state.time) / TICK);
	if (!(ticks > 0)) return { simulated: 0, skipped: 0 };
	const skipped = Math.max(0, ticks - capTicks);
	state.time += skipped * TICK;
	for (let i = skipped; i < ticks; i++) {
		tick(state, phaseAt(state.time));
		state.time += TICK;
	}
	return { simulated: (ticks - skipped) * TICK, skipped: skipped * TICK };
};

// Per-second change of one real tick on a copy, so views match what the tower
// will do (shortages, pauses, caps), with that tick's lines. `state` is untouched.
export const nextTick = (state: State) => {
	const copy = structuredClone(state);
	const lines = tick(copy, phaseAt(copy.time));
	const delta = (after: Counts, before: Counts) => {
		const out: Counts = {};
		for (const k of new Set([...Object.keys(after), ...Object.keys(before)]))
			out[k] = ((after[k] ?? 0) - (before[k] ?? 0)) / TICK_S;
		return out;
	};
	return {
		lines,
		made: delta(copy.run.produced, state.run.produced),
		net: delta(copy.run.stock, state.run.stock),
	};
};

export type NextTick = ReturnType<typeof nextTick>;
