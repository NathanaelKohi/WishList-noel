# 🎁 Wishlist de Noël

Un petit site pour gérer les listes de cadeaux en famille.
Chacun note ses envies et les classe par préférence. Les autres voient la liste, réservent un cadeau
ou se cotisent à plusieurs, **sans que la personne concernée ne sache rien**.

![Vérification](../../actions/workflows/verify.yml/badge.svg)

## Fonctionnalités

- **Ma liste de souhaits** : titre, lien, prix, photo (téléversée ou par lien), précisions,
  niveau d'envie ❤️ 👍 💡, classement par glisser-déposer (à la souris et au doigt).
- **Les listes des autres** :
  - « Je m'en occupe » ou « Je participe » (cadeau commun avec barre de progression) ;
  - « C'est acheté » ;
  - messages secrets entre les personnes qui offrent ;
  - idées proposées pour quelqu'un, invisibles pour la personne concernée.
- **Ce que j'offre** : le récapitulatif de ses cadeaux, ce qui reste à acheter, le suivi du budget.
- **Nouveautés** : badges sur les onglets, étiquettes « Nouveau » et « Modifié », messages non lus.
- **Invitations sans mot de passe partagé** : l'organisateur crée une clé à usage unique pour chaque
  personne (`K7QM-4XRT-9BWD`). La personne l'utilise une fois pour choisir **elle-même** son e-mail
  et son mot de passe. L'organisateur ne voit jamais les mots de passe.
- **Plusieurs wishlists** : un même compte peut faire partie de plusieurs groupes.

## Comment la confidentialité est garantie

En ligne, toutes les règles sont appliquées **par la base de données** (Row Level Security de
Postgres, voir [`supabase/schema.sql`](supabase/schema.sql)), pas seulement par l'affichage :

| Donnée | Qui peut la lire |
|---|---|
| Souhaits d'une personne | Tout le groupe |
| Réservations, participations, « acheté », messages sur ces souhaits | Tout le groupe **sauf** la personne concernée |
| Idées proposées pour quelqu'un | Tout le groupe **sauf** la personne concernée |
| Mots de passe | Personne (gérés par Supabase Auth, chiffrés avec bcrypt) |
| Clés d'invitation | Personne (seule une empreinte SHA-256 est conservée) |

Ces règles sont vérifiées automatiquement à chaque envoi sur GitHub
(voir [`supabase/ci/rls_test.sql`](supabase/ci/rls_test.sql)).

## Organisation du code

Aucun outil de compilation : du HTML, du CSS et du JavaScript standard, utilisables tels quels.

| Fichier | Rôle |
|---|---|
| `index.html`, `style.css`, `favicon.svg` | La page et son style |
| `app.js` | L'interface |
| `utils.js` | Fonctions utilitaires (testées) |
| `config.js` | Adresse et clé publique Supabase. Vide = mode local |
| `supabase-store.js` | Données en ligne (Supabase) |
| `store.js` | Données en mode local (navigateur), pour tester sans serveur |
| `demo.js` | Famille fictive pour les tests (mode local uniquement) |
| `supabase/schema.sql` | Tables, règles d'accès et fonctions de la base |
| `supabase/ci/` | Tests de la base exécutés par GitHub Actions |
| `tests/`, `scripts/check.mjs` | Tests et vérifications du site |
| `serve.ps1` | Petit serveur local pour Windows |
| `TESTS.md` | Guide de test pas à pas, avec les comptes de démo |

## Tester en local (sans Supabase)

Avec `config.js` vide, tout est enregistré dans le navigateur.

```powershell
powershell -ExecutionPolicy Bypass -File serve.ps1
```

Puis ouvrir :
- http://localhost:5173/?demo pour une famille fictive déjà remplie (comptes dans [TESTS.md](TESTS.md)) ;
- http://localhost:5173/?reset pour repartir de zéro.

Le site doit être ouvert via un serveur (pas en double-cliquant sur `index.html`), car il utilise des
modules JavaScript.

## Mise en ligne

### 1. Créer la base sur Supabase (gratuit)

1. Créer un compte sur [supabase.com](https://supabase.com), puis un nouveau projet
   (région Europe, par exemple Paris ou Francfort). Garde le mot de passe de la base en lieu sûr.
2. **SQL Editor** → New query → coller le contenu de [`supabase/schema.sql`](supabase/schema.sql) → **Run**.
3. **Authentication → Sign In / Providers → Email** :
   - laisser « Enable Email provider » activé ;
   - **« Confirm email »** : désactivé, c'est plus simple pour une famille (le compte est actif tout
     de suite). Activé, chaque personne doit d'abord cliquer sur un lien reçu par e-mail. Le site
     gère les deux cas.
4. **Authentication → URL Configuration** :
   - **Site URL** : l'adresse du site une fois en ligne (étape 3) ;
   - **Redirect URLs** : ajouter cette même adresse. C'est indispensable pour le lien
     « mot de passe oublié ».
5. **Project Settings → API** : copier la **Project URL** et la clé **anon / publishable**
   dans [`config.js`](config.js).

> ⚠️ Ne jamais mettre la clé `service_role` / `secret` dans `config.js`.
> La vérification GitHub échoue si elle y est.

### 2. Publier le code sur GitHub

Créer un dépôt sur GitHub, puis, depuis le dossier du projet :

```powershell
git init
git add .
git commit -m "Wishlist de Noël"
git branch -M main
git remote add origin https://github.com/<ton-compte>/<ton-depot>.git
git push -u origin main
```

(Sans Git installé, [GitHub Desktop](https://desktop.github.com) fait la même chose en quelques clics.)

À chaque envoi, l'onglet **Actions** du dépôt lance la vérification :
- syntaxe de tous les fichiers et absence de clé secrète ;
- tests des utilitaires (Node.js) ;
- installation du schéma sur un vrai Postgres, puis tests de confidentialité (« qui voit quoi »).

### 3. Héberger le site (gratuit)

Le site n'est qu'un ensemble de fichiers statiques. Deux options simples :

- **GitHub Pages** (dépôt public) : Settings → Pages → *Deploy from a branch* → `main` / `(root)`.
  Adresse : `https://<ton-compte>.github.io/<ton-depot>/`.
- **Netlify** (fonctionne aussi avec un dépôt privé) : *Add new site → Import from GitHub*,
  sans commande de build, dossier de publication `/`.

Reporter ensuite cette adresse dans Supabase (étape 1.4).

## Limites connues et pistes

- **E-mails d'invitation** : le bouton ouvre la messagerie de l'organisateur avec le message prêt.
  L'envoi automatique demandera une Edge Function Supabase et un service d'e-mail (Resend, Brevo…).
- **E-mails d'authentification** (confirmation, mot de passe oublié) : le service intégré de Supabase
  est limité à quelques envois par heure. C'est suffisant pour une famille. Pour un usage plus large,
  il faudra configurer un SMTP personnalisé.
- **Photos** : stockées directement dans la base, après réduction à 900 px. Pour un usage plus large,
  il vaudra mieux passer à Supabase Storage.
- Les e-mails des participants sont visibles par les membres de leur groupe.
