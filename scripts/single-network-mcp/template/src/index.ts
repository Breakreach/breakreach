#!/usr/bin/env node
// One network, one MCP server. The tools are named after the network so an
// assistant picks them without being told, and they all run on the Breakreach
// API, which holds the connected account and the publishing rules.
//
// Generated from devkit/scripts/single-network-mcp in the Breakreach monorepo:
// edit it there, not here.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { CONFIG } from "./config.js";

const { network, label, version, caps } = CONFIG;

const BASE_URL = (process.env.BREAKREACH_BASE_URL || "https://api.breakreach.com").replace(/\/+$/, "");
const WORKSPACE = process.env.BREAKREACH_WORKSPACE || undefined;

const KEY_HELP =
  "Set BREAKREACH_API_KEY to a Breakreach API key (Settings → API & MCP at https://www.breakreach.com). " +
  "The key is what holds your connected " + label + " account.";

function apiKey(): string {
  const key = process.env.BREAKREACH_API_KEY;
  if (!key) throw new Error("Missing BREAKREACH_API_KEY. " + KEY_HELP);
  return key;
}

type Json = Record<string, unknown>;

/** One call to the Breakreach API. Retries a network error, a 429 and a 5xx. */
async function api(method: string, path: string, init: { query?: Json; body?: Json | FormData } = {}): Promise<Json> {
  const url = new URL(BASE_URL + path);
  const query = { ...(init.query || {}) };
  if (WORKSPACE && !("workspace" in query)) query.workspace = WORKSPACE;
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  }

  const isForm = init.body instanceof FormData;
  const headers: Record<string, string> = {
    Authorization: "Bearer " + apiKey(),
    "User-Agent": network + "-mcp/" + version,
  };
  if (init.body && !isForm) headers["Content-Type"] = "application/json";
  // A retry must never publish the same post twice.
  if (method !== "GET") headers["Idempotency-Key"] = crypto.randomUUID();

  let body: string | FormData | undefined;
  if (init.body) {
    if (isForm) body = init.body as FormData;
    else {
      const payload = { ...(init.body as Json) };
      if (WORKSPACE && !("workspace" in payload)) payload.workspace = WORKSPACE;
      body = JSON.stringify(payload);
    }
  }

  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 400 * attempt));
    let res: Response;
    try {
      res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(isForm ? 300_000 : 60_000) });
    } catch (err) {
      lastError = err;
      continue;
    }
    const text = await res.text();
    let parsed: Json = {};
    try {
      parsed = text ? (JSON.parse(text) as Json) : {};
    } catch {
      parsed = { raw: text };
    }
    if (res.ok) return parsed;
    if (res.status === 429 || res.status >= 500) {
      lastError = new Error(String(parsed.message || parsed.error || res.statusText));
      continue;
    }
    const message = String(parsed.message || parsed.error || res.statusText);
    if (res.status === 401) throw new Error("Breakreach refused the API key (401). " + KEY_HELP);
    if (res.status === 402) {
      throw new Error(
        "This Breakreach account has no active plan, so nothing was scheduled or published. " +
          "Start it at https://www.breakreach.com/onboarding?step=3 and run the same request again.",
      );
    }
    throw new Error(message);
  }
  throw new Error("Breakreach did not answer: " + String(lastError));
}

type Account = { id: string; platform: string; displayName: string; warning?: string };

/** The accounts of this network only, so the assistant never targets another one. */
async function accounts(workspace?: string): Promise<Account[]> {
  const res = await api("GET", "/v1/accounts", { query: { workspace } });
  const all = (res.accounts as Account[]) || [];
  return all.filter((a) => a.platform === network);
}

async function resolveAccountIds(ids: string[] | undefined, workspace?: string): Promise<string[]> {
  const mine = await accounts(workspace);
  if (!mine.length) {
    throw new Error(
      "No " + label + " account is connected to this Breakreach account. Connect one at " +
        "https://www.breakreach.com/dashboard, then run this again.",
    );
  }
  if (!ids || !ids.length) return mine.map((a) => a.id);
  const known = new Set(mine.map((a) => a.id));
  const unknown = ids.filter((id) => !known.has(id));
  if (unknown.length) {
    throw new Error(
      "Not " + label + " accounts on this Breakreach account: " + unknown.join(", ") +
        ". Call list_" + network + "_accounts first.",
    );
  }
  return ids;
}

const server = new McpServer({ name: network + "-mcp", version });

const out = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const fail = (err: unknown) => ({
  content: [{ type: "text" as const, text: "Error: " + (err instanceof Error ? err.message : String(err)) }],
  isError: true,
});

type Hints = { readOnlyHint: boolean; destructiveHint: boolean; openWorldHint: boolean };
const READ: Hints = { readOnlyHint: true, destructiveHint: false, openWorldHint: true };
const WRITE: Hints = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };

