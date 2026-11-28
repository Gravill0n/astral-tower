import {
	createHashHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Link,
	RouterProvider,
} from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BUILD_TYPES } from "./core/view.ts";
import { startGame } from "./game.ts";
import { Buildings } from "./ui/Buildings.tsx";
import { Foundry } from "./ui/Foundry.tsx";
import { Overview } from "./ui/Overview.tsx";
import { Settings } from "./ui/Settings.tsx";
import { GameStore, Placeholder, SCREENS, Shell } from "./ui/Shell.tsx";
import "./ui/theme.css";

// Code-based routes: https://tanstack.com/router/latest/docs/framework/react/routing/code-based-routing
// notFoundComponent on the root: https://tanstack.com/router/latest/docs/framework/react/guide/not-found-errors
const rootRoute = createRootRoute({
	component: Shell,
	// Rendered in the Shell's <main> (the root Outlet).
	notFoundComponent: () => (
		<>
			<h1>Lost in the void</h1>
			<p>Nothing is docked at this address.</p>
			<Link to="/">Back to the tower</Link>
		</>
	),
});

// /buildings?build=<type> opens the build panel (GDD 5.3 "Build more ↗").
// The URL is user input: anything but a buildable type is dropped. Shared by
// every screen route (one shape keeps the mapped routes' types simple); only
// Buildings reads it.
// https://tanstack.com/router/latest/docs/framework/react/guide/search-params#validating-search-params
const buildSearch = (search: Record<string, unknown>): { build?: string } =>
	typeof search.build === "string" && BUILD_TYPES.has(search.build)
		? { build: search.build }
		: // Set, not omitted: a route's search is its parent's raw search with
			// the validated keys spread over it (router-core buildMatches).
			{ build: undefined };

// One route per screen; each shows the placeholder until its milestone builds it.
const routeTree = rootRoute.addChildren(
	SCREENS.map((screen) =>
		createRoute({
			getParentRoute: () => rootRoute,
			path: screen.path,
			validateSearch: buildSearch,
			component: () =>
				screen.screen === "overview" ? (
					<Overview />
				) : screen.screen === "buildings" ? (
					<Buildings />
				) : screen.screen === "foundry" ? (
					<Foundry />
				) : screen.screen === "settings" ? (
					<Settings setPrefs={game.setPrefs} />
				) : (
					<Placeholder screen={screen} />
				),
		}),
	),
);

// Hash history: GitHub Pages has no SPA fallback.
// https://tanstack.com/router/latest/docs/framework/react/guide/history-types
const router = createRouter({ routeTree, history: createHashHistory() });

declare module "@tanstack/react-router" {
	interface Register {
		router: typeof router;
	}
}

// Module level, not an effect: StrictMode's double effects cannot start two loops.
const game = startGame();

const root = document.getElementById("root");
if (!root) throw new Error("#root not found");

createRoot(root).render(
	<StrictMode>
		<GameStore value={game}>
			<RouterProvider router={router} />
		</GameStore>
	</StrictMode>,
);
