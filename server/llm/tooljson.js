/**
 * Certains petits modeles locaux ecrivent l appel d outil en JSON dans le texte
 * au lieu d utiliser le champ tool_calls. On le repere, on l execute, et on
 * retire le JSON de ce que voit l utilisateur.
 */
export function extractPseudoToolCalls(text, knownTools) {
  const source = String(text || '');
  const calls = [];
  const spans = [];
  let idx = 0;

  while (idx < source.length) {
    const start = source.indexOf('{"name"', idx);
    if (start === -1) break;

    let depth = 0;
    let end = -1;
    let inString = false;
    let escaped = false;
    for (let i = start; i < source.length; i++) {
      const ch = source[i];
      if (inString) {
        if (escaped) { escaped = false; continue; }
        if (ch === '\\') { escaped = true; continue; }
        if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') { inString = true; continue; }
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) { end = i + 1; break; }
      }
    }
    if (end === -1) break;

    const raw = source.slice(start, end);
    try {
      // certains modeles ecrivent \' (echappement invalide en JSON)
      const obj = JSON.parse(raw.replace(/\\'/g, "'"));
      const name = obj.name || obj.tool || obj.function?.name;
      const args = obj.parameters || obj.arguments || obj.args || obj.function?.arguments || {};
      if (name && (!knownTools || knownTools.has(name))) {
        calls.push({
          id: 'pseudo_' + Math.random().toString(36).slice(2),
          type: 'function',
          function: { name, arguments: JSON.stringify(args) },
        });
        spans.push([start, end]);
      }
    } catch { /* pas un appel d outil */ }
    idx = end;
  }

  let cleaned = source;
  for (const [a, b] of spans.reverse()) cleaned = cleaned.slice(0, a) + cleaned.slice(b);
  cleaned = cleaned.replace(/\n{3,}/g, '\n\n').trim();
  return { calls, cleaned };
}

/** Retire les blocs JSON d appel d outil d un texte deja stocke. */
export function stripToolJson(text, knownTools) {
  const { calls, cleaned } = extractPseudoToolCalls(text, knownTools);
  if (!calls.length) return String(text || '').trim();
  return cleaned;
}
