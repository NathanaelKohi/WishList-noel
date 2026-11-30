// Couche de données EN LIGNE (Supabase).
// Même interface que LocalStore (store.js) : le reste du site ne fait pas la différence.
// La confidentialité est garantie par la base (voir supabase/schema.sql) : ce fichier ne reçoit
// jamais les réservations, messages ou idées qui concernent la liste de la personne connectée.

const SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
const GROUP_KEY = 'wishlist-noel-group';      // dernière wishlist ouverte sur cet appareil
const PENDING_KEY = 'wishlist-noel-pending';  // action à terminer après confirmation de l'e-mail

const ms = (d) => (d ? new Date(d).getTime() : 0);

// Messages d'erreur compréhensibles.
function friendly(error) {
  const m = String(error?.message || error || '');
  if (m.includes('deja_reserve')) return 'Quelqu’un vient de réserver ce cadeau. La page a été mise à jour.';
  if (m.includes('deja_membre')) return 'Ce compte fait déjà partie de cette wishlist. Connecte-toi simplement.';
  if (m.includes('cle_invalide')) return 'Cette clé n’est pas reconnue ou a déjà été utilisée.';
  if (/Invalid login credentials/i.test(m)) return 'E-mail ou mot de passe incorrect.';
  if (/already registered|already exists/i.test(m)) return 'Un compte existe déjà avec cet e-mail.';
  if (/Email not confirmed/i.test(m)) return 'Confirme d’abord ton adresse e-mail grâce au lien reçu, puis reconnecte-toi.';
  if (/Password should be|weak/i.test(m)) return 'Mot de passe trop faible : 8 caractères minimum.';
  if (/rate limit|too many/i.test(m)) return 'Trop de tentatives. Patiente quelques minutes avant de réessayer.';
  if (/Failed to fetch|NetworkError/i.test(m)) return 'Connexion impossible. Vérifie ta connexion internet.';
  return m || 'Une erreur est survenue.';
}
const fail = (error) => { throw new Error(friendly(error)); };

function emptyState() {
  return { group: null, members: [], wishes: [], pledges: [], comments: [] };
}

export class SupabaseStore {
  online = true;

  constructor(url, anonKey) {
    this.url = url;
    this.anonKey = anonKey;
    this.listeners = new Set();
    this.state = emptyState();
    this.groupId = localStorage.getItem(GROUP_KEY);
    this.myMemberId = null;
    this.groups = [];
    this.session = null;
    this.recovery = false;   // arrivée par le lien « mot de passe oublié »
    this.channel = null;
  }

  async init() {
    const { createClient } = await import(SUPABASE_JS);
    this.sb = createClient(this.url, this.anonKey, { auth: { persistSession: true, detectSessionInUrl: true } });
    const { data } = await this.sb.auth.getSession();
    this.session = data.session;
    this.sb.auth.onAuthStateChange((event, session) => {
      this.session = session;
      if (event === 'PASSWORD_RECOVERY') { this.recovery = true; this._emit(); }
      if (event === 'SIGNED_OUT') { this._clear(); this._emit(); }
    });
    if (this.session) await this._afterLogin();
  }

  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit() { this.listeners.forEach((fn) => fn()); }
  async getState() { return this.state; }
  get loggedIn() { return !!this.session; }

  _clear() {
    this.state = emptyState();
    this.myMemberId = null;
    this.groups = [];
    if (this.channel) { this.sb.removeChannel(this.channel); this.channel = null; }
  }

