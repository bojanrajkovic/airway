import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { buttonVariants } from "@/components/ui/button";

/**
 * Renders the "← Notes" link, which opens the list with the current `?category=`. The link shows
 * only below 1024 px, where the list is hidden while a child page is open.
 */
export function BackLink(): React.JSX.Element {
  return (
    <Link
      className={cn(buttonVariants({ variant: "link", size: "sm" }), "self-start px-0 lg:hidden")}
      to="/notes"
      search
    >
      ← Notes
    </Link>
  );
}
