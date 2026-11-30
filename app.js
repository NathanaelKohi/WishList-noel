import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { esc, safeUrl, safeImage, euros, domain, numOrNull, keyFromHash, budgetText as formatBudget } from './utils.js';

// En ligne si config.js est rempli, sinon mode local (données dans le navigateur).
const store = SUPABASE_URL && SUPABASE_ANON_KEY
  ? new (await import('./supabase-store.js')).SupabaseStore(SUPABASE_URL, SUPABASE_ANON_KEY)
  : new (await import('./store.js')).LocalStore();
const $ = (sel, root = document) => root.querySelector(sel);

const PRIORITIES = {
  3: { icon: '❤️', label: "J'en rêve" },
  2: { icon: '👍', label: 'Ça me ferait plaisir' },
  1: { icon: '💡', label: 'Petite idée' },
};

const ICONS = {
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>',
  up: '<path d="M18 15l-6-6-6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M22 6l-10 7L2 6"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3L21 2"/><path d="M16 7l3 3"/><path d="M19 4l2 2"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
  share: '<circle cx="9" cy="7" r="4"/><path d="M3 21v-2a4 4 0 0 1 4-4h4"/><path d="M16 19h6"/><path d="M19 16v6"/>',
};
const icon = (name) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

// --- Session ---
// En ligne, c'est Supabase qui sait qui est connecté. En local, on mémorise la personne par onglet et sur l'appareil.
const SESSION_KEY = 'wishlist-noel-session';
const getMe = () => (store.online ? store.myMemberId : sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY));
const setMe = (id) => {
  if (store.online) return;
  if (id) { sessionStorage.setItem(SESSION_KEY, id); localStorage.setItem(SESSION_KEY, id); }
  else { sessionStorage.removeItem(SESSION_KEY); localStorage.removeItem(SESSION_KEY); }
};

let state = null;
let view = 'mine';            // 'mine' | 'gifts' | 'people' | <id d'une personne>
const openComments = new Set();
let freshInvites = [];        // clés générées à l'instant (jamais enregistrées en clair)
let flash = '';               // message ponctuel sur les écrans de connexion
let authMode = 'login';       // 'login' | 'key' | 'create' | 'forgot' : écrans avant connexion
let creating = false;         // en ligne : créer une (autre) wishlist alors qu'on est connecté
let notice = '';              // message d'information (vert) sur les écrans de connexion
let invite = null;            // { key, id, name, email } une fois la clé reconnue
const visitSeen = {};         // ownerId -> date de la visite précédente (pour surligner les nouveautés)
let drag = null;              // glisser-déposer en cours
let renderPending = false;    // rendu différé pendant un glisser-déposer

// --- Utilitaires ---
const member = (id) => state.members.find((m) => m.id === id);
const nameOf = (id) => member(id)?.name ?? 'Ancien participant';
const me = () => member(getMe());
const siteUrl = () => location.origin + location.pathname;

// Petit message en bas de l'écran (erreurs réseau, conflits de réservation…).
function toast(message) {
  let el = $('#toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); document.body.append(el); }
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove('show'), 4500);
}
window.addEventListener('unhandledrejection', (e) => { toast(e.reason?.message || 'Une erreur est survenue.'); });

// Nombre de nouveautés sur la liste de `ownerId` depuis `since` (souhaits ajoutés/modifiés, messages).
function newsFor(ownerId, since) {
  const meId = getMe();
  const { own, ideas } = wishesFor(ownerId);
  const list = [...own, ...ideas].filter((w) => w.addedBy !== meId);
  const ids = new Set([...own, ...ideas].map((w) => w.id));
  const wishes = list.filter((w) => Math.max(w.createdAt, w.updatedAt || 0) > since).length;
  const msgs = state.comments.filter((c) => ids.has(c.wishId) && c.memberId !== meId && c.createdAt > since).length;
  return wishes + msgs;
}
const lastSeen = (ownerId) => me()?.seen?.[ownerId] ?? 0;

const budgetText = () => formatBudget(state.group.budgetMin, state.group.budgetMax);

// Ce que la personne connectée a le droit de voir sur la liste de `ownerId`.
function wishesFor(ownerId) {
  const own = state.wishes.filter((w) => w.ownerId === ownerId && !w.addedBy).sort((a, b) => a.order - b.order);
  if (ownerId === getMe()) return { own, ideas: [] }; // jamais les idées des autres
  const ideas = state.wishes.filter((w) => w.ownerId === ownerId && w.addedBy).sort((a, b) => a.createdAt - b.createdAt);
  return { own, ideas };
}

// --- Rendu ---
async function refresh() {
  state = await store.getState();
  if (getMe() && !me()) setMe(null);
  if (drag) { renderPending = true; return; }
  render();
}

// Change d'onglet en mémorisant ce qui a été vu sur la liste qu'on quitte et celle qu'on ouvre.
async function goTo(next) {
  const meId = getMe();
  const isPerson = (v) => state.members.some((m) => m.id === v && m.id !== meId);
  if (isPerson(view)) await store.markSeen(meId, view);
  view = next;
  if (isPerson(next)) {
    visitSeen[next] = lastSeen(next);
    await store.markSeen(meId, next);
  }
  openComments.clear();
  if (next !== 'people') freshInvites = [];
  render();
  window.scrollTo(0, 0);
}