  // --- Chargement des données de la wishlist ouverte ---
  async _load() {
    if (!this.session || !this.groupId) { this.state = emptyState(); return; }
    const g = this.groupId;
    const [grp, mem, wsh, plg, com] = await Promise.all([
      this.sb.from('groups').select('*').eq('id', g).maybeSingle(),
      this.sb.from('members').select('id, name, email, is_admin, user_id, seen').eq('group_id', g).order('created_at'),
      this.sb.from('wishes').select('*').eq('group_id', g),
      this.sb.from('pledges').select('*').eq('group_id', g),
      this.sb.from('comments').select('*').eq('group_id', g),
    ]);
    for (const r of [grp, mem, wsh, plg, com]) if (r.error) fail(r.error);
    if (!grp.data) { this.state = emptyState(); this.myMemberId = null; return; }
    const uid = this.session.user.id;
    this.myMemberId = mem.data.find((m) => m.user_id === uid)?.id ?? null;
    this.state = {
      group: {
        id: grp.data.id, title: grp.data.title, budgetMin: grp.data.budget_min, budgetMax: grp.data.budget_max,
        setupDone: grp.data.setup_done,
      },
      members: mem.data.map((m) => ({
        id: m.id, name: m.name, email: m.email, isAdmin: m.is_admin, active: !!m.user_id, seen: m.seen || {},
      })),
      wishes: wsh.data.map((w) => ({
        id: w.id, ownerId: w.owner_id, addedBy: w.added_by, title: w.title, url: w.url, price: w.price,
        image: w.image, note: w.note, priority: w.priority, order: w.sort_order,
        createdAt: ms(w.created_at), updatedAt: ms(w.updated_at),
      })),
      pledges: plg.data.map((p) => ({ id: p.id, wishId: p.wish_id, memberId: p.member_id, kind: p.kind, amount: p.amount, bought: p.bought })),
      comments: com.data.map((c) => ({ id: c.id, wishId: c.wish_id, memberId: c.member_id, text: c.text, createdAt: ms(c.created_at) })),
    };
  }

  async _reload() {
    await this._load();
    this._emit();
  }

  // Mises à jour en direct quand quelqu'un d'autre modifie la wishlist.
  _listen() {
    if (this.channel) this.sb.removeChannel(this.channel);
    if (!this.groupId) return;
    let timer = null;
    const later = () => { clearTimeout(timer); timer = setTimeout(() => this._reload().catch(() => {}), 250); };
    this.channel = this.sb.channel(`groupe-${this.groupId}`);
    for (const table of ['groups', 'members', 'wishes', 'pledges', 'comments']) {
      const filter = table === 'groups' ? `id=eq.${this.groupId}` : `group_id=eq.${this.groupId}`;
      this.channel.on('postgres_changes', { event: '*', schema: 'public', table, filter }, later);
    }
    this.channel.subscribe();
  }

  async _afterLogin() {
    await this._finishPending();
    const { data, error } = await this.sb.rpc('my_groups');
    if (error) fail(error);
    this.groups = data || [];
    if (!this.groups.some((g) => g.group_id === this.groupId)) this.groupId = this.groups[0]?.group_id ?? null;
    if (this.groupId) localStorage.setItem(GROUP_KEY, this.groupId); else localStorage.removeItem(GROUP_KEY);
    await this._load();
    this._listen();
  }

  async switchGroup(groupId) {
    this.groupId = groupId;
    localStorage.setItem(GROUP_KEY, groupId);
    await this._load();
    this._listen();
    this._emit();
  }

  // Si l'adresse e-mail devait d'abord être confirmée, on termine l'action à la connexion suivante.
  async _finishPending() {
    const raw = localStorage.getItem(PENDING_KEY);
    if (!raw) return;
    localStorage.removeItem(PENDING_KEY);
    const p = JSON.parse(raw);
    if (p.type === 'create') {
      const { data, error } = await this.sb.rpc('create_group', { p_title: p.title, p_budget_min: p.budgetMin, p_budget_max: p.budgetMax, p_name: p.name });
      if (!error) this.groupId = data.group_id;
    } else if (p.type === 'redeem') {
      const { data, error } = await this.sb.rpc('redeem_invite', { p_key: p.key });
      if (!error) this.groupId = data.group_id;
    }
  }

