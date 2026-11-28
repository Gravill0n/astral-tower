import { expect, test } from "@playwright/test";
import fixture from "../src/core/saves/v2-two-floors.json" with {
	type: "json",
};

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