type Args = Record<string, any>;

function tool<A extends z.ZodRawShape>(
  name: string,
  title: string,
  description: string,
  inputSchema: A,
  hints: Hints,
  run: (args: Args) => Promise<unknown>,
) {
  server.registerTool(
    name,
    { title, description, inputSchema, annotations: { title, ...hints } },
    (async (args: Args) => {
      try {
        return out(await run(args));
      } catch (err) {
        return fail(err);
      }
    }) as never,
  );
}

const workspaceArg = {
  workspace: z.string().optional().describe("Workspace slug, when the Breakreach account has several"),
};

// ── Accounts

tool(
  "list_" + network + "_accounts",
  "List " + label + " accounts",
  "List the " + label + " accounts connected to this Breakreach account, with the id each posting tool needs. " +
    "Call this first. An account that carries a warning has to be reconnected before it can publish.",
  { ...workspaceArg },
  READ,
  async ({ workspace }) => ({ accounts: await accounts(workspace) }),
);

tool(
  "get_" + network + "_account_stats",
  label + " account stats",
  "Followers and recent reach for each connected " + label + " account, read from " + label + " itself.",
  { ...workspaceArg },
  READ,
  async ({ workspace }) => {
    const res = await api("GET", "/v1/accounts/stats", { query: { workspace } });
    const stats = (res.accounts as { platform?: string }[]) || [];
    return { accounts: stats.filter((a) => a.platform === network) };
  },
);

// ── Posting

const postShape = {
  content: z.string().describe(
    caps.contentHint || "The caption, as it should appear on " + label + ".",
  ),
  media: z
    .array(z.string())
    .optional()
    .describe(
      "Public https URLs of the images or video. " +
        (caps.mediaHint || "") +
        " A local file goes through upload_" + network + "_media first.",
    ),
  accountIds: z
    .array(z.string())
    .optional()
    .describe("Which " + label + " accounts to post to (from list_" + network + "_accounts). Default: all of them."),
  ...(caps.settings ? { settings: caps.settings } : {}),
  ...workspaceArg,
};

function postBody(args: Args): Json {
  const body: Json = { content: args.content, accountIds: args.accountIds };
  if (args.media) body.media = args.media;
  if (args.workspace) body.workspace = args.workspace;
  if (args.settings && caps.settingsKey) body[caps.settingsKey] = args.settings;
  return body;
}

tool(
  "post_to_" + network,
  "Post to " + label + " now",
  "Publish a post on " + label + " straight away. " +
    (caps.postNote ? caps.postNote + " " : "") +
    "It goes out through the connected account, so nothing has to be confirmed in the " + label + " app.",
  postShape,
  WRITE,
  async (args) => {
    const accountIds = await resolveAccountIds(args.accountIds, args.workspace);
    return api("POST", "/v1/posts", { body: { ...postBody(args), accountIds, publishNow: true } });
  },
);

tool(
  "schedule_" + network + "_post",
  "Schedule a " + label + " post",
  "Put a post on the " + label + " calendar. Give scheduledAt for a precise time, or useNextSlot to take the next " +
    "free slot in the posting schedule. " + (caps.postNote || ""),
  {
    ...postShape,
    scheduledAt: z
      .string()
      .optional()
      .describe("When to publish, in the workspace timezone, e.g. 2026-12-02T09:00:00"),
    useNextSlot: z.boolean().optional().describe("Take the next free slot instead of a fixed time"),
    draft: z.boolean().optional().describe("Save it as a draft to review in Breakreach instead of scheduling it"),
  },
  WRITE,
  async (args) => {
    if (!args.scheduledAt && !args.useNextSlot && !args.draft) {
      throw new Error("Give scheduledAt, or useNextSlot: true, or draft: true.");
    }
    const accountIds = await resolveAccountIds(args.accountIds, args.workspace);
    const body: Json = { ...postBody(args), accountIds };
    if (args.scheduledAt) body.scheduledAt = args.scheduledAt;
    if (args.useNextSlot) body.useNextSlot = true;
    if (args.draft) body.draft = true;
    return api("POST", "/v1/posts", { body });
  },
);

tool(
  "get_next_" + network + "_slot",
  "Next free " + label + " slot",
  "The next free time in the posting schedule, so a post lands when the audience is there instead of right now.",
  { ...workspaceArg },
  READ,
  async ({ workspace }) => api("GET", "/v1/next-slot", { query: { workspace } }),
);

tool(
  "upload_" + network + "_media",
  "Upload a file for " + label,
  "Upload a local image or video to Breakreach storage and get back the https URL to pass as media. " +
    "Use it for any file that is not already on a public URL.",
  {
    path: z.string().describe("Absolute path of the file on this machine"),
    ...workspaceArg,
  },
  WRITE,
  async ({ path }) => {
    const file = await readFile(path);
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(file)]), basename(path));
    return api("POST", "/v1/media/upload", { body: form });
  },
);

