// Token Radar dashboard: renders window.RADAR (written beside dashboard/ by main.ts) as a sortable,
// filterable board with a per-protocol detail drawer. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;

  var state = { tab: 'board', q: '', chain: 'all', cat: 'all', watch: false, sort: 'rank', dir: 1, slug: null };

  // ------------------------------------------------------------ formatting
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + n;
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + ' yrs';
    return days + ' days';
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // ------------------------------------------------------------ header + model
  function renderStats() {
    var host = document.getElementById('stats');
    var top = DATA.rows.length > 0 ? DATA.rows[0] : null;
    var items = [
      [String(DATA.protocols_scanned), 'protocols scanned'],
      [String(DATA.board_size), 'pre-token ranked'],
      [String(DATA.watchlist_size), 'watchlist covered'],
      [String(DATA.live_size), 'already trading, set aside'],
      [top ? fmtUsd(top.implied_value_usd) : 'n/a', 'top implied value'],
      [DATA.as_of, 'snapshot date'],
    ];
    items.forEach(function (it) {
      var d = el('div', 'stat');
      d.appendChild(el('b', null, it[0]));
      d.appendChild(el('span', null, it[1]));
      host.appendChild(d);
    });
  }

  function renderModel() {
    var host = document.getElementById('model');
    var card = el('div', 'card');
    card.appendChild(el('h2', null, 'How the implied value is derived — model ' + DATA.model_version));
    var p1 = el('p');
    p1.appendChild(document.createTextNode('implied = TVL × '));
    var c = el('code', null, 'category multiple');
    p1.appendChild(c);
    p1.appendChild(document.createTextNode(' × growth × track record × breadth. The multiple is not a guess: it is the median market-cap / TVL of the snapshot\'s own already-trading protocols in the same category (global median ' + DATA.global_multiple + '× where a category has too few trading peers). Growth uses the 7-day TVL change, track record the days since the protocol was first tracked, breadth its chain count. No protocol name is special-cased; open any row to see its own factors.'));
    card.appendChild(p1);
    var p2 = el('p', null, 'An implied value is this board\'s own claim about what a token would be worth if the protocol\'s record stayed as it is. It is not a prediction that a token will be issued. Protocols whose token already trades are never ranked: the Already trading tab shows the largest of them at the market\'s own values.');
    card.appendChild(p2);
    host.appendChild(card);
  }

  // ------------------------------------------------------------ filtering + sorting
  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) {
      if (state.watch && !r.watchlist) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (state.cat !== 'all' && (r.category || 'Uncategorised') !== state.cat) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      return true;
    });
    var key = state.sort;
    var dir = state.dir;
    rows.sort(function (a, b) {
      var va, vb;
      if (key === 'name') { va = a.name.toLowerCase(); vb = b.name.toLowerCase(); }
      else if (key === 'change') { va = a.change_7d === null ? -Infinity : a.change_7d; vb = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { va = a.age_days === null ? -1 : a.age_days; vb = b.age_days === null ? -1 : b.age_days; }
      else { va = a[key]; vb = b[key]; }
      if (va < vb) return -dir;
      if (va > vb) return dir;
      return a.rank - b.rank;
    });
    return rows;
  }

  function fillFilters() {
    var chainSel = document.getElementById('chain');
    var catSel = document.getElementById('cat');
    var chainCount = {}, catCount = {};
    DATA.rows.forEach(function (r) {
      r.chains.forEach(function (c) { chainCount[c] = (chainCount[c] || 0) + 1; });
      var cat = r.category || 'Uncategorised';
      catCount[cat] = (catCount[cat] || 0) + 1;
    });
    function fill(sel, counts, allLabel) {
      sel.appendChild(new Option(allLabel, 'all'));
      Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a] || (a < b ? -1 : 1); }).forEach(function (k) {
        sel.appendChild(new Option(k + ' (' + counts[k] + ')', k));
      });
    }
    fill(chainSel, chainCount, 'All chains');
    fill(catSel, catCount, 'All categories');
    chainSel.value = state.chain;
    catSel.value = state.cat;
  }

  // ------------------------------------------------------------ tables
  function sortHead(label, key, cls) {
    var th = el('th', 'sortable' + (cls ? ' ' + cls : ''), label + (state.sort === key ? (state.dir === 1 ? ' ↑' : ' ↓') : ''));
    th.addEventListener('click', function () {
      if (state.sort === key) state.dir = -state.dir;
      else { state.sort = key; state.dir = key === 'name' || key === 'rank' ? 1 : -1; }
      renderTable();
    });
    return th;
  }

  function renderBoard() {
    var host = document.getElementById('table-host');
    host.textContent = '';
    var rows = visibleRows();
    document.getElementById('count').textContent = 'Showing ' + rows.length + ' of ' + DATA.board_size + ' protocols';
    var table = el('table');
    var thead = el('thead');
    var htr = el('tr');
    htr.appendChild(sortHead('#', 'rank'));
    htr.appendChild(sortHead('Protocol', 'name'));
    htr.appendChild(sortHead('Implied value', 'implied_value_usd', 'num'));
    htr.appendChild(sortHead('TVL', 'tvl_usd', 'num'));
    htr.appendChild(sortHead('7d TVL', 'change', 'num'));
    htr.appendChild(sortHead('Multiple', 'multiple', 'num hide-s'));
    htr.appendChild(sortHead('Track record', 'age', 'hide-s'));
    htr.appendChild(el('th', 'hide-s', 'Chains'));
    thead.appendChild(htr);
    table.appendChild(thead);
    var tbody = el('tbody');
    if (rows.length === 0) {
      var tr = el('tr');
      var td = el('td', 'empty', 'No protocol matches these filters.');
      td.colSpan = 8;
      tr.appendChild(td);
      tbody.appendChild(tr);
    }
    rows.forEach(function (r) {
      var tr = el('tr');
      tr.appendChild(el('td', 'rank', String(r.rank)));
      var nameTd = el('td');
      nameTd.appendChild(el('span', 'pname', r.name));
      if (r.watchlist) nameTd.appendChild(el('span', 'badge', 'WATCHLIST'));
      nameTd.appendChild(el('div', 'pcat', r.category || 'Uncategorised'));
      tr.appendChild(nameTd);
      tr.appendChild(el('td', 'num implied', fmtUsd(r.implied_value_usd)));
      tr.appendChild(el('td', 'num', fmtUsd(r.tvl_usd)));
      var ch = el('td', 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'up' : 'down'), fmtPct(r.change_7d));
      tr.appendChild(ch);
      tr.appendChild(el('td', 'num hide-s', r.multiple.toFixed(2) + '×'));
      tr.appendChild(el('td', 'hide-s', fmtAge(r.age_days)));
      tr.appendChild(el('td', 'chains hide-s', r.chains.length === 0 ? 'n/a' : r.chains[0] + (r.chains.length > 1 ? ' +' + (r.chains.length - 1) : '')));
      tr.addEventListener('click', function () { openDetail(r.slug); });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    host.appendChild(table);
  }

  function renderLive() {
    var host = document.getElementById('table-host');
    host.textContent = '';
    document.getElementById('count').textContent = DATA.live_size + ' largest already-trading protocols, shown at market values and never ranked';
    var table = el('table');
    var thead = el('thead');
    var htr = el('tr');
    ['Protocol', 'Market cap', 'TVL', '7d TVL', 'Category', 'Chains'].forEach(function (label, i) {
      htr.appendChild(el('th', i >= 1 && i <= 3 ? 'num' : '', label));
    });
    thead.appendChild(htr);
    table.appendChild(thead);
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      var tr = el('tr');
      var nameTd = el('td');
      nameTd.appendChild(el('span', 'pname', r.name));
      if (r.symbol) nameTd.appendChild(el('div', 'pcat', r.symbol));
      tr.appendChild(nameTd);
      tr.appendChild(el('td', 'num', fmtUsd(r.mcap_usd)));
      tr.appendChild(el('td', 'num', fmtUsd(r.tvl_usd)));
      tr.appendChild(el('td', 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'up' : 'down'), fmtPct(r.change_7d)));
      tr.appendChild(el('td', null, r.category || 'Uncategorised'));
      tr.appendChild(el('td', 'chains', r.chains.length === 0 ? 'n/a' : r.chains[0] + (r.chains.length > 1 ? ' +' + (r.chains.length - 1) : '')));
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    host.appendChild(table);
  }

  function renderTable() {
    document.getElementById('controls').style.display = state.tab === 'board' ? '' : 'none';
    document.getElementById('tab-board').className = 'tab' + (state.tab === 'board' ? ' on' : '');
    document.getElementById('tab-live').className = 'tab' + (state.tab === 'live' ? ' on' : '');
    if (state.tab === 'board') renderBoard();
    else renderLive();
  }

  // ------------------------------------------------------------ detail drawer
  function factor(label, value, min, max, note) {
    var wrap = el('div', 'factor');
    var lab = el('div', 'lab');
    lab.appendChild(el('span', null, label));
    lab.appendChild(el('span', null, value.toFixed(3) + '×'));
    wrap.appendChild(lab);
    var bar = el('div', 'bar');
    var fill = el('i');
    var pct = Math.max(0, Math.min(1, (value - min) / (max - min)));
    fill.style.width = Math.round(pct * 100) + '%';
    bar.appendChild(fill);
    wrap.appendChild(bar);
    if (note) wrap.appendChild(el('div', 'note', note));
    return wrap;
  }

  function openDetail(slug) {
    var r = null;
    DATA.rows.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) return;
    state.slug = slug;
    var drawer = document.getElementById('drawer');
    drawer.textContent = '';
    var close = el('button', 'close', '×');
    close.addEventListener('click', closeDetail);
    drawer.appendChild(close);
    drawer.appendChild(el('h2', null, r.name));
    var sub = el('p', 'sub', (r.category || 'Uncategorised') + ' · rank #' + r.rank + ' of ' + DATA.board_size + (r.watchlist ? ' · on the house watchlist' : ' · below the watchlist floor, found early'));
    drawer.appendChild(sub);
    var big = el('div', 'big');
    big.appendChild(document.createTextNode(fmtUsd(r.implied_value_usd)));
    big.appendChild(el('small', null, 'implied value, model ' + DATA.model_version));
    drawer.appendChild(big);

    var grid = el('div', 'grid');
    [
      ['TVL', fmtUsd(r.tvl_usd)],
      ['7d TVL change', fmtPct(r.change_7d)],
      ['Track record', fmtAge(r.age_days)],
      ['First tracked', r.listed_at || 'not reported'],
      ['Chains', r.chains.length ? r.chains.join(', ') : 'n/a'],
      ['Token', 'none recorded'],
    ].forEach(function (pair) {
      var cell = el('div', 'cell');
      cell.appendChild(el('span', null, pair[0]));
      cell.appendChild(el('b', null, pair[1]));
      grid.appendChild(cell);
    });
    drawer.appendChild(grid);

    drawer.appendChild(el('h3', null, 'Why this value'));
    drawer.appendChild(factor('Category multiple', r.multiple, 0, 2.5, 'Median market-cap / TVL of trading peers in this category, from the snapshot itself.'));
    drawer.appendChild(factor('Growth', r.growth_multiplier, 0.7, 1.6, 'From the 7-day TVL change of ' + fmtPct(r.change_7d) + ', clamped before it is weighted.'));
    drawer.appendChild(factor('Track record', r.track_multiplier, 0.7, 1.0, fmtAge(r.age_days) + ' with no token recorded; longer runs earn more of the factor.'));
    drawer.appendChild(factor('Breadth', r.breadth_multiplier, 1.0, 1.1, r.chains.length + ' chain' + (r.chains.length === 1 ? '' : 's') + ' live in the snapshot.'));

    drawer.appendChild(el('h3', null, 'How to farm it'));
    var ol = el('ol', 'steps');
    r.farm_steps.forEach(function (s) { ol.appendChild(el('li', null, s)); });
    drawer.appendChild(ol);
    drawer.appendChild(el('p', 'note', 'Steps are generated from this protocol\'s category, chains, TVL tier and age. Costs are working estimates in USD; gas varies by chain and hour. Nothing here is financial advice.'));

    document.getElementById('overlay').hidden = false;
    drawer.hidden = false;
    if (window.history && history.replaceState) history.replaceState(null, '', '#' + slug);
  }

  function closeDetail() {
    state.slug = null;
    document.getElementById('overlay').hidden = true;
    document.getElementById('drawer').hidden = true;
    if (window.history && history.replaceState) history.replaceState(null, '', '#');
  }

  // ------------------------------------------------------------ wiring
  function applyHash() {
    var h = window.location.hash.replace(/^#/, '');
    if (!h) return;
    if (h.indexOf('=') < 0) { openDetail(h); return; }
    h.split('&').forEach(function (pair) {
      var kv = pair.split('=');
      var v = decodeURIComponent(kv[1] || '');
      if (kv[0] === 'chain') state.chain = v;
      if (kv[0] === 'cat') state.cat = v;
      if (kv[0] === 'watch') state.watch = v === '1';
      if (kv[0] === 'tab' && v === 'live') state.tab = 'live';
    });
  }

  renderStats();
  renderModel();
  applyHash();
  fillFilters();
  document.getElementById('watch').checked = state.watch;
  renderTable();
  document.getElementById('source-line').textContent = 'Data: ' + DATA.source + ' · Snapshot date ' + DATA.as_of + ' · Watchlist floor ' + fmtUsd(DATA.floor_usd) + ' TVL · This page runs entirely offline; its data was written by the radar program.';

  document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; renderTable(); });
  document.getElementById('chain').addEventListener('change', function (e) { state.chain = e.target.value; renderTable(); });
  document.getElementById('cat').addEventListener('change', function (e) { state.cat = e.target.value; renderTable(); });
  document.getElementById('watch').addEventListener('change', function (e) { state.watch = e.target.checked; renderTable(); });
  document.getElementById('tab-board').addEventListener('click', function () { state.tab = 'board'; renderTable(); });
  document.getElementById('tab-live').addEventListener('click', function () { state.tab = 'live'; renderTable(); });
  document.getElementById('overlay').addEventListener('click', closeDetail);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDetail(); });
})();
