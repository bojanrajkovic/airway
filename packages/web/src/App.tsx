import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { createBrowserApi } from "./api/trpc.ts";
import { createAppRouter } from "./router.tsx";
import "./styles/base.css";

const api = createBrowserApi();
const router = createAppRouter({ context: { api } });

/** Renders the page for the browser's URL. */
export function App(): React.JSX.Element {
  return (
    <QueryClientProvider client={api.queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
