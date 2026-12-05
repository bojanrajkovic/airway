import { useEffect, useState } from "react";

/** Resolves to the messages that `useCopyLink` returns after a copy succeeds or fails. */
export type CopyMessages = { copied: string; failed: string };

/**
 * Resolves to the function that copies text and the latest copy's message. The message is null
 * before the first copy and after it clears.
 */
export type CopyLink = { message: string | null; copy: (text: string) => void };

const LINK_MESSAGES: CopyMessages = { copied: "Link copied", failed: "Couldn’t copy the link" };
// The message stays this long after each copy.
const MESSAGE_MS = 4000;

/**
 * Returns a `copy` function that writes text to the clipboard, and the message for the caller to
 * show beside its button. The message is `messages.copied` after a copy succeeds and
 * `messages.failed` when the clipboard write fails. `messages` defaults to "Link copied" and
 * "Couldn’t copy the link". The message clears 4 s after the latest copy.
 */
export function useCopyLink(messages: CopyMessages = LINK_MESSAGES): CopyLink {
  // Each copy stores a new object, so a repeated message restarts the timer.
  const [latest, setLatest] = useState<{ text: string } | null>(null);

  useEffect(() => {
    if (latest === null) {
      return;
    }

    const timer = setTimeout(() => {
      setLatest(null);
    }, MESSAGE_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [latest]);

  return {
    message: latest?.text ?? null,
    copy: (text) => {
      // `navigator.clipboard` is undefined outside a secure context, so the code reads it inside the
      // promise chain, where the TypeError becomes a rejection.
      Promise.resolve()
        .then(async () => {
          await navigator.clipboard.writeText(text);
        })
        .then(
          () => {
            setLatest({ text: messages.copied });
          },
          () => {
            setLatest({ text: messages.failed });
          },
        );
    },
  };
}
