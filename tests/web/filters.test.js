// Run with: node --test tests/web/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// app-sqlite.js is a plain browser script: load it with the page bootstrap stubbed out.
const context = vm.createContext({ fetch: () => new Promise(() => {}) });
vm.runInContext(fs.readFileSync(path.join(__dirname, '../../app-sqlite.js'), 'utf8'), context);
const app = expression => vm.runInContext(expression, context);

const game = (extra = {}) => ({
  name: 'Azul', description: 'Tiles', categories: [], mechanics: [], players: [],
  previous_players: [], tags: ['own'], ...extra
});
const noFilters = {
  query: '', selectedCategories: [], selectedMechanics: [], selectedPlayerFilter: 'any',
  selectedWeight: [], selectedPlayingTime: [], selectedPreviousPlayers: [], selectedTags: [],
  selectedMinAge: null, selectedNumPlays: null
};
const names = (games, filters) =>
  Array.from(app('filterGames')(games, { ...noFilters, ...filters }), g => g.name);

test('search from a shared URL ignores letter case', () => {
  assert.deepStrictEqual(names([game()], { query: 'AZUL' }), ['Azul']);
});

test('wishlist filter keeps only games tagged wanttoplay', () => {
  const games = [game(), game({ name: 'Root', tags: ['own', 'wanttoplay'] })];
  assert.deepStrictEqual(names(games, { selectedTags: ['wanttoplay'] }), ['Root']);
});

test('only people who appear in enough games are listed, most frequent first', () => {
  const games = [
    game({ previous_players: ['Ana', 'Beto', 'Visitante'] }),
    game({ previous_players: ['Beto', 'Ana'] }),
    game({ previous_players: ['Beto'] })
  ];
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(app('frequentPlayers')(games, 2))),
    [['Beto', 3], ['Ana', 2]]);
});

test('option search ignores case and accents', () => {
  assert.ok(app('matchesOption')('Simón Ardila', 'simon'));
  assert.ok(!app('matchesOption')('Dice Rolling', 'coop'));
});
