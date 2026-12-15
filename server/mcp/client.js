import { spawn } from 'node:child_process';

/**
 * Client MCP minimal sur stdio (JSON-RPC 2.0, un message par ligne).
 * Assez pour initialize / tools/list / tools/call.
 */
export class McpClient {
  constructor({ name, command, args = [], env = {}, cwd }) {
    this.name = name;
    this.command = command;
    this.args = args;
    this.env = env;
    this.cwd = cwd;
    this.proc = null;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = '';
    this.ready = false;
    this.tools = [];
    this.error = null;
  }

  async start(timeoutMs = 20000) {
    return new Promise((resolve) => {
      try {
        this.proc = spawn(this.command, this.args, {
          cwd: this.cwd || process.cwd(),
          env: { ...process.env, ...this.env },
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } catch (err) {
        this.error = err.message;
        return resolve(false);
      }

      const timer = setTimeout(() => {
        this.error = 'delai de demarrage depasse';
        this.stop();
        resolve(false);
      }, timeoutMs);

      this.proc.stdout.on('data', (chunk) => this.onData(chunk.toString()));
      this.proc.stderr.on('data', (chunk) => {
        const text = chunk.toString().trim();
        if (text && !this.ready) this.lastStderr = text.slice(0, 300);
      });
      this.proc.on('exit', (code) => {
        this.ready = false;
        if (!this.died) {
          this.error = 'le serveur s est arrete (code ' + code + ')' + (this.lastStderr ? ' : ' + this.lastStderr : '');
        }
        for (const { reject } of this.pending.values()) reject(new Error('serveur MCP arrete'));
        this.pending.clear();
      });

      this.request('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'jarvis', version: '1.0.0' },
      }, 15000).then(async () => {
        this.notify('notifications/initialized');
        this.ready = true;
        clearTimeout(timer);
        try {
          const list = await this.request('tools/list', {}, 15000);
          this.tools = (list && list.tools) || [];
        } catch (err) {
          this.error = 'tools/list : ' + err.message;
        }
        resolve(true);
      }).catch((err) => {
        clearTimeout(timer);
        this.error = err.message;
        this.stop();
        resolve(false);
      });
    });
  }

  onData(chunk) {
    this.buffer += chunk;
    let idx;
    while ((idx = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && this.pending.has(msg.id)) {
          const { resolve, reject, timer } = this.pending.get(msg.id);
          clearTimeout(timer);
          this.pending.delete(msg.id);
          if (msg.error) reject(new Error(msg.error.message || 'erreur MCP'));
          else resolve(msg.result);
        }
      } catch {
        /* ligne non JSON : ignore */
      }
    }
  }

  write(message) {
    if (!this.proc || !this.proc.stdin.writable) throw new Error('serveur MCP non connecte');
    this.proc.stdin.write(JSON.stringify(message) + '\n');
  }

  notify(method, params) {
    try { this.write({ jsonrpc: '2.0', method, params }); } catch { /* ignore */ }
  }

  request(method, params, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(method + ' : delai depasse'));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.write({ jsonrpc: '2.0', id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  async callTool(name, args) {
    const result = await this.request('tools/call', { name, arguments: args || {} }, 60000);
    const content = (result && result.content) || [];
    const text = content.map((c) => (c.type === 'text' ? c.text : '[' + c.type + ']')).join('\n').trim();
    return { ok: !result?.isError, output: text.slice(0, 8000), raw: result };
  }

  stop() {
    this.died = true;
    try { if (this.proc) this.proc.kill(); } catch { /* ignore */ }
    this.ready = false;
  }
}
