// Configuration loaded from HTML data attributes
const CONFIG = (() => {
  return {
    GAMES_PER_PAGE: 48,
    COMPLEXITY_THRESHOLDS: [1.5, 2.5, 3.5, 4.5],
    COMPLEXITY_NAMES: ['Light', 'Light Medium', 'Medium', 'Medium Heavy', 'Heavy'],
    PLAYING_TIMES: ['< 30min', '30min - 1h', '1-2h', '2-3h', '3-4h', '> 4h']
  };
})();

// Legacy constants for compatibility
const GAMES_PER_PAGE = CONFIG.GAMES_PER_PAGE;

// Global state
let db = null;
let allGames = [];
let filteredGames = [];
let currentPage = 1;

// Display labels. Internal values stay in English so shared URLs keep working.
const WEIGHT_LABELS = {
  'Light': 'Muy fácil',
  'Light Medium': 'Fácil',
  'Medium': 'Media',
  'Medium Heavy': 'Exigente',
  'Heavy': 'Muy exigente'
};
const TIME_LABELS = {
  '< 30min': '≤ 30 min',
  '30min - 1h': '30-60 min',
  '1-2h': '1-2 h',
  '2-3h': '2-3 h',
  '3-4h': '3-4 h',
  '> 4h': '> 4 h'
};

// Utility functions
function showError(message) {
  const container = document.getElementById('hits');
  const template = document.getElementById('error-template');
  const clone = template.content.cloneNode(true);
  clone.querySelector('.error-message').textContent = message;
  container.innerHTML = '';
  container.appendChild(clone);
}

function createElement(tag, attributes = {}, textContent = '') {
  const element = document.createElement(tag);
  Object.entries(attributes).forEach(([key, value]) => {
    if (key === 'className') {
      element.className = value;
    } else {
      element.setAttribute(key, value);
    }
  });
  if (textContent) element.textContent = textContent;
  return element;
}


// Core application functions
function loadINI(path, callback) {
  fetch(path)
    .then(response => {
      if (!response.ok) throw new Error(`Config load failed: ${response.status}`);
      return response.text();
    })
    .then(text => {
      const config = {};
      const lines = text.split('\n');

      for (const line of lines) {
        const trimmed = line.trim();
        // Skip empty lines and comments
        if (!trimmed || trimmed.startsWith('#')) continue;

        // Parse key = value pairs
        const equalIndex = trimmed.indexOf('=');
        if (equalIndex > 0) {
          const key = trimmed.substring(0, equalIndex).trim();
          let value = trimmed.substring(equalIndex + 1).trim();

          // Remove quotes if present
          if ((value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1);
          }

          config[key] = value;
        }
      }

      // Transform flat config into nested structure expected by the app
      const settings = {
        title: config.title || "GameCache",
        bgg: {
          username: config.bgg_username
        },
        github: {
          repo: config.github_repo,
        }
      };

      callback(settings);
    })
    .catch(error => {
      console.error('Error loading config:', error);
      showError(`No se pudo leer la configuración: ${error.message}`);
    });
}

async function initializeDatabase(settings) {
  try {
    const SQL = await initSqlJs({
      locateFile: file => `https://cdn.jsdelivr.net/npm/sql.js@1.10.3/dist/${file}`
    });

    const isDev = /^(localhost|127\.0\.0\.1|0\.0\.0\.0)$/.test(location.hostname);
    // Use existing CORS proxy host
    const dbUrl = isDev ? './gamecache.sqlite.gz' :
      `https://cors-proxy.mybgg.workers.dev/${settings.github.repo}`;

    console.log(`Loading database from: ${dbUrl}`);

    let response = await fetch(dbUrl);
    if (!response.ok && isDev) {
      // In development, fall back to the legacy local artifact name
      const legacyDbUrl = './mybgg.sqlite.gz';
      console.warn(`Primary database URL failed (${dbUrl}), trying legacy local file: ${legacyDbUrl}`);
      response = await fetch(legacyDbUrl);
    }
    if (!response.ok) {
      throw new Error(`Failed to fetch database: ${response.status} ${response.statusText}`);
    }

    const arrayBuffer = await response.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);

    // Ensure fflate is available
    if (typeof fflate === 'undefined') {
      throw new Error('fflate library not loaded');
    }

    const dbData = fflate.gunzipSync(bytes);

    db = new SQL.Database(dbData);
    console.log('Database loaded successfully');

    loadAllGames();
    initializeUI();

  } catch (error) {
    console.error('Error initializing database:', error);

    const userMessage = 'Revisa tu conexión y vuelve a cargar la página.\n\n' +
      `Detalle técnico: ${error.message}`;

    showError(userMessage);
  }
}

function parsePlayerCount(countStr) {
  if (!countStr) return { min: 0, max: 0, open: false };
  let s = String(countStr).trim();

  if (s.endsWith('+')) {
    const numPart = s.slice(0, -1);
    const min = parseInt(numPart, 10);
    if (String(min) === numPart) {
      return { min: min, max: Infinity, open: true };
    }
  }

  const rangeMatch = s.match(/^(\d+)[–-](\d+)$/);
  if (rangeMatch) {
    const min = parseInt(rangeMatch[1], 10);
    const max = parseInt(rangeMatch[2], 10);
    return { min: min, max: max, open: false };
  }

  const num = parseInt(s, 10);
  if (!isNaN(num)) {
    if (String(num) === s) {
      return { min: num, max: num, open: false };
    }
  }

  return { min: 0, max: 0, open: false };
}

function loadAllGames() {
  const stmt = db.prepare(`
    SELECT id, name, description, categories, mechanics, players, weight,
           playing_time, min_age, rank, usersrated, numowned, rating,
           numplays, image, tags, previous_players, expansions, color
    FROM games
    ORDER BY name
  `);

  allGames = [];
  while (stmt.step()) {
    const row = stmt.getAsObject();

    row.weight = parseFloat(row.weight);

    try {
      row.categories = JSON.parse(row.categories || '[]');
      row.mechanics = JSON.parse(row.mechanics || '[]');
      row.players = JSON.parse(row.players || '[]');
      row.tags = JSON.parse(row.tags || '[]');
      row.previous_players = JSON.parse(row.previous_players || '[]');
      row.expansions = JSON.parse(row.expansions || '[]');
    } catch (e) {
      console.warn('Error parsing JSON for game:', row.id, e);
    }

    allGames.push(row);
  }
  stmt.free();

  filteredGames = [...allGames];
  console.log(`Loaded ${allGames.length} games.`);
}

function initializeUI() {
  setupSearchBox();
  setupFilters();
  setupSorting();

  const initialState = getFiltersFromURL();
  updateUIFromState(initialState);
  applyFiltersAndSort(initialState);
  updateResults();
  updateStats();

  window.addEventListener('popstate', (event) => {
    const state = event.state || getFiltersFromURL();
    updateUIFromState(state);
    applyFiltersAndSort(state);
    updateResults();
    updateStats();
  });

  initializeFilterPanel();
  initializeDialogs();
  initializeQuickFilters();
  initializeChatCta();
}

