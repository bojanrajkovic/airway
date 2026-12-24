import type { Root } from "hast";
import { fromHtml } from "hast-util-from-html";
import diffHtml from "node-htmldiff";
import rehypeStringify from "rehype-stringify";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";

// remark-rehype drops raw HTML from the Markdown, as `NoteBody` does.
const toHtml = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkRehype)
  .use(rehypeStringify)
  .freeze();

/**
 * Creates a rehype plugin that returns the rendered Markdown of `after` with the changes since
 * `before` marked. Added text is in `<ins>`, and removed text is in `<del>`. Both tags have a `data-operation-index`
 * attribute, which tells them apart from Markdown's own strikethrough.
 *
 * `react-markdown` runs the plugin, then applies its own link checks and `NoteBody`'s components to
 * the result.
 */
export function markChanges({ before, after }: { before: string; after: string }): () => Root {
  return () =>
    // When a paragraph becomes a list, node-htmldiff returns badly nested tags, which the HTML
    // parser corrects.
    fromHtml(diffHtml(String(toHtml.processSync(before)), String(toHtml.processSync(after))), {
      fragment: true,
    });
}
