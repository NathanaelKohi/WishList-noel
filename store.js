// Couche de données.
// Version actuelle : stockage local du navigateur (localStorage), pour tester sur un seul appareil.
// Pour la mise en ligne, cette classe sera remplacée par une version Supabase
// qui garde les mêmes méthodes : le reste du site ne change pas.

const KEY = 'wishlist-noel-v3';
// Nettoie les données de test des versions précédentes.
['wishlist-noel-v1', 'wishlist-noel-v2', 'wishlist-noel-me'].forEach((k) => localStorage.removeItem(k));

import { generateInviteKey, normalizeKey, sameEmail } from './utils.js';

export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const hashPassword = (password, salt) => sha256(`${salt}:${password}`);
const hashKey = (key) => sha256(`invite:${normalizeKey(key)}`);

function emptyState() {
  return {
    group: null,   // { title, budgetMin, budgetMax, setupDone, createdAt }
    members: [],   // { id, name, email, isAdmin, salt, passHash, inviteHash, activatedAt, seen: { ownerId: date } }
                   //   Personne n'enregistre ni ne voit un mot de passe en clair : seule son empreinte est gardée.
                   //   inviteHash = empreinte de la clé d'invitation, effacée une fois le compte activé.
    wishes: [],    // { id, ownerId, addedBy, title, url, price, image, note, priority, order, createdAt }
                   //   addedBy = null -> souhait de la personne elle-même
                   //   addedBy = id   -> idée ajoutée par quelqu'un d'autre (invisible pour la personne)
    pledges: [],   // { id, wishId, memberId, kind: 'full' | 'part', amount, bought }
    comments: [],  // { id, wishId, memberId, text, createdAt }
  };
}

export class LocalStore {
  online = false;

  constructor() {
    this.listeners = new Set();
    // Synchronise les onglets ouverts en même temps (pratique pour tester à plusieurs).
    window.addEventListener('storage', (e) => { if (e.key === KEY) this._emit(); });
  }

  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit() { this.listeners.forEach((fn) => fn()); }

  _read() {
    try { return { ...emptyState(), ...JSON.parse(localStorage.getItem(KEY)) }; }
    catch { return emptyState(); }
  }
  async init() {}
  async _update(fn) {
    const s = this._read();
    const result = await fn(s);
    localStorage.setItem(KEY, JSON.stringify(s));
    this._emit();
    return result;
  }

  async getState() {
    const s = this._read();
    s.members = s.members.map((m) => ({ ...m, active: !!m.passHash }));
    return s;
  }
  // Efface tout (pour repartir de zéro pendant les tests).
  reset() { localStorage.removeItem(KEY); this._emit(); }

  // --- Création du groupe ---
  createGroup({ title, budgetMin, budgetMax, admin }) {
    return this._update(async (s) => {
      Object.assign(s, emptyState());
      s.group = { title, budgetMin, budgetMax, setupDone: false, createdAt: Date.now() };
      const salt = uid();
      const m = {
        id: uid(), name: admin.name, email: admin.email, isAdmin: true,
        salt, passHash: await hashPassword(admin.password, salt), inviteHash: null, activatedAt: Date.now(),
      };
      s.members.push(m);
      return m;
    });
  }
  updateGroup(patch) { return this._update((s) => { Object.assign(s.group, patch); }); }

  // --- Participants ---
  addMember({ name, email }) {
    return this._update((s) => {
      const m = { id: uid(), name, email: email || '', isAdmin: false, salt: null, passHash: null, inviteHash: null, activatedAt: null };
      s.members.push(m);
      return m;
    });
  }
  // Crée une nouvelle clé d'invitation à usage unique. La clé en clair n'est renvoyée qu'une fois.
  // Si le compte était déjà activé, son mot de passe est effacé : la personne devra utiliser la nouvelle clé.
  issueInvite(id, key = generateInviteKey()) {
    return this._update(async (s) => {
      const m = s.members.find((x) => x.id === id);
      if (!m) return null;
      m.inviteHash = await hashKey(key);
      m.salt = null;
      m.passHash = null;
      m.activatedAt = null;
      return { memberId: m.id, name: m.name, email: m.email, key };
    });
  }
  removeMember(id) {
    return this._update((s) => {
      const gone = new Set(s.wishes.filter((w) => w.ownerId === id || w.addedBy === id).map((w) => w.id));
      s.members = s.members.filter((m) => m.id !== id);
      s.wishes = s.wishes.filter((w) => !gone.has(w.id));
      s.pledges = s.pledges.filter((p) => p.memberId !== id && !gone.has(p.wishId));
      s.comments = s.comments.filter((c) => c.memberId !== id && !gone.has(c.wishId));
    });
  }