function initializeFilterPanel() {
  const sheet = document.getElementById('filter-sheet');
  document.getElementById('filter-open').addEventListener('click', () => sheet.showModal());
  document.getElementById('filter-clear').addEventListener('click', clearAllFilters);
  document.getElementById('clear-quick').addEventListener('click', clearAllFilters);
}

function initializeDialogs() {
  document.querySelectorAll('dialog').forEach(dialog => {
    dialog.querySelectorAll('[data-close]').forEach(button => {
      button.addEventListener('click', () => dialog.close());
    });
    // Light dismiss where closedby is not supported (Safari)
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      dialog.addEventListener('click', event => {
        if (event.target !== dialog) return;
        const r = dialog.getBoundingClientRect();
        const inside = event.clientX >= r.left && event.clientX <= r.right &&
          event.clientY >= r.top && event.clientY <= r.bottom;
        if (!inside) dialog.close();
      });
    }
  });

  const more = document.getElementById('sheet-more');
  more.addEventListener('click', () => {
    const clamped = document.getElementById('sheet-description').classList.toggle('clamped');
    more.textContent = clamped ? 'Leer más' : 'Leer menos';
  });
}

// The quick chips drive the same inputs as the filter panel, so there is one source of truth.
function initializeQuickFilters() {
  document.querySelectorAll('.chip[data-players]').forEach(chip => {
    chip.addEventListener('click', () => {
      const pressed = chip.getAttribute('aria-pressed') === 'true';
      const value = pressed ? 'any' : chip.dataset.players;
      const radio = document.querySelector(`input[name="players"][value="${value}"]`);
      if (!radio) return;
      radio.checked = true;
      onFilterChange();
      updateUIFromState(getFiltersFromUI());
    });
  });
  document.querySelectorAll('.chip[data-filter]').forEach(chip => {
    chip.addEventListener('click', () => {
      const box = document.querySelector(`input[name="${chip.dataset.filter}"][value="${CSS.escape(chip.dataset.value)}"]`);
      if (!box) return;
      box.checked = !box.checked;
      onFilterChange();
    });
  });
  document.getElementById('surprise').addEventListener('click', () => {
    if (!filteredGames.length) return;
    openGame(filteredGames[Math.floor(Math.random() * filteredGames.length)]);
  });
  document.getElementById('hits').addEventListener('click', event => {
    if (event.target.closest('[data-clear]')) clearAllFilters();
  });
}

function initializeChatCta() {
  const button = document.getElementById('chat-cta');
  if (!button) return;

  button.addEventListener('click', () => {
    const text = document.getElementById('search-input')?.value.trim() || '';
    window.location.href = text
      ? `chat.html?q=${encodeURIComponent(text)}`
      : 'chat.html';
  });
}



function setupSearchBox() {
  const searchBox = document.getElementById('search-box');
  const input = createElement('input', {
    type: 'search',
    id: 'search-input',
    placeholder: 'Buscar un juego…',
    'aria-label': 'Buscar un juego'
  });
  searchBox.appendChild(input);
  input.addEventListener('input', debounce(onFilterChange, 300));
}

function setupSorting() {
  const sortContainer = document.getElementById('sort-by');
  const select = createElement('select', {
    id: 'sort-select',
    name: 'sort-by'
  });

  const options = [
    { value: 'name', text: 'Nombre (A-Z)' },
    { value: 'rank', text: 'Ranking en BGG' },
    { value: 'rating', text: 'Mejor valorados' },
    { value: 'numowned', text: 'Más populares' },
    { value: 'numrated', text: 'Más votados' }
  ];

  options.forEach(({ value, text }) => {
    const option = createElement('option', { value }, text);
    select.appendChild(option);
  });

  sortContainer.appendChild(select);
  select.addEventListener('change', onFilterChange);
}

function setupFilters() {
  setupCategoriesFilter();
  setupMechanicsFilter();
  setupPlayersFilter();
  setupWeightFilter();
  setupPlayingTimeFilter();
  setupMinAgeFilter();
  setupPreviousPlayersFilter();
  setupNumPlaysFilter();
  setupWishlistFilter();
  setupClearAllButton();

  // Ensure player sub-options are hidden initially
  hideAllPlayerSubOptions();

  // Ensure "Any" is checked by default for players filter
  ensurePlayerAnyIsSelected();
}

function hideAllPlayerSubOptions() {
  const allPlayerLabels = document.querySelectorAll('#facet-players label.filter-item[data-level]');
  allPlayerLabels.forEach(label => {
    const level = parseInt(label.dataset.level, 10);
    if (level > 0) {
      label.style.display = 'none';
    }
  });
}

function ensurePlayerAnyIsSelected() {
  const playersContainer = document.getElementById('facet-players');
  if (!playersContainer) return;

  const anyInput = playersContainer.querySelector('input[value="any"]');
  if (anyInput && !anyInput.checked) {
    anyInput.checked = true;
  }

  // Make sure all sub-options are hidden when "Any" is selected
  hideAllPlayerSubOptions();
}

function setupCategoriesFilter() {
  const categoryCounts = {};
  allGames.forEach(game => {
    game.categories.forEach(cat => {
      categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;
    });
  });

  const sortedCategories = Object.keys(categoryCounts).sort();
  const items = sortedCategories.map(cat => ({
    label: cat,
    value: cat,
    count: categoryCounts[cat]
  }));

  // Only create the filter if there are categories
  if (items.length > 0) {
    createRefinementFilter('facet-categories', 'Categorías', items, 'categories');
  } else {
    // Hide the filter container if no items
    const container = document.getElementById('facet-categories');
    if (container) {
      container.style.display = 'none';
    }
  }
}

function setupMechanicsFilter() {
  const mechanicCounts = {};
  allGames.forEach(game => {
    game.mechanics.forEach(mech => {
      mechanicCounts[mech] = (mechanicCounts[mech] || 0) + 1;
    });
  });

  const sortedMechanics = Object.keys(mechanicCounts).sort();
  const items = sortedMechanics.map(mech => ({
    label: mech,
    value: mech,
    count: mechanicCounts[mech]
  }));

  // Only create the filter if there are mechanics
  if (items.length > 0) {
    createRefinementFilter('facet-mechanics', 'Mecánicas', items, 'mechanics');
  } else {
    // Hide the filter container if no items
    const container = document.getElementById('facet-mechanics');
    if (container) {
      container.style.display = 'none';
    }
  }
}

