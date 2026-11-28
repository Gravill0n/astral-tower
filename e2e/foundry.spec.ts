import { expect, test } from "@playwright/test";
import fixture from "../src/core/saves/v2-two-floors.json" with {
	type: "json",
};
// The raw sheet JSON: src/data/index.ts imports it without the attribute Node needs.
import balance from "../src/data/balance.json" with { type: "json" };

let errors: string[] = [];

test.beforeEach(({ page }) => {
	errors = [];
	page.on("console", (msg) => {
		if (msg.type() === "error") errors.push(msg.text());
	});
	page.on("pageerror", (err) => errors.push(err.message));
});

test.afterEach(() => {
	expect(errors).toEqual([]);
});

// Foundry (GDD 5.3): details, steppers through Idle, Build more ↗.
test("details, steppers and Build more on the Foundry", async ({ page }) => {
	const save = JSON.stringify({
		...fixture,
		time: Math.floor(Date.now() / 1000) * 1000, // saves hold whole ticks
	});
	await page.addInitScript((s) => {
		if (!localStorage.getItem("astral-tower:save"))
			localStorage.setItem("astral-tower:save", s);
	}, save);
	await page.goto("/#/foundry");

	const bench = page.getByRole("region", { name: "Runewright's Bench" });
	await expect(page.getByRole("region", { name: "Garden bed" })).toHaveCount(0);

	const details = bench.getByRole("button", { name: "Details for Runeplates" });
	await details.click();
	await expect(details).toHaveAttribute("aria-expanded", "true");
	await expect(bench.getByText(/→ 1 Runeplates every \d+ s/)).toBeVisible();
	await expect(bench.getByText("Total · ×3")).toBeVisible();

	await bench
		.getByRole("button", { name: "One fewer Runewright's Bench on Runeplates" })
		.click();
	await expect(bench.getByText("Runeplates ×2")).toBeVisible();
	await expect(bench.getByText("Idle ×1")).toBeVisible();
	await bench
		.getByRole("button", { name: "One more Runewright's Bench on Runeplates" })
		.click();
	await expect(bench.getByText("Runeplates ×3")).toBeVisible();
	await expect(bench.getByText("Idle ×1")).toHaveCount(0);

	await page
		.getByRole("region", { name: "Crucible" })
		.getByRole("link", { name: "Build more Crucible" })
		.click();
	await expect(page).toHaveURL(/#\/buildings/);
	await expect(
		page.getByRole("dialog").getByRole("radio", { name: "Crucible" }),
	).toBeChecked();

	// GDD 12.5: no horizontal scroll at 390px.
	await page.goto("/#/foundry");
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth > window.innerWidth,
	);
	expect(overflow).toBe(false);
});

// Ratios (GDD 5.3): right panel at 1440px, a bottom sheet at 390px; nets move
// with the steppers in the same render. Bottleneck glow, static under
// reduced motion and labelled in words.
test("ratios panel and bottleneck glow", async ({ page, isMobile }) => {
	const save = JSON.stringify({
		...fixture,
		time: Math.floor(Date.now() / 1000) * 1000,
		// No Ember ore: the Crucibles starve, so the Ember ore drills glow.
		run: { ...fixture.run, stock: { ...fixture.run.stock, "Ember ore": 0 } },
	});
	await page.addInitScript((s) => {
		if (!localStorage.getItem("astral-tower:save"))
			localStorage.setItem("astral-tower:save", s);
	}, save);
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.goto("/#/foundry");

	const open = page.getByRole("button", { name: "Ratios" });
	let ratios = page.getByRole("complementary", { name: "Ratios" });
	if (isMobile) {
		await expect(ratios).toBeHidden();
		await open.click();
		ratios = page.getByRole("dialog", { name: "Ratios" });
	} else {
		await expect(open).toBeHidden();
	}
	// Fewer drills, less ore, so less Emberbrass from the starved Crucibles.
	const ember = ratios.getByRole("listitem").filter({ hasText: "Emberbrass" });
	await expect(ember).toContainText(/\+[\d.]+\/s/);
	const before = await ember.textContent();
	if (isMobile) {
		await page.keyboard.press("Escape");
		await expect(ratios).toBeHidden();
		await expect(open).toBeFocused();
	}
	await page
		.getByRole("button", { name: "One fewer Star Drill on Mine Ember ore" })
		.click();
	if (isMobile) await open.click();
	await expect(ember).not.toHaveText(before ?? "");

	if (isMobile) await page.keyboard.press("Escape");
	const glow = page.locator(".recipe.bottleneck");
	await expect(glow).toHaveCount(1);
	await expect(glow).toContainText("Mine Ember ore");
	await expect(glow).toContainText("Bottleneck");
	expect(await glow.evaluate((e) => getComputedStyle(e).animationName)).toBe(
		"none",
	);

	// ▸ stays on the name's line, even on long rows at 390px.
	const toggle = await glow
		.getByRole("button", { name: "Details for Mine Ember ore" })
		.boundingBox();
	const name = await glow.getByText(/^Mine Ember ore ×/).boundingBox();
	expect(Math.abs((toggle?.y ?? 0) - (name?.y ?? 99))).toBeLessThan(24);
});

