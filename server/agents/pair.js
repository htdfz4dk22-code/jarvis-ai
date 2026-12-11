import fs from 'node:fs';
import path from 'node:path';
import { PATHS, ensureDir, getSettings } from '../config.js';
import { runAgent } from './agent.js';
import { complete } from '../llm/provider.js';
import { buildChain } from '../llm/registry.js';
import { PROVIDERS, apiKeyFor, providerBaseUrl } from '../config.js';
import { logChange, readChangelog, sendMessage, inbox } from './coordinator.js';
import { buildSystemPrompt } from '../memory/store.js';

function auditModel() {
  const settings = getSettings();
  const chain = buildChain('auditor');
  const wanted = settings.agents.auditor;
  return chain.find((m) => m.name === wanted || m.model === wanted) || chain[0] || null;
}

/**
 * Mode binome : agentA produit, agentB audite, agentA corrige si necessaire.
 */
export async function runPair({ task, sessionId = 'pair', emit = () => {}, signal, approve }) {
  const startedAt = Date.now();
  const before = readChangelog(500).length;

  emit({ type: 'pair', phase: 'dev', message: 'agentA traite la tache' });
  const dev = await runAgent({ agent: 'agentA', sessionId, userText: task, emit, signal, approve });

  const changes = readChangelog(500).slice(before);
  emit({ type: 'pair', phase: 'audit', message: 'agentB audite (' + changes.length + ' changements)' });

  const model = auditModel();
  let auditText = 'Pas de modele auditeur disponible.';
  if (model) {
    const def = PROVIDERS[model.provider];
    const auditPrompt = [
      'Tu es agentB, architecte et auditeur technique. Tu inspectes le travail de agentA.',
      'Tu reponds UNIQUEMENT avec un JSON valide de la forme :',
      '{"verdict":"ok"|"changes","risks":[{"severity":"high|medium|low","issue":"...","fix":"..."}],"suggestions":["..."]}',
      'Sois concret et bref. Si le travail est acceptable, verdict="ok" et risques vides.',
      '',
      'TACHE DEMANDEE : ' + task,
      '',
      'REPONSE DE AGENTA :',
      (dev.text || '(vide)').slice(0, 6000),
      '',
      'CHANGEMENTS JOURNALISES :',
      changes.map((c) => '- [' + c.agent + '/' + c.action + '] ' + (c.file || c.summary || '')).join('\n').slice(0, 3000) || '(aucun)',
      '',
      'MESSAGES DE AGENTA :',
      inbox('agentB', { limit: 10 }).map((m) => '- ' + m.body).join('\n').slice(0, 2000) || '(aucun)',
    ].join('\n');

    try {
      const res = await complete({
        baseUrl: providerBaseUrl(model.provider),
        apiKey: apiKeyFor(model.provider),
        model: model.model,
        messages: [
          { role: 'system', content: buildSystemPrompt({ query: task }) },
          { role: 'user', content: auditPrompt },
        ],
        temperature: 0.1,
        signal,
        timeoutMs: 180000,
      });
      auditText = res.content.trim();

      let parsed = null;
      const jsonMatch = /\{[\s\S]*\}/.exec(auditText);
      if (jsonMatch) {
        try { parsed = JSON.parse(jsonMatch[0]); } catch { parsed = null; }
      }
      const verdict = parsed?.verdict || (/changes/i.test(auditText) ? 'changes' : 'ok');

      emit({ type: 'pair', phase: 'audit_done', verdict, audit: auditText.slice(0, 4000), model: model.name });
      sendMessage({ from: 'agentB', to: 'agentA', topic: 'audit', body: auditText.slice(0, 4000) });
      logChange({ agent: 'agentB', action: 'audit', summary: 'verdict=' + verdict });

      let fixText = '';
      if (verdict === 'changes') {
        emit({ type: 'pair', phase: 'fix', message: 'agentA applique les corrections' });
        const fix = await runAgent({
          agent: 'agentA',
          sessionId,
          userText: 'Voici l audit de agentB. Corrige uniquement les points valides, sans tout reecrire.\n\n' + auditText.slice(0, 4000),
          emit,
          signal,
          approve,
        });
        fixText = fix.text;
      }

      ensureDir(PATHS.reviews);
      const file = path.join(PATHS.reviews, new Date().toISOString().replace(/[:.]/g, '-') + '.md');
      fs.writeFileSync(file, [
        '# Rapport de binome',
        '',
        '## Tache',
        task,
        '',
        '## agentA',
        dev.text,
        '',
        '## agentB (verdict: ' + verdict + ')',
        auditText,
        '',
        fixText ? '## Corrections agentA\n' + fixText : '',
        '',
        '## Changements',
        changes.map((c) => '- [' + c.agent + '/' + c.action + '] ' + (c.file || '') + ' ' + (c.summary || '')).join('\n'),
      ].join('\n'));

      emit({ type: 'pair', phase: 'done', file, verdict, durationMs: Date.now() - startedAt });
      return { dev: dev.text, audit: auditText, verdict, fix: fixText, file };
    } catch (err) {
      emit({ type: 'pair', phase: 'error', message: err.message });
      auditText = 'Audit impossible : ' + err.message;
    }
  }

  emit({ type: 'pair', phase: 'done', durationMs: Date.now() - startedAt });
  return { dev: dev.text, audit: auditText, verdict: 'unknown' };
}