function render() {
  const app = $('#app');
  const user = me();
  const authScreen = () => { document.body.classList.add('auth'); };
  document.body.classList.remove('auth');

  if (store.online && store.recovery) { authScreen(); app.innerHTML = renderRecovery(); return; }
  if (store.online && invite) { authScreen(); app.innerHTML = renderLogin(); return; }
  if (!user) {
    authScreen();
    if (!store.online) { app.innerHTML = state.group ? renderLogin() : renderCreate(); return; }
    if (store.loggedIn && !invite && authMode !== 'key') { app.innerHTML = renderCreate(); return; } // connecté mais sans wishlist
    app.innerHTML = authMode === 'create' ? renderCreate() : authMode === 'forgot' ? renderForgot() : renderLogin();
    return;
  }
  if (creating) { authScreen(); app.innerHTML = renderCreate(); return; }
  if (!state.group.setupDone && user.isAdmin) { authScreen(); app.innerHTML = renderSetup(); return; }

  const others = state.members.filter((m) => m.id !== user.id);
  const valid = ['mine', 'gifts'].includes(view) || (view === 'people' && user.isAdmin) || others.some((m) => m.id === view);
  if (!valid) view = 'mine';
  document.title = `${state.group.title} · Wishlist de Noël`;

  const budget = budgetText();
  app.innerHTML = `
    <header class="masthead">
      <div class="mast-inner">
        <div class="mast-title">
          <span class="eyebrow">Wishlist de Noël</span>
          <h1>${esc(state.group.title)}</h1>
          ${budget ? `<span class="budget">Budget conseillé : ${esc(budget)}</span>` : ''}
        </div>
        <div class="account">
          <button class="account-btn" data-action="account" title="Mon compte">${icon('user')}<span>${esc(user.name)}</span></button>
          ${user.isAdmin ? `<button class="mast-icon ${view === 'people' ? 'on' : ''}" data-action="view" data-view="people" title="Participants" aria-label="Participants">${icon('users')}</button>` : ''}
          <button class="mast-icon" data-action="logout" title="Se déconnecter" aria-label="Se déconnecter">${icon('logout')}</button>
        </div>
      </div>
      <nav class="tabs" role="tablist">
        <button role="tab" class="${view === 'mine' ? 'active' : ''}" data-action="view" data-view="mine">Ma liste</button>
        ${others.map((m) => {
          const n = view === m.id ? 0 : newsFor(m.id, lastSeen(m.id));
          return `<button role="tab" class="${view === m.id ? 'active' : ''}" data-action="view" data-view="${m.id}">${esc(m.name)}${n ? `<span class="badge" aria-label="${n} nouveauté${n > 1 ? 's' : ''}">${n}</span>` : ''}</button>`;
        }).join('')}
        <button role="tab" class="${view === 'gifts' ? 'active' : ''} tab-gifts" data-action="view" data-view="gifts">${icon('gift')} Ce que j'offre</button>
      </nav>
    </header>
    <div class="ribbon" aria-hidden="true"></div>
    <main>${
      view === 'mine' ? renderMine()
      : view === 'gifts' ? renderGifts()
      : view === 'people' ? renderPeople()
      : renderOther(view)}</main>
    <footer class="foot">${esc(state.group.title)} · ${state.members.length} participant${state.members.length > 1 ? 's' : ''}</footer>
  `;
}

// --- Écrans de démarrage ---
function authShell(inner) {
  return `
    <div class="auth-wrap">
      <div class="auth-brand"><img src="favicon.svg" alt="" width="40" height="40"><span>Wishlist de Noël</span></div>
      <div class="auth-card">${inner}</div>
    </div>`;
}

function renderCreate() {
  // En ligne et déjà connecté : pas besoin de redemander e-mail et mot de passe.
  const signedIn = store.online && store.loggedIn;
  const noGroupYet = signedIn && !me();
  const err = flash ? `<p class="error">${esc(flash)}</p>` : '';
  const info = notice ? `<p class="success">${esc(notice)}</p>` : '';
  if (signedIn) {
    return authShell(`
      <h1>Créer ${noGroupYet ? 'votre' : 'une autre'} wishlist</h1>
      <p class="lead">${noGroupYet ? 'Vous ne faites encore partie d’aucune wishlist. Créez la vôtre, ou utilisez une clé d’invitation reçue.' : 'Un nouvel espace, avec ses propres participants.'}</p>
      <form data-form="create-group" class="stack">
        <label>Nom de l'événement<input name="title" required maxlength="60" placeholder="Ex. : Noël 2026 chez les Martin"></label>
        <div class="row">
          <label><span>Budget min. (€) <span class="opt">facultatif</span></span><input name="budgetMin" type="number" min="0" inputmode="numeric"></label>
          <label><span>Budget max. (€) <span class="opt">facultatif</span></span><input name="budgetMax" type="number" min="0" inputmode="numeric"></label>
        </div>
        <label>Votre prénom dans ce groupe<input name="name" required maxlength="30" autocomplete="given-name"></label>
        ${err}${info}
        <button class="btn primary wide">Continuer</button>
      </form>
      ${noGroupYet
        ? `<button class="btn wide" data-action="auth-mode" data-mode="key">${icon('key')} J'ai reçu une clé d'invitation</button>
           <button class="link small center" data-action="logout">Se déconnecter</button>`
        : '<button class="link small center" data-action="cancel-create">Annuler</button>'}`);
  }
  return authShell(`
    <h1>Créer votre wishlist en famille</h1>
    <p class="lead">Vous organisez : créez l'espace, puis ajoutez les personnes qui participent. Chacun recevra ses propres accès.</p>
    <form data-form="create-group" class="stack">
      <label>Nom de l'événement<input name="title" required maxlength="60" placeholder="Ex. : Noël 2026 chez les Martin"></label>
      <div class="row">
        <label><span>Budget min. (€) <span class="opt">facultatif</span></span><input name="budgetMin" type="number" min="0" inputmode="numeric"></label>
        <label><span>Budget max. (€) <span class="opt">facultatif</span></span><input name="budgetMax" type="number" min="0" inputmode="numeric"></label>
      </div>
      <fieldset>
        <legend>Vous</legend>
        <div class="row">
          <label>Prénom<input name="name" required maxlength="30" autocomplete="given-name"></label>
          <label>E-mail<input name="email" type="email" required autocomplete="email"></label>
        </div>
        <div class="row">
          <label>Mot de passe<input name="password" type="password" required minlength="8" autocomplete="new-password"></label>
          <label>Confirmation<input name="password2" type="password" required minlength="8" autocomplete="new-password"></label>
        </div>
        <p class="hint">8 caractères minimum. Vous vous connecterez avec cet e-mail et ce mot de passe.</p>
      </fieldset>
      ${err}${info}
      <button class="btn primary wide">Continuer</button>
    </form>
    ${store.online ? '<p class="hint center">Déjà un accès ? <button class="link" data-action="auth-mode" data-mode="login">Se connecter</button></p>' : ''}`);
}

function renderForgot() {
  return authShell(`
    <h1>Mot de passe oublié</h1>
    <p class="lead">Indique ton e-mail : tu vas recevoir un lien pour choisir un nouveau mot de passe.</p>
    <form data-form="forgot" class="stack">
      <label>E-mail<input name="email" type="email" required autocomplete="email"></label>
      ${flash ? `<p class="error">${esc(flash)}</p>` : ''}
      ${notice ? `<p class="success">${esc(notice)}</p>` : ''}
      <button class="btn primary wide">Recevoir le lien</button>
    </form>
    <p class="hint center"><button class="link" data-action="auth-mode" data-mode="login">Retour à la connexion</button></p>`);
}

function renderRecovery() {
  return authShell(`
    <h1>Nouveau mot de passe</h1>
    <p class="lead">Choisis ton nouveau mot de passe.</p>
    <form data-form="new-password" class="stack">
      <div class="row">
        <label>Nouveau mot de passe<input name="password" type="password" required minlength="8" autocomplete="new-password"></label>
        <label>Confirmation<input name="password2" type="password" required minlength="8" autocomplete="new-password"></label>
      </div>
      ${flash ? `<p class="error">${esc(flash)}</p>` : ''}
      <button class="btn primary wide">Enregistrer</button>
    </form>`);
}

