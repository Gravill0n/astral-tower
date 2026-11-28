// Buildings screen (GDD 4.3): the floor stack (next floor, built floors, one
// expanded to its grid), then Floor 0 · Orbit, with Mine by hand, bulk drill
// building (3.2) and the per-ore drill steppers; the build and edit panels
// (4.3) in one dialog, the Undo notice after Remove (12.5), and Recruit (3.4).

import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { APPRENTICE_QUARTERS, recruit } from "../core/apprentices.ts";
import { buyBuilding } from "../core/cost.ts";
import { mineByHand } from "../core/production.ts";
import { MAX_FLOOR_NAME } from "../core/state.ts";
import {
	buyFloor,
	duplicateBuilding,
	moveBuilding,
	removeBuilding,
	renameFloor,
	restoreBuilding,
	setRecipe,
	stepDown,
	stepUp,
} from "../core/tower.ts";
import { STAR_DRILL, type TowerView } from "../core/view.ts";
import { formatDuration, formatNumber, formatRate } from "./format.ts";
import { SCREENS, useAct, useGame } from "./Shell.tsx";

type Pair = TowerView["orbit"]["next"][number];
type Floor = TowerView["floors"][number];
type Option = Floor["build"][number];
type Cell = Floor["cells"][number];
// The build panel's floor and the type to select (deep link), or the edit
// panel's building (index) and the floor it was opened on.
type Target = { floor: number; type?: string; index?: number };
// What Remove took, for Undo (GDD 12.5), timers included.
type Removed = Pick<Cell, "type" | "recipe" | "refund"> & {
	floor: number;
	label: string;
	pause?: number;
	spark?: number;
};
const UNDO_MS = 10_000; // GDD 12.5: Undo for 10 s

// A sheet module ("Gardens") by its screen title ("Starlight Gardens").
const title = (module: string) =>
	SCREENS.find((s) => s.label === module)?.title ?? module;
const opensWith = (module: string) => `Opens with the ${title(module)}`;

const useCost = () => {
	const format = useGame((s) => s.prefs.numberFormat);
	const n = (x: number) => formatNumber(x, format);
	return {
		n,
		cost: (costs: Pair[]) =>
			costs.map((c) => `${n(c.qty)} ${c.resource}`).join(" + "),
	};
};

const NextFloor = () => {
	const next = useGame((s) => s.view.tower.next);
	const act = useAct();
	const { cost } = useCost();
	if (!next) return null;
	return (
		<section className="floor floor-next" aria-labelledby="floor-next">
			<div className="grow">
				<h2 id="floor-next">
					Floor {next.floor} · needs {cost(next.costs)}
				</h2>
				{next.locked && <small className="muted">Locked · {next.locked}</small>}
			</div>
			<button
				type="button"
				className="btn btn-gold"
				disabled={!next.ok}
				onClick={() => act(buyFloor)}
			>
				Buy floor
			</button>
		</section>
	);
};

// Recruiting (GDD 3.4, 12.2): count of room, the queue's countdown, then
// Recruit ×1 / ×10 / ×max, disabled with the reason.
const Recruit = () => {
	const r = useGame((s) => s.view.tower.recruit);
	const act = useAct();
	const { n, cost } = useCost();
	const max = r.buy.length - 1;
	return (
		<fieldset className="build" aria-labelledby="recruit-heading">
			<div className="grow">
				<strong id="recruit-heading">Recruit apprentices</strong>
				<small>
					{n(r.count)} of {n(r.room)} room
					{r.queued > 0 &&
						` · ${n(r.queued)} queued · ${formatDuration(r.leftS)}`}
				</small>
				{r.reason && (
					<small className="coral">
						{r.reason === "room"
							? `No room · build ${APPRENTICE_QUARTERS}`
							: `Needs ${cost(r.next)}`}
					</small>
				)}
			</div>
			{r.buy.map((b, i) => {
				const label = i === max ? `×max (${n(b.n)})` : `×${n(b.n)}`;
				return (
					<button
						// biome-ignore lint/suspicious/noArrayIndexKey: fixed ×1, ×10, ×max slots
						key={i}
						type="button"
						className={i === 0 ? "btn btn-gold" : "btn"}
						aria-label={`Recruit ${label}`}
						disabled={!b.ok}
						onClick={() => act((s) => recruit(s, b.n))}
					>
						Recruit {label}
						{b.n > 0 && <small>{cost(b.costs)}</small>}
					</button>
				);
			})}
		</fieldset>
	);
};