  // Crée un compte, ou se connecte s'il existe déjà avec ce mot de passe.
  // Renvoie { ok } ou { pending } (e-mail à confirmer d'abord).
  async _signUpOrIn(email, password) {
    const up = await this.sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
    if (!up.error) {
      if (up.data.session) { this.session = up.data.session; return { ok: true }; }
      // Supabase ne renvoie pas d'erreur si le compte existe déjà : on tente la connexion.
      const inn = await this.sb.auth.signInWithPassword({ email, password });
      if (!inn.error) { this.session = inn.data.session; return { ok: true }; }
      return { pending: true };
    }
    if (/already registered|already exists/i.test(up.error.message)) {
      const inn = await this.sb.auth.signInWithPassword({ email, password });
      if (inn.error) return { error: 'Un compte existe déjà avec cet e-mail, mais le mot de passe ne correspond pas.' };
      this.session = inn.data.session;
      return { ok: true };
    }
    return { error: friendly(up.error) };
  }

  // --- Connexion ---
  async login(email, password) {
    const { data, error } = await this.sb.auth.signInWithPassword({ email: email.trim(), password });
    if (error) return { error: friendly(error) };
    this.session = data.session;
    await this._afterLogin();
    return this.myMemberId ? this.myMemberId : { noGroup: true };
  }
  async logout() {
    await this.sb.auth.signOut();
    this._clear();
  }
  async requestPasswordReset(email) {
    const { error } = await this.sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: location.origin + location.pathname });
    if (error) return { error: friendly(error) };
    return { ok: true };
  }
  async setNewPassword(password) {
    const { error } = await this.sb.auth.updateUser({ password });
    if (error) return { error: friendly(error) };
    this.recovery = false;
    await this._afterLogin();
    return { ok: true };
  }
  async changePassword(_id, current, next) {
    const email = this.session?.user?.email;
    const check = await this.sb.auth.signInWithPassword({ email, password: current });
    if (check.error) return false;
    const { error } = await this.sb.auth.updateUser({ password: next });
    if (error) fail(error);
    return true;
  }

  // --- Création d'une wishlist ---
  async createGroup({ title, budgetMin, budgetMax, admin }) {
    if (!this.session) {
      const res = await this._signUpOrIn(admin.email, admin.password);
      if (res.error) return { error: res.error };
      if (res.pending) {
        localStorage.setItem(PENDING_KEY, JSON.stringify({ type: 'create', title, budgetMin, budgetMax, name: admin.name }));
        return { pending: true };
      }
    }
    const { data, error } = await this.sb.rpc('create_group', { p_title: title, p_budget_min: budgetMin, p_budget_max: budgetMax, p_name: admin.name });
    if (error) return { error: friendly(error) };
    this.groupId = data.group_id;
    await this._afterLogin();
    this._emit();
    return { id: data.member_id };
  }
  async updateGroup(patch) {
    const row = {};
    if ('title' in patch) row.title = patch.title;
    if ('budgetMin' in patch) row.budget_min = patch.budgetMin;
    if ('budgetMax' in patch) row.budget_max = patch.budgetMax;
    if ('setupDone' in patch) row.setup_done = patch.setupDone;
    const { error } = await this.sb.from('groups').update(row).eq('id', this.groupId);
    if (error) fail(error);
    await this._reload();
  }

  // --- Participants (organisateur) ---
  async addMember({ name, email }) {
    const { data, error } = await this.sb.rpc('add_member', { p_group: this.groupId, p_name: name, p_email: email || '' });
    if (error) fail(error);
    await this._reload();
    return { id: data };
  }
  async issueInvite(memberId) {
    const { data, error } = await this.sb.rpc('issue_invite', { p_member: memberId });
    if (error) fail(error);
    await this._reload();
    const m = this.state.members.find((x) => x.id === memberId);
    return { memberId, name: m?.name ?? '', email: m?.email ?? '', key: data };
  }
  async removeMember(memberId) {
    const { error } = await this.sb.rpc('remove_member', { p_member: memberId });
    if (error) fail(error);
    await this._reload();
  }

  // --- Invitation ---
  async findInvite(key) {
    const { data, error } = await this.sb.rpc('peek_invite', { p_key: key });
    if (error || !data) return null;
    return { name: data.name, email: data.email, groupTitle: data.group_title, adminName: data.admin_name };
  }
  // Sans e-mail ni mot de passe : la personne est déjà connectée et rejoint simplement le groupe.
  async activate(key, email, password) {
    if (!(this.session && !email)) {
      const res = await this._signUpOrIn(email.trim().toLowerCase(), password);
      if (res.error) return { error: res.error };
      if (res.pending) {
        localStorage.setItem(PENDING_KEY, JSON.stringify({ type: 'redeem', key }));
        return { pending: true };
      }
    }
    const { data, error } = await this.sb.rpc('redeem_invite', { p_key: key });
    if (error) return { error: friendly(error) };
    this.groupId = data.group_id;
    await this._afterLogin();
    return { id: data.member_id };
  }

  // --- Nouveautés ---
  async markSeen(_memberId, ownerId) {
    if (!this.groupId) return;
    await this.sb.rpc('mark_seen', { p_group: this.groupId, p_owner: ownerId });
    await this._reload();
  }

  // --- Souhaits ---
  async addWish(data) {
    const { error } = await this.sb.from('wishes').insert({
      group_id: this.groupId, owner_id: data.ownerId, added_by: data.addedBy, title: data.title, url: data.url,
      price: data.price, image: data.image, note: data.note, priority: data.priority,
    });
    if (error) fail(error);
    await this._reload();
  }
  async updateWish(id, patch) {
    const row = {};
    for (const k of ['title', 'url', 'price', 'image', 'note', 'priority']) if (k in patch) row[k] = patch[k];
    const { error } = await this.sb.from('wishes').update(row).eq('id', id);
    if (error) fail(error);
    await this._reload();
  }
  async deleteWish(id) {
    const { error } = await this.sb.from('wishes').delete().eq('id', id);
    if (error) fail(error);
    await this._reload();
  }
  async reorder(ids) {
    const { error } = await this.sb.rpc('reorder_wishes', { p_ids: ids });
    if (error) fail(error);
    await this._reload();
  }
  async moveWish(id, dir) {
    const w = this.state.wishes.find((x) => x.id === id);
    if (!w) return;
    const list = this.state.wishes.filter((x) => x.ownerId === w.ownerId && x.addedBy === w.addedBy).sort((a, b) => a.order - b.order);
    const i = list.indexOf(w);
    if (!list[i + dir]) return;
    [list[i], list[i + dir]] = [list[i + dir], list[i]];
    await this.reorder(list.map((x) => x.id));
  }

  // --- Réservations / participations ---
  async pledge(wishId, memberId, kind, amount) {
    const { error } = await this.sb.from('pledges')
      .upsert({ group_id: this.groupId, wish_id: wishId, member_id: memberId, kind, amount }, { onConflict: 'wish_id,member_id' });
    if (error) { await this._reload(); fail(error); }
    await this._reload();
  }
  async unpledge(wishId, memberId) {
    const { error } = await this.sb.from('pledges').delete().eq('wish_id', wishId).eq('member_id', memberId);
    if (error) fail(error);
    await this._reload();
  }
  async setBought(wishId, memberId, bought) {
    const { error } = await this.sb.from('pledges').update({ bought }).eq('wish_id', wishId).eq('member_id', memberId);
    if (error) fail(error);
    await this._reload();
  }

  // --- Messages secrets ---
  async addComment(wishId, memberId, text) {
    const { error } = await this.sb.from('comments').insert({ group_id: this.groupId, wish_id: wishId, member_id: memberId, text });
    if (error) fail(error);
    await this._reload();
  }
  async deleteComment(id) {
    const { error } = await this.sb.from('comments').delete().eq('id', id);
    if (error) fail(error);
    await this._reload();
  }
}
