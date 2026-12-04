import { RouterProvider } from "@tanstack/react-router";
import { createAppRouter } from "./router.tsx";
import "./styles/base.css";

// shortcut: the header shows an empty display name and leaves out the device model, and pages
// format times in UTC. Load the display name, device model, and time zone from app.status in the root route (#54).
const router = createAppRouter({
  context: { status: { displayName: "", deviceModel: null, timeZone: "UTC" } },
});

/** Renders the page for the browser's URL. */
export function App(): React.JSX.Element {
  return <RouterProvider router={router} />;
}
