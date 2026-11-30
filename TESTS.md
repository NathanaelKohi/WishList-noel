# Tester la wishlist de Noël

Le site tourne sur ton ordinateur à l'adresse **http://localhost:5173**.
Si la page ne répond pas, relance le petit serveur dans PowerShell :

```powershell
powershell -ExecutionPolicy Bypass -File "E:\WishList noël\serve.ps1"
```

## Les trois adresses utiles

| Adresse | Ce qu'elle fait |
|---|---|
| http://localhost:5173/?demo | Efface tout et charge une famille fictive déjà remplie, puis affiche l'écran de connexion |
| http://localhost:5173/?reset | Efface tout et revient à l'écran « Créer votre wishlist en famille » |
| http://localhost:5173/ | Le site normal, avec les données déjà présentes |

## Comptes de démonstration (avec `?demo`)

On se connecte avec son **e-mail** et son mot de passe.

| Personne | Rôle | E-mail | Mot de passe |
|---|---|---|---|
| Camille | Organisatrice (voit la page Participants) | `camille@exemple.fr` | `sapin-camille` |
| Lucas | Participant, compte activé | `lucas@exemple.fr` | `sapin-lucas` |
| Inès | Participante, compte activé | `ines@exemple.fr` | `sapin-ines` |
| Hugo | Invité, **pas encore activé** | à choisir | à choisir |

**Clé d'invitation de Hugo : `DEMO-HUGO-2026`**
(Les vraies clés sont tirées au hasard, par exemple `K7QM-4XRT-9BWD`.)

Les adresses sont fictives : n'envoie pas les e-mails d'invitation de la démo.

## Parcours à essayer

1. **Activer le compte de Hugo** : sur l'écran de connexion, « J'ai reçu une clé d'invitation »,
   saisis `DEMO-HUGO-2026`. Le site affiche « Bonjour Hugo ! ». Choisis un e-mail et un mot de passe.
   Tu es connecté. La clé ne fonctionne plus ensuite.
2. **Camille ne voit pas ce mot de passe** : connecte-toi en Camille et ouvre « Participants »
   (icône en haut à droite). Hugo est passé en « Compte activé ». Camille peut seulement
   « Réinitialiser l'accès », ce qui efface le mot de passe et produit une nouvelle clé. Hugo s'en
   rendrait compte, puisque son ancien mot de passe ne marcherait plus.
3. **La surprise** : en Camille, « Ma liste » ne montre pas que Lucas a réservé son plaid.
4. **Cadeau commun et secrets** : en Inès, la liste de Lucas montre le casque à deux, un message
   et une idée « Abonnement à une revue de vélo » que Lucas ne voit pas.
5. **Ce que j'offre** : le récapitulatif de chacun, comparé au budget de 30 à 60 €. Coche ce qui est
   acheté. Le statut « Acheté par… » apparaît aussi pour les autres participants, jamais pour la
   personne qui reçoit.
6. **Nouveautés** : à la première connexion, les onglets affichent un badge avec le nombre de
   nouveautés (souhaits ajoutés ou modifiés, messages). En ouvrant une liste, un bandeau et des
   étiquettes « Nouveau » les signalent. Le badge disparaît une fois la liste vue. Ajoute un souhait
   en Camille, puis reconnecte-toi en Lucas : le badge revient sur l'onglet Camille.
7. **Classer** : dans « Ma liste », attrape la poignée ⠿ à gauche d'un souhait et fais-le glisser.
   Ça marche à la souris et au doigt (au clavier aussi : la poignée, puis les flèches haut et bas).
8. **Photo** : dans un souhait, « Téléverser une photo » (sur téléphone, on peut prendre une photo
   directement) ou colle le lien d'une image. La photo est réduite automatiquement.

Astuce : ouvre deux onglets et connecte-toi avec une personne différente dans chacun.
Les changements de l'un apparaissent dans l'autre.

## Le vrai parcours, depuis zéro (avec `?reset`)

1. **L'organisateur** remplit « Créer votre wishlist en famille » : le nom de l'événement, puis son
   prénom, son e-mail et le mot de passe qu'il choisit.
2. Il ajoute les participants : le prénom, et l'e-mail s'il veut envoyer la clé par mail.
3. « Générer les clés d'invitation » : une clé unique pour chacun, à envoyer par e-mail (bouton prêt)
   ou à copier pour un SMS ou WhatsApp. Le message contient aussi un lien qui pré-remplit la clé.
4. **Chaque invité** saisit sa clé, voit son prénom, puis choisit lui-même son e-mail et son mot de
   passe. Il pourra le changer plus tard dans « Mon compte ».

## Comment sont générées les clés

Dans [store.js](store.js), la fonction `generateInviteKey` tire 12 caractères au hasard avec le
générateur cryptographique du navigateur (`crypto.getRandomValues`). Ils viennent d'un alphabet de
31 lettres et chiffres, sans 0/O ni 1/I/L pour éviter les confusions, ce qui donne environ
8 × 10¹⁷ combinaisons. Le site n'enregistre que l'**empreinte** de la clé et des mots de passe
(SHA-256), jamais leur valeur : personne, même l'organisateur, ne peut les relire.