// Floor names are player input: React renders them as text, the input and
// renameFloor bound them to MAX_FLOOR_NAME.
const Rename = ({ floor }: { floor: Floor }) => {
	const act = useAct();
	const id = `floor-${floor.floor}-name`;
	return (
		<form
			className="rename"
			onSubmit={(e) => {
				e.preventDefault();
				e.currentTarget.querySelector("input")?.blur();
			}}
		>
			<label htmlFor={id} className="muted">
				Floor {floor.floor} name
			</label>
			<input
				// Remounts on a saved rename so the field shows the stored name.
				key={floor.name}
				id={id}
				defaultValue={floor.name}
				maxLength={MAX_FLOOR_NAME}
				placeholder={`Floor ${floor.floor}`}
				autoComplete="off"
				onBlur={(e) => {
					const name = e.currentTarget.value.trim();
					e.currentTarget.value = name;
					act((s) => renameFloor(s, floor.floor, name));
				}}
			/>
		</form>
	);
};

const FloorRow = ({
	floor: f,
	open,
	onToggle,
	onBuild,
}: {
	floor: Floor;
	open: boolean;
	onToggle: () => void;
	onBuild: (t: Target) => void;
}) => {
	const { n } = useCost();
	const grid = `floor-${f.floor}-grid`;
	return (
		<section className="card floor" aria-labelledby={`floor-${f.floor}`}>
			<div className="floor-head">
				<h2 id={`floor-${f.floor}`}>
					<button
						type="button"
						className="floor-toggle"
						aria-expanded={open}
						aria-controls={grid}
						onClick={onToggle}
					>
						<span aria-hidden="true">▸</span>
						{f.label}
					</button>
				</h2>
				<span className="muted">
					{n(f.used)} / {n(f.total)} space
					{open && ` · ${n(f.cells.length)} buildings`}
				</span>
				{f.free > 0 && <span className="pill">{n(f.free)} free</span>}
			</div>
			{!open && f.chips.length > 0 && (
				<ul className="chips" aria-label={`Buildings on ${f.label}`}>
					{f.chips.map((c) => (
						<li key={c.type}>
							{c.type} ×{n(c.count)}
						</li>
					))}
				</ul>
			)}
			{open && (
				<>
					<Rename floor={f} />
					{/* 4 columns, one cell per space: CSS grid packs them (GDD 4.1).
					    Buttons open the build and edit panels (M4 Tasks 13, 14). */}
					<div id={grid} className="floor-grid">
						{f.cells.map((c) => {
							const role = c.role ?? (c.opensWith && opensWith(c.opensWith));
							return (
								<button
									key={c.index}
									type="button"
									className="cell"
									style={{ gridColumn: `span ${c.space}` }}
									aria-label={role ? `${c.type} · ${role}` : c.type}
									onClick={() => onBuild({ floor: f.floor, index: c.index })}
								>
									<strong>{c.type}</strong>
									{role && <small className="muted">{role}</small>}
								</button>
							);
						})}
						{Array.from({ length: f.free }, (_, i) => (
							<button
								// biome-ignore lint/suspicious/noArrayIndexKey: interchangeable empty cells
								key={i}
								type="button"
								className="cell cell-free"
								aria-label={`Build on ${f.label}`}
								onClick={() => onBuild({ floor: f.floor })}
							>
								+
							</button>
						))}
					</div>
				</>
			)}
		</section>
	);
};

// One floor open at a time; until the player picks, the view's default.
const Floors = ({ onBuild }: { onBuild: (t: Target) => void }) => {
	const floors = useGame((s) => s.view.tower.floors);
	const fallback = useGame((s) => s.view.tower.open);
	const [chosen, setChosen] = useState<number | null>();
	const open = chosen === undefined ? fallback : chosen;
	return floors.map((f) => (
		<FloorRow
			key={f.floor}
			floor={f}
			open={open === f.floor}
			onToggle={() => setChosen(open === f.floor ? null : f.floor)}
			onBuild={onBuild}
		/>
	));
};

const purposeText = (p: Option["purpose"], n: (x: number) => string) =>
	!p
		? null
		: p.kind === "makes"
			? p.outputs.join(", ")
			: p.kind === "room"
				? `Room for ${n(p.n)} more apprentices`
				: p.kind === "stores"
					? `Stores ${n(p.n)} mana`
					: opensWith(p.module);

