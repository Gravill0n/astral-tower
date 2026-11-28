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
