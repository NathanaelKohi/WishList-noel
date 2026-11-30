// Fonctions utilitaires sans dépendance au navigateur : testées automatiquement (voir tests/).

// Échappe le texte avant de l'insérer dans la page (protection contre l'injection de HTML).
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// N'accepte que les liens http(s) : bloque « javascript: » et autres pièges.
export const safeUrl = (u) => {
  try { const x = new URL(u); return ['http:', 'https:'].includes(x.protocol) ? x.href : ''; } catch { return ''; }
};

// Photo : lien http(s) ou image téléversée (data URL en base64).
export const safeImage = (u) => (/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(u || '') ? u : safeUrl(u));

export const euros = (n) => (n == null || n === '' ? '' : `${Number(n).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} €`);

export const domain = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

export const numOrNull = (v) => (v === '' || v == null ? null : Number(v));

// --- Clés d'invitation (mode local ; en ligne, c'est la base de données qui les génère) ---
// 12 caractères tirés au hasard par le générateur cryptographique, en 3 blocs : « K7QM-4XRT-9BWD ».
// Sans 0/O, 1/I/L pour éviter les confusions à la lecture.
export const KEY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function generateInviteKey() {
  const bytes = new Uint32Array(12);
  globalThis.crypto.getRandomValues(bytes);
  const chars = [...bytes].map((b) => KEY_ALPHABET[b % KEY_ALPHABET.length]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8)}`;
}
export const normalizeKey = (k) => String(k || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// Lit la clé d'un lien d'invitation : https://…/#cle=XXXX-XXXX-XXXX
export const keyFromHash = (hash) => new URLSearchParams(String(hash || '').replace(/^#/, '')).get('cle');

export const sameEmail = (a, b) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();

export function budgetText(min, max) {
  if (min && max) return `${min} à ${max} € par personne`;
  if (max) return `jusqu'à ${max} € par personne`;
  if (min) return `à partir de ${min} € par personne`;
  return '';
}
