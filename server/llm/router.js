/**
 * Routeur de taches : decide quel fournisseur doit repondre.
 * Regles explicites, aucune requete supplementaire, donc latence nulle.
 */
const CODE_HINTS = [
  /```/, /\b(fonction|function|script|classe|class|module|refactor|refactoring)\b/i,
  /\b(bug|erreur|error|exception|stack ?trace|crash|fix|corrige|corriger)\b/i,
  /\b(code|codebase|repo|git|commit|branch|branche|npm|node|python|javascript|typescript|luau|roblox)\b/i,
  /\b(regex|api|endpoint|json|sql|css|html|webpack|docker|test|smoke)\b/i,
  /\.(js|ts|tsx|mjs|py|lua|json|css|html|sh|md)\b/i,
];

const HARD_HINTS = [
  /\b(pourquoi|explique|démontre|demontre|prouve|raisonne|compare|analyse|architecture|stratégie|strategie)\b/i,
  /\b(plan|étapes|etapes|conception|design|optimise|optimiser|complexe|difficile)\b/i,
  /\b(quelle est la meilleure|lequel choisir|avantages et inconvénients)\b/i,
];

function score(text, list) {
  return list.reduce((n, re) => n + (re.test(text) ? 1 : 0), 0);
}

/**
 * Retourne { category: 'code' | 'hard' | 'general', reason }.
 * Priorite : code > difficile > general.
 */
export function routeTask(text) {
  const raw = String(text || '');
  const trimmed = raw.trim();

  const code = score(trimmed, CODE_HINTS);
  if (code >= 1 && !/^(bonjour|salut|merci|ça va|cv)\b/i.test(trimmed)) {
    return { category: 'code', confidence: Math.min(1, code / 3), reason: code + ' indice(s) de code' };
  }

  const hard = score(trimmed, HARD_HINTS);
  const questions = (trimmed.match(/\?/g) || []).length;
  const long = trimmed.length > 220;
  if (hard >= 1 || questions >= 2 || long) {
    const reasons = [];
    if (hard >= 1) reasons.push(hard + ' indice(s) de reflexion');
    if (questions >= 2) reasons.push(questions + ' questions');
    if (long) reasons.push('message long');
    return { category: 'hard', confidence: Math.min(1, (hard + (long ? 1 : 0)) / 3), reason: reasons.join(', ') };
  }

  return { category: 'general', confidence: 0.6, reason: 'question simple' };
}
