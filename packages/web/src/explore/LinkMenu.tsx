import type { RunLinks } from "@airway/contract/api/procedures";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useCopyLink } from "../components/useCopyLink.ts";
import { CopyMessage } from "../components/CopyMessage.tsx";

/**
 * Resolves to the links of the query that ran, as `query.run` returned them. Null disables the
 * menu.
 */
type LinkMenuProps = { links: RunLinks | null };

/**
 * Renders the "Link" menu button. "Copy link" copies the full link, and "Copy short link" copies
 * the short link. A query over the link limit has a null `link`, so its menu has only "Copy short
 * link". After a copy, `CopyMessage` shows the message from `useCopyLink` beside the button. The
 * button is disabled when `links` is null.
 */
export function LinkMenu({ links }: LinkMenuProps): React.JSX.Element {
  const { message, copy } = useCopyLink();

  return (
    <CopyMessage message={message}>
      <DropdownMenu>
        <DropdownMenuTrigger disabled={links === null} render={<Button variant="outline" />}>
          Link
          <ChevronDown />
        </DropdownMenuTrigger>
        {links === null ? null : (
          // The menu is as wide as its items, not as narrow as the button.
          <DropdownMenuContent className="w-auto">
            {links.link === null ? null : (
              <DropdownMenuItem
                onClick={() => {
                  copy(links.link ?? links.shortLink);
                }}
              >
                Copy link
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onClick={() => {
                copy(links.shortLink);
              }}
            >
              Copy short link
            </DropdownMenuItem>
          </DropdownMenuContent>
        )}
      </DropdownMenu>
    </CopyMessage>
  );
}
