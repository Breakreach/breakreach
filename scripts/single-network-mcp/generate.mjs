// Writes the three single-network MCP server repos from one template, so they
// never drift apart. Each one is a standalone repo: its own git history, its
// own npm package, a name that is the question people ask.
//
//   node devkit/scripts/single-network-mcp/generate.mjs            # ~/dev
//   node devkit/scripts/single-network-mcp/generate.mjs --out DIR
//
// Nothing is committed, pushed or published here. See README-ing below.
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const VERSION = "0.1.1";

const argOut = process.argv.indexOf("--out");
const OUT = resolve(argOut > 0 ? process.argv[argOut + 1] : join(process.env.HOME, "dev"));

const NETWORKS = [
  {
    network: "instagram",
    shortDescription:
      "Instagram MCP server: post and schedule Reels and carousels, reply to comments, read insights.",
    label: "Instagram",
    description:
      "Instagram MCP server: post, schedule Reels and carousels, read comments and reply, pull insights, from Claude, ChatGPT or Cursor.",
    keywords: [
      "instagram mcp",
      "instagram mcp server",
      "mcp server",
      "model context protocol",
      "instagram api",
      "post to instagram",
      "schedule instagram posts",
      "claude",
      "chatgpt",
      "cursor",
    ],
    topics: [
      "mcp",
      "mcp-server",
      "model-context-protocol",
      "instagram",
      "instagram-api",
      "claude",
      "chatgpt",
      "cursor",
      "social-media",
      "scheduler",
    ],
    caps: `{
    insights: true,
    comments: true,
    dms: true,
    contentHint: "The caption, as it should appear on Instagram. Hashtags go in the caption.",
    mediaHint:
      "A feed photo has to sit between 4:5 and 1.91:1 or it is centre-cropped. A carousel holds 2 to 10 items. A Reel is one video.",
    postNote: "A feed photo, a Reel, a carousel of 2 to 10 items, or a 24-hour story.",
    settingsKey: "instagramSettings",
    settings: z
      .object({
        shareAs: z
          .enum(["post", "story"])
          .optional()
          .describe(
            "post = feed photo, Reel or carousel (default). story = 24-hour story, no caption, first file only",
          ),
      })
      .optional()
      .describe("Instagram publishing options"),
  }`,
  },
  {
    network: "linkedin",
    shortDescription:
      "LinkedIn MCP server: post and schedule text, images, video or a PDF carousel, read metrics.",
    label: "LinkedIn",
    description:
      "LinkedIn MCP server: post, schedule, attach images, video or a PDF carousel, read post metrics, from Claude, ChatGPT or Cursor.",
    keywords: [
      "linkedin mcp",
      "linkedin mcp server",
      "mcp server",
      "model context protocol",
      "linkedin api",
      "post to linkedin",
      "schedule linkedin posts",
      "claude",
      "chatgpt",
      "cursor",
    ],
    topics: [
      "mcp",
      "mcp-server",
      "model-context-protocol",
      "linkedin",
      "linkedin-api",
      "claude",
      "chatgpt",
      "cursor",
      "social-media",
      "scheduler",
    ],
    caps: `{
    contentHint: "The post text, as it should appear on LinkedIn. Reserved characters are escaped before it is sent.",
    mediaHint: "Images, one video, or a PDF of 2 to 20 pages for a document carousel.",
    postNote: "Text, images, a video, or a PDF carousel of 2 to 20 pages.",
  }`,
  },
  {
    network: "tiktok",
    shortDescription:
      "TikTok MCP server: publish or schedule a video or a photo post, read its metrics.",
    label: "TikTok",
    description:
      "TikTok MCP server: publish a video or a photo post, schedule it, read its metrics, from Claude, ChatGPT or Cursor.",
    keywords: [
      "tiktok mcp",
      "tiktok mcp server",
      "mcp server",
      "model context protocol",
      "tiktok api",
      "post to tiktok",
      "schedule tiktok posts",
      "claude",
      "chatgpt",
      "cursor",
    ],
    topics: [
      "mcp",
      "mcp-server",
      "model-context-protocol",
      "tiktok",
      "tiktok-api",
      "claude",
      "chatgpt",
      "cursor",
      "social-media",
      "scheduler",
    ],
    caps: `{
    contentHint: "The caption, as it should appear on TikTok.",
    mediaHint: "One video, or up to 35 images for a photo post.",
    postNote:
      "A video, or a photo post of up to 35 images. The privacy level defaults to SELF_ONLY: pass PUBLIC_TO_EVERYONE to post to the feed.",
    settingsKey: "tiktokSettings",
    settings: z
      .object({
        privacyLevel: z
          .enum(["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"])
          .optional()
          .describe("Default SELF_ONLY, which uploads a private post only the account holder sees"),
        disableComment: z.boolean().optional(),
        disableDuet: z.boolean().optional(),
        disableStitch: z.boolean().optional(),
      })
      .optional()
      .describe("TikTok publishing options"),
  }`,
  },
];