function setupPlayersFilter() {
  const playerCounts = new Set();
  allGames.forEach(game => {
    game.players.forEach(([count, type]) => {
      if (type === 'not recommended') return;

      const { min, max } = parsePlayerCount(count);
      if (min > 0) {
        const upper = isFinite(max) ? max : min;
        for (let i = min; i <= upper; i++) {
          playerCounts.add(i);
        }
      }
    });
  });

  const sortedPlayers = Array.from(playerCounts).sort((a, b) => a - b);

  const playerItems = [{
    label: 'Cualquiera',
    value: 'any',
    default: true,
    count: allGames.length,
    level: 0
  }];

  // Add main player count options and their sub-options
  sortedPlayers.forEach(p => {
    const mainCount = allGames.filter(game => {
      return game.players.some(([playerCount, type]) => {
        if (type === 'not recommended') return false;
        const { min, max } = parsePlayerCount(playerCount);
        return p >= min && p <= max;
      });
    }).length;

    // Main player count option
    playerItems.push({
      label: `${p} jugador${p === 1 ? '' : 'es'}`,
      value: p.toString(),
      count: mainCount,
      level: 0
    });

    // Sub-options for different recommendation types
    const recommendationTypes = ['best', 'recommended', 'expansion'];
    recommendationTypes.forEach(recType => {
      const typeCount = allGames.filter(game => {
        return game.players.some(([playerCount, type]) => {
          if (type !== recType) return false;
          const { min, max } = parsePlayerCount(playerCount);
          return p >= min && p <= max;
        });
      }).length;

      if (typeCount > 0) {
        const typeLabel = recType === 'best' ? 'Ideal con' :
          recType === 'recommended' ? 'Recomendado con' :
            'Con expansión,';

        playerItems.push({
          label: `${typeLabel} ${p}`,
          value: `${p}-${recType}`,
          count: typeCount,
          level: 1,
          parentValue: p.toString()
        });
      }
    });
  });

  createRefinementFilter('facet-players', 'Jugadores', playerItems, 'players', true);
}

function setupWeightFilter() {
  const weightCounts = {};
  allGames.forEach(game => {
    if (game.weight) {
      const name = getComplexityName(game.weight);
      if (name) {
        weightCounts[name] = (weightCounts[name] || 0) + 1;
      }
    }
  });

  const items = CONFIG.COMPLEXITY_NAMES.map(name => ({
    label: WEIGHT_LABELS[name],
    value: name,
    count: weightCounts[name] || 0
  }));

  // Check if all items have zero count (effectively empty filter)
  const hasAnyItems = items.some(item => item.count > 0);
  if (hasAnyItems) {
    createRefinementFilter('facet-weight', 'Dificultad', items, 'weight');
  } else {
    // Hide the filter container if no items have counts
    const container = document.getElementById('facet-weight');
    if (container) {
      container.style.display = 'none';
    }
  }
}

function setupPlayingTimeFilter() {
  const timeCounts = {};
  allGames.forEach(game => {
    if (game.playing_time) {
      timeCounts[game.playing_time] = (timeCounts[game.playing_time] || 0) + 1;
    }
  });

  const items = CONFIG.PLAYING_TIMES.map(time => ({
    label: TIME_LABELS[time],
    value: time,
    count: timeCounts[time] || 0
  }));

  // Check if all items have zero count (effectively empty filter)
  const hasAnyItems = items.some(item => item.count > 0);
  if (hasAnyItems) {
    createRefinementFilter('facet-playing-time', 'Duración', items, 'playing_time');
  } else {
    // Hide the filter container if no items have counts
    const container = document.getElementById('facet-playing-time');
    if (container) {
      container.style.display = 'none';
    }
  }
}

function setupMinAgeFilter() {
  const ageRanges = [{
    label: 'Cualquiera',
    min: 0,
    max: 100,
    default: true
  }, {
    label: 'Menos de 5 años',
    min: 0,
    max: 4
  }, {
    label: 'Menos de 7 años',
    min: 0,
    max: 6
  }, {
    label: 'Menos de 9 años',
    min: 0,
    max: 8
  }, {
    label: 'Menos de 11 años',
    min: 0,
    max: 10
  }, {
    label: 'Menos de 13 años',
    min: 0,
    max: 12
  }, {
    label: 'Menos de 15 años',
    min: 0,
    max: 14
  }, {
    label: '15 o más',
    min: 15,
    max: 100
  }];

  const items = ageRanges.map(range => {
    const count = allGames.filter(game => {
      if (range.default) return true;
      return game.min_age >= range.min && game.min_age <= range.max;
    }).length;
    return {
      ...range,
      count: range.default ? allGames.length : count
    };
  });

  createRefinementFilter('facet-min-age', 'Edad mínima', items, 'min_age', true);
}

// Guests from a single game night would bury the people who actually play here.
function frequentPlayers(games, minGames = 5) {
  const counts = {};
  games.forEach(game => {
    game.previous_players.forEach(player => {
      counts[player] = (counts[player] || 0) + 1;
    });
  });
  return Object.entries(counts)
    .filter(([, count]) => count >= minGames)
    .sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b));
}

function setupPreviousPlayersFilter() {
  const items = frequentPlayers(allGames)
    .map(([player, count]) => ({ label: player, value: player, count }));

  // Only create the filter if there are previous players
  if (items.length > 0) {
    createRefinementFilter('facet-previous-players', 'Ya lo jugaron', items, 'previous_players');
  } else {
    // Hide the filter container if no items
    const container = document.getElementById('facet-previous-players');
    if (container) {
      container.style.display = 'none';
    }
  }
}

function setupWishlistFilter() {
  const count = allGames.filter(game => game.tags.includes('wanttoplay')).length;
  if (!count) {
    document.getElementById('facet-tags').style.display = 'none';
    document.querySelector('.chip[data-filter="tags"]').hidden = true;
    return;
  }
  createRefinementFilter('facet-tags', 'Pendientes', [{ label: 'Quiero jugar', value: 'wanttoplay', count }], 'tags');
}

function setupNumPlaysFilter() {
  const playRanges = [{
    label: 'Cualquiera',
    min: 0,
    max: 9999,
    default: true
  }, {
    label: 'Sin estrenar',
    min: 0,
    max: 0
  }, {
    label: '1 a 5',
    min: 1,
    max: 5
  }, {
    label: '6 a 10',
    min: 6,
    max: 10
  }, {
    label: '11 o más',
    min: 11,
    max: 9999
  }];

  const items = playRanges.map(range => {
    const count = allGames.filter(game => {
      if (range.default) return true;
      return game.numplays >= range.min && game.numplays <= range.max;
    }).length;
    return {
      ...range,
      count: range.default ? allGames.length : count
    };
  });

  createRefinementFilter('facet-numplays', 'Partidas jugadas', items, 'numplays', true);
}

function matchesOption(label, term) {
  const fold = text => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  return fold(label).includes(fold(term.trim()));
}

function addOptionSearch(content, title) {
  const search = createElement('input', {
    type: 'search',
    className: 'option-search',
    placeholder: 'Buscar en la lista…',
    'aria-label': `Buscar en ${title}`
  });
  search.addEventListener('input', () => {
    content.querySelectorAll('.filter-item').forEach(item => {
      const label = item.querySelector('.filter-label').textContent;
      item.classList.toggle('no-match', !matchesOption(label, search.value));
    });
  });
  content.prepend(search);
}