function renderLogin() {
  const admin = state.members.find((m) => m.isAdmin);
  const error = flash ? `<p class="error">${esc(flash)}</p>` : '';
  const groupTitle = invite?.groupTitle ?? state.group?.title;
  const adminName = invite?.adminName ?? admin?.name;

  // 3. Clé reconnue.
  if (invite && store.online && store.loggedIn) {
    // Déjà un compte (autre wishlist) : il suffit de rejoindre.
    return authShell(`
      <p class="step">Invitation</p>
      <h1>Bonjour ${esc(invite.name)} !</h1>
      <p class="lead">${esc(adminName ?? 'On')} t'invite sur « ${esc(groupTitle)} ». Tu es déjà connecté(e) : il suffit de rejoindre.</p>
      ${error}
      <button class="btn primary wide" data-action="join">Rejoindre la wishlist</button>
      <button class="link small center" data-action="auth-mode" data-mode="login">Annuler</button>`);
  }
  if (invite) {
    // La personne choisit son e-mail et son mot de passe.
    return authShell(`
      <p class="step">Invitation</p>
      <h1>Bonjour ${esc(invite.name)} !</h1>
      <p class="lead">${esc(adminName ?? 'On')} t'a invité(e) sur « ${esc(groupTitle)} ». Choisis l'e-mail et le mot de passe que tu utiliseras pour te connecter. Personne d'autre ne les connaîtra.</p>
      <form data-form="activate" class="stack">
        <label>E-mail<input name="email" type="email" required autocomplete="email" value="${esc(invite.email)}"></label>
        <div class="row">
          <label>Mot de passe<input name="password" type="password" required minlength="8" autocomplete="new-password"></label>
          <label>Confirmation<input name="password2" type="password" required minlength="8" autocomplete="new-password"></label>
        </div>
        <p class="hint">8 caractères minimum. Tu pourras le changer plus tard dans « Mon compte ».${store.online ? ' Si tu as déjà un compte pour une autre wishlist, utilise le même e-mail et le même mot de passe.' : ''}</p>
        ${error}
        ${notice ? `<p class="success">${esc(notice)}</p>` : ''}
        <button class="btn primary wide">Créer mon accès</button>
      </form>
      <button class="link small center" data-action="auth-mode" data-mode="login">Ce n'est pas moi</button>`);
  }

  // 2. Saisie de la clé d'invitation.
  if (authMode === 'key') {
    return authShell(`
      <h1>J'ai reçu une clé</h1>
      <p class="lead">Saisis la clé d'invitation que tu as reçue. Elle ne sert qu'une fois, pour créer ton accès.</p>
      <form data-form="check-key" class="stack">
        <label>Clé d'invitation<input name="key" required class="key-input" placeholder="XXXX-XXXX-XXXX" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="20"></label>
        ${error}
        <button class="btn primary wide">Continuer</button>
      </form>
      <p class="hint center">Déjà un accès ? <button class="link" data-action="auth-mode" data-mode="login">Se connecter</button></p>`);
  }

  // 1. Connexion habituelle.
  return authShell(`
    <h1>${esc(state.group?.title ?? 'Connexion')}</h1>
    <p class="lead">Connecte-toi pour voir ta liste et celles de la famille.</p>
    <form data-form="login" class="stack">
      <label>E-mail<input name="email" type="email" required autocomplete="username" autocapitalize="none" spellcheck="false"></label>
      <label>Mot de passe<input name="password" type="password" required autocomplete="current-password"></label>
      ${error}
      ${notice ? `<p class="success">${esc(notice)}</p>` : ''}
      <button class="btn primary wide">Se connecter</button>
    </form>
    ${store.online ? '<p class="hint center"><button class="link" data-action="auth-mode" data-mode="forgot">Mot de passe oublié ?</button></p>' : ''}
    <div class="divider"><span>Première visite ?</span></div>
    <button class="btn wide" data-action="auth-mode" data-mode="key">${icon('key')} J'ai reçu une clé d'invitation</button>
    ${store.online
      ? '<button class="btn ghost wide" data-action="auth-mode" data-mode="create">Créer une nouvelle wishlist pour ma famille</button>'
      : admin ? `<p class="hint center">Mot de passe oublié ? Demande une nouvelle clé à ${esc(admin.name)}.</p>` : ''}`);
}

function renderSetup() {
  const user = me();
  const people = state.members.filter((m) => !m.isAdmin);

  if (freshInvites.length) {
    return authShell(`
      <p class="step">Étape 3 sur 3</p>
      <h1>Envoyez les clés d'invitation</h1>
      <p class="lead">Chaque personne utilisera sa clé une seule fois pour choisir elle-même son e-mail et son mot de passe. Vous ne les verrez jamais.</p>
      ${renderInvites(freshInvites)}
      <p class="hint">Les clés ne seront plus affichées ensuite. Si l'une se perd, vous pourrez en générer une nouvelle depuis la page Participants.</p>
      <button class="btn primary wide" data-action="finish-setup">Accéder à ma liste</button>`);
  }

  return authShell(`
    <p class="step">Étape 2 sur 3</p>
    <h1>Qui participe ?</h1>
    <p class="lead">Ajoutez les membres de la famille. Vous en êtes déjà, ${esc(user.name)}.</p>
    <ul class="people-draft">
      <li><span><strong>${esc(user.name)}</strong> <span class="muted">${esc(user.email)}</span></span><span class="tag">Organisateur</span></li>
      ${people.map((m) => `
        <li><span><strong>${esc(m.name)}</strong> <span class="muted">${esc(m.email)}</span></span>
          <button class="icon-btn" data-action="remove-member" data-id="${m.id}" aria-label="Retirer ${esc(m.name)}">${icon('trash')}</button></li>`).join('')}
    </ul>
    <form data-form="add-participant" class="add-row">
      <input name="name" required maxlength="30" placeholder="Prénom" aria-label="Prénom">
      <input name="email" type="email" placeholder="E-mail (facultatif)" aria-label="E-mail (facultatif)">
      <button class="btn">${icon('plus')} Ajouter</button>
    </form>
    ${flash ? `<p class="error">${esc(flash)}</p>` : ''}
    <button class="btn primary wide" data-action="generate-all" ${people.length ? '' : 'disabled'}>${icon('key')} Générer les clés d'invitation</button>
    <p class="hint center">L'e-mail sert seulement à envoyer la clé. Sans e-mail, vous pourrez la copier pour l'envoyer par SMS ou messagerie.</p>`);
}

function inviteMessage(c) {
  const admin = me();
  return `Bonjour ${c.name},

${admin.name} t'invite sur la wishlist « ${state.group.title} » : chacun y note ses envies de cadeaux et peut voir celles des autres.

Ta clé d'invitation : ${c.key}

Pour créer ton accès, ouvre ce lien (la clé est déjà remplie) :
${siteUrl()}#cle=${c.key}

Tu choisiras toi-même ton e-mail et ton mot de passe. La clé ne fonctionne qu'une fois.

Joyeuses fêtes !`;
}

