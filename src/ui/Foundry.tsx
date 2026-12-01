// Arcane Foundry screen (GDD 5.3): the mana header, one card per building
// type with its recipe rows, − / + steppers (15), the Idle row, ▸ details
// with the formula, figures and ratio helper, and locked recipes.

import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { buyUpgrade, EPSILON } from "../core/cost.ts";
import type { FoundryView } from "../core/foundry.ts";
import { setOverchannel, tidySpark } from "../core/overchannel.ts";
import { stepDown, stepUp } from "../core/tower.ts";
import { formatDuration, formatNumber, formatRate } from "./format.ts";
import { useAct, useGame } from "./Shell.tsx";

type Section = FoundryView["sections"][number];
type Row = Section["rows"][number];
type Qty = { resource: string; qty: number };

const costText = (list: Qty[], n: (x: number) => string) =>
	list.map((c) => `${n(c.qty)} ${c.resource}`).join(" + ");

const useN = () => {
	const format = useGame((s) => s.prefs.numberFormat);
	return { format, n: (x: number) => formatNumber(x, format) };
};

const Details = ({ row, id }: { row: Row; id: string }) => {
	const { format, n } = useN();
	const f = row.formula;
	const qty = (list: Qty[]) =>
		list.map((p) => `${n(p.qty)} ${p.resource}`).join(" + ");
	const out = [{ resource: f.output, qty: f.outQty }, ...f.byproducts];
	const figures = (label: string, x: Row["per"]) => (
		<p>
			<strong>{label}</strong> Makes {n(x.makes)} {f.output}/s
			{x.uses.length > 0 &&
				` · Uses ${x.uses.map((u) => `${n(u.rate)} ${u.resource}`).join(" + ")} /s`}
			{` · Mana ${n(x.mana)}/s · Apprentices ${n(x.apprentices)}`}
		</p>
	);
	return (
		<div id={id} className="recipe-details">
			<p>
				{f.inputs.length > 0 && `${qty(f.inputs)} `}→ {qty(out)} every{" "}
				{n(f.time)} s
			</p>
			{figures("Per building", row.per)}
			{figures(`Total · ×${n(row.count)}`, row.total)}
			{row.output && (
				<p>
					<strong>{row.output.resource} net</strong>{" "}
					<span className={row.output.net < 0 ? "loss" : "gain"}>
						{formatRate(row.output.net, format, "s")}
					</span>{" "}
					· {n(row.output.stock)} / {n(row.output.cap)} stored
				</p>
			)}
			{row.helper && (
				<p className="gold">
					{/* GDD 5.3: rounded up to the half building for display. */}+
					{n(Math.ceil(row.helper.count * 2) / 2)} × {row.helper.building} to
					keep up
				</p>
			)}
		</div>
	);
};

const RecipeRow = ({
	type,
	row,
	idle,
	bottleneck,
}: {
	type: string;
	row: Row;
	idle: number;
	bottleneck: boolean;
}) => {
	const [open, setOpen] = useState(false);
	const act = useAct();
	const { n } = useN();
	const pct = `${n(row.uptime * 100)}%`;
	const paused = row.count - row.running;
	const id = `details-${row.recipe.replaceAll(/\W/g, "-")}`;
	return (
		<li className={bottleneck ? "recipe bottleneck" : "recipe"}>
			<div className="recipe-line">
				{/* ▸ and the name never part; the stepper wraps below instead. */}
				<div className="recipe-head">
					<button
						type="button"
						className="floor-toggle"
						aria-expanded={open}
						aria-controls={id}
						aria-label={`Details for ${row.recipe}`}
						onClick={() => setOpen(!open)}
					>
						<span aria-hidden="true">▸</span>
					</button>
					<div className="grow">
						<strong>
							{row.recipe} ×{n(row.count)}
							{/* GDD 5.3 glow: a word too, never the outline alone. */}
							{bottleneck && <span className="sr-only"> · Bottleneck</span>}
						</strong>
						<small className="muted">
							{n(row.per.makes)}/s each · {n(row.per.mana)} mana each
							{row.running > 0 && ` · ${pct} uptime`}
							{row.running > 0 &&
								row.uptime < 1 &&
								row.limit &&
								(row.limit === "cap"
									? " · store full"
									: ` · short of ${row.limit}`)}
							{paused > 0 && ` · ${n(paused)} paused`}
						</small>
					</div>
				</div>
				<div className="stepper">
					<button
						type="button"
						className="btn"
						aria-label={`One fewer ${type} on ${row.recipe}`}
						disabled={row.count === 0}
						onClick={() => act((s) => stepDown(s, row.recipe))}
					>
						−
					</button>
					<span>×{n(row.count)}</span>
					<button
						type="button"
						className="btn"
						aria-label={`One more ${type} on ${row.recipe}`}
						disabled={idle === 0}
						onClick={() => act((s) => stepUp(s, type, row.recipe))}
					>
						+
					</button>
				</div>
			</div>
			{open && <Details row={row} id={id} />}
		</li>
	);
};