// Overchannel (GDD 5.4): the slider (keyboard) raises mana drawn ×max in the
// header and top bar at once; the meter fills, a spark shows, Tidy clears it.
test("overchannel slider, surge meter and sparks", async ({
	page,
	isMobile,
}) => {
	const g = balance.globals;
	const max = g["Overchannel max"].value;
	const meter = g["Surge meter size"].value;
	const surge = meter - 3 * g["Surge fill at max Overchannel"].value;
	const t0 = Math.floor(Date.now() / 1000) * 1000;
	await page.clock.install({ time: t0 });
	const save = JSON.stringify({
		...fixture,
		time: t0,
		run: {
			...fixture.run,
			surge,
			buildings: fixture.run.buildings.map((b) => ({ ...b, spark: 0 })),
		},
	});
	await page.addInitScript((s) => {
		if (!localStorage.getItem("astral-tower:save"))
			localStorage.setItem("astral-tower:save", s);
	}, save);
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.goto("/#/foundry");

	const slider = page.getByRole("slider", { name: "Overchannel" });
	const head = page.locator(".foundry-head");
	const drawn = async () =>
		Number((await head.textContent())?.match(/([\d.]+) of/)?.[1]);
	await slider.focus();
	await page.keyboard.press("Home");
	await expect(slider).toHaveValue("100");
	const base = await drawn();
	expect(base).toBeGreaterThan(0);
	await page.keyboard.press("End");
	await expect(slider).toHaveValue(String(Math.round(max * 100)));
	await expect(slider).toHaveAttribute("aria-valuetext", `${max * 100}%`);
	expect(await drawn()).toBeCloseTo(base * max, 0);
	const top = page.getByRole("banner").getByRole("group", { name: "Mana" });
	// The mobile top bar shows the net only.
	if (!isMobile) await expect(top).toContainText(`${await drawn()} drawn`);

	const sparks = page.getByRole("list", { name: "Sparks" });
	await expect(sparks).toHaveCount(0);
	await page.clock.runFor(5000);
	const chip = sparks.getByRole("listitem");
	await expect(chip).toHaveCount(1);
	await expect(chip).toContainText(/Spark on .+ · 0:\d\d/);
	expect(
		await chip
			.locator(".spark-star")
			.evaluate((e) => getComputedStyle(e).animationName),
	).toBe("none");
	await chip.getByRole("button", { name: /^Tidy the spark on / }).click();
	await expect(sparks).toHaveCount(0);
	await expect(page.getByRole("meter", { name: "Surge" })).toBeVisible();
});

