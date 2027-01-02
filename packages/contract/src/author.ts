/** Indicates whether a request comes from the web app or from an agent over MCP. */
export enum Channel {
  Web = "web",
  Mcp = "mcp",
}

/**
 * Identifies who made a request. The server builds it from the identity that the auth mode reports.
 */
export type Author = {
  /** Some identity providers report a login that isn't an email address, such as `sam@github`. */
  email: string;
  /** A token without a name uses the local part of the email, so `name` is always set. */
  name: string;
  channel: Channel;
};

/**
 * Returns the label the app shows for an author. The label is the author's first name, or
 * "Agent for <first name>" when the author is an agent.
 */
export function formatAuthorLabel(author: Author): string {
  const [first = author.name] = author.name.trim().split(/\s+/v);

  return author.channel === Channel.Mcp ? `Agent for ${first}` : first;
}
