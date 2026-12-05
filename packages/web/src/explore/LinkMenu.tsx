import type { RunLinks } from "@airway/contract/api/procedures";
import { ChevronDown } from "lucide-react";
import { Button } from "../ui/aria/Button.tsx";
import { Menu, MenuItem, MenuTrigger } from "../ui/aria/Menu.tsx";
import { useCopyLink } from "../ui/useCopyLink.ts";
import styles from "./LinkMenu.module.css";

/**
 * Resolves to the links of the query that ran, as `query.run` returned them. Null disables the
 * menu.
 */
export type LinkMenuProps = { links: RunLinks | null };

/**
 * Renders the "Link" menu button. "Copy link" copies the full link, and "Copy short link" copies
 * the short link. A query over the link limit has a null `link`, so its menu has only "Copy short
 * link". After a copy, the message from `useCopyLink` shows beside the button. The button is
 * disabled when `links` is null.
 */
export function LinkMenu({ links }: LinkMenuProps): React.JSX.Element {
  const { message, copy } = useCopyLink();

  return (
    <span className={styles.menu}>
      <MenuTrigger>
        <Button isDisabled={links === null} variant="secondary">
          {/* `Button` treats a lone svg child as an icon button, so the text is wrapped in a span. */}
          <span>Link</span>
          <ChevronDown aria-hidden />
        </Button>
        <Menu
          onAction={(key) => {
            if (links !== null) {
              copy(key === "link" && links.link !== null ? links.link : links.shortLink);
            }
          }}
        >
          {links === null || links.link === null ? null : <MenuItem id="link">Copy link</MenuItem>}
          <MenuItem id="short">Copy short link</MenuItem>
        </Menu>
      </MenuTrigger>
      {message === null ? null : <span className={styles.message}>{message}</span>}
    </span>
  );
}