// The panel's content, mounted on each open so the picks start fresh: every
// option greyed with its reasons when locked or not fitting (GDD 3.2), the
// recipe picker and preview, then Build ×1 / ×10 / ×max.
const BuildForm = ({
	floor: f,
	initial,
	onDone,
}: {
	floor: Floor;
	initial?: string;
	onDone: () => void;
}) => {
	const act = useAct();
	const { n, cost } = useCost();
	const [type, setType] = useState(
		initial ?? f.build.find((o) => !o.locked && o.fits)?.type,
	);
	const [recipe, setRecipe] = useState<string>();
	const o = f.build.find((x) => x.type === type);
	const open = o?.recipes.filter((r) => !r.locked) ?? [];
	const r = open.find((x) => x.recipe === recipe) ?? open[0];
	const max = (o?.buy.length ?? 0) - 1;
	return (
		<>
			<p className="muted">
				{n(f.free)} space free · costs rise with each one you own
			</p>
			<fieldset className="options">
				<legend className="sr-only">Building</legend>
				{f.build.map((x) => {
					const id = `build-${x.type.replace(/\W/g, "-")}`;
					const reasons = [
						x.locked && `Locked · ${x.locked}`,
						!x.fits && `Needs ${n(x.space)} space · ${n(f.free)} free`,
					].filter(Boolean);
					return (
						<label key={x.type} className="option">
							<input
								type="radio"
								className="option-radio"
								name="build-type"
								value={x.type}
								checked={x.type === type}
								disabled={reasons.length > 0}
								aria-label={x.type}
								aria-describedby={id}
								onChange={() => {
									setType(x.type);
									setRecipe(undefined);
								}}
							/>
							<span className="grow" id={id}>
								<span className="option-head">
									<strong>{x.type}</strong>
									<span className="muted">{n(x.space)} space</span>
								</span>
								<small className="muted">
									{[purposeText(x.purpose, n), cost(x.next)]
										.filter(Boolean)
										.join(" · ")}
								</small>
								{reasons.length > 0 && (
									<small className="coral">{reasons.join(" · ")}</small>
								)}
							</span>
						</label>
					);
				})}
			</fieldset>
			{o && (
				<div className="build-new">
					{o.recipes.length > 0 && (
						<label className="recipe-pick">
							<span className="muted">Recipe</span>
							<select
								value={r?.recipe ?? ""}
								onChange={(e) => setRecipe(e.currentTarget.value)}
							>
								{o.recipes.map((x) => (
									<option key={x.recipe} value={x.recipe} disabled={!!x.locked}>
										{x.locked ? `${x.recipe} · ${x.locked}` : x.recipe}
									</option>
								))}
							</select>
						</label>
					)}
					<p aria-live="polite">
						New {o.type}{" "}
						{o.purpose?.kind === "opens"
							? `takes ${n(o.space)} space · works once the ${title(o.purpose.module)} open`
							: r
								? `makes ${n(r.makes)} ${r.output}/s, draws ${n(r.draws)} mana/s and needs ${n(r.needs)} apprentice${r.needs === 1 ? "" : "s"}`
								: (purposeText(o.purpose, n)?.toLowerCase() ?? "")}
					</p>
					<div className="build-buttons">
						{o.buy.map((b, i) => {
							const label = i === max ? `×max (${n(b.n)})` : `×${n(b.n)}`;
							return (
								<button
									// biome-ignore lint/suspicious/noArrayIndexKey: fixed ×1, ×10, ×max slots
									key={i}
									type="button"
									className={i === 0 ? "btn btn-gold" : "btn"}
									aria-label={`Build ${o.type} ${label}`}
									disabled={!b.ok}
									onClick={() => {
										act((s) =>
											buyBuilding(s, o.type, b.n, {
												floor: f.floor,
												recipe: r?.recipe,
											}),
										);
										onDone();
									}}
								>
									Build {label}
									{b.n > 0 && <small>{cost(b.costs)}</small>}
								</button>
							);
						})}
					</div>
				</div>
			)}
		</>
	);
};

const plural = (n: string, x: number, word: string) =>
	`${n} ${word}${x === 1 ? "" : "s"}`;