function createRefinementFilter(facetId, title, items, attributeName, isRadio = false) {
  const container = document.getElementById(facetId);
  if (!container) return;

  // Create filter dropdown structure manually
  const template = document.getElementById('filter-item-template');
  const filterItemsHtml = items.map(item => {
    const value = (typeof item === 'object' && item.value !== undefined) ? item.value : (typeof item === 'object' && item.min !== undefined ? `${item.min}-${item.max}` : item);
    const label = (typeof item === 'object' && item.label !== undefined) ? item.label : item;
    const count = (typeof item === 'object' && item.count !== undefined) ? item.count : null;
    const checked = (isRadio && typeof item === 'object' && item.default) ? 'checked' : '';
    const inputType = isRadio ? 'radio' : 'checkbox';
    const level = (typeof item === 'object' && item.level !== undefined) ? item.level : 0;
    const parentValue = (typeof item === 'object' && item.parentValue !== undefined) ? item.parentValue : '';

    const clone = template.content.cloneNode(true);
    const labelEl = clone.querySelector('.filter-item');
    const input = clone.querySelector('input');
    const span = clone.querySelector('.filter-label');
    const countEl = clone.querySelector('.facet-count');

    input.type = inputType;
    input.name = attributeName;
    input.value = value;
    if (checked) input.checked = true;
    span.textContent = label;

    // Add level and parent attributes for hierarchical structure
    if (level > 0) {
      labelEl.setAttribute('data-level', level);
      labelEl.setAttribute('data-parent-value', parentValue);
      labelEl.style.display = 'none'; // Initially hide sub-options
    }

    if (count !== null) {
      countEl.textContent = count;
      countEl.style.display = 'inline';
    } else {
      countEl.style.display = 'none';
    }

    return labelEl.outerHTML;
  }).join('');

  const dropdownTemplate = document.getElementById('filter-dropdown-template');
  const clone = dropdownTemplate.content.cloneNode(true);
  const details = clone.querySelector('details');
  details.id = facetId;
  clone.querySelector('.filter-title').textContent = title;
  clone.querySelector('.filter-dropdown-content').innerHTML = filterItemsHtml;
  if (!isRadio && items.length > 15) {
    addOptionSearch(details.querySelector('.filter-dropdown-content'), title);
  }
  container.replaceWith(clone);

  const newContainer = document.getElementById(facetId);
  if (newContainer) {
    if (newContainer.tagName === 'DETAILS') {
      newContainer.open = false;
    }
    newContainer.addEventListener('change', (event) => {
      if (event.target.tagName === 'INPUT' && event.target.type !== 'search') {
        if (attributeName === 'players') {
          const selectedValue = event.target.value;
          const allPlayerLabels = newContainer.querySelectorAll('label.filter-item[data-level]');

          // First, hide all sub-options
          allPlayerLabels.forEach(label => {
            const level = parseInt(label.dataset.level, 10);
            if (level > 0) {
              label.style.display = 'none';
            }
          });

          // Show sub-options based on selection
          if (selectedValue !== 'any') {
            let parentValue;
            if (selectedValue.includes('-')) {
              // A sub-option is selected - get its parent value
              parentValue = selectedValue.split('-')[0];
            } else {
              // A main player count is selected
              parentValue = selectedValue;
            }

            // Show all sub-options for this parent value
            allPlayerLabels.forEach(label => {
              const level = parseInt(label.dataset.level, 10);
              if (level > 0 && label.dataset.parentValue === parentValue) {
                label.style.display = 'flex';
              }
            });
          }
        }
        onFilterChange();
      }
    });

  }
}

function updateClearButtonVisibility(filters) {
  const activeCount = [
    filters.selectedPlayerFilter && filters.selectedPlayerFilter !== 'any',
    filters.selectedPlayingTime?.length,
    filters.selectedWeight?.length,
    filters.selectedCategories?.length,
    filters.selectedMechanics?.length,
    filters.selectedPreviousPlayers?.length,
    filters.selectedTags?.length,
    filters.selectedMinAge,
    filters.selectedNumPlays
  ].filter(Boolean).length;

  const badge = document.getElementById('filter-count');
  badge.textContent = activeCount;
  badge.hidden = activeCount === 0;
  document.getElementById('clear-quick').hidden = activeCount === 0 && !filters.query;

  const players = (filters.selectedPlayerFilter || 'any').split('-')[0];
  document.querySelectorAll('.chip[data-players]').forEach(chip => {
    chip.setAttribute('aria-pressed', String(chip.dataset.players === players));
  });
  const chipSelections = {
    playing_time: filters.selectedPlayingTime,
    mechanics: filters.selectedMechanics,
    tags: filters.selectedTags
  };
  document.querySelectorAll('.chip[data-filter]').forEach(chip => {
    chip.setAttribute('aria-pressed', String(!!chipSelections[chip.dataset.filter]?.includes(chip.dataset.value)));
  });
}

function updateFilterActiveStates(filters) {
  // Update categories filter
  const categoriesFilter = document.getElementById('facet-categories');
  if (categoriesFilter) {
    if (filters.selectedCategories && filters.selectedCategories.length > 0) {
      categoriesFilter.classList.add('filter-active');
    } else {
      categoriesFilter.classList.remove('filter-active');
    }
  }

  // Update mechanics filter
  const mechanicsFilter = document.getElementById('facet-mechanics');
  if (mechanicsFilter) {
    if (filters.selectedMechanics && filters.selectedMechanics.length > 0) {
      mechanicsFilter.classList.add('filter-active');
    } else {
      mechanicsFilter.classList.remove('filter-active');
    }
  }

  // Update players filter
  const playersFilter = document.getElementById('facet-players');
  if (playersFilter) {
    if (filters.selectedPlayerFilter && filters.selectedPlayerFilter !== 'any') {
      playersFilter.classList.add('filter-active');
    } else {
      playersFilter.classList.remove('filter-active');
    }
  }

  // Update weight filter
  const weightFilter = document.getElementById('facet-weight');
  if (weightFilter) {
    if (filters.selectedWeight && filters.selectedWeight.length > 0) {
      weightFilter.classList.add('filter-active');
    } else {
      weightFilter.classList.remove('filter-active');
    }
  }

  // Update playing time filter
  const playingTimeFilter = document.getElementById('facet-playing-time');
  if (playingTimeFilter) {
    if (filters.selectedPlayingTime && filters.selectedPlayingTime.length > 0) {
      playingTimeFilter.classList.add('filter-active');
    } else {
      playingTimeFilter.classList.remove('filter-active');
    }
  }

  // Update min age filter
  const minAgeFilter = document.getElementById('facet-min-age');
  if (minAgeFilter) {
    if (filters.selectedMinAge !== null) {
      minAgeFilter.classList.add('filter-active');
    } else {
      minAgeFilter.classList.remove('filter-active');
    }
  }

  // Update previous players filter
  const prevPlayersFilter = document.getElementById('facet-previous-players');
  if (prevPlayersFilter) {
    if (filters.selectedPreviousPlayers && filters.selectedPreviousPlayers.length > 0) {
      prevPlayersFilter.classList.add('filter-active');
    } else {
      prevPlayersFilter.classList.remove('filter-active');
    }
  }

  document.getElementById('facet-tags')?.classList.toggle('filter-active', !!filters.selectedTags?.length);

  // Update number of plays filter
  const numPlaysFilter = document.getElementById('facet-numplays');
  if (numPlaysFilter) {
    if (filters.selectedNumPlays !== null) {
      numPlaysFilter.classList.add('filter-active');
    } else {
      numPlaysFilter.classList.remove('filter-active');
    }
  }
}

