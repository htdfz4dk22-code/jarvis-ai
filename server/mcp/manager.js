import fs from 'node:fs';
import path from 'node:path';
import { STATE_DIR, readJson, writeJson } from '../config.js';
import { McpClient } from './client.js';
import { registerTools } from '../tools/index.js';

const CONFIG_FILE = path.join(STATE_DIR, 'mcp.json');

/** Serveurs connus, desactives tant que la commande n est pas adaptee a la machine. */
const DEFAULTS = {
  servers: {
    roblox: {
      enabled: false,
      command: 'npx',
      args: ['-y', 'robloxstudio-mcp@latest'],
      note: 'Plugin Studio a installer + Allow HTTP Requests. Fork maintenu : Chrrxs/robloxstudio-mcp',
    },
    unity: {
      enabled: false,
      command: 'uvx',
      args: ['--from', 'mcpforunityserver', 'mcp-for-unity'],
      note: 'CoplayDev/unity-mcp : ajouter le paquet Unity puis Window > MCP for Unity > Configure',
    },
    unreal: {
      enabled: false,
      command: 'npx',
      args: ['-y', 'unreal-mcp'],
      note: 'ChiR24/Unreal_mcp (EngineWire) : plugin C++ + serveur TypeScript',
    },
  },
};

let clients = new Map();      // serveur -> McpClient
let states = new Map();       // serveur -> { ok, error, tools, note }
let loaded = false;

export function mcpConfig() {
  if (!fs.existsSync(CONFIG_FILE)) writeJson(CONFIG_FILE, DEFAULTS);
  const cfg = readJson(CONFIG_FILE, DEFAULTS);
  cfg.servers = cfg.servers || {};
  return cfg;
}

export function saveMcpConfig(cfg) {
  writeJson(CONFIG_FILE, cfg);
  return cfg;
}

function toolName(server, name) {
  return ('mcp_' + server + '_' + name).replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase().slice(0, 60);
}

/** Demarre les serveurs actives et enregistre leurs outils dans le registre de JARVIS. */
export async function loadMcp({ force = false } = {}) {
  const cfg = mcpConfig();
  for (const [server, client] of clients) {
    try { client.stop(); } catch { /* ignore */ }
    clients.delete(server);
  }
  states = new Map();

  const entries = Object.entries(cfg.servers).filter(([, c]) => c.enabled);
  if (!entries.length) { loaded = true; return status(); }

  await Promise.all(entries.map(async ([server, conf]) => {
    const client = new McpClient({ name: server, command: conf.command, args: conf.args || [], env: conf.env || {}, cwd: conf.cwd });
    const ok = await client.start(conf.timeoutMs || 25000);
    states.set(server, {
      ok,
      error: ok ? null : (client.error || 'demarrage impossible'),
      tools: ok ? client.tools.length : 0,
      note: conf.note || '',
    });
    if (!ok) { try { client.stop(); } catch { /* ignore */ } return; }

    clients.set(server, client);
    const defs = client.tools.map((t) => ({
      name: toolName(server, t.name),
      description: '[' + server + '] ' + String(t.description || t.name).slice(0, 220),
      sensitive: conf.autoApprove === true ? false : true,
      parameters: t.inputSchema && t.inputSchema.type ? t.inputSchema : { type: 'object', properties: {} },
      handler: async (args) => {
        const res = await client.callTool(t.name, args);
        return { ok: res.ok, output: res.output };
      },
    }));
    registerTools(defs);
  }));

  loaded = true;
  return status();
}

export function status() {
  const cfg = mcpConfig();
  return {
    loaded,
    configFile: CONFIG_FILE,
    servers: Object.entries(cfg.servers).map(([name, conf]) => {
      const st = states.get(name) || {};
      return {
        name,
        enabled: !!conf.enabled,
        command: [conf.command, ...(conf.args || [])].join(' '),
        note: conf.note || '',
        connected: !!clients.has(name),
        ok: st.ok === true,
        error: st.error || null,
        tools: st.tools || 0,
      };
    }),
  };
}

export function stopAll() {
  for (const [, client] of clients) {
    try { client.stop(); } catch { /* ignore */ }
  }
  clients = new Map();
}
