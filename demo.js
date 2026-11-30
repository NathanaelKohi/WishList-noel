// Données de démonstration, chargées uniquement avec l'adresse ?demo
// Les accès de test sont listés dans TESTS.md.
// À retirer avant la mise en ligne.

export const DEMO_ACCOUNTS = [
  { name: 'Camille', email: 'camille@exemple.fr', password: 'sapin-camille' }, // organisatrice
  { name: 'Lucas', email: 'lucas@exemple.fr', password: 'sapin-lucas' },
  { name: 'Inès', email: 'ines@exemple.fr', password: 'sapin-ines' },
];
// Invitation pas encore utilisée, pour tester l'activation avec une clé.
export const DEMO_PENDING = { name: 'Hugo', email: '', key: 'DEMO-HUGO-2026' };

export async function loadDemo(store) {
  store.reset();
  const [a, b, c] = DEMO_ACCOUNTS;
  const admin = await store.createGroup({
    title: 'Noël 2026 (démo)', budgetMin: 30, budgetMax: 60,
    admin: { name: a.name, email: a.email, password: a.password },
  });
  const ids = { [a.name]: admin.id };

  // Lucas et Inès ont déjà utilisé leur clé et choisi leur mot de passe.
  for (const p of [b, c]) {
    const m = await store.addMember({ name: p.name, email: p.email });
    const inv = await store.issueInvite(m.id);
    await store.activate(inv.key, p.email, p.password);
    ids[p.name] = m.id;
  }
  // Hugo n'a pas encore activé son accès.
  const hugo = await store.addMember({ name: DEMO_PENDING.name, email: DEMO_PENDING.email });
  await store.issueInvite(hugo.id, DEMO_PENDING.key);

  const wish = (owner, title, priority, price, note = '', url = '') =>
    store.addWish({ ownerId: ids[owner], addedBy: null, title, priority, price, note, url, image: '' });

  await wish('Camille', 'Plaid en laine', 3, 45, 'Vert sapin ou bordeaux');
  await wish('Camille', 'Coffret de thés', 2, 25);
  await wish('Camille', 'Carnet de croquis A5', 1, 12, 'Papier épais');
  await wish('Lucas', 'Casque audio sans fil', 3, 90, 'Plutôt noir');
  await wish('Lucas', 'Livre de cuisine italienne', 2, 28);
  await wish('Lucas', 'Chaussettes rigolotes', 1, 10, 'Pointure 43');
  await wish('Inès', 'Cours de poterie', 3, 60, 'Une séance découverte suffit');
  await wish('Inès', 'Bougie parfumée', 1, 18, 'Pas trop sucrée');

  // Quelques réservations, participations, idées et messages pour voir le rendu.
  const s = await store.getState();
  const find = (title) => s.wishes.find((w) => w.title === title).id;
  await store.pledge(find('Casque audio sans fil'), ids.Inès, 'part', 40);
  await store.pledge(find('Livre de cuisine italienne'), ids.Camille, 'full', 28);
  await store.pledge(find('Plaid en laine'), ids.Lucas, 'full', 45);
  await store.addComment(find('Casque audio sans fil'), ids.Inès, 'Je l’ai vu en promo la semaine dernière, on se le fait à deux ?');
  await store.addWish({ ownerId: ids.Lucas, addedBy: ids.Inès, title: 'Abonnement à une revue de vélo', priority: 2, price: 35, note: 'Il en parlait cet été', url: '', image: '' });

  await store.updateGroup({ setupDone: true });
}