function getFiltersFromURL() {
  const params = new URLSearchParams(window.location.search);
  const minAgeParam = params.get('min_age');
  const numPlaysParam = params.get('numplays');

  return {
    query: params.get('q') || '',
    selectedCategories: params.get('categories')?.split(',').filter(Boolean) || [],
    selectedMechanics: params.get('mechanics')?.split(',').filter(Boolean) || [],
    selectedPlayerFilter: params.get('players') || 'any',
    selectedWeight: params.get('weight')?.split(',').filter(Boolean) || [],
    selectedPlayingTime: params.get('playing_time')?.split(',').filter(Boolean) || [],
    selectedPreviousPlayers: params.get('previous_players')?.split(',').filter(Boolean) || [],
    selectedTags: params.get('tags')?.split(',').filter(Boolean) || [],
    selectedMinAge: minAgeParam ? { min: Number(minAgeParam.split('-')[0]), max: Number(minAgeParam.split('-')[1]) } : null,
    selectedNumPlays: numPlaysParam ? { min: Number(numPlaysParam.split('-')[0]), max: Number(numPlaysParam.split('-')[1]) } : null,
    sortBy: params.get('sort') || 'name',
    page: Number(params.get('page')) || 1
  };
}

function getFiltersFromUI() {
  const query = document.getElementById('search-input')?.value.toLowerCase().trim() || '';
  const selectedCategories = getSelectedValues('categories');
  const selectedMechanics = getSelectedValues('mechanics');
  const selectedPlayerFilter = document.querySelector('input[name="players"]:checked')?.value || 'any';
  const selectedWeight = getSelectedValues('weight');
  const selectedPlayingTime = getSelectedValues('playing_time');
  const selectedPreviousPlayers = getSelectedValues('previous_players');
  const selectedTags = getSelectedValues('tags');
  const selectedMinAge = getSelectedRange('min_age');
  const selectedNumPlays = getSelectedRange('numplays');
  const sortBy = document.getElementById('sort-select')?.value || 'name';

  return {
    query,
    selectedCategories,
    selectedMechanics,
    selectedPlayerFilter,
    selectedWeight,
    selectedPlayingTime,
    selectedPreviousPlayers,
    selectedTags,
    selectedMinAge,
    selectedNumPlays,
    sortBy,
    page: currentPage
  };
}

function updateURLWithFilters(filters) {
  const params = new URLSearchParams();

  if (filters.query) params.set('q', filters.query);
  if (filters.selectedCategories?.length) params.set('categories', filters.selectedCategories.join(','));
  if (filters.selectedMechanics?.length) params.set('mechanics', filters.selectedMechanics.join(','));
  if (filters.selectedPlayerFilter && filters.selectedPlayerFilter !== 'any') params.set('players', filters.selectedPlayerFilter);
  if (filters.selectedWeight?.length) params.set('weight', filters.selectedWeight.join(','));
  if (filters.selectedPlayingTime?.length) params.set('playing_time', filters.selectedPlayingTime.join(','));
  if (filters.selectedPreviousPlayers?.length) params.set('previous_players', filters.selectedPreviousPlayers.join(','));
  if (filters.selectedTags?.length) params.set('tags', filters.selectedTags.join(','));
  if (filters.selectedMinAge) params.set('min_age', `${filters.selectedMinAge.min}-${filters.selectedMinAge.max}`);
  if (filters.selectedNumPlays) params.set('numplays', `${filters.selectedNumPlays.min}-${filters.selectedNumPlays.max}`);
  if (filters.sortBy && filters.sortBy !== 'name') params.set('sort', filters.sortBy);
  if (filters.page && filters.page > 1) params.set('page', filters.page);

  const newUrl = `${window.location.pathname}?${params.toString()}`;
  history.replaceState(filters, '', newUrl);
}

function updateUIFromState(state) {
  document.getElementById('search-input').value = state.query;

  document.querySelectorAll('input[type="checkbox"]').forEach(cb => cb.checked = false);

  const checkboxFilters = {
    'categories': state.selectedCategories,
    'mechanics': state.selectedMechanics,
    'weight': state.selectedWeight,
    'playing_time': state.selectedPlayingTime,
    'previous_players': state.selectedPreviousPlayers,
    'tags': state.selectedTags,
  };

  for (const name in checkboxFilters) {
    const values = checkboxFilters[name];
    if (values?.length) {
      values.forEach(value => {
        const cb = document.querySelector(`input[type="checkbox"][name="${name}"][value="${CSS.escape(value)}"]`);
        if (cb) cb.checked = true;
      });
    }
  }

  const playerRadio = document.querySelector(`input[name="players"][value="${state.selectedPlayerFilter}"]`);
  if (playerRadio) playerRadio.checked = true;

  // Always handle player filter sub-options visibility
  const allPlayerLabels = document.querySelectorAll('#facet-players label.filter-item[data-level]');

  if (state.selectedPlayerFilter && state.selectedPlayerFilter !== 'any') {
    if (state.selectedPlayerFilter.includes('-')) {
      // A sub-option is selected - show all sub-options for the same parent
      const parentValue = state.selectedPlayerFilter.split('-')[0];
      allPlayerLabels.forEach(label => {
        const level = parseInt(label.dataset.level, 10);
        if (level > 0) {
          label.style.display = label.dataset.parentValue === parentValue ? 'flex' : 'none';
        }
      });
    } else {
      // A main player count is selected - show its sub-options
      const mainValue = state.selectedPlayerFilter;
      allPlayerLabels.forEach(label => {
        const level = parseInt(label.dataset.level, 10);
        if (level > 0) {
          label.style.display = label.dataset.parentValue === mainValue ? 'flex' : 'none';
        }
      });
    }
  } else {
    // Hide all sub-options when "any" is selected
    allPlayerLabels.forEach(label => {
      const level = parseInt(label.dataset.level, 10);
      if (level > 0) {
        label.style.display = 'none';
      }
    });
  }

  const minAgeValue = state.selectedMinAge ? `${state.selectedMinAge.min}-${state.selectedMinAge.max}` : '0-100';
  const minAgeRadio = document.querySelector(`input[name="min_age"][value="${minAgeValue}"]`);
  if (minAgeRadio) minAgeRadio.checked = true;

  const numPlaysValue = state.selectedNumPlays ? `${state.selectedNumPlays.min}-${state.selectedNumPlays.max}` : '0-9999';
  const numPlaysRadio = document.querySelector(`input[name="numplays"][value="${numPlaysValue}"]`);
  if (numPlaysRadio) numPlaysRadio.checked = true;

  document.getElementById('sort-select').value = state.sortBy;
  currentPage = state.page;
}