const SectionCard = ({
	s,
	bottleneck,
}: {
	s: Section;
	bottleneck: string | null;
}) => {
	const { n } = useN();
	const floors = useGame((v) => v.view.tower.floors);
	const downtime = useGame((v) => v.view.tower.downtime);
	const where = s.floors
		.map((f) =>
			f === 0
				? "Floor 0 · Orbit"
				: (floors.find((x) => x.floor === f)?.label ?? `Floor ${f}`),
		)
		.join(", ");
	const heading = `foundry-${s.type.replaceAll(/\W/g, "-")}`;
	return (
		<section className="card foundry-section" aria-labelledby={heading}>
			<div className="orbit-head">
				<h2 id={heading} className="section-name">
					{s.type}
				</h2>
				<span className="muted grow">
					{s.count === 0
						? `None built right now${s.rows[0] ? ` · build one for the next ${s.rows[0].formula.output}` : ""}`
						: `${n(s.count)} built · ${n(s.drawn)} mana/s · ${where}`}
				</span>
				<Link
					to="/buildings"
					search={{ build: s.type }}
					className="btn"
					aria-label={`Build more ${s.type}`}
				>
					<span>
						Build more <span aria-hidden="true">↗</span>
					</span>
				</Link>
			</div>
			<ul className="recipes" aria-label={`${s.type} recipes`}>
				{s.rows.map((r) => (
					<RecipeRow
						key={r.recipe}
						type={s.type}
						row={r}
						idle={s.idle}
						bottleneck={r.recipe === bottleneck}
					/>
				))}
				{s.idle > 0 && (
					<li className="recipe recipe-line">
						<div className="grow">
							<strong>Idle ×{n(s.idle)}</strong>
							<small className="muted">Not on a recipe</small>
						</div>
					</li>
				)}
				{s.locked.map((l) => (
					<li key={l.recipe} className="recipe recipe-line locked">
						<div className="grow">
							<strong>{l.recipe}</strong>
							<small>{l.text}</small>
						</div>
					</li>
				))}
			</ul>
			{s.count > 0 && (
				<small className="muted">
					Steppers move buildings between recipes ({n(s.count)} in all). A
					switch pauses that building for {n(downtime)} s.
				</small>
			)}
		</section>
	);
};

// Ratios (GDD 5.3): net per second with a sign, in --gain / --loss, and
// stock / cap. Same snapshot as the rows, so steppers update it at once.
const Ratios = () => {
	const ratios = useGame((s) => s.view.foundry.ratios);
	const { format, n } = useN();
	return (
		<ul className="ratios">
			{ratios.map((r) => (
				<li key={r.resource}>
					<span className="grow">{r.resource}</span>
					<strong
						className={
							r.net > EPSILON ? "gain" : r.net < -EPSILON ? "loss" : "muted"
						}
					>
						{Math.abs(r.net) > EPSILON
							? formatRate(r.net, format, "s")
							: `${n(0)}/s`}
					</strong>
					<small className="muted">
						{n(r.stock)} / {n(r.cap)}
					</small>
				</li>
			))}
		</ul>
	);
};

// Overchannel (GDD 5.4, 12.2): absent until a Mana Jar is owned. The slider
// sets every line's speed and draw; the Surge meter fills above 100%; each
// spark can be tidied at once. The spark twinkle stops under reduced motion.
const Overchannel = () => {
	const oc = useGame((s) => s.view.foundry.overchannel);
	const act = useAct();
	const { format, n } = useN();
	if (!oc.on) return null;
	const pct = Math.round(oc.value * 100);
	return (
		<section className="card overchannel" aria-label="Overchannel">
			<div className="overchannel-row">
				<label htmlFor="overchannel">
					<strong>Overchannel</strong>
				</label>
				<input
					id="overchannel"
					className="overchannel-bar"
					type="range"
					min={100}
					max={Math.round(oc.max * 100)}
					step={5}
					value={pct}
					aria-valuetext={`${n(pct)}%`}
					onChange={(e) =>
						act((s) => setOverchannel(s, Number(e.target.value) / 100))
					}
				/>
				<span>{n(pct)}%</span>
			</div>
			<div className="overchannel-row">
				<label htmlFor="surge">
					<strong>Surge</strong>
				</label>
				<meter
					id="surge"
					className="overchannel-bar"
					min={0}
					max={oc.meter}
					value={oc.surge}
				/>
				<span className="muted">
					{n(oc.surge)} / {n(oc.meter)} · {formatRate(oc.rate, format, "s")}
				</span>
			</div>
			{oc.sparks.length > 0 && (
				<ul className="sparks" aria-label="Sparks">
					{oc.sparks.map((s) => {
						const what = [s.type, s.recipe].filter(Boolean).join(" · ");
						return (
							<li key={s.index} className="spark">
								<span aria-hidden="true" className="spark-star">
									✦
								</span>
								<span>
									Spark on {what} · {formatDuration(s.left)}
								</span>
								<button
									type="button"
									className="btn"
									aria-label={`Tidy the spark on ${what}`}
									onClick={() => act((st) => tidySpark(st, s.index))}
								>
									Tidy
								</button>
							</li>
						);
					})}
				</ul>
			)}
		</section>
	);
};

