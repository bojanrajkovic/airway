import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { markChanges } from "./markChanges.ts";
import styles from "./NoteBody.module.css";

// A note can be 32,000 characters long, but a row shows two lines, so `NoteBody` parses only the
// start of the note.
const EXCERPT_LENGTH = 300;

/**
 * Resolves to a note's Markdown text and whether to show it as an excerpt. An excerpt is the plain
 * text, with the Markdown formatting removed, for a row in the notes list. `before` is an
 * earlier version of the text. When it's set, `NoteBody` renders the full text and marks what changed
 * since `before`.
 */
type NoteBodyProps = { body: string; excerpt?: boolean; before?: string | null };

const COMPONENTS: Components = {
  // The Content-Security-Policy allows images only from airway, so `NoteBody` renders an image as
  // its alt text.
  img: ({ alt }) => <span>{alt}</span>,
  // `rel="noreferrer"` drops the Referer header, so the linked page can't see the note's URL.
  a: ({ href, title, children }) => (
    <a href={href} title={title} rel="noreferrer">
      {children}
    </a>
  ),
  // A wide table scrolls inside the note instead of widening the page.
  table: ({ children }) => (
    <div className={styles.table}>
      <table>{children}</table>
    </div>
  ),
};

// remark-gfm adds GitHub Flavored Markdown, including tables.
const PLUGINS = [remarkGfm];

/**
 * Renders a note's Markdown text. It drops raw HTML and renders an image as its alt text. The
 * default `urlTransform` removes unsafe link targets, such as `javascript:` URLs.
 */
export function NoteBody({
  body,
  excerpt = false,
  before = null,
}: NoteBodyProps): React.JSX.Element {
  const start = body.slice(0, EXCERPT_LENGTH);
  // Slicing at `EXCERPT_LENGTH` can split an emoji's surrogate pair, so the next line drops the
  // unpaired half.
  const shortened = start.isWellFormed() ? start : start.slice(0, -1);

  return excerpt ? (
    <span className={styles.excerpt}>
      <Markdown skipHtml remarkPlugins={PLUGINS} allowedElements={[]} unwrapDisallowed>
        {shortened}
      </Markdown>
    </span>
  ) : (
    <div className={styles.body}>
      <Markdown
        skipHtml
        remarkPlugins={PLUGINS}
        rehypePlugins={before === null ? [] : [[markChanges, { before, after: body }]]}
        components={COMPONENTS}
      >
        {body}
      </Markdown>
    </div>
  );
}
