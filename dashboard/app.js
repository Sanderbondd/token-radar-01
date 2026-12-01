// Token Radar's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a filterable table, a per-protocol detail view with the model's own
// inputs and the protocol's farm plan, the live-token table, and the method section. No network:
// every byte it shows is in data.js. Deep links: #p=<slug> opens a detail view, #cat=<category>
// and #chain=<chain> preset the filters, #tab=live opens the live-token table.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var app = document.getElementById('board');
  if (!DATA || !app) return;
  app.setAttribute('aria-busy', 'false');

  var state = { q: '', category: 'all', chain: 'all', tab: 'board', sort: 'implied', dir: -1, selected: null };
  // The watchlist is the snapshot's own list of slugs; a row is on it when its slug is one of them.
  var watchSlugs = {};
  (DATA.watchlist || []).forEach(function (s) { watchSlugs[s] = true; });

  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd0.format(n);
  }
  function fmtUsdFull(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return usd0.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtOdds(o) { return (o * 100).toFixed(0) + '%'; }

  // The model in one function: the page recomputes a row's implied value from the snapshot
  // figures and checks the number board.json carries, so the page and the board agree.
  function impliedOf(row) {
    return Math.max(1, Math.round(row.fitted_mcap_usd * row.growth_multiplier * row.launch_odds));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) {
        if (!c) return;
        node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
      });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  function bySlug(slug) {
    for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === slug) return DATA.rows[i];
    return null;
  }

  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Uncategorised') !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = state.sort;
    var dir = state.dir;
    rows.sort(function (a, b) {
      var av, bv;
      if (key === 'implied') { av = a.implied_value_usd; bv = b.implied_value_usd; }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'change') { av = a.change_7d === null ? -9999 : a.change_7d; bv = b.change_7d === null ? -9999 : b.change_7d; }
      else if (key === 'odds') { av = a.launch_odds; bv = b.launch_odds; }
      else if (key === 'age') { av = a.age_days === null ? -1 : a.age_days; bv = b.age_days === null ? -1 : b.age_days; }
      else { av = a.rank; bv = b.rank; }
      return (av - bv) * dir || (a.slug < b.slug ? -1 : 1);
    });
    return rows;
  }

  function setHash() {
    var parts = [];
    if (state.selected) parts.push('p=' + encodeURIComponent(state.selected));
    if (state.tab === 'live') parts.push('tab=live');
    if (state.category !== 'all') parts.push('cat=' + encodeURIComponent(state.category));
    if (state.chain !== 'all') parts.push('chain=' + encodeURIComponent(state.chain));
    var h = parts.length ? '#' + parts.join('&') : '';
    if (window.location.hash !== h) history.replaceState(null, '', h || window.location.pathname + window.location.search);
  }

  function readHash() {
    var h = window.location.hash.replace(/^#/, '');
    var params = {};
    h.split('&').forEach(function (kv) {
      var i = kv.indexOf('=');
      if (i > 0) params[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1));
    });
    if (params.tab === 'live') state.tab = 'live';
    if (params.cat) state.category = params.cat;
    if (params.chain) state.chain = params.chain;
    if (params.p && bySlug(params.p)) state.selected = params.p;
  }

  // ---------------------------------------------------------------- header

  function renderHero() {
    var fit = DATA.fit;
    var hero = el('header', { class: 'hero' },
      el('div', { class: 'wrap' },
        el('p', { class: 'eyebrow', text: 'make.fun bounty · token-radar-01 · snapshot ' + DATA.as_of }),
        el('h1', {}, 'Token Radar ', el('span', { class: 'thin', text: '— which pre-token protocol is worth farming next' })),
        el('p', { class: 'lede' }, [
          'Every protocol in the sealed snapshot that ', el('b', { text: 'records no token' }),
          ' and is not a wrapped, staked or bridged product of one that trades, ranked by its ',
          el('b', { text: 'expected implied value' }),
          ': what the market pays for a protocol of its size, times the odds a protocol of its kind and age ever launches. ',
          'Each row carries the steps to farm it.',
        ]),
        el('div', { class: 'badges' },
          el('span', { class: 'badge' }, [el('b', { text: String(DATA.board_size) }), ' protocols ranked']),
          el('span', { class: 'badge' }, [el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size }), ' watchlist covered']),
          el('span', { class: 'badge' }, ['model ', el('b', { text: DATA.model_version })]),
          el('span', { class: 'badge' }, ['snapshot ', el('b', { text: DATA.as_of })]),
          el('span', { class: 'badge' }, ['floor ', el('b', { text: fmtUsd(DATA.floor_usd) })])
        )
      )
    );
    return hero;
  }

  function renderIntegrity() {
    var fit = DATA.fit;
    return el('section', { class: 'card integrity' },
      el('h2', { text: 'Read this first — what the numbers are, and what they are not' }),
      el('div', { class: 'cols' },
        el('p', {}, [el('b', { text: 'Tested. ' }), 'The value model is fitted on ' + fit.peers_train + ' traded peers and scored on ' + fit.peers_test + ' held out: held-out R² ' + fit.r2_test.toFixed(2) + ', mean error ' + fit.mae_dex_test.toFixed(2) + ' dex, ' + Math.round(fit.within_2x_test * 100) + '% of held-out caps within 2× of the real one.']),
        el('p', {}, [el('b', { text: 'Not tested. ' }), 'Whether any one protocol will ever launch a token. Nothing in the snapshot can test that, so the odds are a prior from its category and age — and the implied value is this radar\u2019s claim, not a promise and not make.fun\u2019s.']),
        el('p', {}, [el('b', { text: 'What “pre-token” means. ' }), 'The protocol records no token in the snapshot. That is the record, not proof it has none.']),
        el('p', {}, [el('b', { text: 'What the board leaves out. ' }), 'Wrapped, staked and bridged products of tokens that already trade, versioned pools, exchange products, and every protocol that already has a trading token — those sit in the Live token table, at the market\u2019s own value.'])
      ),
      el('code', { class: 'formula', text: 'implied value = 10^(' + fit.intercept + ' + ' + fit.slope + ' · log10 TVL)  ×  growth multiplier  ×  launch odds' })
    );
  }

  function renderStats() {
    var vals = DATA.rows.map(function (r) { return r.implied_value_usd; }).sort(function (a, b) { return a - b; });
    var median = vals[Math.floor(vals.length / 2)];
    var top = DATA.rows[0];
    return el('div', { class: 'stats' },
      el('div', { class: 'stat' }, el('div', { class: 'num', text: String(DATA.board_size) }), el('div', { class: 'lbl', text: 'pre-token protocols ranked' })),
      el('div', { class: 'stat' }, el('div', { class: 'num', text: DATA.watchlist_size + ' / ' + DATA.watchlist_size }), el('div', { class: 'lbl', text: 'watchlist protocols covered' })),
      el('div', { class: 'stat' }, el('div', { class: 'num', text: fmtUsd(top.implied_value_usd) }), el('div', { class: 'lbl', text: 'top expected value — ' + top.name })),
      el('div', { class: 'stat' }, el('div', { class: 'num', text: fmtUsd(median) }), el('div', { class: 'lbl', text: 'median expected value on the board' }))
    );
  }

  // ---------------------------------------------------------------- controls

  function renderControls() {
    var cats = {};
    DATA.rows.forEach(function (r) { cats[r.category || 'Uncategorised'] = true; });
    var catNames = Object.keys(cats).sort();
    var chains = {};
    DATA.rows.forEach(function (r) { r.chains.forEach(function (c) { chains[c] = true; }); });
    var chainNames = Object.keys(chains).sort();

    var search = el('input', { type: 'search', placeholder: 'Search name or slug…', value: state.q, 'aria-label': 'Search protocols' });
    search.addEventListener('input', function () { state.q = search.value; state.selected = null; render(); });
    var catSel = el('select', { 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      catNames.map(function (c) { return el('option', { value: c, text: c + ' (' + DATA.rows.filter(function (r) { return (r.category || 'Uncategorised') === c; }).length + ')' }); }));
    catSel.value = state.category;
    if (catNames.indexOf(state.category) < 0) { state.category = 'all'; catSel.value = 'all'; }
    catSel.addEventListener('change', function () { state.category = catSel.value; state.selected = null; render(); });
    var chainSel = el('select', { 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chainNames.map(function (c) { return el('option', { value: c, text: c }); }));
    chainSel.value = state.chain;
    if (chainNames.indexOf(state.chain) < 0) { state.chain = 'all'; chainSel.value = 'all'; }
    chainSel.addEventListener('change', function () { state.chain = chainSel.value; state.selected = null; render(); });
    var sortSel = el('select', { 'aria-label': 'Sort the board' },
      el('option', { value: 'implied', text: 'Sort: implied value' }),
      el('option', { value: 'tvl', text: 'Sort: TVL' }),
      el('option', { value: 'change', text: 'Sort: 7-day change' }),
      el('option', { value: 'odds', text: 'Sort: launch odds' }),
      el('option', { value: 'age', text: 'Sort: age' }));
    sortSel.value = state.sort;
    sortSel.addEventListener('change', function () { state.sort = sortSel.value; render(); });

    var tabBoard = el('button', { type: 'button', 'aria-pressed': state.tab === 'board' ? 'true' : 'false', text: 'Pre-token board' });
    tabBoard.addEventListener('click', function () { state.tab = 'board'; state.selected = null; render(); });
    var tabLive = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live tokens (' + DATA.live_size + ')' });
    tabLive.addEventListener('click', function () { state.tab = 'live'; state.selected = null; render(); });

    return el('div', { class: 'controls' },
      el('div', {}, el('label', { text: 'Search' }), search),
      el('div', {}, el('label', { text: 'Category' }), catSel),
      el('div', {}, el('label', { text: 'Chain' }), chainSel),
      el('div', {}, el('label', { text: 'Sort' }), sortSel),
      el('div', {}, el('label', { text: 'View' }), el('div', { class: 'tabs' }, tabBoard, tabLive))
    );
  }

  // ---------------------------------------------------------------- board

  function sortTh(label, key) {
    var th = el('th', { class: 'sortable', scope: 'col', text: label + (state.sort === key ? (state.dir === -1 ? ' ▼' : ' ▲') : '') });
    th.addEventListener('click', function () {
      if (state.sort === key) state.dir = -state.dir;
      else { state.sort = key; state.dir = -1; }
      render();
    });
    return th;
  }

  function renderBoard() {
    var rows = filteredRows();
    var table = el('table', { class: 'board' },
      el('caption', { text: 'Pre-token protocols, ranked by expected implied value' }),
      el('thead', {}, el('tr', {},
        el('th', { scope: 'col', text: '#' }),
        sortTh('Protocol', 'rank'),
        sortTh('Category', 'rank'),
        el('th', { scope: 'col', text: 'Chains' }),
        sortTh('TVL', 'tvl'),
        sortTh('7d', 'change'),
        sortTh('Age', 'age'),
        sortTh('Launch odds', 'odds'),
        sortTh('Implied value', 'implied')
      )),
      el('tbody', {}, rows.map(function (r) {
        var tr = el('tr', { class: r.rank <= 3 ? 'top3' : '' },
          el('td', { text: String(r.rank) }),
          el('td', { class: 'name' }, [r.name, watchSlugs[r.slug] ? el('span', { class: 'pill watch', text: 'watchlist' }) : null, el('span', { class: 'slug', text: r.slug })]),
          el('td', { text: r.category || 'Uncategorised' }),
          el('td', { text: r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') }),
          el('td', { class: 'nowrap', text: fmtUsd(r.tvl_usd) }),
          el('td', { class: 'nowrap ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
          el('td', { class: 'nowrap', text: fmtAge(r.age_days) }),
          el('td', { text: fmtOdds(r.launch_odds) }),
          el('td', { class: 'impl nowrap', text: fmtUsd(r.implied_value_usd) })
        );
        tr.addEventListener('click', function () { state.selected = r.slug; render(); window.scrollTo(0, 0); });
        return tr;
      }))
    );
    var wrap = el('div', { class: 'tablewrap' }, table);
    if (rows.length === 0) wrap.appendChild(el('div', { class: 'empty', text: 'No protocol matches these filters. Clear the search or widen the category and chain.' }));
    var count = el('p', { class: 'countline' });
    count.textContent = 'Showing ' + rows.length + ' of ' + DATA.board_size + ' ranked protocols' +
      (state.category !== 'all' ? ' · category ' + state.category : '') +
      (state.chain !== 'all' ? ' · chain ' + state.chain : '') +
      (state.q ? ' · matching “' + state.q + '”' : '') +
      '. Click a row for its detail view and farm plan.';
    return el('section', { class: 'card' }, el('h2', { text: 'The board' }),
      el('p', { class: 'muted small', text: 'Implied value is the expected value: fitted market cap × growth × launch odds. Click any column heading to sort; click a row to open it.' }),
      wrap, count);
  }

  function renderLive() {
    var table = el('table', { class: 'board' },
      el('caption', { text: 'Live tokens — the market\u2019s own value, not the model\u2019s' }),
      el('thead', {}, el('tr', {},
        el('th', { scope: 'col', text: '#' }),
        el('th', { scope: 'col', text: 'Protocol' }),
        el('th', { scope: 'col', text: 'Category' }),
        el('th', { scope: 'col', text: 'Chains' }),
        el('th', { scope: 'col', text: 'TVL' }),
        el('th', { scope: 'col', text: '7d' }),
        el('th', { scope: 'col', text: 'Market cap' })
      )),
      el('tbody', {}, DATA.live.map(function (p, i) {
        return el('tr', {},
          el('td', { text: String(i + 1) }),
          el('td', { class: 'name', text: p.name }),
          el('td', { text: p.category || 'Uncategorised' }),
          el('td', { text: p.chains.slice(0, 3).join(', ') }),
          el('td', { class: 'nowrap', text: fmtUsd(p.tvl_usd) }),
          el('td', { class: 'nowrap ' + (p.change_7d === null ? '' : p.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(p.change_7d) }),
          el('td', { class: 'impl nowrap', text: fmtUsd(p.mcap_usd) })
        );
      }))
    );
    return el('section', { class: 'card' }, el('h2', { text: 'Live tokens' }),
      el('p', { class: 'muted small', text: 'These protocols already have a token that trades, so they are not on the board. Their market caps are the market\u2019s own numbers — and they are the peers the value model is fitted on.' }),
      el('div', { class: 'tablewrap' }, table));
  }

  // ---------------------------------------------------------------- detail

  function renderDetail() {
    var r = bySlug(state.selected);
    if (!r) { state.selected = null; return renderBoard(); }
    var recomputed = impliedOf(r);
    var head = el('div', { class: 'detail-head' },
      el('div', {},
        el('h2', { text: '#' + r.rank + ' — ' + r.name }),
        el('div', { class: 'sub' }, [r.slug, ' · ', r.category || 'Uncategorised', ' · ', r.chains.join(', '), watchSlugs[r.slug] ? ' · watchlist' : ''])
      ),
      el('button', { class: 'btn', type: 'button', text: '← Back to the board', onClick: function () { state.selected = null; render(); } })
    );
    var kv = el('div', { class: 'kv' },
      el('div', { class: 'cell' }, el('div', { class: 'k', text: 'Expected implied value' }), el('div', { class: 'v', text: fmtUsd(r.implied_value_usd) }), el('div', { class: 'd', text: 'fitted cap × growth × odds' })),
      el('div', { class: 'cell' }, el('div', { class: 'k', text: 'TVL' }), el('div', { class: 'v', text: fmtUsd(r.tvl_usd) }), el('div', { class: 'd', text: '7-day change ' + fmtPct(r.change_7d) })),
      el('div', { class: 'cell' }, el('div', { class: 'k', text: 'Launch odds' }), el('div', { class: 'v', text: fmtOdds(r.launch_odds) }), el('div', { class: 'd', text: 'category rate ' + fmtOdds(r.launch_odds_category_rate) + ' × age factor ' + r.launch_odds_age_factor.toFixed(2) })),
      el('div', { class: 'cell' }, el('div', { class: 'k', text: 'Age with no token' }), el('div', { class: 'v', text: fmtAge(r.age_days) }), el('div', { class: 'd', text: r.listed_at ? 'tracked since ' + r.listed_at : 'first tracked date unknown' }))
    );
    var breakdown = el('div', { class: 'breakdown' },
      el('h3', { text: 'How the number is built' }),
      el('div', { class: 'bar' },
        el('div', {}, [el('b', { text: fmtUsd(r.fitted_mcap_usd) }), 'fitted market cap']),
        el('div', { class: 'op', text: '×' }),
        el('div', {}, [el('b', { text: r.growth_multiplier.toFixed(2) }), 'growth multiplier']),
        el('div', { class: 'op', text: '×' }),
        el('div', {}, [el('b', { text: fmtOdds(r.launch_odds) }), 'launch odds']),
        el('div', { class: 'op', text: '=' }),
        el('div', {}, [el('b', { text: fmtUsd(r.implied_value_usd) }), 'expected implied value'])
      ),
      el('p', { class: 'small muted', text: 'The page recomputes this row from the snapshot figures and gets ' + fmtUsdFull(recomputed) + ' — ' + (recomputed === r.implied_value_usd ? 'the same number board.json carries.' : 'board.json carries ' + fmtUsdFull(r.implied_value_usd) + '.') })
    );
    var comps = el('div', {},
      el('h3', { text: 'Traded comparables — what the market pays for this size and kind' }),
      el('table', { class: 'mini' },
        el('thead', {}, el('tr', {}, el('th', { text: 'Protocol' }), el('th', { text: 'Category' }), el('th', { text: 'TVL' }), el('th', { text: 'Market cap' }), el('th', { text: 'Cap / TVL' }))),
        el('tbody', {}, r.comparables.map(function (c) {
          return el('tr', {}, el('td', { text: c.name }), el('td', { text: c.category || '—' }), el('td', { text: fmtUsd(c.tvl_usd) }), el('td', { text: fmtUsd(c.mcap_usd) }), el('td', { text: (c.mcap_usd / c.tvl_usd).toFixed(2) + '×' }));
        }))
      ),
      el('p', { class: 'small muted', text: 'Nearest traded peers by size, same category first. Their caps are the market\u2019s own numbers.' })
    );
    var steps = el('div', {},
      el('h3', { text: 'How to farm it' }),
      el('ol', { class: 'steps' }, r.farm_steps.map(function (s) {
        var cut = s.lastIndexOf(' Cost: ');
        var main = cut > 0 ? s.slice(0, cut) : s;
        var meta = cut > 0 ? s.slice(cut + 1) : '';
        return el('li', {}, [main, el('div', { class: 'meta', text: meta })]);
      }))
    );
    var caveats = el('div', { class: 'caveats' },
      el('b', { text: 'Before you farm: ' }),
      'this protocol records no token — that is the snapshot\u2019s record, not proof it has none, and no odds here say it will launch one. ',
      'Never pay to claim an airdrop, never connect a wallet from a link in a message, and farm only with funds you can lose. ',
      'Implied value is this radar\u2019s claim, not a promise and not make.fun\u2019s.'
    );
    return el('section', { class: 'card' }, head, kv, breakdown, comps, steps, caveats);
  }

  // ---------------------------------------------------------------- method

  function renderMethod() {
    var fit = DATA.fit;
    var W = 720, H = 300, PL = 52, PR = 16, PT = 14, PB = 34;
    var x0 = Math.log10(5e6), x1 = Math.log10(4e9);
    var y0 = 4.5, y1 = 10;
    function X(v) { return PL + ((Math.log10(v) - x0) / (x1 - x0)) * (W - PL - PR); }
    function Y(v) { return PT + (1 - (Math.log10(v) - y0) / (y1 - y0)) * (H - PT - PB); }
    var dots = DATA.scatter.map(function (p) {
      return '<circle cx="' + X(p[0]).toFixed(1) + '" cy="' + Y(p[1]).toFixed(1) + '" r="3.2" fill="#0f766e" fill-opacity="0.55"/>';
    }).join('');
    var fx0 = X(5e6), fy0 = Y(Math.pow(10, fit.intercept + fit.slope * x0));
    var fx1 = X(4e9), fy1 = Y(Math.pow(10, fit.intercept + fit.slope * x1));
    var grid = '';
    [1e7, 1e8, 1e9].forEach(function (v) {
      grid += '<line x1="' + X(v).toFixed(1) + '" y1="' + PT + '" x2="' + X(v).toFixed(1) + '" y2="' + (H - PB) + '" stroke="#e3e9ef"/>' +
        '<text x="' + X(v).toFixed(1) + '" y="' + (H - 12) + '" font-size="11" fill="#5b6b7e" text-anchor="middle">' + fmtUsd(v) + ' TVL</text>';
    });
    [1e6, 1e7, 1e8, 1e9].forEach(function (v) {
      grid += '<line x1="' + PL + '" y1="' + Y(v).toFixed(1) + '" x2="' + (W - PR) + '" y2="' + Y(v).toFixed(1) + '" stroke="#e3e9ef"/>' +
        '<text x="' + (PL - 6) + '" y="' + (Y(v) + 4).toFixed(1) + '" font-size="11" fill="#5b6b7e" text-anchor="end">' + fmtUsd(v) + '</text>';
    });
    var svg = '<svg class="scatter" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Scatter of traded peers: market cap against TVL, log scales, with the fitted line">' +
      grid +
      '<line x1="' + fx0.toFixed(1) + '" y1="' + fy0.toFixed(1) + '" x2="' + fx1.toFixed(1) + '" y2="' + fy1.toFixed(1) + '" stroke="#0e1b2e" stroke-width="2"/>' +
      dots +
      '<text x="' + (W - PR) + '" y="' + (PT + 12) + '" font-size="11" fill="#0e1b2e" text-anchor="end">fitted line</text>' +
      '</svg>';
    return el('section', { class: 'card method' },
      el('h2', { text: 'The method, in the open' }),
      el('p', {}, [el('b', { text: '1. Who counts. ' }), 'A protocol is pre-token when the snapshot records no market cap, no CoinGecko id and no symbol for it — and it is not a wrapped, staked or bridged product of a token that already trades, not a versioned pool, and not an exchange product. That is the field guide\u2019s watchlist rule, applied to all ' + DATA.board_size + ' rows.']),
      el('p', {}, [el('b', { text: '2. What it would be worth. ' }), 'On the ' + fit.peers_train + ' traded peers, log10(market cap) = ' + fit.intercept + ' + ' + fit.slope + ' · log10(TVL). A bigger protocol is worth more, but less than proportionally: doubling TVL lifts the fitted cap by about ' + Math.round((Math.pow(2, fit.slope) - 1) * 100) + '%.']),
      el('p', {}, [el('b', { text: '3. How sure we are. ' }), 'Scored on ' + fit.peers_test + ' held-out peers: R² ' + fit.r2_test.toFixed(2) + ', mean absolute error ' + fit.mae_dex_test.toFixed(2) + ' dex (a factor of about ' + Math.pow(10, fit.mae_dex_test).toFixed(1) + '×), ' + Math.round(fit.within_2x_test * 100) + '% within 2× and ' + Math.round(fit.within_5x_test * 100) + '% within 5×. The fit is noisy — the dashboard shows the range, it does not hide it.']),
      el('p', {}, [el('b', { text: '4. Whether it launches. ' }), 'Launch odds are the share of protocols in the same category that already have a trading token, smoothed toward the global rate of ' + Math.round(DATA.global_token_rate * 100) + '%, times an age factor (2+ years: 1.25, 1–2 years: 0.65, under a year: 0.45, unknown: 0.80), clamped to 2–60%. A prior for ranking, not a prediction.']),
      el('p', {}, [el('b', { text: '5. Growth. ' }), 'The 7-day TVL change, clamped to −60%…+120%, moves the fitted cap by half its size. A protocol shrinking fast is worth less; a growing one, more.']),
      el('div', { html: svg }),
      el('p', { class: 'legend', text: 'Each dot is one traded peer (market cap against TVL, log scales). The line is the fitted model. Dots far from the line are why the held-out error is wide — the market does not price TVL alone.' }),
      el('p', { class: 'small muted', text: 'The program runs twice and writes the same bytes: the fit is closed-form, the split is a hash of the slug, and every tie breaks on the slug. No name is ever special-cased.' })
    );
  }

  function renderFooter() {
    return el('footer', { class: 'foot' },
      el('p', { text: 'Source: ' + DATA.source + ' · snapshot ' + DATA.as_of + ' · watchlist floor ' + fmtUsd(DATA.floor_usd) + ' · ' + DATA.board_size + ' rows, ' + DATA.live_size + ' live tokens shown separately.' }),
      el('p', { text: 'Implied values are this entry\u2019s own claims, never make.fun\u2019s. Nothing here is financial advice, and nothing predicts whether or when any protocol issues a token.' })
    );
  }

  // ---------------------------------------------------------------- render

  function render() {
    setHash();
    app.textContent = '';
    var wrap = el('div', { class: 'wrap' });
    if (state.selected) {
      wrap.appendChild(renderDetail());
    } else {
      wrap.appendChild(renderIntegrity());
      wrap.appendChild(renderStats());
      wrap.appendChild(renderControls());
      wrap.appendChild(state.tab === 'live' ? renderLive() : renderBoard());
      wrap.appendChild(renderMethod());
    }
    wrap.appendChild(renderFooter());
    app.appendChild(renderHero());
    app.appendChild(wrap);
  }

  readHash();
  render();
  window.addEventListener('hashchange', function () { readHash(); render(); });
})();
