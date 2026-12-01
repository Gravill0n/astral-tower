// Mana grid (GDD 3.3): supply, demand and the shortage factor.
import { balance } from "../data/index.ts";
import { apprentices } from "./apprentices.ts";
import type { Phase } from "./clock.ts";
import { atLeast } from "./cost.ts";
import { effectiveOverchannel } from "./overchannel.ts";
import { runLines, upgradeBonus } from "./production.ts";
import { type State, TICK } from "./state.ts";

export const baseMana = balance.globals["Base mana generation"].value;
const dt = TICK / 1000;

export const MANA_JAR = "Mana Jar";
const jarRow = balance.buildings.find((b) => b.building === MANA_JAR);
if (!jarRow?.provides)
	throw new Error(`Buildings: ${MANA_JAR} has no provides`);
const jarSize = jarRow.provides;
const jarRate = balance.globals["Mana Jar rate"].value;

// Upgrade effect named in code; a test asserts it exists in the Upgrades tab.
export const JAR_CAPACITY = "Capacity";

// Jars pool their mana in run.jarMana. Bigger jars scales capacity.
const jarsOf = (state: State) => {
	const n = state.run.buildings.filter((b) => b.type === MANA_JAR).length;
	return {
		capacity: n * jarSize * (1 + upgradeBonus(state, JAR_CAPACITY, MANA_JAR)),
		rate: n * jarRate,
	};
};

// Mana/s at full mana: made = base + Mana lines (input-limited, Collectors only
// in starlight phases), demand = Σ draw × uptime, factor = supply ÷ demand
// capped at 1. Pure: runs the lines on a scratch copy of the run. One pass, so
// uptimes are those before the factor applies (plan, Risks).
export const manaFlow = (state: State, phase: Phase) =>
	manaFlowRun(state, phase).grid;

// manaFlow plus its scratch run, which is exactly the real tick's run when the
// factor is 1 (same stock and factors), so tick can keep it instead.
export const manaFlowRun = (state: State, phase: Phase) => {
	const run = state.run;
	// Every run field runLines writes must be copied here and copied back in
	// tick's full-mana path; any other field is shared with the real run.
	const scratch = {
		...state,
		run: {
			...run,
			stock: { ...run.stock },
			produced: { ...run.produced },
			milestones: { ...run.milestones },
		},
	};
	// Seam: hunger (M5).
	const lines = runLines(scratch, dt, {
		overchannel: effectiveOverchannel(state),
		mana: 1,
		apprentice: apprentices(state).factor,
		apprenticeSpeed: 1,
		starlight: phase.starlightCollector,
	});
	const made = baseMana + lines.made / dt;
	const demand = lines.drawn;
	// Jars cover a deficit or take a surplus, at most rate and what is stored
	// or room left; the rest of a surplus is wasted.
	const jars = jarsOf(state);
	const stored = run.jarMana / dt;
	const room = Math.max(0, jars.capacity - run.jarMana) / dt;
	const net = made - demand;
	const discharge = Math.min(jars.rate, stored, Math.max(0, -net));
	const charge = Math.min(jars.rate, room, Math.max(0, net));
	const supply = made + discharge;
	const factor = atLeast(supply, demand) ? 1 : supply / demand;
	const grid = {
		made,
		drawn: demand * factor,
		demand,
		factor,
		wasted: Math.max(0, net - charge),
		charge,
		discharge,
	};
	return { grid, run: scratch.run, lines };
};

// Applies one tick of jar flow; sets fillManaJar when the pool is full.
export const chargeJars = (
	state: State,
	grid: ReturnType<typeof manaFlow>,
): void => {
	const run = state.run;
	run.jarMana += (grid.charge - grid.discharge) * dt;
	const { capacity } = jarsOf(state);
	if (capacity > 0 && atLeast(run.jarMana, capacity))
		run.milestones.fillManaJar = true;
};
