import { createLink } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useMediaQuery } from "../lib/useMediaQuery.ts";
import { Button } from "../ui/aria/Button.tsx";
import { Dialog, DialogTrigger } from "../ui/aria/Dialog.tsx";
import { Link } from "../ui/aria/Link.tsx";
import { Modal } from "../ui/aria/Modal.tsx";
import styles from "./ExplorerLayout.module.css";

const EditorLink = createLink(Link);

/**
 * Resolves to the content of the explorer's areas: the query editor, the row of actions under it,
 * the results, and the side panel. Below 1024 px, `panelOpen` sets whether the side panel's dialog
 * is open, and the button and the dialog call `onPanelOpenChange` with each new open state.
 */
export type ExplorerLayoutProps = {
  editor: React.ReactNode;
  actions: React.ReactNode;
  results: React.ReactNode;
  panel: React.ReactNode;
  panelOpen: boolean;
  onPanelOpenChange: (isOpen: boolean) => void;
};

/**
 * Renders the explorer page: a title row with the Builder and SQL links, then the editor, the
 * actions, and the results. At 1024 px and wider, the side panel is a column on the right. Below
 * 1024 px, a "Rows and history" button at the end of the action row opens the panel in a modal
 * dialog. CSS places the dialog as a drawer on the right, or as a sheet at the bottom below 640 px.
 */
export function ExplorerLayout({
  editor,
  actions,
  results,
  panel,
  panelOpen,
  onPanelOpenChange,
}: ExplorerLayoutProps): React.JSX.Element {
  // CSS can't turn focus trapping on or off, so React picks between the modal and the docked column.
  const docked = useMediaQuery("(width >= 1024px)");

  return (
    <div className={styles.layout}>
      <div className={styles.page}>
        <div className={styles.titleRow}>
          <h1 className={styles.title}>Explore</h1>
          <nav aria-label="Editor" className={styles.editors}>
            <EditorLink
              // Ignores `?q=`, so the link is current on a page with a query.
              activeOptions={{ exact: true, includeSearch: false }}
              className={styles.editor}
              to="/explore"
            >
              Builder
            </EditorLink>
            <EditorLink className={styles.editor} to="/explore/sql">
              SQL
            </EditorLink>
          </nav>
        </div>
        <div className={styles.editorArea}>{editor}</div>
        <div className={styles.actions}>
          {actions}
          {docked ? null : (
            <span className={styles.panelButton}>
              <DialogTrigger isOpen={panelOpen} onOpenChange={onPanelOpenChange}>
                <Button variant="secondary">Rows and history</Button>
                <Modal className={styles.modal} isDismissable>
                  <Dialog aria-label="Rows and history" className={styles.dialog}>
                    {({ close }) => (
                      <>
                        <span className={styles.close}>
                          <Button aria-label="Close panel" onPress={close} variant="quiet">
                            <X aria-hidden />
                          </Button>
                        </span>
                        {panel}
                      </>
                    )}
                  </Dialog>
                </Modal>
              </DialogTrigger>
            </span>
          )}
        </div>
        <div className={styles.results}>{results}</div>
      </div>
      {docked ? (
        <aside aria-label="Rows and history" className={styles.panel}>
          {panel}
        </aside>
      ) : null}
    </div>
  );
}