// Upgrades card (GDD 5.6, 12.2): ×1 / ×10 / ×max as on the Buildings screen;
// locked rows greyed with their sheet condition, "Max" once full.
const Upgrades = () => {
	const upgrades = useGame((s) => s.view.foundry.upgrades);
	const act = useAct();
	const { n } = useN();
	return (
		<section className="card panel" aria-labelledby="upgrades">
			<h2 id="upgrades">Upgrades</h2>
			<ul className="recipes">
				{upgrades.map((u) => {
					const full = u.level >= u.max;
					return (
						<li
							key={u.upgrade}
							className={u.locked ? "recipe upgrade locked" : "recipe upgrade"}
						>
							<div className="grow">
								<strong>
									{u.upgrade}{" "}
									<span className="muted">
										{full ? "Max" : `${n(u.level)} / ${n(u.max)}`}
									</span>
								</strong>
								<small>{u.effect}</small>
								{u.locked ? (
									<small>Locked · {u.locked}</small>
								) : (
									!full && (
										<small className="muted">Next: {costText(u.next, n)}</small>
									)
								)}
							</div>
							{!u.locked && (
								<div className="upgrade-buy">
									{u.buy.map((b, i) => {
										// At max level the slots keep their names, all disabled.
										const label = full
											? (["×1", "×10", "×max"][i] ?? "")
											: i === u.buy.length - 1
												? `×max (${n(b.n)})`
												: `×${n(b.n)}`;
										return (
											<button
												// biome-ignore lint/suspicious/noArrayIndexKey: fixed ×1, ×10, ×max slots; a label key would remount the focused ×max
												key={i}
												type="button"
												className="btn"
												aria-label={`Buy ${u.upgrade} ${label}`}
												disabled={!b.ok}
												onClick={() =>
													act((s) => buyUpgrade(s, u.upgrade, b.n))
												}
											>
												{label}
												{b.n > 0 && <small>{costText(b.costs, n)}</small>}
											</button>
										);
									})}
								</div>
							)}
						</li>
					);
				})}
			</ul>
		</section>
	);
};

export const Foundry = () => {
	const sections = useGame((s) => s.view.foundry.sections);
	const bottleneck = useGame((s) => s.view.foundry.bottleneck);
	const sheet = useRef<HTMLDialogElement>(null);
	const opener = useRef<HTMLButtonElement>(null);
	const mana = useGame((s) => s.view.mana);
	const crew = useGame((s) => s.view.apprentices);
	const { n } = useN();
	const short = crew.needed - crew.free;
	return (
		<>
			<div className="foundry-title">
				<h1>Arcane Foundry</h1>
				{/* Mobile only (CSS): the right panel becomes a bottom sheet. */}
				<button
					ref={opener}
					type="button"
					className="btn ratios-open"
					aria-haspopup="dialog"
					onClick={() => sheet.current?.showModal()}
				>
					Ratios
				</button>
			</div>
			<p>
				One section per building type; open a recipe to see its totals and
				per-building numbers
			</p>
			{/* Shortages: a word plus --loss, never colour alone (GDD 3.3, 3.4). */}
			<p className="foundry-head">
				<strong className={mana.short ? "loss" : undefined}>
					{n(mana.drawn)} of {n(mana.made)} mana/s
					{mana.short && " · short"}
				</strong>
				{short > 0 && (
					<strong className="loss">{n(short)} apprentices short</strong>
				)}
			</p>
			<Overchannel />
			<div className="foundry-grid">
				<div className="foundry">
					{sections.map((s) => (
						<SectionCard key={s.type} s={s} bottleneck={bottleneck} />
					))}
				</div>
				{/* Desktop: the right panel. Mobile: after the sections, Ratios in its sheet. */}
				<div className="foundry-side">
					<aside className="card panel ratios-panel" aria-labelledby="ratios">
						<h2 id="ratios">Ratios</h2>
						<p>Net per second; updates as you move recipes</p>
						<Ratios />
					</aside>
					<Upgrades />
				</div>
			</div>
			{/* Opened only by its button, never by a view publish. Outside the
			    aside: a modal under a display:none parent would leave the page
			    inert. A click on the dialog itself is a click on the backdrop. */}
			{/* biome-ignore lint/a11y/useKeyWithClickEvents: Esc is native to <dialog> */}
			<dialog
				ref={sheet}
				className="sheet"
				aria-label="Ratios"
				onClick={(e) => e.target === e.currentTarget && sheet.current?.close()}
				onClose={() => opener.current?.focus()}
			>
				<div className="sheet-body">
					<h2>Ratios</h2>
					<p>Net per second; updates as you move recipes</p>
					<Ratios />
				</div>
			</dialog>
		</>
	);
};