function renderInvites(list) {
  return `
    <ul class="creds">
      ${list.map((c, i) => {
        const subject = `Ton invitation à la wishlist de Noël « ${state.group.title} »`;
        const mailto = `mailto:${encodeURIComponent(c.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(inviteMessage(c))}`;
        return `
        <li class="cred">
          <div class="cred-head">
            <div class="cred-who"><strong>${esc(c.name)}</strong>${c.email ? `<span class="muted">${esc(c.email)}</span>` : '<span class="muted">Pas d’e-mail renseigné</span>'}</div>
            <div class="key-box"><span>Clé</span><code>${esc(c.key)}</code></div>
          </div>
          <div class="btns">
            ${c.email ? `<a class="btn small primary" href="${esc(mailto)}" data-action="mark-sent" data-idx="${i}">${icon('mail')} ${c.sent ? 'Renvoyer' : 'Envoyer par e-mail'}</a>` : ''}
            <button class="btn small ${c.email ? '' : 'primary'}" data-action="copy-invite" data-idx="${i}">${icon('copy')} Copier le message</button>
            ${c.sent ? `<span class="sent">${icon('check')} Ouvert dans la messagerie</span>` : ''}
          </div>
        </li>`;
      }).join('')}
    </ul>`;
}

// --- Pages principales ---
function renderMine() {
  const { own } = wishesFor(getMe());
  return `
    <section class="page-head">
      <div>
        <h2>Ma liste de souhaits</h2>
        <p>Fais glisser tes envies avec la poignée pour les classer, de la plus importante à la moins importante. Personne ne te dira ce qui est déjà réservé.</p>
      </div>
      <button class="btn primary" data-action="new-wish">${icon('plus')} Ajouter un souhait</button>
    </section>
    ${own.length
      ? `<ol class="wishes" id="my-wishes">${own.map((w, i) => wishCard(w, { rank: i + 1, mine: true })).join('')}</ol>`
      : `<div class="empty"><p>Ta liste de souhaits est vide pour l'instant.</p><p class="muted">Commence par ce qui te ferait le plus plaisir.</p></div>`}
  `;
}

function renderOther(ownerId) {
  const name = nameOf(ownerId);
  const { own, ideas } = wishesFor(ownerId);
  const since = visitSeen[ownerId] ?? 0;
  const freshCount = newsFor(ownerId, since);
  return `
    ${freshCount ? `<div class="news-banner">${freshCount} nouveauté${freshCount > 1 ? 's' : ''} depuis ta dernière visite</div>` : ''}
    <section class="page-head">
      <div>
        <h2>Les souhaits de ${esc(name)}</h2>
        <p>Par ordre de préférence. Les réservations, participations et messages ne sont pas visibles par ${esc(name)}.</p>
      </div>
    </section>
    ${own.length ? `<ol class="wishes">${own.map((w, i) => wishCard(w, { rank: i + 1, since })).join('')}</ol>`
      : `<div class="empty"><p>${esc(name)} n'a encore rien ajouté.</p></div>`}
    <section class="ideas">
      <div class="section-head">
        <div>
          <h3>Idées de la famille</h3>
          <p class="muted small">Des suggestions pour ${esc(name)}, qui ne voit pas cette partie.</p>
        </div>
        <button class="btn" data-action="new-idea" data-owner="${ownerId}">${icon('plus')} Proposer une idée</button>
      </div>
      ${ideas.length ? `<ul class="wishes">${ideas.map((w) => wishCard(w, { since })).join('')}</ul>` : ''}
    </section>
  `;
}

function wishCard(w, { rank, mine, since }) {
  const meId = getMe();
  const p = PRIORITIES[w.priority] || PRIORITIES[2];
  const url = safeUrl(w.url);
  const img = safeImage(w.image);
  const title = url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(w.title)}</a>` : esc(w.title);
  const meta = [w.price ? `environ ${euros(w.price)}` : '', url ? domain(url) : ''].filter(Boolean).join(' · ');
  const canEdit = mine || w.addedBy === meId;
  // Étiquette « Nouveau » / « Modifié » depuis la dernière visite de cette liste.
  let fresh = '';
  if (since != null && w.addedBy !== meId) {
    if (w.createdAt > since) fresh = '<span class="fresh-tag">Nouveau</span>';
    else if ((w.updatedAt || 0) > since) fresh = '<span class="fresh-tag soft">Modifié</span>';
  }

  return `
    <li class="wish ${mine ? 'sortable' : statusClass(w)} ${fresh ? 'is-fresh' : ''}" data-id="${w.id}">
      ${mine ? `<button class="grip" data-id="${w.id}" aria-label="Déplacer « ${esc(w.title)} » (flèches haut et bas)" title="Glisser pour reclasser">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>
      </button>` : ''}
      ${rank ? `<span class="rank">${rank}</span>` : ''}
      ${img ? `<img class="thumb" src="${esc(img)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
      <div class="body">
        <span class="prio-line">
          <span class="prio p${w.priority}" title="${esc(p.label)}"><span class="prio-ic" aria-hidden="true">${p.icon}</span> ${p.label}</span>
          ${fresh}
        </span>
        <h3>${title}</h3>
        ${meta ? `<p class="meta">${esc(meta)}</p>` : ''}
        ${w.note ? `<p class="note">${esc(w.note)}</p>` : ''}
        ${w.addedBy ? `<p class="by">Proposé par ${esc(w.addedBy === meId ? 'toi' : nameOf(w.addedBy))}</p>` : ''}
        ${mine ? '' : renderGiving(w)}
      </div>
      ${canEdit ? `
        <div class="tools">
          <button class="icon-btn" data-action="edit-wish" data-id="${w.id}" aria-label="Modifier" title="Modifier">${icon('edit')}</button>
          <button class="icon-btn" data-action="delete-wish" data-id="${w.id}" aria-label="Supprimer" title="Supprimer">${icon('trash')}</button>
        </div>` : ''}
    </li>`;
}

function statusClass(w) {
  const pl = state.pledges.filter((p) => p.wishId === w.id);
  if (pl.some((p) => p.kind === 'full')) return 'taken';
  if (pl.length) return 'group';
  return '';
}

function renderGiving(w) {
  const meId = getMe();
  const pl = state.pledges.filter((p) => p.wishId === w.id);
  const full = pl.find((p) => p.kind === 'full');
  const parts = pl.filter((p) => p.kind === 'part');
  const mine = pl.find((p) => p.memberId === meId);
  const comments = state.comments.filter((c) => c.wishId === w.id).sort((a, b) => a.createdAt - b.createdAt);
  const open = openComments.has(w.id);

  const who = (id) => (id === meId ? 'toi' : nameOf(id));
  const buyer = pl.find((p) => p.bought);
  const since = visitSeen[w.ownerId] ?? 0;
  const unread = comments.some((c) => c.memberId !== meId && c.createdAt > since);

  let status = '';
  if (full) {
    status = full.bought
      ? `<p class="status taken bought">${icon('gift')} Acheté par ${esc(who(full.memberId))}</p>`
      : `<p class="status taken">${icon('check')} ${full.memberId === meId ? "Tu t'en occupes" : `${esc(nameOf(full.memberId))} s'en occupe`} <span class="muted small">· pas encore acheté</span></p>`;
  } else if (parts.length) {
    const total = parts.reduce((s, p) => s + Number(p.amount || 0), 0);
    const price = Number(w.price) || 0;
    const pct = price ? Math.min(100, Math.round((total / price) * 100)) : 0;
    status = `
      <div class="status group">
        <p><strong>Cadeau commun</strong> · ${parts.map((p) => `${esc(who(p.memberId))} ${euros(p.amount)}`).join(', ')}</p>
        ${price ? `<div class="bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>
          <p class="small">${euros(total)} réunis sur environ ${euros(price)}</p>` : `<p class="small">${euros(total)} réunis</p>`}
        ${buyer ? `<p class="bought-line">${icon('gift')} Acheté par ${esc(who(buyer.memberId))}</p>` : ''}
      </div>`;
  }

  let buttons = '';
  if (mine) {
    const canMark = mine.kind === 'full' || !buyer || buyer.memberId === meId;
    buttons = `
      ${canMark ? `<button class="btn small ${mine.bought ? 'done' : 'primary'}" data-action="toggle-bought" data-id="${w.id}" aria-pressed="${!!mine.bought}">
        ${icon('check')} ${mine.bought ? 'Acheté' : "C'est acheté"}</button>` : ''}
      ${mine.kind === 'part' ? `<button class="btn small" data-action="part" data-id="${w.id}">Modifier ma part</button>` : ''}
      ${mine.bought ? '' : `<button class="btn small ghost" data-action="unpledge" data-id="${w.id}">${mine.kind === 'full' ? 'Annuler' : 'Retirer ma participation'}</button>`}`;
  } else if (!full) {
    buttons = `
      ${parts.length ? '' : `<button class="btn small primary" data-action="full" data-id="${w.id}">Je m'en occupe</button>`}
      <button class="btn small" data-action="part" data-id="${w.id}">Je participe</button>`;
  }

  return `
    <div class="giving">
      ${status}
      <div class="btns">
        ${buttons}
        <button class="btn small ghost chat-btn ${open ? 'on' : ''}" data-action="toggle-comments" data-id="${w.id}" aria-expanded="${open}">
          ${icon('chat')} ${comments.length ? comments.length : 'Message'}${unread ? '<span class="dot" title="Nouveau message"></span>' : ''}
        </button>
      </div>
      ${open ? `
        <div class="comments">
          ${comments.length ? '' : '<p class="muted small">Un conseil, un bon plan, une question ? Seuls les autres participants le verront.</p>'}
          ${comments.map((c) => `
            <p class="comment"><strong>${esc(c.memberId === meId ? 'Toi' : nameOf(c.memberId))}</strong> ${esc(c.text)}
              ${c.memberId === meId ? `<button class="link small" data-action="delete-comment" data-id="${c.id}">supprimer</button>` : ''}</p>`).join('')}
          <form class="add-row" data-form="comment" data-id="${w.id}">
            <input name="text" maxlength="300" placeholder="Écrire un message…" required aria-label="Message">
            <button class="btn small">Envoyer</button>
          </form>
        </div>` : ''}
    </div>`;
}

function renderGifts() {
  const meId = getMe();
  const mine = state.pledges.filter((p) => p.memberId === meId);
  const others = state.members.filter((m) => m.id !== meId);
  const max = Number(state.group.budgetMax) || 0;
  const min = Number(state.group.budgetMin) || 0;
  const grand = mine.reduce((s, p) => s + Number(p.amount || 0), 0);

  const blocks = others.map((m) => {
    const items = mine
      .map((p) => ({ p, w: state.wishes.find((w) => w.id === p.wishId) }))
      .filter(({ w }) => w && w.ownerId === m.id);
    const total = items.reduce((s, { p }) => s + Number(p.amount || 0), 0);
    let flag = '';
    if (max && total > max) flag = `<span class="chip warn">Au-dessus du budget</span>`;
    else if (min && total >= min) flag = `<span class="chip ok">Budget atteint</span>`;
    return `
      <section class="gift-block">
        <div class="section-head">
          <h3>Pour ${esc(m.name)}</h3>
          <span class="gift-total">${flag} ${total ? `<strong>${euros(total)}</strong>` : ''}</span>
        </div>
        ${items.length ? `<ul class="gift-list">${items.map(({ p, w }) => `
          <li class="${p.bought ? 'is-bought' : ''}">
            <label class="check">
              <input type="checkbox" data-action="toggle-bought" data-id="${w.id}" ${p.bought ? 'checked' : ''}>
              <span>${esc(w.title)} <span class="muted small">${p.kind === 'full' ? '' : '· cadeau commun'}</span></span>
            </label>
            <span>${p.amount ? euros(p.amount) : '<span class="muted">prix à préciser</span>'}</span>
          </li>`).join('')}</ul>`
        : `<p class="muted small">Rien de prévu pour l'instant. <button class="link" data-action="view" data-view="${m.id}">Voir sa liste</button></p>`}
      </section>`;
  }).join('');

  return `
    <section class="page-head">
      <div>
        <h2>Ce que j'offre</h2>
        <p>Le récapitulatif de tes réservations et participations${grand ? ` : <strong>${euros(grand)}</strong> au total` : ''}. Coche ce qui est acheté.</p>
      </div>
      ${mine.length ? `<div class="progress-pill"><strong>${mine.filter((p) => p.bought).length}</strong> sur ${mine.length} acheté${mine.filter((p) => p.bought).length > 1 ? 's' : ''}</div>` : ''}
    </section>
    ${others.length ? blocks : '<div class="empty"><p>Personne d\'autre ne participe encore.</p></div>'}
  `;
}

function renderPeople() {
  const user = me();
  return `
    <section class="page-head">
      <div>
        <h2>Participants</h2>
        <p>Invitez de nouvelles personnes ou envoyez une nouvelle clé à quelqu'un qui a perdu son accès. Vous ne voyez jamais les mots de passe.</p>
      </div>
    </section>
    ${freshInvites.length ? `
      <section class="fresh">
        <div class="section-head">
          <h3>Clés à transmettre</h3>
          <button class="link small" data-action="clear-invites">Masquer</button>
        </div>
        <p class="muted small">Ces clés ne seront plus affichées une fois cette page quittée.</p>
        ${renderInvites(freshInvites)}
      </section>` : ''}
    <ul class="people-list">
      ${state.members.map((m) => {
        const active = m.active;
        return `
        <li>
          <div class="who">
            <span><strong>${esc(m.name)}</strong> ${m.isAdmin ? '<span class="tag">Organisateur</span>' : ''}</span>
            <span class="muted small">${esc(m.email || 'Pas d’e-mail')}</span>
          </div>
          <div class="btns">
            ${m.id === user.id ? '<span class="muted small">C\'est vous</span>' : `
              <span class="state ${active ? 'on' : 'wait'}">${active ? 'Compte activé' : 'Invitation en attente'}</span>
              <button class="btn small" data-action="new-key" data-id="${m.id}">${icon('key')} ${active ? 'Réinitialiser l’accès' : 'Nouvelle clé'}</button>
              <button class="icon-btn" data-action="remove-member" data-id="${m.id}" title="Retirer" aria-label="Retirer ${esc(m.name)}">${icon('trash')}</button>`}
          </div>
        </li>`;
      }).join('')}
    </ul>
    <form data-form="add-participant" class="add-row card-row">
      <input name="name" required maxlength="30" placeholder="Prénom" aria-label="Prénom">
      <input name="email" type="email" placeholder="E-mail (facultatif)" aria-label="E-mail (facultatif)">
      <button class="btn primary">${icon('plus')} Inviter</button>
    </form>
  `;
}

// Réduit une photo (souvent plusieurs Mo sur téléphone) à 900 px maximum, en JPEG.
function resizeImage(file, max = 900) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * k);
      canvas.height = Math.round(img.naturalHeight * k);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image illisible')); };
    img.src = url;
  });
}

// --- Dialogues ---
document.querySelectorAll('dialog').forEach((dlg) => {
  dlg.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) dlg.close(); });
});

function openWishDialog({ wish = null, ownerId, addedBy = null }) {
  const dlg = $('#wish-dialog');
  const form = $('#wish-form');
  form.reset();
  $('#wish-dialog-title').textContent = wish ? 'Modifier' : addedBy ? `Une idée pour ${nameOf(ownerId)}` : 'Nouveau souhait';
  if (wish) {
    for (const k of ['title', 'url', 'price', 'note']) form.elements[k].value = wish[k] ?? '';
    form.elements.priority.value = String(wish.priority);
  }

  // Photo : soit téléversée (réduite à 900 px dans le navigateur), soit un lien.
  let uploaded = wish?.image?.startsWith('data:') ? wish.image : '';
  if (wish && !uploaded) form.elements.image.value = wish.image || '';
  const preview = $('#photo-preview');
  const photoError = $('#photo-error');
  const showPhoto = () => {
    const src = uploaded || safeUrl(form.elements.image.value.trim());
    preview.hidden = !src;
    if (src) preview.src = src; else preview.removeAttribute('src');
    $('#photo-remove').hidden = !src;
    form.elements.image.hidden = !!uploaded;
  };
  photoError.hidden = true;
  $('#photo-file').value = '';
  $('#photo-file').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    photoError.hidden = true;
    try {
      uploaded = await resizeImage(file);
      form.elements.image.value = '';
    } catch {
      photoError.textContent = 'Impossible de lire cette image. Essaie une photo au format JPEG ou PNG.';
      photoError.hidden = false;
    }
    showPhoto();
  };
  form.elements.image.oninput = showPhoto;
  preview.onerror = () => { if (!uploaded) preview.hidden = true; };
  $('#photo-remove').onclick = () => { uploaded = ''; form.elements.image.value = ''; showPhoto(); };
  showPhoto();

  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = form.elements;
    const data = {
      title: f.title.value.trim(),
      url: f.url.value.trim(),
      price: numOrNull(f.price.value),
      image: uploaded || f.image.value.trim(),
      note: f.note.value.trim(),
      priority: Number(f.priority.value),
    };
    if (!data.title) return;
    if (wish) await store.updateWish(wish.id, data);
    else await store.addWish({ ...data, ownerId, addedBy });
    dlg.close();
  };
  dlg.showModal();
  form.elements.title.focus();
}

function openPledgeDialog(wish) {
  const dlg = $('#pledge-dialog');
  const form = $('#pledge-form');
  const meId = getMe();
  const parts = state.pledges.filter((p) => p.wishId === wish.id && p.kind === 'part');
  const others = parts.filter((p) => p.memberId !== meId).reduce((s, p) => s + Number(p.amount || 0), 0);
  const existing = parts.find((p) => p.memberId === meId);
  form.reset();
  $('#pledge-info').textContent = `« ${wish.title} »` + (wish.price ? ` · environ ${euros(wish.price)}, dont ${euros(others)} déjà promis.` : '');
  if (existing) form.elements.amount.value = existing.amount;
  else if (wish.price) form.elements.amount.value = Math.max(1, Math.round((wish.price - others) / 2));
  form.onsubmit = async (e) => {
    e.preventDefault();
    const amount = Number(form.elements.amount.value);
    if (!amount) return;
    await store.pledge(wish.id, meId, 'part', amount);
    dlg.close();
  };
  dlg.showModal();
}

function openAccount(message = '') {
  const user = me();
  const g = state.group;
  $('#account-body').innerHTML = `
    <div class="dialog-pad">
      <h2>Mon compte</h2>
      <dl class="account-info">
        <div><dt>Prénom</dt><dd>${esc(user.name)}</dd></div>
        <div><dt>E-mail de connexion</dt><dd>${esc(user.email || '—')}</dd></div>
      </dl>
      <form data-form="change-password" class="stack">
        <h3>Changer de mot de passe</h3>
        <label>Mot de passe actuel<input name="current" type="password" required autocomplete="current-password"></label>
        <div class="row">
          <label>Nouveau<input name="next" type="password" required minlength="8" autocomplete="new-password"></label>
          <label>Confirmation<input name="next2" type="password" required minlength="8" autocomplete="new-password"></label>
        </div>
        ${message ? `<p class="${message.startsWith('✓') ? 'success' : 'error'}">${esc(message.replace('✓', ''))}</p>` : ''}
        <button class="btn">Mettre à jour</button>
      </form>
      ${user.isAdmin ? `
        <form data-form="group-settings" class="stack">
          <h3>Événement</h3>
          <label>Nom<input name="title" required maxlength="60" value="${esc(g.title)}"></label>
          <div class="row">
            <label>Budget min. (€)<input name="budgetMin" type="number" min="0" value="${esc(g.budgetMin ?? '')}"></label>
            <label>Budget max. (€)<input name="budgetMax" type="number" min="0" value="${esc(g.budgetMax ?? '')}"></label>
          </div>
          <button class="btn">Enregistrer</button>
        </form>` : ''}
      ${store.online ? `
        <div class="stack groups-box">
          <h3>Mes wishlists</h3>
          ${store.groups.length > 1 ? `<ul class="group-list">${store.groups.map((g) => `
            <li><span>${esc(g.title)}${g.is_admin ? ' <span class="tag">Organisateur</span>' : ''}</span>
              ${g.group_id === store.groupId ? '<span class="muted small">Ouverte</span>'
                : `<button class="btn small" data-action="switch-group" data-group="${g.group_id}">Ouvrir</button>`}</li>`).join('')}</ul>` : ''}
          <button class="btn" data-action="new-group">${icon('plus')} Créer une autre wishlist</button>
        </div>` : ''}
      <div class="dialog-actions"><button type="button" class="btn ghost" data-close>Fermer</button></div>
    </div>`;
  const dlg = $('#account-dialog');
  if (!dlg.open) dlg.showModal();
}

async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    const old = btn.innerHTML;
    btn.innerHTML = `${icon('check')} Copié`;
    setTimeout(() => { btn.innerHTML = old; }, 1600);
  } catch {
    prompt('Copiez ce texte :', text);
  }
}

// --- Glisser-déposer (souris et doigt) ---
// On attrape la poignée, la carte suit le doigt, les autres se décalent ; au lâcher, le nouvel ordre est enregistré.
document.addEventListener('pointerdown', (e) => {
  const grip = e.target.closest('.grip');
  if (!grip || e.button > 0) return;
  e.preventDefault();
  const li = grip.closest('.wish');
  drag = { li, list: li.parentElement, pointerId: e.pointerId, grabY: e.clientY - li.getBoundingClientRect().top, moved: false };
  li.classList.add('dragging');
  drag.list.classList.add('is-sorting');
  try { grip.setPointerCapture(e.pointerId); } catch { /* pas de capture possible : le suivi continue sur le document */ }
});

document.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.pointerId) return;
  e.preventDefault();
  const { li, list } = drag;
  const y = e.clientY;
  // Trouve la carte devant laquelle se placer (milieu de chaque carte comme repère).
  li.style.transform = '';
  let before = null;
  for (const other of list.children) {
    if (other === li) continue;
    const r = other.getBoundingClientRect();
    if (y < r.top + r.height / 2) { before = other; break; }
  }
  if (before !== li.nextElementSibling) {
    list.insertBefore(li, before);
    drag.moved = true;
    [...list.children].forEach((c, i) => { const n = c.querySelector('.rank'); if (n) n.textContent = i + 1; });
  }
  // La carte reste sous le doigt.
  li.style.transform = `translateY(${y - drag.grabY - li.getBoundingClientRect().top}px)`;
  // Défilement automatique près des bords de l'écran.
  if (y < 70) window.scrollBy(0, -12);
  else if (y > window.innerHeight - 70) window.scrollBy(0, 12);
}, { passive: false });

async function endDrag(e) {
  if (!drag || (e && e.pointerId !== drag.pointerId)) return;
  const { li, list, moved } = drag;
  li.classList.remove('dragging');
  li.style.transform = '';
  list.classList.remove('is-sorting');
  drag = null;
  if (moved) await store.reorder([...list.children].map((c) => c.dataset.id));
  else if (renderPending) render();
  renderPending = false;
}
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);

// Au clavier : flèches haut / bas sur la poignée.
document.addEventListener('keydown', async (e) => {
  const grip = e.target.closest?.('.grip');
  if (!grip || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
  e.preventDefault();
  await store.moveWish(grip.dataset.id, e.key === 'ArrowUp' ? -1 : 1);
  document.querySelector(`.grip[data-id="${grip.dataset.id}"]`)?.focus();
});

// --- Événements ---
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const { action, id } = el.dataset;
  const meId = getMe();
  const wish = id ? state.wishes.find((w) => w.id === id) : null;

  switch (action) {
    case 'logout':
      if (meId && state.members.some((m) => m.id === view)) await store.markSeen(meId, view);
      if (store.online) await store.logout();
      setMe(null); freshInvites = []; flash = ''; notice = ''; authMode = 'login'; invite = null; creating = false; view = 'mine';
      $('#account-dialog').open && $('#account-dialog').close();
      render(); break;
    case 'auth-mode': authMode = el.dataset.mode; invite = null; flash = ''; notice = ''; render(); $('.auth-card input')?.focus(); break;
    case 'join': {
      const res = await store.activate(invite.key);
      if (res.error) { flash = res.error; render(); return; }
      invite = null; flash = ''; authMode = 'login'; view = 'mine'; await refresh();
      break;
    }
    case 'new-group': $('#account-dialog').close(); creating = true; flash = ''; render(); break;
    case 'cancel-create': creating = false; flash = ''; render(); break;
    case 'switch-group':
      $('#account-dialog').close();
      view = 'mine'; freshInvites = [];
      await store.switchGroup(el.dataset.group);
      break;
    case 'account': openAccount(); break;
    case 'view': await goTo(el.dataset.view); break;
    case 'toggle-bought': {
      const mine = state.pledges.find((p) => p.wishId === id && p.memberId === meId);
      if (mine) await store.setBought(id, meId, !mine.bought);
      break;
    }
    case 'new-wish': openWishDialog({ ownerId: meId }); break;
    case 'new-idea': openWishDialog({ ownerId: el.dataset.owner, addedBy: meId }); break;
    case 'edit-wish': openWishDialog({ wish }); break;
    case 'delete-wish':
      if (confirm(`Supprimer « ${wish.title} » ?`)) await store.deleteWish(id);
      break;
    case 'full': await store.pledge(id, meId, 'full', wish.price ?? null); break;
    case 'part': openPledgeDialog(wish); break;
    case 'unpledge': await store.unpledge(id, meId); break;
    case 'toggle-comments':
      openComments.has(id) ? openComments.delete(id) : openComments.add(id);
      render();
      if (openComments.has(id)) document.querySelector(`[data-form="comment"][data-id="${id}"] input`)?.focus();
      break;
    case 'delete-comment': await store.deleteComment(id); break;

    // Organisation
    case 'remove-member': {
      const m = member(id);
      const hasData = state.wishes.some((w) => w.ownerId === id);
      if (confirm(`Retirer ${m.name} ?${hasData ? ' Sa liste et ses réservations seront supprimées.' : ''}`)) {
        freshInvites = freshInvites.filter((c) => c.memberId !== id);
        await store.removeMember(id);
      }
      break;
    }
    case 'generate-all': {
      const todo = state.members.filter((m) => !m.isAdmin && !m.active);
      const list = [];
      for (const m of todo) list.push(await store.issueInvite(m.id));
      freshInvites = list;
      render();
      break;
    }
    case 'new-key': {
      const m = member(id);
      const msg = m.active
        ? `Réinitialiser l'accès de ${m.name} ?\n\nSon mot de passe actuel ne fonctionnera plus : ${m.name} devra utiliser la nouvelle clé pour en choisir un autre. Sa liste et ses réservations sont conservées.`
        : `Générer une nouvelle clé pour ${m.name} ? L'ancienne ne fonctionnera plus.`;
      if (!confirm(msg)) break;
      const c = await store.issueInvite(id);
      freshInvites = [c, ...freshInvites.filter((x) => x.memberId !== id)];
      render();
      window.scrollTo(0, 0);
      break;
    }
    case 'mark-sent': {
      const c = freshInvites[Number(el.dataset.idx)];
      if (c) { c.sent = true; setTimeout(render, 300); }
      break;
    }
    case 'copy-invite': {
      const c = freshInvites[Number(el.dataset.idx)];
      if (c) copyText(inviteMessage(c), el);
      break;
    }
    case 'clear-invites': freshInvites = []; render(); break;
    case 'finish-setup': freshInvites = []; view = 'mine'; await store.updateGroup({ setupDone: true }); break;
  }
});

