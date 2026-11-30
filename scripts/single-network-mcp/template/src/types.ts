import type { z } from "zod";

/** What one network can do, which decides the tools the server exposes. */
export type Caps = {
  /** The network has a per-post insights endpoint beyond the shared metrics */
  insights?: boolean;
  /** Comments can be read and answered through the API */
  comments?: boolean;
  /** Direct messages can be read and answered through the API */
  dms?: boolean;
  contentHint?: string;
  mediaHint?: string;
  postNote?: string;
  /** The key the Breakreach API expects for this network's publishing options */
  settingsKey?: string;
  settings?: z.ZodTypeAny;
};

export type Config = {
  network: string;
  label: string;
  version: string;
  caps: Caps;
};
