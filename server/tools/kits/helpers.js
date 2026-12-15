import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const pexecFile = promisify(execFile);

export const S = (description, extra = {}) => ({ type: 'string', description, ...extra });
export const N = (description) => ({ type: 'number', description });
export const B = (description) => ({ type: 'boolean', description });

/** Declare un outil compact. */
export function tool(name, description, properties, handler, opts = {}) {
  return {
    name,
    description,
    sensitive: !!opts.sensitive,
    parameters: {
      type: 'object',
      properties: properties || {},
      required: opts.required || [],
    },
    handler,
  };
}

/** Execute une commande et renvoie stdout/stderr proprement. */
export async function sh(command, { timeout = 20000, cwd } = {}) {
  try {
    const { stdout, stderr } = await pexecFile('/bin/bash', ['-lc', command], { timeout, maxBuffer: 8 * 1024 * 1024, cwd });
    return { ok: true, output: (stdout || stderr || '').trim().slice(0, 6000) };
  } catch (err) {
    return { ok: false, output: String(err.stderr || err.message).trim().slice(0, 2000) };
  }
}

/** Execute un script AppleScript. */
export async function osa(script, { timeout = 15000 } = {}) {
  try {
    const { stdout } = await pexecFile('osascript', ['-e', script], { timeout, maxBuffer: 4 * 1024 * 1024 });
    return { ok: true, output: (stdout || '').trim().slice(0, 6000) };
  } catch (err) {
    return { ok: false, output: String(err.stderr || err.message).trim().slice(0, 1000) };
  }
}

export function asStr(s) {
  return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}
