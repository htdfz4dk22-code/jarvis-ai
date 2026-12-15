import { tool, S, N } from './helpers.js';
import { gameCreate, gameWrite, gameCheck, gameLint, gamePlay } from '../games.js';
import { buildChain } from '../../llm/registry.js';
import { PROVIDERS, apiKeyFor, providerBaseUrl } from '../../config.js';
import { streamChat } from '../../llm/provider.js';

/**
 * Outil de haut niveau : "fais-moi un jeu" en un seul appel.
 * Genere via le modele courant, ecrit, verifie, corrige, puis ouvre.
 */
async function buildGame({ name, prompt, maxAttempts, emit }) {
  const chain = buildChain('primary');
  if (!chain.length) return { ok: false, error: 'aucun modele actif (cle API requise)' };
  const model = chain[0];
  const def = PROVIDERS[model.provider];

  const created = await gameCreate({ name });
  if (created.error) return { ok: false, error: created.error };
  const id = created.name;

  const base = 'Tu es un développeur de jeux web. Tu produis UNIQUEMENT une page HTML complète et auto-suffisante (doctype, <style>, <canvas>, <script>) qui implémente le jeu demandé. Pas d explication, pas de markdown, juste le HTML.';

  let code = null;
  let problems = null;

  for (let attempt = 1; attempt <= (Number(maxAttempts) || 4); attempt++) {
    emit?.({ stage: 'generation', attempt, model: model.model });
    const instruction = attempt === 1
      ? 'Crée le jeu : ' + prompt
      : 'Le code précédent a échoué la vérification. Corrige-le et renvoie UNIQUEMENT le HTML complet.\nErreurs : ' + JSON.stringify(problems);

    const messages = [
      { role: 'system', content: base },
      { role: 'user', content: instruction },
    ];

    let full = '';
    try {
      for await (const evt of streamChat({
        baseUrl: providerBaseUrl(model.provider),
        apiKey: apiKeyFor(model.provider),
        model: model.model,
        messages,
        temperature: 0.6,
        maxTokens: 4000,
        timeoutMs: 120000,
      })) {
        if (evt.type === 'text') full += evt.value;
      }
    } catch (err) {
      return { ok: false, error: 'generation impossible : ' + err.message, attempt };
    }

    code = full;
    const fence = /```html?\n([\s\S]*?)```/i.exec(code) || /```\n([\s\S]*?)```/i.exec(code);
    if (fence) code = fence[1];
    if (!/<!doctype|<html/i.test(code)) code = '<!doctype html>\n<html><head><meta charset="utf-8"></head><body>' + code + '</body></html>';

    await gameWrite({ name: id, code });
    const lint = await gameLint({ name: id });
    const check = await gameCheck({ name: id });
    problems = [...lint.issues, ...check.problems];

    if (!problems.length) {
      emit?.({ stage: 'reussi', attempt });
      try { await gamePlay({ name: id }); } catch { /* ignore */ }
      return { ok: true, name: id, url: created.url, attempts: attempt };
    }
    emit?.({ stage: 'correction', attempt, problems });
  }

  return { ok: false, name: id, error: 'verification en echec apres ' + (maxAttempts || 4) + ' essais', problems };
}

export const GAME_TOOLS = [
  tool('game_build', 'Crée un jeu web complet en un seul appel : génère le code, l écrit, le vérifie, le corrige si besoin, puis l ouvre dans le navigateur.', {
    name: S('Nom du jeu'),
    prompt: S('Description du jeu : mécanique, contrôles, style visuel, objectif'),
    maxAttempts: N('Nombre maximal de corrections (défaut 4)'),
  }, async (args, ctx) => {
    return buildGame({ name: args.name, prompt: args.prompt, maxAttempts: args.maxAttempts, emit: ctx.emit });
  }, { sensitive: false, required: ['name', 'prompt'] }),
];