function packageJson(n) {
  return {
    name: `@breakreach/${n.network}-mcp`,
    version: VERSION,
    description: n.description,
    keywords: n.keywords,
    homepage: `https://github.com/Breakreach/${n.network}-mcp`,
    bugs: `https://github.com/Breakreach/${n.network}-mcp/issues`,
    repository: { type: "git", url: `git+https://github.com/Breakreach/${n.network}-mcp.git` },
    license: "MIT",
    author: "Breakreach (https://www.breakreach.com)",
    type: "module",
    bin: { [`${n.network}-mcp`]: "dist/index.js" },
    files: ["dist", "README.md", "LICENSE"],
    publishConfig: { access: "public" },
    // The MCP registry proves ownership of an npm package by reading this field,
    // which must equal server.json's name. It has to be in the published tarball.
    mcpName: `com.breakreach/${n.network}-mcp`,
    engines: { node: ">=20" },
    scripts: {
      build: "tsc",
      smoke: "node scripts/smoke.mjs",
      prepublishOnly: "npm run build",
    },
    dependencies: {
      "@modelcontextprotocol/sdk": "^1.30.0",
      zod: "^4.4.3",
    },
    devDependencies: {
      "@types/node": "^22.0.0",
      typescript: "^5.8.0",
    },
  };
}

function serverJson(n) {
  return {
    $schema: "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
    name: `com.breakreach/${n.network}-mcp`,
    title: `${n.label} MCP Server`,
    // The registry caps this at 100 characters; npm's own description is longer.
    description: n.shortDescription,
    version: VERSION,
    websiteUrl: `https://github.com/Breakreach/${n.network}-mcp`,
    repository: { url: `https://github.com/Breakreach/${n.network}-mcp`, source: "github" },
    icons: [{ src: "https://www.breakreach.com/logo-256.png", mimeType: "image/png", sizes: ["256x256"] }],
    packages: [
      {
        registryType: "npm",
        identifier: `@breakreach/${n.network}-mcp`,
        version: VERSION,
        transport: { type: "stdio" },
        environmentVariables: [
          {
            name: "BREAKREACH_API_KEY",
            description: "Breakreach API key (Settings → API & MCP), which holds the connected account",
            isRequired: true,
            isSecret: true,
          },
          {
            name: "BREAKREACH_WORKSPACE",
            description: "Workspace slug, when the account has several",
            isRequired: false,
          },
        ],
      },
    ],
  };
}

function configTs(n) {
  return `// Generated by devkit/scripts/single-network-mcp. Do not edit here.
import { z } from "zod";
import type { Config } from "./types.js";

export const CONFIG: Config = {
  network: "${n.network}",
  label: "${n.label}",
  version: "${VERSION}",
  caps: ${n.caps},
};
`;
}

const RELEASE = `# Releasing

One repo per network, one npm package per repo, nothing shared at runtime.

1. Regenerate from the Breakreach monorepo so every repo carries the same server:
   \`node devkit/scripts/single-network-mcp/generate.mjs\`
2. \`npm install && npm run build && npm run smoke\` — the smoke test does an MCP
   handshake and prints the tool list, without touching the API.
3. Bump \`VERSION\` in the generator, regenerate, commit, tag.
4. \`npm publish\` (the manifest already says the scope is public).
5. The MCP registry entry comes from \`server.json\`, under the DNS-verified
   namespace \`com.breakreach\` that also carries \`com.breakreach/breakreach\`:
   \`mcp-publisher login dns --domain breakreach.com --private-key <key>\`
   then \`mcp-publisher publish\`. The GitHub org namespace is not an option
   here: the interactive \`login github\` device flow cannot read org
   membership, so it would need a PAT with \`read:org\`.
   \`package.json\`'s \`mcpName\` must match \`server.json\`'s \`name\`, so the npm
   package goes out first.

The GitHub repo name is the point of these packages: it is what an assistant
quotes when someone asks for "the best <network> MCP server". Keep it.
`;

for (const n of NETWORKS) {
  const dir = join(OUT, `${n.network}-mcp`);
  await mkdir(dir, { recursive: true });
  await cp(join(HERE, "template"), dir, { recursive: true });
  await writeFile(join(dir, "src", "config.ts"), configTs(n));
  await writeFile(join(dir, "package.json"), JSON.stringify(packageJson(n), null, 2) + "\n");
  await writeFile(join(dir, "server.json"), JSON.stringify(serverJson(n), null, 2) + "\n");
  await writeFile(join(dir, "README.md"), await readFile(join(HERE, "readme", `${n.network}.md`), "utf8"));
  await writeFile(join(dir, "RELEASING.md"), RELEASE);
  console.log(`${dir}  ·  gh topics: ${n.topics.join(" ")}`);
}
console.log(`\n${NETWORKS.length} repos written. Nothing committed or published.`);
