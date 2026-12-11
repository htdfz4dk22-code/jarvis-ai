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
line(r.gitAccess.ok, 'acces GitHub', r.gitAccess.ok ? r.gitAccess.remote : r.gitAccess.reason);
line(r.llm.ok, 'cle du modele', r.llm.ok ? r.llm.model + ' (' + r.llm.provider + ')' : r.llm.reason);
if (!r.llm.ok && r.llm.fix) console.log('         -> ' + r.llm.fix);
if (!r.gitAccess.ok && r.gitAccess.fix) console.log('         -> ' + r.gitAccess.fix);
console.log('  ' + '-'.repeat(52));
console.log(r.ready ? '  tout est pret : npm start' : '  a corriger avant de travailler');
console.log('');
process.exit(r.ready ? 0 : 1);