// Edit panel (GDD 4.3): title line, recipe picker (locked ones greyed with
// their condition), what one makes, uses and draws, the downtime countdown,
// the rune socket, then Move, Duplicate and Remove. Inert buildings get only
// their note and the three actions. Actions apply at once; the panel stays.
const EditForm = ({
	floor: f,
	cell: c,
	onRemove,
}: {
	floor: Floor;
	cell: Cell;
	onRemove: (r: Removed) => void;
}) => {
	const act = useAct();
	const { n, cost } = useCost();
	const downtime = useGame((s) => s.view.tower.downtime);
	const o = f.build.find((x) => x.type === c.type);
	const recipes = o?.recipes ?? [];
	const r = recipes.find((x) => x.recipe === c.recipe);
	const rate = (p: { resource: string; rate: number }) =>
		`${n(p.rate)} ${p.resource}/s`;
	const dup = c.duplicate.reason;
	return (
		<>
			<p className="muted">
				{[
					f.label,
					`${n(c.space)} space`,
					c.apprentices > 0 &&
						plural(n(c.apprentices), c.apprentices, "apprentice"),
				]
					.filter(Boolean)
					.join(" · ")}
			</p>
			{c.opensWith ? (
				<p>{opensWith(c.opensWith)}</p>
			) : recipes.length > 0 ? (
				<>
					<fieldset className="options">
						<legend className="muted">Recipe</legend>
						{recipes.map((x) => (
							<label key={x.recipe} className="option">
								<input
									type="radio"
									className="option-radio"
									name="edit-recipe"
									value={x.recipe}
									checked={x.recipe === c.recipe}
									disabled={!!x.locked}
									aria-label={x.recipe}
									onChange={() => act((s) => setRecipe(s, c.index, x.recipe))}
								/>
								<span className="grow">
									<strong>{x.recipe}</strong>
									{x.locked && (
										<small className="coral">Locked · {x.locked}</small>
									)}
								</span>
							</label>
						))}
					</fieldset>
					{c.pause > 0 && (
						<p className="lilac">Switching · {formatDuration(c.pause)} left</p>
					)}
					{r ? (
						<dl className="figures">
							<dt>Makes</dt>
							<dd>
								{[{ resource: r.output, rate: r.makes }, ...r.by]
									.map(rate)
									.join(" + ")}
							</dd>
							{r.uses.length > 0 && (
								<>
									<dt>Uses</dt>
									<dd>{r.uses.map(rate).join(" + ")}</dd>
								</>
							)}
							<dt>Draws</dt>
							<dd>{n(r.draws)} mana/s</dd>
						</dl>
					) : (
						<p>Idle · pick a recipe to start it</p>
					)}
					<p className="muted">Rune socket · opens with the Guild</p>
					<p className="muted">
						Switching recipe or floor pauses this building for {n(downtime)} s.
					</p>
				</>
			) : (
				o?.purpose && <p>{purposeText(o.purpose, n)}</p>
			)}
			<fieldset className="edit-actions">
				<legend className="muted">Move</legend>
				{c.move.length === 0 && (
					<small className="muted">No other floor yet</small>
				)}
				{c.move.map((m) => (
					<button
						key={m.floor}
						type="button"
						className="btn"
						aria-label={`Move to ${m.label}`}
						disabled={!m.ok}
						onClick={() => act((s) => moveBuilding(s, c.index, m.floor))}
					>
						{m.label}
						{!m.ok && <small>No room</small>}
					</button>
				))}
			</fieldset>
			<div className="edit-actions">
				<button
					type="button"
					className="btn"
					aria-label="Duplicate"
					aria-describedby="edit-dup"
					disabled={dup !== null}
					onClick={() => act((s) => duplicateBuilding(s, c.index))}
				>
					Duplicate
					<small id="edit-dup">
						{dup === "space"
							? `Needs ${n(c.space)} space · ${n(f.free)} free`
							: dup === "limit"
								? "No more can be built"
								: dup === "stock"
									? `Needs ${cost(c.duplicate.costs)}`
									: cost(c.duplicate.costs)}
					</small>
				</button>
				<button
					type="button"
					className="btn btn-remove"
					aria-label="Remove"
					aria-describedby="edit-refund"
					onClick={() =>
						onRemove({
							type: c.type,
							recipe: c.recipe,
							refund: c.refund,
							floor: f.floor,
							label: f.label,
						})
					}
				>
					Remove
					<small id="edit-refund">Refunds {cost(c.refund)}</small>
				</button>
			</div>
		</>
	);
};