// Upgrades card (GDD 5.6, 12.2): right panel at 1440px, after the sections at
// 390px. ×1 raises the level; locked rows give their sheet condition.
test("upgrades card", async ({ page }) => {
	const save = JSON.stringify({
		...fixture,
		time: Math.floor(Date.now() / 1000) * 1000,
	});
	await page.addInitScript((s) => {
		if (!localStorage.getItem("astral-tower:save"))
			localStorage.setItem("astral-tower:save", s);
	}, save);
	await page.goto("/#/foundry");

	const card = page.getByRole("region", { name: "Upgrades" });
	await card.scrollIntoViewIfNeeded();
	const bits = card.getByRole("listitem").filter({ hasText: "Drill bits" });
	await expect(bits).toContainText("1 / 10");
	await card.getByRole("button", { name: "Buy Drill bits ×1" }).click();
	await expect(bits).toContainText("2 / 10");
	const box = await card
		.getByRole("button", { name: /^Buy Drill bits ×max/ })
		.boundingBox();
	expect(box?.height).toBeGreaterThanOrEqual(44);
	const coils = balance.upgrades.find((u) => u.upgrade === "Attuner coils");
	await expect(card).toContainText(`Locked · ${coils?.unlock.text}`);

	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth > window.innerWidth,
	);
	expect(overflow).toBe(false);
});

// Task 23, flow 1 (GDD 4.3, 5.3): from a new game, mine by hand to the first
// drill; the Foundry row and the Ratios follow its − / +.
test("new game: mine, build a drill, step it on the Foundry", async ({
	page,
	isMobile,
}) => {
	const drill = balance.buildings.find((b) => b.building === "Star Drill");
	const count = drill?.unlock.kind === "mineByHand" ? drill.unlock.count : 0;
	if (!count) throw new Error("Star Drill: need Mine N by hand");
	const recipe = balance.recipes.find((r) => r.building === drill?.building);
	if (!recipe) throw new Error("Recipes: need a Star Drill recipe");
	await page.clock.install({ time: Date.UTC(2026, 0, 1, 12, 5) });
	await page.goto("/#/buildings");
	const mine = page.getByRole("button", { name: "Mine by hand" });
	for (let i = 0; i < count; i += balance.globals["Hand mining"].value)
		await mine.click();
	await page
		.getByRole("button", { name: `Build ${drill?.building} ×1`, exact: true })
		.click();

	await page
		.getByRole("navigation", { name: "Modules" })
		.getByRole("link", { name: "Foundry" })
		.click();
	const row = page
		.getByRole("region", { name: drill?.building })
		.getByRole("listitem")
		.filter({ hasText: recipe.recipe });
	await expect(row).toContainText(`${recipe.recipe} ×1`);

	// Mobile: the Ratios sit in a bottom sheet behind their button.
	const ratios = isMobile
		? page.getByRole("dialog", { name: "Ratios" })
		: page.getByRole("complementary", { name: "Ratios" });
	const net = ratios
		.getByRole("listitem")
		.filter({ hasText: recipe.output })
		.locator("strong");
	const look = async (check: () => Promise<void>) => {
		if (isMobile) await page.getByRole("button", { name: "Ratios" }).click();
		await check();
		if (isMobile) await page.keyboard.press("Escape");
	};
	let running = "";
	await look(async () => {
		await expect(net).toHaveText(/^\+[\d.]+\/s$/);
		running = (await net.textContent()) ?? "";
	});

	await row.getByRole("button", { name: /^One fewer / }).click();
	await expect(row).toContainText(`${recipe.recipe} ×0`);
	// Not gaining any more; the line may drop out (no stock, none produced yet).
	await look(() => expect(net.filter({ hasText: running })).toHaveCount(0));

	await row.getByRole("button", { name: /^One more / }).click();
	await expect(row).toContainText(`${recipe.recipe} ×1`);
	// Back from Idle after the switch downtime (GDD 4.3).
	await page.clock.runFor(
		(balance.globals["Switch or move downtime"].value + 1) * 1000,
	);
	await look(() => expect(net).toHaveText(running));
});

// Task 23, flow 2 (build, switch, move, remove + undo from v2-two-floors.json)
// lives in buildings.spec.ts: "Build ×1 builds…" and "edit panel switches…".

