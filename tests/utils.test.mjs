import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  esc, safeUrl, safeImage, generateInviteKey, normalizeKey, keyFromHash, sameEmail, budgetText, numOrNull, domain,
} from '../utils.js';

test('esc neutralise le HTML', () => {
  assert.equal(esc('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
  assert.equal(esc("L'été & co"), 'L&#39;été &amp; co');
  assert.equal(esc(null), '');
});

test('safeUrl n’accepte que http et https', () => {
  assert.equal(safeUrl('https://exemple.fr/produit'), 'https://exemple.fr/produit');
  assert.equal(safeUrl('http://exemple.fr'), 'http://exemple.fr/');
  assert.equal(safeUrl('javascript:alert(1)'), '');
  assert.equal(safeUrl('data:text/html,<b>x</b>'), '');
  assert.equal(safeUrl('pas un lien'), '');
});

test('safeImage accepte les photos téléversées, refuse le reste', () => {
  const photo = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
  assert.equal(safeImage(photo), photo);
  assert.equal(safeImage('https://exemple.fr/a.jpg'), 'https://exemple.fr/a.jpg');
  assert.equal(safeImage('data:text/html;base64,PGI+'), '');
  assert.equal(safeImage('data:image/svg+xml;base64,PHN2Zz4='), '', 'les SVG peuvent contenir du script');
});

test('les clés d’invitation ont le bon format et évitent les caractères ambigus', () => {
  for (let i = 0; i < 500; i++) {
    const key = generateInviteKey();
    assert.match(key, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.doesNotMatch(key, /[01OIL]/);
  }
});

test('les clés d’invitation sont toutes différentes', () => {
  const keys = new Set(Array.from({ length: 2000 }, generateInviteKey));
  assert.equal(keys.size, 2000);
});

test('normalizeKey tolère minuscules, espaces et tirets', () => {
  assert.equal(normalizeKey(' k7qm-4xrt 9bwd '), 'K7QM4XRT9BWD');
  assert.equal(normalizeKey(null), '');
});

test('keyFromHash lit la clé d’un lien d’invitation', () => {
  assert.equal(keyFromHash('#cle=K7QM-4XRT-9BWD'), 'K7QM-4XRT-9BWD');
  assert.equal(keyFromHash('#access_token=abc&type=recovery'), null);
  assert.equal(keyFromHash(''), null);
});

test('sameEmail ignore la casse et les espaces', () => {
  assert.ok(sameEmail(' Lucas@Exemple.fr', 'lucas@exemple.fr '));
  assert.ok(!sameEmail('lucas@exemple.fr', 'ines@exemple.fr'));
});

test('budgetText', () => {
  assert.equal(budgetText(30, 60), '30 à 60 € par personne');
  assert.equal(budgetText(null, 50), "jusqu'à 50 € par personne");
  assert.equal(budgetText(20, null), 'à partir de 20 € par personne');
  assert.equal(budgetText(null, null), '');
});

test('petits utilitaires', () => {
  assert.equal(numOrNull(''), null);
  assert.equal(numOrNull('12.5'), 12.5);
  assert.equal(domain('https://www.exemple.fr/a/b'), 'exemple.fr');
});
