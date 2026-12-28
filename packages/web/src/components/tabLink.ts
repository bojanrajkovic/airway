import { cn } from "cn";
import { buttonVariants } from "@/components/ui/button";

/**
 * The classes of a link in a row of tabs, such as the header's links to the pages. The link looks
 * like a ghost button, and the link with `aria-current="page"` is filled.
 */
export const TAB_LINK = cn(
  buttonVariants({ variant: "ghost", size: "sm" }),
  "text-muted-foreground aria-[current=page]:bg-muted aria-[current=page]:text-foreground",
);
