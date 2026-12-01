import { expect, test } from "@playwright/test";
import fixture from "../src/core/saves/v2-two-floors.json" with {
	type: "json",
};
// The raw sheet JSON: src/data/index.ts imports it without the attribute Node needs.
import balance from "../src/data/balance.json" with { type: "json" };
import { formatDuration } from "../src/ui/format.ts";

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

// Build panel (GDD 4.3): building closes the panel for good and focus lands
// on the floor, not <body>.
test("Build ×1 builds, closes the panel and keeps focus on the floor", async ({
	page,
}) => {
	const save = JSON.stringify({
		...fixture,
		time: Math.floor(Date.now() / 1000) * 1000, // saves hold whole ticks
		run: { ...fixture.run, stock: { ...fixture.run.stock, "Ember ore": 1e4 } },
	});
	await page.addInitScript((s) => {
		if (!localStorage.getItem("astral-tower:save"))
			localStorage.setItem("astral-tower:save", s);
	}, save);
	await page.goto("/#/buildings");

	const cells = page.getByRole("button", { name: "Build on Floor 1" });
	const free = await cells.count();
	await cells.last().click();
	const panel = page.getByRole("dialog", { name: "Build on Floor 1" });
	await expect(panel.getByRole("radio", { name: "Crucible" })).toBeChecked();
	await panel
		.getByRole("button", { name: "Build Crucible ×1", exact: true })
		.click();

	await expect(panel).toBeHidden();
	await expect(cells).toHaveCount(free - 1);
	// Past the next tick's republish: the panel stays closed.
	await page.waitForTimeout(1500);
	await expect(panel).toBeHidden();
	await expect(
		page.getByRole("button", { name: "Floor 1", exact: true }),
	).toBeFocused();

	// Esc closes too, and focus returns to the cell that opened it.
	await cells.first().click();
	await expect(panel).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(panel).toBeHidden();
	await expect(cells.first()).toBeFocused();
});

// Edit panel (GDD 4.3) and Undo after Remove (12.5).
test("edit panel switches, moves, duplicates, removes and undoes", async ({
	page,
}) => {
	const save = JSON.stringify({
		...fixture,
		time: Math.floor(Date.now() / 1000) * 1000,
		unlocked: [...fixture.unlocked, "recipes/Lenses"],
		run: {
			...fixture.run,
			stock: { ...fixture.run.stock, "Ember ore": 1e4, Emberbrass: 1e4 },
		},
	});
	await page.addInitScript((s) => {
		if (!localStorage.getItem("astral-tower:save"))
			localStorage.setItem("astral-tower:save", s);
	}, save);
	await page.goto("/#/buildings");

	await page
		.getByRole("button", { name: "Runewright's Bench · Runeplates" })
		.first()
		.click();
	const panel = page.getByRole("dialog", { name: "Runewright's Bench" });
	await panel.getByRole("radio", { name: "Lenses" }).check();
	await expect(panel.getByText(/Switching · 0:\d\d left/)).toBeVisible();
	await panel
		.getByRole("button", { name: "Move to Floor 2 · Terrace" })
		.click();
	await expect(panel.getByText(/^Floor 2 · Terrace ·/)).toBeVisible();

	const benches = page
		.getByRole("list", { name: "Buildings on Floor 2 · Terrace" })
		.getByText(/^Runewright's Bench ×/);
	await expect(benches).toHaveText("Runewright's Bench ×2");
	await panel.getByRole("button", { name: "Duplicate" }).click();
	await expect(benches).toHaveText("Runewright's Bench ×3");
	await panel.getByRole("button", { name: "Remove" }).click();
	await expect(panel).toBeHidden();
	await expect(benches).toHaveText("Runewright's Bench ×2");
	const status = page.getByRole("status").filter({ hasText: "Removed" });
	await expect(status).toContainText("Removed Runewright's Bench");
	await status.getByRole("button", { name: "Undo" }).click();
	await expect(benches).toHaveText("Runewright's Bench ×3");
	await expect(status).toHaveCount(0);

	// An inert Garden bed: only the note and the actions.
	await page.getByRole("button", { name: "Floor 2 · Terrace" }).click();
	await page
		.getByRole("button", {
			name: "Garden bed · Opens with the Starlight Gardens",
		})
		.click();
	const bed = page.getByRole("dialog", { name: "Garden bed" });
	await expect(bed.getByText("Opens with the Starlight Gardens")).toBeVisible();
	await expect(bed.getByRole("radio")).toHaveCount(0);
	await expect(bed.getByRole("button", { name: "Remove" })).toBeVisible();
});

// Recruiting (GDD 3.4, 12.2): ×1 queues one with a countdown, and the top bar's
// apprentice count rises once the Recruit time has passed.
test("Recruit ×1 queues an apprentice who arrives after the recruit time", async ({
	page,
}) => {
	const t0 = Math.floor(Date.now() / 1000) * 1000;
	await page.clock.install({ time: t0 });
	await page.addInitScript(
		(s) => {
			if (!localStorage.getItem("astral-tower:save"))
				localStorage.setItem("astral-tower:save", s);
		},
		JSON.stringify({ ...fixture, time: t0 }),
	);
	await page.goto("/#/buildings");

	const g = balance.globals;
	const count = g["Starting apprentices"].value + fixture.run.recruited;
	const bar = page.getByRole("banner").getByRole("group", {
		name: "Apprentices",
	});
	const shows = (x: number) => new RegExp(`(^|\\D)${x}( of|/)`);
	await expect(bar).toContainText(shows(count));

	await page.getByRole("button", { name: "Recruit ×1", exact: true }).click();
	const time = g["Recruit time"].value;
	await expect(
		page
			.getByRole("group", { name: "Recruit apprentices" })
			.getByText(`1 queued · ${formatDuration(time)}`),
	).toBeVisible();
	await page.clock.runFor((time + 1) * 1000);
	await expect(bar).toContainText(shows(count + 1));
	await expect(page.getByText(/queued/)).toHaveCount(0);
});