  // --- Activation avec la clé ---
  async findInvite(key) {
    if (normalizeKey(key).length < 8) return null;
    const h = await hashKey(key);
    const m = this._read().members.find((x) => x.inviteHash && x.inviteHash === h);
    return m ? { id: m.id, name: m.name, email: m.email } : null;
  }
  async activate(key, email, password) {
    const h = await hashKey(key);
    return this._update(async (s) => {
      const m = s.members.find((x) => x.inviteHash && x.inviteHash === h);
      if (!m) return { error: 'Cette clé n’est plus valable.' };
      if (s.members.some((x) => x.id !== m.id && sameEmail(x.email, email))) {
        return { error: 'Cette adresse e-mail est déjà utilisée par un autre participant.' };
      }
      m.email = email.trim().toLowerCase();
      m.salt = uid();
      m.passHash = await hashPassword(password, m.salt);
      m.inviteHash = null;
      m.activatedAt = Date.now();
      return { id: m.id };
    });
  }

  // --- Connexion ---
  async login(email, password) {
    const m = this._read().members.find((x) => x.passHash && sameEmail(x.email, email));
    if (!m) return null;
    return (await hashPassword(password, m.salt)) === m.passHash ? m.id : null;
  }
  async changePassword(id, current, next) {
    const m = this._read().members.find((x) => x.id === id);
    if (!m || (await hashPassword(current, m.salt)) !== m.passHash) return false;
    await this._update(async (s) => {
      const mm = s.members.find((x) => x.id === id);
      mm.salt = uid();
      mm.passHash = await hashPassword(next, mm.salt);
    });
    return true;
  }

  // --- Souhaits ---
  addWish(data) {
    return this._update((s) => {
      const siblings = s.wishes.filter((w) => w.ownerId === data.ownerId && w.addedBy === data.addedBy);
      const order = siblings.reduce((max, w) => Math.max(max, w.order), 0) + 1;
      s.wishes.push({ id: uid(), createdAt: Date.now(), order, ...data });
    });
  }
  updateWish(id, patch) {
    return this._update((s) => { const w = s.wishes.find((x) => x.id === id); if (w) Object.assign(w, patch, { updatedAt: Date.now() }); });
  }
  // Nouveau classement après un glisser-déposer : ids dans l'ordre voulu.
  reorder(ids) {
    return this._update((s) => {
      ids.forEach((id, i) => { const w = s.wishes.find((x) => x.id === id); if (w) w.order = i + 1; });
    });
  }
  deleteWish(id) {
    return this._update((s) => {
      s.wishes = s.wishes.filter((w) => w.id !== id);
      s.pledges = s.pledges.filter((p) => p.wishId !== id);
      s.comments = s.comments.filter((c) => c.wishId !== id);
    });
  }
  // dir = -1 (monter) ou +1 (descendre) dans le classement
  moveWish(id, dir) {
    return this._update((s) => {
      const w = s.wishes.find((x) => x.id === id);
      if (!w) return;
      const list = s.wishes.filter((x) => x.ownerId === w.ownerId && x.addedBy === w.addedBy).sort((a, b) => a.order - b.order);
      const other = list[list.indexOf(w) + dir];
      if (other) [w.order, other.order] = [other.order, w.order];
    });
  }

  // --- Réservations / participations ---
  pledge(wishId, memberId, kind, amount) {
    return this._update((s) => {
      const old = s.pledges.find((p) => p.wishId === wishId && p.memberId === memberId);
      s.pledges = s.pledges.filter((p) => p !== old);
      s.pledges.push({ id: uid(), wishId, memberId, kind, amount, bought: old?.bought ?? false });
    });
  }
  // « C'est acheté » : visible par les autres participants, jamais par la personne qui reçoit.
  setBought(wishId, memberId, bought) {
    return this._update((s) => {
      const p = s.pledges.find((x) => x.wishId === wishId && x.memberId === memberId);
      if (p) p.bought = bought;
    });
  }

  // --- Nouveautés : ce que chacun a déjà vu, liste par liste ---
  markSeen(memberId, ownerId, time = Date.now()) {
    return this._update((s) => {
      const m = s.members.find((x) => x.id === memberId);
      if (m) m.seen = { ...(m.seen || {}), [ownerId]: time };
    });
  }
  unpledge(wishId, memberId) {
    return this._update((s) => { s.pledges = s.pledges.filter((p) => !(p.wishId === wishId && p.memberId === memberId)); });
  }

  // --- Commentaires secrets ---
  addComment(wishId, memberId, text) {
    return this._update((s) => { s.comments.push({ id: uid(), wishId, memberId, text, createdAt: Date.now() }); });
  }
  deleteComment(id) {
    return this._update((s) => { s.comments = s.comments.filter((c) => c.id !== id); });
  }
}