document.addEventListener('submit', async (e) => {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  const f = form.elements;
  const val = (k) => f[k].value.trim();

  switch (form.dataset.form) {
    case 'create-group': {
      if (f.password && f.password.value !== f.password2.value) { flash = 'Les deux mots de passe ne correspondent pas.'; render(); return; }
      flash = ''; notice = '';
      const submit = form.querySelector('button.primary');
      if (submit) submit.disabled = true;
      const res = await store.createGroup({
        title: val('title'),
        budgetMin: numOrNull(val('budgetMin')),
        budgetMax: numOrNull(val('budgetMax')),
        admin: { name: val('name'), email: f.email ? val('email').toLowerCase() : '', password: f.password?.value ?? '' },
      });
      if (submit) submit.disabled = false;
      if (res.error) { flash = res.error; render(); return; }
      if (res.pending) {
        authMode = 'login';
        notice = 'Compte créé ! Clique sur le lien de confirmation reçu par e-mail, puis connecte-toi : ta wishlist sera créée automatiquement.';
        render(); return;
      }
      creating = false; view = 'mine';
      setMe(res.id);
      await refresh();
      break;
    }
    case 'login': {
      const res = await store.login(val('email'), f.password.value);
      // Local : l'identifiant ou null. En ligne : l'identifiant, { error } ou { noGroup } (connecté sans wishlist).
      if (!res || res.error) { flash = res?.error || 'E-mail ou mot de passe incorrect.'; render(); $('[name="password"]')?.focus(); return; }
      flash = ''; notice = ''; view = 'mine';
      if (typeof res === 'string') setMe(res);
      await refresh(); // relit les données chargées à la connexion (sinon l'écran garde l'état d'avant)
      break;
    }
    case 'forgot': {
      const res = await store.requestPasswordReset(val('email'));
      flash = res.error || '';
      notice = res.ok ? 'Si un compte existe avec cet e-mail, un lien vient de t’être envoyé. Pense à regarder dans les indésirables.' : '';
      render();
      break;
    }
    case 'new-password': {
      if (f.password.value !== f.password2.value) { flash = 'Les deux mots de passe ne correspondent pas.'; render(); return; }
      const res = await store.setNewPassword(f.password.value);
      if (res.error) { flash = res.error; render(); return; }
      flash = ''; history.replaceState(null, '', location.pathname); await refresh();
      toast('Mot de passe modifié.');
      break;
    }
    case 'check-key': {
      const key = val('key');
      const found = await store.findInvite(key);
      if (!found) { flash = 'Cette clé n’est pas reconnue ou a déjà été utilisée.'; render(); $('[name="key"]').value = key; return; }
      flash = ''; invite = { key, ...found }; render();
      $('[name="password"]')?.focus();
      break;
    }
    case 'activate': {
      if (f.password.value !== f.password2.value) { flash = 'Les deux mots de passe ne correspondent pas.'; render(); return; }
      const res = await store.activate(invite.key, val('email'), f.password.value);
      if (res.error) { flash = res.error; render(); return; }
      if (res.pending) {
        invite = null; authMode = 'login';
        notice = 'Presque fini ! Clique sur le lien de confirmation reçu par e-mail, puis connecte-toi.';
        render(); return;
      }
      flash = ''; invite = null; authMode = 'login'; view = 'mine'; setMe(res.id); await refresh();
      break;
    }
    case 'add-participant': {
      const email = val('email').toLowerCase();
      if (email && state.members.some((m) => (m.email || '').toLowerCase() === email)) {
        const msg = 'Cette adresse e-mail est déjà utilisée par un participant.';
        if (state.group.setupDone) alert(msg);
        else { flash = msg; render(); }
        return;
      }
      flash = '';
      const m = await store.addMember({ name: val('name'), email });
      if (state.group.setupDone) {
        const c = await store.issueInvite(m.id);
        freshInvites = [c, ...freshInvites];
        render();
      }
      $('[data-form="add-participant"] input[name="name"]')?.focus();
      break;
    }
    case 'comment': {
      const text = val('text');
      if (text) await store.addComment(form.dataset.id, getMe(), text);
      break;
    }
    case 'change-password': {
      if (f.next.value !== f.next2.value) { openAccount('Les deux mots de passe ne correspondent pas.'); return; }
      const ok = await store.changePassword(getMe(), f.current.value, f.next.value);
      openAccount(ok ? '✓Mot de passe modifié.' : 'Mot de passe actuel incorrect.');
      break;
    }
    case 'group-settings': {
      await store.updateGroup({ title: val('title'), budgetMin: numOrNull(val('budgetMin')), budgetMax: numOrNull(val('budgetMax')) });
      $('#account-dialog').close();
      break;
    }
  }
});