tool(
  "list_" + network + "_posts",
  "List " + label + " posts",
  "The posts Breakreach holds for " + label + ": drafts, scheduled, published and failed, with their ids.",
  {
    status: z.enum(["draft", "scheduled", "publishing", "published", "failed"]).optional(),
    limit: z.number().int().min(1).max(100).optional().describe("Default 20"),
    ...workspaceArg,
  },
  READ,
  async ({ status, limit, workspace }) => {
    const res = await api("GET", "/v1/posts", { query: { status, limit: limit ?? 20, workspace } });
    const mine = new Set((await accounts(workspace)).map((a) => a.id));
    const posts = ((res.posts as { accountIds?: string[] }[]) || []).filter((p) =>
      (p.accountIds || []).some((id) => mine.has(id)),
    );
    return { posts };
  },
);

tool(
  "get_" + network + "_post_metrics",
  label + " post metrics",
  "Views, likes, comments and shares for one post, read from " + label + ". Pass refresh to fetch them again " +
    "rather than use the stored ones.",
  {
    postId: z.string().describe("Breakreach post id, from list_" + network + "_posts"),
    refresh: z.boolean().optional(),
    ...workspaceArg,
  },
  READ,
  async ({ postId, refresh, workspace }) =>
    api("GET", "/v1/posts/" + encodeURIComponent(postId) + "/metrics", { query: { refresh, workspace } }),
);

if (caps.insights) {
  tool(
    "get_" + network + "_insights",
    label + " post insights",
    "The full " + label + " insights for one published post: reach, impressions, saves, profile activity.",
    {
      accountId: z.string().describe("From list_" + network + "_accounts"),
      postId: z.string().describe("Breakreach post id"),
      ...workspaceArg,
    },
    READ,
    async ({ accountId, postId, workspace }) =>
      api("GET", "/v1/post-insights", { query: { accountId, postId, workspace } }),
  );
}

// ── Comments

if (caps.comments) {
  tool(
    "list_" + network + "_comments",
    "Recent " + label + " comments",
    "The recent comments on your " + label + " posts, newest first, with the comment id needed to reply.",
    {
      accountId: z.string().optional().describe("Only this account. Default: every connected " + label + " account"),
      ...workspaceArg,
    },
    READ,
    async ({ accountId, workspace }) =>
      api("GET", "/v1/comments", { query: { platform: network, accountId, workspace } }),
  );

  tool(
    "reply_to_" + network + "_comment",
    "Reply to a " + label + " comment",
    "Publish a public reply under a " + label + " comment, from the connected account.",
    {
      accountId: z.string().describe("From list_" + network + "_accounts"),
      commentId: z.string().describe("From list_" + network + "_comments"),
      message: z.string().describe("The reply, as it will appear publicly"),
      ...workspaceArg,
    },
    WRITE,
    async ({ accountId, commentId, message, workspace }) =>
      api("POST", "/v1/comments/reply", { body: { accountId, platform: network, commentId, message, workspace } }),
  );
}

// ── Direct messages

if (caps.dms) {
  tool(
    "list_" + network + "_conversations",
    label + " inbox",
    "The " + label + " direct-message conversations of the connected accounts, newest first.",
    {
      accountId: z.string().optional(),
      ...workspaceArg,
    },
    READ,
    async ({ accountId, workspace }) =>
      api("GET", "/v1/inbox", { query: { platform: network, accountId, workspace } }),
  );

  tool(
    "get_" + network + "_conversation",
    "Read a " + label + " conversation",
    "The messages of one " + label + " conversation, oldest first.",
    {
      conversationId: z.string().describe("From list_" + network + "_conversations"),
      accountId: z.string().describe("The connected account the conversation belongs to"),
      ...workspaceArg,
    },
    READ,
    async ({ conversationId, accountId, workspace }) =>
      api("GET", "/v1/inbox/" + encodeURIComponent(conversationId) + "/messages", { query: { accountId, workspace } }),
  );

  tool(
    "send_" + network + "_dm",
    "Send a " + label + " DM",
    label + " only allows a reply within 24 hours of the person's last message, or one message after that, " +
      "so send it while the conversation is open.",
    {
      conversationId: z.string().describe("From list_" + network + "_conversations"),
      accountId: z.string(),
      message: z.string(),
      ...workspaceArg,
    },
    WRITE,
    async ({ conversationId, accountId, message, workspace }) =>
      api("POST", "/v1/inbox/" + encodeURIComponent(conversationId) + "/messages", {
        body: { accountId, message, workspace },
      }),
  );
}

const transport = new StdioServerTransport();
await server.connect(transport);