// Task 23, flow 3 (GDD 2, 4.1, 4.3): the end of the first two hours. Floor 1
// full and the Floor frames in stock → floor 2 → Apprentice quarters opens the
// Gardens without a reload; an inert Garden bed moves only floor space.
test("floor 2, the first quarters open the Gardens, an inert Garden bed", async ({
	page,
	isMobile,
}) => {
	const row = (name: string) => {
		const b = balance.buildings.find((x) => x.building === name);
		if (!b) throw new Error(`Buildings: need ${name}`);
		return b;
	};
	const floor = row("Tower floor");
	const quarters = row("Apprentice quarters");
	const bed = row("Garden bed");
	const filler = row("Crucible");
	const stock: Record<string, number> = {};
	for (const c of [...floor.costs, ...quarters.costs, ...bed.costs])
		stock[c.resource] = (stock[c.resource] ?? 0) + c.qty;
	// Mid-phase, so no constellation change moves the mana during the test.
	const t0 = Date.UTC(2026, 0, 1, 12, 5);
	await page.clock.install({ time: t0 });
	const save = JSON.stringify({
		...fixture,
		time: t0,
		unlocked: fixture.unlocked.filter(
			(k) =>
				k !== `buildings/${quarters.building}` &&
				k !== `buildings/${bed.building}`,
		),
		run: {
			...fixture.run,
			floors: [""],
			stock,
			// Idle fillers: floor 1 full, nothing drawing mana.
			buildings: Array.from(
				{
					length: balance.globals["Starting floor space"].value / filler.space,
				},
				() => ({
					type: filler.building,
					recipe: null,
					floor: 1,
					pause: 0,
					spark: 0,
				}),
			),
			recruited: 1e6, // never short of apprentices
		},
	});
	await page.addInitScript((s) => {
		if (!localStorage.getItem("astral-tower:save"))
			localStorage.setItem("astral-tower:save", s);
	}, save);
	await page.goto("/#/buildings");

	const nav = page.getByRole("navigation", { name: "Modules" });
	const gardens = isMobile
		? nav.getByRole("link", { name: "Gardens", exact: true })
		: nav.getByRole("link", { name: "Gardens" });
	const locked = isMobile
		? nav.getByRole("link", { name: "Gardens (locked)" })
		: nav.locator(".nav-item[data-locked]").filter({ hasText: "Gardens" });
	await expect(locked).toBeVisible();
	await expect(gardens).toHaveCount(0);

	await page.getByRole("button", { name: "Buy floor" }).click();
	await page.getByRole("button", { name: "Build on Floor 2" }).first().click();
	const panel = page.getByRole("dialog", { name: "Build on Floor 2" });
	await panel.getByRole("radio", { name: quarters.building }).check();
	await panel
		.getByRole("button", { name: `Build ${quarters.building} ×1`, exact: true })
		.click();
	await expect(panel).toBeHidden();

	await expect(locked).toHaveCount(0);
	await gardens.click();
	await expect(page).toHaveURL(/#\/gardens$/);
	await expect(page.getByRole("main")).toContainText(
		"This deck is still being fitted.",
	);

	await nav.getByRole("link", { name: "Buildings" }).click();
	const bar = page.getByRole("banner");
	const chip = (name: string) =>
		bar.getByRole("group", { name }).filter({ visible: true });
	const mana = await chip("Mana").textContent();
	const crew = await chip("Apprentices").textContent();
	const space = await chip("Floor space").textContent();
	await page.getByRole("button", { name: "Build on Floor 2" }).first().click();
	await panel.getByRole("radio", { name: bed.building }).check();
	await panel
		.getByRole("button", { name: `Build ${bed.building} ×1`, exact: true })
		.click();
	await expect(panel).toBeHidden();
	await expect(chip("Floor space")).not.toHaveText(space ?? "");
	// Past the next tick's republish.
	await page.clock.runFor(2000);
	await expect(chip("Mana")).toHaveText(mana ?? "");
	await expect(chip("Apprentices")).toHaveText(crew ?? "");
});
