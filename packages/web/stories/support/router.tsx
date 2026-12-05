import type { Decorator } from "@storybook/react-vite";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";

/**
 * Returns a decorator that renders the story as the root route of a router at `path`, for
 * components that render router links.
 */
export function withRouterAt(path: string): Decorator {
  return function WithRouter(Story) {
    const router = createRouter({
      routeTree: createRootRoute({ component: Story }),
      history: createMemoryHistory({ initialEntries: [path] }),
    });

    return <RouterProvider router={router} />;
  };
}

/** Renders the story as the root route of a router at /trends. */
export const withRouter: Decorator = withRouterAt("/trends");
