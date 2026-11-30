// Vérifications rapides avant publication :
//  1. chaque fichier JavaScript est syntaxiquement valide ;
//  2. config.js ne contient pas de clé secrète Supabase (seule la clé publique « anon » y a sa place).
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const files = ['app.js', 'store.js', 'supabase-store.js', 'utils.js', 'config.js', 'demo.js', 'scripts/check.mjs'];
let failed = false;

for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    console.log(`ok : syntaxe de ${file}`);
  } catch (err) {
    failed = true;
    console.error(`ÉCHEC : erreur de syntaxe dans ${file}\n${err.stderr}`);
  }
}

const config = readFileSync('config.js', 'utf8');
if (/sb_secret_/.test(config)) {
  failed = true;
  console.error('ÉCHEC : config.js contient une clé secrète Supabase (sb_secret_…). Utilise la clé publique.');
}
for (const jwt of config.match(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g) || []) {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
    if (payload.role === 'service_role') {
      failed = true;
      console.error('ÉCHEC : config.js contient la clé « service_role ». Utilise la clé « anon ».');
    }
  } catch { /* pas un jeton lisible : ignoré */ }
}
if (!failed) console.log('ok : aucune clé secrète dans config.js');

process.exit(failed ? 1 : 0);
