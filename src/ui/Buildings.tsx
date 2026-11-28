// Buildings screen (GDD 4.3). M4 Task 10: Floor 0 · Orbit, with Mine by hand,
// bulk drill building (3.2) and the per-ore drill steppers.

import { buyBuilding } from "../core/cost.ts";
import { mineByHand } from "../core/production.ts";
import { stepDown, stepUp } from "../core/tower.ts";
import { STAR_DRILL, type TowerView } from "../core/view.ts";
import { formatDuration, formatNumber, formatRate } from "./format.ts";
import { useAct, useGame } from "./Shell.tsx";

type Pair = TowerView["orbit"]["next"][number];

// Sheet names verbatim; the plural adds "s", as upgrade targets do.
const drills = (n: string, count: number) =>
	`${n} ${STAR_DRILL}${count === 1 ? "" : "s"}`;

const Orbit = () => {
	const orbit = useGame((s) => s.view.tower.orbit);
	const format = useGame((s) => s.prefs.numberFormat);
	const act = useAct();
	const n = (x: number) => formatNumber(x, format);
	const cost = (costs: Pair[]) =>
		costs.map((c) => `${n(c.qty)} ${c.resource}`).join(" + ");
	const max = orbit.buy.length - 1;
	return (
		<section className="card orbit" aria-labelledby="orbit-heading">
			<div className="orbit-head">
				<h2 id="orbit-heading">Floor 0 · Orbit</h2>
				<span className="muted">
					{drills(n(orbit.count), orbit.count)} · no floor space
				</span>
				<span className="pill">Next drill: {cost(orbit.next)}</span>
			</div>
			<div className="hand">
				<div className="grow">
					<strong>Mine by hand</strong>
					<small>
						+{n(orbit.hand.qty)} {orbit.hand.unit} per click ·{" "}
						{n(orbit.hand.stock)} / {n(orbit.hand.cap)}
					</small>
				</div>
				<button
					type="button"
					className="btn btn-gold"
					aria-label="Mine by hand"
					onClick={() => act(mineByHand)}
				>
					Mine
				</button>
			</div>
			<fieldset className="build" aria-labelledby="build-drill">
				<div className="grow">
					<strong id="build-drill">Build {STAR_DRILL}</strong>
					{orbit.locked && <small>Locked · {orbit.locked}</small>}
				</div>
				{orbit.buy.map((b, i) => {
					const label = i === max ? `×max (${n(b.n)})` : `×${n(b.n)}`;
					return (
						<button
							// biome-ignore lint/suspicious/noArrayIndexKey: fixed ×1, ×10, ×max slots; a label key would remount the focused ×max
							key={i}
							type="button"
							className="btn"
							aria-label={`Build ${STAR_DRILL} ${label}`}
							disabled={!b.ok}
							onClick={() => act((s) => buyBuilding(s, STAR_DRILL, b.n))}
						>
							{label}
							{b.n > 0 && <small>{cost(b.costs)}</small>}
						</button>
					);
				})}
			</fieldset>
			{(orbit.rows.length > 0 || orbit.idle > 0) && (
				<ul className="ores" aria-label="Drills per ore">
					{orbit.rows.map((r) => (
						<li key={r.recipe} className="ore">
							<div className="grow">
								<strong>{r.ore}</strong>
								<small>
									<span className="teal">
										{formatRate(r.rate, format, "s")}
									</span>{" "}
									· {n(r.stock)} / {n(r.cap)}
								</small>
								{r.paused > 0 && (
									<small className="lilac">
										{n(r.paused)} switching · {formatDuration(r.pauseS)}
									</small>
								)}
							</div>
							<div className="stepper">
								<button
									type="button"
									className="btn"
									aria-label={`Move one ${STAR_DRILL} off ${r.ore}`}
									disabled={r.drills === 0}
									onClick={() => act((s) => stepDown(s, r.recipe))}
								>
									−
								</button>
								<span>×{n(r.drills)}</span>
								<button
									type="button"
									className="btn"
									aria-label={`Move one ${STAR_DRILL} onto ${r.ore}`}
									disabled={orbit.idle === 0}
									onClick={() => act((s) => stepUp(s, STAR_DRILL, r.recipe))}
								>
									+
								</button>
							</div>
						</li>
					))}
					{orbit.idle > 0 && (
						<li className="ore">
							<div className="grow">
								<strong>Idle</strong>
								<small>{STAR_DRILL}s not mining</small>
							</div>
							<div className="stepper">
								<span>×{n(orbit.idle)}</span>
							</div>
						</li>
					)}
				</ul>
			)}
		</section>
	);
};

export const Buildings = () => (
	<>
		<h1>Buildings</h1>
		<p>Pick a building to edit it, or an empty space to build</p>
		<Orbit />
	</>
);