async function start() {
  try {
    await store.init();
  } catch (err) {
    $('#app').innerHTML = `<div class="auth-wrap"><div class="auth-card"><h1>Connexion impossible</h1><p class="lead">${esc(err.message || 'Le service ne répond pas.')} Réessaie dans un instant.</p></div></div>`;
    document.body.classList.add('auth');
    return;
  }
  // Outils de test, uniquement en mode local : ?demo charge des comptes fictifs, ?reset efface tout.
  const params = new URLSearchParams(location.search);
  if (!store.online && (params.has('demo') || params.has('reset'))) {
    setMe(null);
    if (params.has('demo')) {
      const { loadDemo } = await import('./demo.js');
      await loadDemo(store);
      flash = '';
    } else {
      store.reset();
    }
    history.replaceState(null, '', location.pathname);
  }
  // Lien d'invitation : …#cle=XXXX-XXXX-XXXX (la clé reste dans le navigateur, elle n'est pas envoyée au serveur).
  const fromLink = keyFromHash(location.hash);
  if (fromLink) {
    history.replaceState(null, '', location.pathname);
    setMe(null);
    authMode = 'key';
    const found = await store.findInvite(fromLink);
    if (found) invite = { key: fromLink, ...found };
    else flash = 'Cette clé n’est pas reconnue ou a déjà été utilisée.';
  }
  store.subscribe(refresh);
  await refresh();
}
start();
