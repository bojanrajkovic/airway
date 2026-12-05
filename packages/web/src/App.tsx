import { RouterProvider } from "@tanstack/react-router";
import { createAppRouter } from "./router.tsx";
import "./styles/base.css";

// shortcut: the header shows an empty display name and leaves out the device model, pages
// format times in UTC, and /trends shows "No nights yet". Load the display name, device model,
// time zone, and imported nights from app.status in the root route (#54).
const router = createAppRouter({
  context: { status: { displayName: "", deviceModel: null, timeZone: "UTC", nights: null } },
});

/** Renders the page for the browser's URL. */
export function App(): React.JSX.Element {
  return <RouterProvider router={router} />;
}