// One native modal for both panels: a right drawer from 768px, the bottom
// sheet below (CSS). Esc closes it natively, as does a click on the backdrop;
// focus goes back to what opened it.
const BuildPanel = ({
	target,
	onClose,
	onRemove,
}: {
	target: Target | null;
	onClose: () => void;
	onRemove: (r: Removed) => void;
}) => {
	const ref = useRef<HTMLDialogElement>(null);
	const floors = useGame((s) => s.view.tower.floors);
	const edit = target?.index;
	// The edited building may have moved floors: find it by index.
	const f =
		target &&
		floors.find((x) =>
			edit === undefined
				? x.floor === target.floor
				: x.cells.some((c) => c.index === edit),
		);
	const cell = f?.cells.find((c) => c.index === edit);
	// Opens on a new target only: the view republishes every tick (and on each
	// act), so keying on the floor object would reopen a panel just closed.
	useEffect(() => {
		if (target && !ref.current?.open) ref.current?.showModal();
	}, [target]);
	const close = () => ref.current?.close();
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: Esc is native to <dialog>
		<dialog
			ref={ref}
			className="sheet drawer"
			aria-labelledby="panel-title"
			onClick={(e) => e.target === e.currentTarget && close()}
			onClose={onClose}
		>
			{f && (edit === undefined || cell) && (
				<div className="sheet-body">
					<div className="drawer-head">
						<h2 id="panel-title">{cell ? cell.type : `Build on ${f.label}`}</h2>
						<button
							type="button"
							className="btn"
							aria-label="Close"
							onClick={close}
						>
							×
						</button>
					</div>
					{cell ? (
						<EditForm
							floor={f}
							cell={cell}
							onRemove={(r) => {
								// Close first: removing shifts later indices, so the
								// target must not show another building.
								close();
								onRemove(r);
							}}
						/>
					) : (
						<BuildForm floor={f} initial={target?.type} onDone={close} />
					)}
				</div>
			)}
		</dialog>
	);
};

// Undo after Remove (GDD 12.5): a live status for UNDO_MS; Undo rebuilds the
// same type, recipe and floor at the price refunded. The timer lives here, in
// the UI; a later removal restarts it.
const UndoNotice = ({
	removed,
	onDone,
}: {
	removed: Removed | null;
	onDone: () => void;
}) => {
	const act = useAct();
	const { cost } = useCost();
	useEffect(() => {
		if (!removed) return;
		const t = setTimeout(onDone, UNDO_MS);
		return () => clearTimeout(t);
	}, [removed, onDone]);
	return (
		<div role="status" className="undo">
			{removed && (
				<div className="card undo-card">
					<span className="grow">
						Removed {removed.type} from {removed.label} · refunded{" "}
						{cost(removed.refund)}
					</span>
					<button
						type="button"
						className="btn btn-gold"
						onClick={() => {
							let ok = false;
							act((s) => {
								ok = restoreBuilding(s, removed);
							});
							if (ok) onDone();
						}}
					>
						Undo
					</button>
				</div>
			)}
		</div>
	);
};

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

export const Buildings = () => {
	const [target, setTarget] = useState<Target | null>(null);
	const [removed, setRemoved] = useState<Removed | null>(null);
	const act = useAct();
	const dismiss = useCallback(() => setRemoved(null), []);
	const opener = useRef<HTMLElement | null>(null);
	const open = (t: Target) => {
		opener.current =
			document.activeElement instanceof HTMLElement
				? document.activeElement
				: null;
		setTarget(t);
	};
	// ?build=<type> (validated in main.tsx): the lowest floor it fits on, else
	// floor 1, with it selected; the param is then dropped so a later link
	// opens the panel again.
	const { build } = useSearch({ strict: false });
	const navigate = useNavigate();
	const floors = useGame((s) => s.view.tower.floors);
	useEffect(() => {
		if (!build) return;
		opener.current = null;
		const fits = floors.findLast(
			(f) => f.build.find((o) => o.type === build)?.fits,
		);
		setTarget({
			floor: (fits ?? floors[floors.length - 1]).floor,
			type: build,
		});
		navigate({ to: ".", search: {}, replace: true });
	}, [build, floors, navigate]);
	return (
		<>
			<h1>Buildings</h1>
			<p>Pick a building to edit it, or an empty space to build</p>
			<Recruit />
			<NextFloor />
			<Floors onBuild={open} />
			<Orbit />
			<BuildPanel
				target={target}
				onRemove={(r) => {
					const index = target?.index;
					if (index === undefined) return;
					let ok = false;
					let timers = {};
					act((s) => {
						const b = s.run.buildings[index];
						if (b) timers = { pause: b.pause, spark: b.spark };
						ok = removeBuilding(s, index);
					});
					// A new object per removal restarts the Undo timer.
					if (ok) setRemoved({ ...r, ...timers });
				}}
				onClose={() => {
					// The opening cell may be gone (built over, or a deep link):
					// then the floor's heading button takes focus.
					const back = opener.current?.isConnected
						? opener.current
						: document.querySelector<HTMLElement>(
								`#floor-${target?.floor} button`,
							);
					setTarget(null);
					back?.focus();
				}}
			/>
			<UndoNotice removed={removed} onDone={dismiss} />
		</>
	);
};
