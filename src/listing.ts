/**
 * Builds this server's entry for the PaidMCP directory
 * (https://github.com/paidmcp/directory, directory.json), so listing it is a
 * copy and paste instead of retyping every tool and price.
 */

export type ListingEntry = {
  id: string;
  name: string;
  tagline: string;
  description: string;
  author: string;
  github: string;
  endpoint: string;
  listingType: "live";
  trialSupported: boolean;
  chains: string[];
  /** The wallet each chain pays, by chain id. */
  payTo: Record<string, string>;
  tools: Array<{ name: string; description: string; priceUsdt: number }>;
  tags: string[];
  addedAt: string;
};

export type ListingInput = {
  /** What the command line gave. Anything missing becomes a placeholder. */
  fields: Partial<
    Pick<
      ListingEntry,
      "id" | "name" | "tagline" | "description" | "author" | "github"
    > & { endpoint: string; tags: string[] }
  >;
  tools: ReadonlyArray<{
    name: string;
    description: string;
    priceUsdt: number;
  }>;
  /** Directory chain ids this server accepts payment on. */
  chains: string[];
  /**
   * The wallet each of those chains pays, the same address the server's
   * payment requests name.
   */
  payTo: Record<string, string>;
  freeTrialCalls: number;
  /** YYYY-MM-DD. */
  today: string;
};

/**
 * The directory's limits when this was written. Its own CI is the final
 * check: https://github.com/paidmcp/directory/blob/main/lib/listing-rules.mjs
 */
const LIMITS = {
  idMaxLength: 48,
  nameMaxLength: 60,
  taglineMaxLength: 120,
  descriptionMaxLength: 600,
  maxTags: 8,
  maxTools: 30,
  toolNameMaxLength: 64,
  toolDescriptionMaxLength: 200,
  maxPriceUsdt: 10,
};

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const PLACEHOLDER = {
  name: "<Your server's name>",
  tagline: "<One line: what it does and for whom>",
  description: "<Two or three sentences on what the tools do>",
  author: "<your-team-or-handle>",
  github: "<https://github.com/your-org/your-repo>",
  endpoint: "<https://your-server.example.com>",
  tag: "<your-tag>",
};

/** The entry, with a placeholder wherever a value was not given. */
export function draftListing(input: ListingInput): ListingEntry {
  const { fields } = input;
  const name = fields.name ?? PLACEHOLDER.name;
  return {
    id: fields.id ?? (fields.name ? slugify(fields.name) : "<your-id>"),
    name,
    tagline: fields.tagline ?? PLACEHOLDER.tagline,
    description: fields.description ?? PLACEHOLDER.description,
    author: fields.author ?? PLACEHOLDER.author,
    github: fields.github ?? PLACEHOLDER.github,
    endpoint: (fields.endpoint ?? PLACEHOLDER.endpoint)
      .replace(/\/+$/, "")
      .replace(/\/mcp$/, ""),
    listingType: "live",
    trialSupported: input.freeTrialCalls > 0,
    chains: input.chains,
    payTo: Object.fromEntries(
      input.chains
        .filter((chain) => input.payTo[chain])
        .map((chain) => [chain, input.payTo[chain]]),
    ),
    // The directory lists paid tools only.
    tools: input.tools
      .filter((tool) => tool.priceUsdt > 0)
      .map(({ name, description, priceUsdt }) => ({
        name,
        description,
        priceUsdt,
      })),
    tags: fields.tags?.length ? fields.tags : [PLACEHOLDER.tag],
    addedAt: input.today,
  };
}

/** What still has to change before the directory's CI accepts the entry. */
export function listingProblems(entry: ListingEntry): string[] {
  const problems: string[] = [];
  const unfilled = Object.entries({
    id: entry.id,
    name: entry.name,
    tagline: entry.tagline,
    description: entry.description,
    author: entry.author,
    github: entry.github,
    endpoint: entry.endpoint,
    tags: entry.tags.join(","),
  })
    .filter(([, value]) => value.includes("<"))
    .map(([key]) => key);
  if (unfilled.length > 0) {
    problems.push(`fill in: ${unfilled.join(", ")}`);
  }

  const tooLong = (label: string, value: string, max: number) => {
    if (!value.includes("<") && value.length > max) {
      problems.push(`${label} is ${value.length} characters (max ${max})`);
    }
  };
  tooLong("name", entry.name, LIMITS.nameMaxLength);
  tooLong("tagline", entry.tagline, LIMITS.taglineMaxLength);
  tooLong("description", entry.description, LIMITS.descriptionMaxLength);
  if (!entry.id.includes("<")) {
    if (!SLUG.test(entry.id) || entry.id.length > LIMITS.idMaxLength) {
      problems.push(
        `id must be lowercase letters, digits and single hyphens, at most ${LIMITS.idMaxLength} characters`,
      );
    }
  }
  if (!entry.endpoint.includes("<") && !entry.endpoint.startsWith("https://")) {
    problems.push("endpoint must be the public https:// base URL");
  }
  if (entry.tags.length > LIMITS.maxTags) {
    problems.push(`${entry.tags.length} tags (max ${LIMITS.maxTags})`);
  }
  for (const tag of entry.tags) {
    if (!tag.includes("<") && !SLUG.test(tag)) {
      problems.push(
        `tag "${tag}" must be a lowercase slug like developer-tools`,
      );
    }
  }
  if (entry.chains.length === 0) {
    problems.push("no payment chain is enabled on this server");
  }
  for (const chain of entry.chains) {
    if (!entry.payTo[chain]) problems.push(`no payTo wallet for ${chain}`);
  }

  if (entry.tools.length === 0) {
    problems.push("no paid tool: set a priceUsdt above 0 in src/tools.ts");
  }
  if (entry.tools.length > LIMITS.maxTools) {
    problems.push(
      `${entry.tools.length} paid tools (max ${LIMITS.maxTools}): list the main ones`,
    );
  }
  for (const tool of entry.tools) {
    tooLong(`tool ${tool.name}: name`, tool.name, LIMITS.toolNameMaxLength);
    tooLong(
      `tool ${tool.name}: description`,
      tool.description,
      LIMITS.toolDescriptionMaxLength,
    );
    // What `npm create paidmcp` puts there until the seller writes one.
    if (tool.description.startsWith("TODO")) {
      problems.push(`tool ${tool.name}: write its description in src/tools.ts`);
    }
    if (tool.priceUsdt > LIMITS.maxPriceUsdt) {
      problems.push(
        `tool ${tool.name}: $${tool.priceUsdt} per call (max $${LIMITS.maxPriceUsdt})`,
      );
    }
  }
  return problems;
}

/** The README badge of a listed server, as Markdown. */
export const badgeMarkdown = (id: string) =>
  `[![Listed on PaidMCP](https://paidmcp.dev/badge/${id}.svg)](https://paidmcp.dev/mcp/${id})`;
