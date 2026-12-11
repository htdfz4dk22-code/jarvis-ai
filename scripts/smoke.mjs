#!/usr/bin/env node
// Verification rapide, sans cle API : outils, securite, coordination, taches, git.
import { executeTool, toolSchemas } from '../server/tools/index.js';
import { lockFile, unlockFile } from '../server/agents/coordinator.js';
import { buildSystemPrompt } from '../server/memory/store.js';

let fails = 0;
const ctx = { agent: 'agentA', approve: async () => true };

function check(label, ok, detail) {
  if (!ok) fails += 1;
  console.log((ok ? '  ok   ' : '  FAIL ') + label + (ok || detail === undefined ? '' : ' -> ' + JSON.stringify(detail).slice(0, 160)));
}

const schemas = toolSchemas();
check('outils enregistres (' + schemas.length + ')', schemas.length >= 30);
check('chaque outil a une description', schemas.every((s) => s.function.description && s.function.parameters));

const denied = await executeTool('shell_run', { command: 'sudo rm -rf /' }, ctx);
check('deny-list shell', denied.ok === false && /bloquee/.test(denied.error || ''), denied);

const refused = await executeTool('shell_run', { command: 'echo x' }, { agent: 'agentA', approve: async () => false });
check('refus d approbation', refused.ok === false && refused.denied === true, refused);

const lockA = lockFile('/tmp/jarvis-smoke.js', 'agentA', 'smoke');
const lockB = lockFile('/tmp/jarvis-smoke.js', 'agentB', 'smoke');
check('verrou exclusif', lockA.ok === true && lockB.ok === false, { lockA, lockB });
unlockFile('/tmp/jarvis-smoke.js', 'agentA');
unlockFile('/tmp/jarvis-smoke.js', 'agentB');

const tasks = await executeTool('task_list', {}, ctx);
check('board de taches lisible', tasks.ok === true && typeof tasks.output.counts.open === 'number', tasks);

const status = await executeTool('git_status', {}, ctx);
check('depot git detecte', status.ok === true && status.output.branch !== 'hors depot', status);

check('system prompt', buildSystemPrompt({ query: 'smoke' }).length > 200);

console.log(fails ? '\n' + fails + ' echec(s)' : '\ntout est vert');
process.exit(fails ? 1 : 0);
