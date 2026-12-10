import styles from "./CopyMessage.module.css";

/**
 * Resolves to the `message` that `useCopyLink` returns, which is null when there's no message to
 * show, and the button or menu that copies a link.
 */
export type CopyMessageProps = { message: string | null; children: React.ReactNode };

/**
 * Renders `children` and shows `message` beside them. Below 640 px, the message wraps onto its own
 * line under the buttons of the row that contains `CopyMessage`. The row must be a flex row that
 * wraps.
 */
export function CopyMessage({ message, children }: CopyMessageProps): React.JSX.Element {
  return (
    <span className={styles.copy}>
      {children}
      {message === null ? null : <span className={styles.message}>{message}</span>}
    </span>
  );
}