function onFilterChange(resetPage = true) {
  const state = getFiltersFromUI();
  if (resetPage) {
    state.page = 1;
    currentPage = 1;
  }
  updateURLWithFilters(state);
  applyFiltersAndSort(state);
  updateResults();
  updateStats();
}

function setupClearAllButton() {
  const clearContainer = document.getElementById('clear-all');
  const button = createElement('button', {
    id: 'clear-filters',
    className: 'clear-button'
  }, 'Borrar filtros');
  button.addEventListener('click', clearAllFilters);

  clearContainer.appendChild(button);
  clearContainer.style.display = 'none';
}

function filterGames(gamesToFilter, filters) {
  const {
    query,
    selectedCategories,
    selectedMechanics,
    selectedPlayerFilter,
    selectedWeight,
    selectedPlayingTime,
    selectedPreviousPlayers,
    selectedTags,
    selectedMinAge,
    selectedNumPlays
  } = filters;

  const needle = (query || '').toLowerCase().trim();

  return gamesToFilter.filter(game => {
    if (needle && !game.name.toLowerCase().includes(needle) &&
      !game.description.toLowerCase().includes(needle)) {
      return false;
    }

    if (selectedCategories.length > 0 &&
      !selectedCategories.some(cat => game.categories.includes(cat))) {
      return false;
    }

    if (selectedMechanics.length > 0 &&
      !selectedMechanics.some(mech => game.mechanics.includes(mech))) {
      return false;
    }

    if (selectedPlayerFilter && selectedPlayerFilter !== 'any') {
      // Handle both simple player count (e.g., "2") and detailed format (e.g., "2-best")
      const filterParts = selectedPlayerFilter.split('-');
      const targetPlayers = Number(filterParts[0]);
      const requiredType = filterParts.length > 1 ? filterParts[1] : null;

      if (!isNaN(targetPlayers)) {
        const match = game.players.some(([count, type]) => {
          if (!count || type === 'not recommended') return false;

          // If a specific recommendation type is required, check for it
          if (requiredType && type !== requiredType) return false;

          const parsed = parsePlayerCount(count);
          if (parsed.open) {
            return targetPlayers === parsed.min;
          }
          return targetPlayers >= parsed.min && targetPlayers <= parsed.max;
        });

        if (!match) {
          return false;
        }
      }
    }

    if (selectedWeight.length > 0) {
      const gameWeightName = getComplexityName(game.weight);
      if (!gameWeightName || !selectedWeight.includes(gameWeightName)) {
        return false;
      }
    }

    if (selectedPlayingTime.length > 0 && !selectedPlayingTime.includes(game.playing_time)) {
      return false;
    }

    if (selectedPreviousPlayers.length > 0 &&
      !selectedPreviousPlayers.some(player => game.previous_players.includes(player))) {
      return false;
    }

    if (selectedTags?.length && !selectedTags.some(tag => game.tags.includes(tag))) {
      return false;
    }

    if (selectedMinAge && (game.min_age < selectedMinAge.min || game.min_age > selectedMinAge.max)) {
      return false;
    }

    if (selectedNumPlays && (game.numplays < selectedNumPlays.min || game.numplays > selectedNumPlays.max)) {
      return false;
    }

    return true;
  });
}

function updateCountsInDOM(facetId, counts, showZero = false) {
  const facetContainer = document.getElementById(facetId);
  if (!facetContainer) return;

  const filterItems = facetContainer.querySelectorAll('.filter-item');
  filterItems.forEach(item => {
    const input = item.querySelector('input');
    if (!input) return;

    const value = input.value;
    const countSpan = item.querySelector('.facet-count');

    if (countSpan) {
      const newCount = counts[value] || 0;
      countSpan.textContent = newCount;

      // Special handling for player filter hierarchical structure
      if (facetId === 'facet-players') {
        const level = parseInt(item.dataset.level, 10) || 0;

        if (level > 0) {
          // This is a sub-option - show if:
          // 1. Its parent is selected, OR
          // 2. Any sub-option with the same parent is selected, OR
          // 3. This specific sub-option is selected
          const parentValue = item.dataset.parentValue;
          const parentInput = facetContainer.querySelector(`input[value="${parentValue}"]`);
          const anyInput = facetContainer.querySelector(`input[value="any"]`);

          // Check if any sub-option with the same parent is selected
          const anySubOptionSelected = Array.from(facetContainer.querySelectorAll(`input[type="radio"]`))
            .some(radio => radio.checked && radio.value.includes('-') && radio.value.startsWith(parentValue + '-'));

          // Sub-options should be visible if:
          // 1. Their specific parent is selected, OR
          // 2. Any sub-option for this parent is selected
          // AND "Any" is NOT selected
          const shouldShow = ((parentInput && parentInput.checked) || anySubOptionSelected) && !(anyInput && anyInput.checked);

          item.style.display = shouldShow ? 'flex' : 'none';
        } else {
          // This is a main option - show/hide based on count
          if (newCount === 0 && !input.checked && !showZero) {
            item.style.display = 'none';
          } else {
            item.style.display = 'flex';
          }
        }
      } else {
        // Normal handling for other filters
        if (newCount === 0 && !input.checked && !showZero) {
          item.style.display = 'none';
        } else {
          item.style.display = 'flex';
        }
      }
    }
  });
}

