import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { markChanges } from "./markChanges.ts";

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
    <div className="typeset-scroll">
      <table>{children}</table>
    </div>
  ),
};

// remark-gfm adds GitHub Flavored Markdown, including tables.
const PLUGINS = [remarkGfm];

// typeset.css styles the Markdown. These classes add two things to it:
//
// - Every block except a table is at most 680 px wide, so lines of text stay readable. A table can
//   use the pane's whole width.
// - An insertion that `markChanges` marks has a muted background, and a gap separates it from a
//   deletion right before it. The selectors require
//   `data-operation-index` so that they skip Markdown's own strikethrough, which is also a `<del>`.
const BODY = [
  "typeset *:not-[.typeset-scroll]:max-w-170",
  "[&_ins[data-operation-index]]:bg-muted [&_ins[data-operation-index]]:underline-offset-[3px]",
  "[&_del[data-operation-index]+ins[data-operation-index]]:ms-1",
].join(" ");

/**
 * Renders a note's Markdown text. An excerpt shows at most two lines. `NoteBody` drops raw HTML
 * and renders an image as its alt text. The default `urlTransform` removes unsafe link targets,
 * such as `javascript:` URLs.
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
    <span className="line-clamp-2">
      <Markdown skipHtml remarkPlugins={PLUGINS} allowedElements={[]} unwrapDisallowed>
        {shortened}
      </Markdown>
    </span>
  ) : (
    <div className={BODY}>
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
