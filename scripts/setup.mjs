#!/usr/bin/env node
// Verifie que JARVIS (et donc le modele) a reellement acces a son cerveau et au depot.
import 'dotenv/config';
import { envCheck } from '../server/tools/setup.js';

const line = (ok, label, detail) => {
  const mark = ok === true ? '  ok   ' : ok === false ? '  FAIL ' : '  --   ';
  console.log(mark + label + (detail ? ' : ' + detail : ''));
};

const r = await envCheck({ ping: true });

console.log('');
console.log('  JARVIS - verification des acces');
console.log('  ' + '-'.repeat(52));
line(true, 'utilisateur', r.user);
line(true, 'node', r.node);
line(r.envFile, '.env present', r.envFile ? 'oui' : 'cp .env.example .env');
line(r.repo.isRepo, 'depot git', r.repo.isRepo ? r.repo.branch + ' (' + r.repo.root + ')' : 'pas un depot');
line(r.code.ok, 'code a jour', r.code.skipped ? 'non verifie' : r.code.ok ? 'HEAD ' + r.code.head : (r.code.behind ? r.code.behind + ' commit(s) de retard (local ' + r.code.head + ', origin ' + r.code.remote + ')' : 'verifier le clone'));
if (!r.code.ok && r.code.fix) console.log('         -> ' + r.code.fix);
line(r.gitAccess.ok, 'acces GitHub', r.gitAccess.ok ? r.gitAccess.remote : r.gitAccess.reason);
if (r.gitAccess.ok) line(r.gitAccess.canPush !== false, 'droit de push', r.gitAccess.canPush === false ? r.gitAccess.pushError : 'oui');
line(r.llm.ok, 'cle du modele', r.llm.ok ? r.llm.model + ' (' + r.llm.provider + ')' : r.llm.reason);
if (!r.llm.ok && r.llm.fix) console.log('         -> ' + r.llm.fix);
if (!r.gitAccess.ok && r.gitAccess.fix) console.log('         -> ' + r.gitAccess.fix);
console.log('  ' + '-'.repeat(52));
console.log(r.ready ? '  tout est pret : npm start' : '  a corriger avant de travailler');
console.log('');
process.exit(r.ready ? 0 : 1);