function updateAllFilterCounts(filters) {
  const catFilters = {
    ...filters,
    selectedCategories: []
  };
  const gamesForCatCount = filterGames(allGames, catFilters);
  const categoryCounts = {};
  gamesForCatCount.forEach(game => {
    game.categories.forEach(cat => {
      categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;
    });
  });
  updateCountsInDOM('facet-categories', categoryCounts);

  const mechFilters = {
    ...filters,
    selectedMechanics: []
  };
  const gamesForMechCount = filterGames(allGames, mechFilters);
  const mechanicCounts = {};
  gamesForMechCount.forEach(game => {
    game.mechanics.forEach(mech => {
      mechanicCounts[mech] = (mechanicCounts[mech] || 0) + 1;
    });
  });
  updateCountsInDOM('facet-mechanics', mechanicCounts);

  const playerFilters = {
    ...filters,
    selectedPlayerFilter: 'any'
  };
  const gamesForPlayerCount = filterGames(allGames, playerFilters);
  const playerCounts = {};
  document.querySelectorAll('#facet-players input[type="radio"]').forEach(radio => {
    const value = radio.value;
    playerCounts[value] = value === 'any'
      ? gamesForPlayerCount.length
      : filterGames(gamesForPlayerCount, { ...playerFilters, selectedPlayerFilter: value }).length;
  });
  updateCountsInDOM('facet-players', playerCounts, true);

  const weightFilters = {
    ...filters,
    selectedWeight: []
  };
  const gamesForWeightCount = filterGames(allGames, weightFilters);
  const weightCounts = {};
  gamesForWeightCount.forEach(game => {
    if (game.weight) {
      const name = getComplexityName(game.weight);
      if (name) {
        weightCounts[name] = (weightCounts[name] || 0) + 1;
      }
    }
  });
  updateCountsInDOM('facet-weight', weightCounts);

  const playingTimeFilters = {
    ...filters,
    selectedPlayingTime: []
  };
  const gamesForPlayingTimeCount = filterGames(allGames, playingTimeFilters);
  const playingTimeCounts = {};
  gamesForPlayingTimeCount.forEach(game => {
    if (game.playing_time) {
      playingTimeCounts[game.playing_time] = (playingTimeCounts[game.playing_time] || 0) + 1;
    }
  });
  updateCountsInDOM('facet-playing-time', playingTimeCounts);

  const minAgeFilters = {
    ...filters,
    selectedMinAge: null
  };
  const gamesForMinAgeCount = filterGames(allGames, minAgeFilters);
  const minAgeCounts = {};
  document.querySelectorAll('#facet-min-age input[type="radio"]').forEach(radio => {
    const value = radio.value;
    const [min, max] = value.split('-').map(Number);
    if (value === '0-100') {
      minAgeCounts[value] = gamesForMinAgeCount.length;
    } else {
      const count = gamesForMinAgeCount.filter(game => game.min_age >= min && game.min_age <= max).length;
      minAgeCounts[value] = count;
    }
  });
  updateCountsInDOM('facet-min-age', minAgeCounts, true);

  const prevPlayersFilters = {
    ...filters,
    selectedPreviousPlayers: []
  };
  const gamesForPrevPlayersCount = filterGames(allGames, prevPlayersFilters);
  const prevPlayerCounts = {};
  gamesForPrevPlayersCount.forEach(game => {
    game.previous_players.forEach(player => {
      prevPlayerCounts[player] = (prevPlayerCounts[player] || 0) + 1;
    });
  });
  updateCountsInDOM('facet-previous-players', prevPlayerCounts);

  const tagCounts = {};
  filterGames(allGames, { ...filters, selectedTags: [] }).forEach(game => {
    game.tags.forEach(tag => {
      tagCounts[tag] = (tagCounts[tag] || 0) + 1;
    });
  });
  updateCountsInDOM('facet-tags', tagCounts);

  const numPlaysFilters = {
    ...filters,
    selectedNumPlays: null
  };
  const gamesForNumPlaysCount = filterGames(allGames, numPlaysFilters);
  const numPlaysCounts = {};
  document.querySelectorAll('#facet-numplays input[type="radio"]').forEach(radio => {
    const value = radio.value;
    const [min, max] = value.split('-').map(Number);
    if (value === '0-9999') {
      numPlaysCounts[value] = gamesForNumPlaysCount.length;
    } else {
      const count = gamesForNumPlaysCount.filter(game => game.numplays >= min && game.numplays <= max).length;
      numPlaysCounts[value] = count;
    }
  });
  updateCountsInDOM('facet-numplays', numPlaysCounts, true);
}

function applyFiltersAndSort(filters) {
  updateClearButtonVisibility(filters);
  updateFilterActiveStates(filters);
  updateAllFilterCounts(filters);

  filteredGames = filterGames(allGames, filters);

  filteredGames.sort((a, b) => {
    switch (filters.sortBy) {
      case 'name':
        return a.name.localeCompare(b.name);
      case 'rank':
        return (a.rank || 999999) - (b.rank || 999999);
      case 'rating':
        return (b.rating || 0) - (a.rating || 0);
      case 'numowned':
        return (b.numowned || 0) - (a.numowned || 0);
      case 'numrated':
        return (b.usersrated || 0) - (a.usersrated || 0);
      default:
        return 0;
    }
  });
}

function getSelectedValues(name) {
  const checkboxes = document.querySelectorAll(`input[name="${name}"]:checked`);
  return Array.from(checkboxes).map(cb => cb.value);
}

function getSelectedRange(name) {
  const radio = document.querySelector(`input[name="${name}"]:checked`);
  if (!radio || radio.value === '0-100' || radio.value === '0-9999') return null;

  const [min, max] = radio.value.split('-').map(Number);
  return { min, max };
}

function clearAllFilters() {
  history.pushState({}, '', window.location.pathname);
  const state = getFiltersFromURL();
  updateUIFromState(state);
  applyFiltersAndSort(state);
  updateResults();
  updateStats();
}

function updateResults() {
  const container = document.getElementById('hits');
  const startIdx = (currentPage - 1) * GAMES_PER_PAGE;
  const pageGames = filteredGames.slice(startIdx, startIdx + GAMES_PER_PAGE);
  const templateId = pageGames.length ? 'game-grid-template' : 'no-results-template';
  const clone = document.getElementById(templateId).content.cloneNode(true);

  if (pageGames.length) {
    const grid = clone.querySelector('.game-grid');
    pageGames.forEach(game => grid.appendChild(renderGameCard(game)));
  }

  container.replaceChildren(clone);
  updatePagination();
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.appendChild(use);
  return svg;
}

function spec(iconName, text, label) {
  const el = createElement('span', { className: 'spec' });
  el.appendChild(icon(iconName));
  el.append(createElement('span', { className: 'visually-hidden' }, label), text);
  return el;
}

function weightPips(weight) {
  const name = getComplexityName(weight);
  if (!name) return null;
  const level = CONFIG.COMPLEXITY_NAMES.indexOf(name) + 1;
  const el = createElement('span', { className: 'spec pips-spec' });
  const pips = createElement('span', { className: 'pips', 'aria-hidden': 'true' });
  for (let i = 1; i <= 5; i++) {
    pips.appendChild(createElement('i', i <= level ? { className: 'on' } : {}));
  }
  el.append(pips, WEIGHT_LABELS[name]);
  return el;
}

function renderGameCard(game) {
  const card = createElement('button', { type: 'button', className: 'game-card', 'aria-haspopup': 'dialog' });

  const shelf = createElement('span', { className: 'shelf' });
  shelf.appendChild(createElement('img', {
    className: 'game-image', src: game.image || '', alt: '', loading: 'lazy'
  }));

  const name = createElement('span', { className: 'game-name' });
  name.innerHTML = highlightText(game.name, getCurrentSearchQuery());

  const specs = createElement('span', { className: 'specs' });
  const players = formatPlayerCountShort(game.players);
  if (players) specs.appendChild(spec('meeple', players, 'Jugadores: '));
  if (game.playing_time) specs.appendChild(spec('clock', TIME_LABELS[game.playing_time] || game.playing_time, 'Duración: '));
  const pips = weightPips(game.weight);
  if (pips) specs.appendChild(pips);

  const label = createElement('span', { className: 'game-label' });
  label.append(name, specs);
  card.append(shelf, label);
  card.addEventListener('click', () => openGame(game));
  return card;
}

