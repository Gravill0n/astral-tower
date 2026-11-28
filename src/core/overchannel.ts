// Overchannel (GDD 5.4): line speed and mana draw above 100%, the Surge meter
// and sparks. Deterministic (a hash of state.time), so offline = online.
import { balance } from "../data/index.ts";
import { type Phase, phaseAt } from "./clock.ts";
import { atLeast } from "./cost.ts";
import { MANA_JAR } from "./mana.ts";
import { runs, upgradeBonus } from "./production.ts";
import { type State, TICK } from "./state.ts";

const g = balance.globals;
const max = g["Overchannel max"].value;
const meter = g["Surge meter size"].value;
const fillAtMax = g["Surge fill at max Overchannel"].value;
const sparkPause = g["Spark pause"].value;

// Upgrade effect named in code; a test asserts it exists in the Upgrades tab.
export const SURGE_FILL = "Surge fill rate";

// Available while the player owns a Mana Jar this run.
export const overchannelOn = (state: State): boolean =>
	state.run.buildings.some((b) => b.type === MANA_JAR);

// The overchannel lines and draw use: 1 while off, whatever the run holds.
export const effectiveOverchannel = (state: State): number =>
	overchannelOn(state) ? state.run.overchannel : 1;

// Clamps to [1, Overchannel max]. False and untouched when off or not a number.
export const setOverchannel = (state: State, x: number): boolean => {
	if (!overchannelOn(state) || Number.isNaN(x)) return false;
	state.run.overchannel = Math.min(max, Math.max(1, x));
	return true;
};

// 32-bit integer mix: picks the sparked building without RNG state.
const hash = (n: number): number => {
	let h = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
	h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
	return (h ^ (h >>> 16)) >>> 0;
};

// Surge points/s while some building runs: (oc − 1)/(max − 1) × fill at max
// × (1 + Steady hands).
export const surgeRate = (state: State): number =>
	(max > 1 ? (effectiveOverchannel(state) - 1) / (max - 1) : 0) *
	fillAtMax *
	Math.max(0, 1 + upgradeBonus(state, SURGE_FILL)); // never drains the meter

// Fills the meter at (oc − 1)/(max − 1) × fill at max × (1 + Steady hands),
// only while some building runs. When full, a running building picked by a
// hash of state.time gets a spark, the meter empties and run.sparks counts it.
export const advanceSurge = (
	state: State,
	dt: number,
	phase: Phase = phaseAt(state.time),
): void => {
	const run = state.run;
	const running = run.buildings.filter((b) =>
		runs(b, phase.starlightCollector),
	);
	if (running.length === 0) return;
	run.surge += surgeRate(state) * dt;
	if (!atLeast(run.surge, meter)) return;
	running[hash(state.time / TICK) % running.length].spark = sparkPause;
	run.surge = 0;
	run.sparks += 1;
};

// Tidies the spark on building `index` at once. False for no spark there.
export const tidySpark = (state: State, index: number): boolean => {
	const b = state.run.buildings[index];
	if (!b || !(b.spark > 0)) return false;
	b.spark = 0;
	return true;
};
