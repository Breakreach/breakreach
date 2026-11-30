// Starts the built server over stdio, does the MCP handshake and prints the
// tools it exposes. No API key needed: nothing is called until a tool runs.
import { spawn } from "node:child_process";

const child = spawn(process.execPath, ["dist/index.js"], {
  stdio: ["pipe", "pipe", "inherit"],
  env: { ...process.env, BREAKREACH_API_KEY: "br_smoke_test_key" },
});

let buffer = "";
const pending = new Map();
child.stdout.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    const resolve = pending.get(message.id);
    if (resolve) {
      pending.delete(message.id);
      resolve(message);
    }
  }
});

let nextId = 1;
function send(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    setTimeout(() => reject(new Error("No answer to " + method)), 10_000);
  });
}

const init = await send("initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "smoke", version: "0" },
});
if (init.error) throw new Error("initialize failed: " + JSON.stringify(init.error));
child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");

const listed = await send("tools/list", {});
if (listed.error) throw new Error("tools/list failed: " + JSON.stringify(listed.error));
const tools = listed.result.tools;
console.log(init.result.serverInfo.name + " " + init.result.serverInfo.version + " — " + tools.length + " tools");
for (const t of tools) console.log("  " + t.name);
child.kill();
if (!tools.length) process.exit(1);