function openGame(game) {
  const sheet = document.getElementById('game-sheet');
  const color = game.color || '80, 90, 100';
  const [r, g, b] = color.split(',').map(Number);
  const head = document.getElementById('sheet-head');
  head.style.backgroundColor = `rgb(${color})`;
  head.style.color = (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.55 ? '#000' : '#fff';

  const image = document.getElementById('sheet-image');
  image.src = game.image || '';
  document.getElementById('sheet-title').textContent = game.name;

  const best = game.players.filter(([, type]) => type === 'best').map(([count]) => count);
  const facts = [
    ['Jugadores', formatPlayerCountShort(game.players)],
    ['Ideal con', best.join(', ')],
    ['Duración', TIME_LABELS[game.playing_time] || game.playing_time],
    ['Dificultad', game.weight ? `${WEIGHT_LABELS[getComplexityName(game.weight)]} (${game.weight.toFixed(1)} de 5)` : ''],
    ['Edad', game.min_age ? `${game.min_age} años o más` : ''],
    ['Partidas', game.numplays ? String(game.numplays) : 'Sin estrenar'],
    ['Nota en BGG', game.rating ? `${Number(game.rating).toFixed(1)} de 10` : ''],
    ['Ranking en BGG', game.rank ? `#${game.rank}` : '']
  ];
  document.getElementById('sheet-facts').replaceChildren(...facts.filter(([, value]) => value).map(([term, value]) => {
    const item = createElement('div');
    item.append(createElement('dt', {}, term), createElement('dd', {}, value));
    return item;
  }));

  const description = document.getElementById('sheet-description');
  description.textContent = decodeEntities(game.description || '');
  description.classList.add('clamped');
  document.getElementById('sheet-more').textContent = 'Leer más';

  const expansions = game.expansions || [];
  document.getElementById('sheet-expansions-section').hidden = expansions.length === 0;
  document.getElementById('sheet-expansions').replaceChildren(...expansions.map(exp => createElement('a', {
    className: 'tag-chip', href: `https://boardgamegeek.com/boardgame/${exp.id}`, target: '_blank', rel: 'noopener'
  }, exp.name)));

  document.getElementById('sheet-tags').replaceChildren(...[...game.categories, ...game.mechanics]
    .map(tag => createElement('span', { className: 'tag-chip' }, tag)));

  document.getElementById('sheet-bgg').href = `https://boardgamegeek.com/boardgame/${game.id}`;
  const params = new URLSearchParams({ bgg_id: game.id, name: game.name });
  document.getElementById('sheet-ask').href = `chat.html?${params}`;
  params.set('mode', 'teach');
  document.getElementById('sheet-teach').href = `chat.html?${params}`;

  sheet.showModal();
  sheet.querySelector('.sheet-scroll').scrollTop = 0;
  document.getElementById('sheet-more').hidden = description.scrollHeight <= description.clientHeight + 1;
}




function formatPlayerCountShort(players) {
  const counts = players
    .filter(([, type]) => type !== 'not recommended')
    .map(([count]) => parseInt(count, 10))
    .filter(n => n > 0);
  if (!counts.length) return '';
  const min = Math.min(...counts);
  const max = Math.max(...counts);
  return min === max ? String(min) : `${min}-${max}`;
}


function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// BGG descriptions can carry HTML entities; a detached textarea decodes them without running markup.
function decodeEntities(text) {
  const area = document.createElement('textarea');
  area.innerHTML = text;
  return area.value;
}


function getComplexityName(score) {
  if (isNaN(score) || score <= 0) return '';
  if (score < CONFIG.COMPLEXITY_THRESHOLDS[0]) return CONFIG.COMPLEXITY_NAMES[0];
  if (score < CONFIG.COMPLEXITY_THRESHOLDS[1]) return CONFIG.COMPLEXITY_NAMES[1];
  if (score < CONFIG.COMPLEXITY_THRESHOLDS[2]) return CONFIG.COMPLEXITY_NAMES[2];
  if (score < CONFIG.COMPLEXITY_THRESHOLDS[3]) return CONFIG.COMPLEXITY_NAMES[3];
  return CONFIG.COMPLEXITY_NAMES[4];
}


function highlightText(text, query) {
  if (!query || query.length < 2) return escapeHtml(text);
  const safeQuery = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.split(new RegExp(`(${safeQuery})`, 'gi'))
    .map((part, i) => i % 2 ? `<strong class="highlight">${escapeHtml(part)}</strong>` : escapeHtml(part))
    .join('');
}


function getCurrentSearchQuery() {
  const searchInput = document.getElementById('search-input');
  return searchInput ? searchInput.value.toLowerCase().trim() : '';
}

function updateStats() {
  const statsContainer = document.getElementById('stats');
  const totalGames = filteredGames.length;
  const totalAllGames = allGames.length;

  let statsText = `${totalGames.toLocaleString()}`;
  if (totalGames !== totalAllGames) {
    statsText += ` de ${totalAllGames.toLocaleString()}`;
  }
  statsContainer.textContent = `${statsText} juegos`;
  document.getElementById('filter-apply').textContent = `Ver ${totalGames} juegos`;
}

function createPaginationButton(page, text, isCurrent = false) {
  const template = document.getElementById('pagination-button-template');
  const clone = template.content.cloneNode(true);
  const button = clone.querySelector('.pagination-btn');

  button.textContent = text || page;
  button.onclick = () => goToPage(page);

  if (isCurrent) {
    button.className += ' current';
  }

  return button;
}

function createPaginationEllipsis() {
  const template = document.getElementById('pagination-ellipsis-template');
  const clone = template.content.cloneNode(true);
  return clone.querySelector('span');
}

function updatePagination() {
  const container = document.getElementById('pagination');
  const totalPages = Math.ceil(filteredGames.length / GAMES_PER_PAGE);

  if (totalPages <= 1) {
    container.innerHTML = '';
    return;
  }

  const template = document.getElementById('pagination-template');
  const clone = template.content.cloneNode(true);
  const paginationDiv = clone.querySelector('.pagination');

  // Clear existing content
  paginationDiv.innerHTML = '';

  if (currentPage > 1) {
    paginationDiv.appendChild(createPaginationButton(currentPage - 1, 'Anterior'));
  }

  const startPage = Math.max(1, currentPage - 2);
  const endPage = Math.min(totalPages, currentPage + 2);

  if (startPage > 1) {
    paginationDiv.appendChild(createPaginationButton(1));
    if (startPage > 2) paginationDiv.appendChild(createPaginationEllipsis());
  }

  for (let i = startPage; i <= endPage; i++) {
    const isCurrentPage = i === currentPage;
    paginationDiv.appendChild(createPaginationButton(i, i, isCurrentPage));
  }

  if (endPage < totalPages) {
    if (endPage < totalPages - 1) paginationDiv.appendChild(createPaginationEllipsis());
    paginationDiv.appendChild(createPaginationButton(totalPages));
  }

  if (currentPage < totalPages) {
    paginationDiv.appendChild(createPaginationButton(currentPage + 1, 'Siguiente'));
  }

  container.innerHTML = '';
  container.appendChild(clone);
}

function goToPage(page) {
  currentPage = page;
  const state = getFiltersFromUI();
  updateURLWithFilters(state);
  updateResults();
  window.scrollTo({
    top: 0,
    behavior: 'smooth'
  });
}

function debounce(func, wait) {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
}








function init(settings) {
  console.log('Initializing GameCache SQLite app...');
  initializeDatabase(settings);
}

loadINI('./config.ini', function (settings) {
  console.log('Settings loaded:', settings);
  init(settings);
});
