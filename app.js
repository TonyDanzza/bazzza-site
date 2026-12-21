(() => {
  'use strict';

  const PAGE_SIZE = 36;

  const state = {
    meta: null,
    cards: [],
    cardsById: new Map(),
    components: null,
    componentsPromise: null,
    componentTextIndex: new Map(),
    filtered: [],
    visibleCount: PAGE_SIZE,
    query: '',
    group: '',
    role: '',
    tone: '',
    color: '',
    demoOnly: false,
    sort: 'curated',
    activeCardId: null,
    activeModalRole: '',
  };

  const $ = (id) => document.getElementById(id);

  const el = {
    brandLink: $('brand-link'),
    headerStat: $('header-stat'),
    demoJumpBtn: $('demo-jump-btn'),
    demoJumpLabel: $('demo-jump-label'),
    query: $('query'),
    clearQuery: $('clear-query'),
    groupFilter: $('group-filter'),
    roleFilter: $('role-filter'),
    sortSelect: $('sort-select'),
    demoFilter: $('demo-filter'),
    demoFilterLabel: $('demo-filter-label'),
    demoDivider: $('demo-divider'),
    toneFilters: $('tone-filters'),
    colorFilters: $('color-filters'),
    resultCount: $('result-count'),
    resetBtn: $('reset-btn'),
    grid: $('grid'),
    empty: $('empty'),
    emptyReset: $('empty-reset'),
    loadMore: $('load-more'),
    indexStatus: $('index-status'),
    cardDialog: $('card-dialog'),
    modalBody: $('modal-body'),
    modalCodeBtn: $('modal-code-btn'),
    modalHeadMeta: $('modal-head-meta'),
    modalPrev: $('modal-prev'),
    modalNext: $('modal-next'),
    modalClose: $('modal-close'),
    modalImg: $('modal-img'),
    modalWarn: $('modal-warn'),
    modalTitle: $('modal-title'),
    modalDomain: $('modal-domain'),
    modalSummary: $('modal-summary'),
    modalDemoUrl: $('modal-demo-url'),
    modalOpenUrl: $('modal-open-url'),
    modalDemoNote: $('modal-demo-note'),
    modalDemoQueue: $('modal-demo-queue'),
    modalMetaList: $('modal-meta-list'),
    modalSwatches: $('modal-swatches'),
    modalRoleTabs: $('modal-role-tabs'),
    modalBlocks: $('modal-blocks'),
    blocksCount: $('blocks-count'),
    toast: $('toast'),
  };

  const esc = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));

  const norm = (value) =>
    String(value ?? '')
      .toLocaleLowerCase('ru')
      .replace(/ё/g, 'е')
      .replace(/[\u2010-\u2015]/g, '-')
      .replace(/^[№#]\s*/, '')
      .trim();

  const safeHref = (url) => {
    try {
      const parsed = new URL(String(url ?? ''));
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.href;
      }
    } catch {
      // ignore invalid URL
    }
    return '';
  };

  const plural = (n, one, few, many) => {
    const abs = Math.abs(n) % 100;
    const last = abs % 10;
    if (abs > 10 && abs < 20) return many;
    if (last > 1 && last < 5) return few;
    if (last === 1) return one;
    return many;
  };

  const formatNum = (n) => Number(n || 0).toLocaleString('ru-RU');

  const swatchTextColor = (hex) => {
    const clean = String(hex || '').replace('#', '');
    if (clean.length !== 6) return '#191a18';
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return luma > 142 ? '#191a18' : '#fcfcfa';
  };

  let toastTimer = null;
  const showToast = (msg) => {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.hidden = true;
    }, 1800);
  };

  const safeRelUrl = (url) => {
    const raw = String(url ?? '').trim();
    if (!raw || raw.startsWith('/') || raw.includes('..') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) {
      return '';
    }
    return raw;
  };

  const fallbackCopy = (text) => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    if (typeof ta.setSelectionRange === 'function') {
      ta.setSelectionRange(0, text.length);
    }
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } finally {
      ta.remove();
    }
    if (!ok) {
      throw new Error('execCommand copy failed');
    }
  };

  const copyText = async (value, label) => {
    const text = String(value ?? '');
    if (!text) return;
    try {
      if (navigator.clipboard && window.isSecureContext && typeof navigator.clipboard.writeText === 'function') {
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          fallbackCopy(text);
        }
      } else {
        fallbackCopy(text);
      }
      showToast(label || `Скопировано: ${text}`);
    } catch {
      showToast(text.length <= 64 ? `Код: ${text}` : 'Не удалось скопировать');
    }
  };

  const buildBaseSearchText = (card) => {
    const roleLabels = state.meta?.roleLabels || {};
    const roleNames = (card.rl || []).map((r) => `${r} ${roleLabels[r] || ''}`).join(' ');
    return norm([
      card.id,
      card.t,
      card.d,
      card.g,
      card.ind,
      card.ty,
      card.sum,
      card.gl,
      card.tn,
      (card.sr || []).join(' '),
      (card.aw || []).join(' '),
      (card.fn || []).join(' '),
      (card.sh || []).join(' '),
      roleNames,
      card.kw,
    ].join(' '));
  };

  const ensureComponentsLoaded = () => {
    if (state.components) return Promise.resolve(state.components);
    if (state.componentsPromise) return state.componentsPromise;
    const url = document.body.dataset.componentsUrl;
    state.componentsPromise = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        state.components = data;
        state.componentsFailed = false;
        for (const [siteId, items] of Object.entries(data)) {
          const text = norm(
            items.map((b) => [b.id, b.t, b.z, b.r, b.o, b.u, (b.g || []).join(' ')].join(' ')).join(' ')
          );
          state.componentTextIndex.set(siteId, text);
        }
        el.indexStatus.textContent = `Полный индекс блоков загружен (${formatNum(state.meta?.totalBlocks || 0)}).`;
        // Re-run search if user already typed a query while blocks were loading
        if (state.query) {
          applyFilters();
        }
        if (state.activeCardId && el.cardDialog.open) {
          renderModalBlocks(state.cardsById.get(state.activeCardId));
        }
        return data;
      })
      .catch(() => {
        state.componentsPromise = null;
        state.componentsFailed = true;
        el.indexStatus.textContent = 'Подробные описания блоков временно недоступны.';
        if (state.activeCardId && el.cardDialog.open) {
          renderModalBlocks(state.cardsById.get(state.activeCardId));
        }
        return null;
      });
    return state.componentsPromise;
  };

  const populateFilters = () => {
    const meta = state.meta;
    el.headerStat.textContent =
      `${formatNum(meta.totalSites)} ${plural(meta.totalSites, 'сайт', 'сайта', 'сайтов')} · ` +
      `${formatNum(meta.totalBlocks)} ${plural(meta.totalBlocks, 'блок', 'блока', 'блоков')}`;

    const liveDemosCount = Number(meta.liveDemosCount || 0);
    if (liveDemosCount > 0) {
      el.demoFilter.hidden = false;
      el.demoDivider.hidden = false;
      el.demoFilterLabel.textContent = `Живое демо (${formatNum(liveDemosCount)})`;
      el.demoJumpBtn.hidden = false;
      el.demoJumpLabel.textContent = `Живые демо · ${formatNum(liveDemosCount)}`;
    }

    const groupFrag = document.createDocumentFragment();
    for (const item of meta.groups || []) {
      const opt = document.createElement('option');
      opt.value = item.value;
      opt.textContent = `${item.value} (${item.count})`;
      groupFrag.appendChild(opt);
    }
    el.groupFilter.appendChild(groupFrag);

    const roleFrag = document.createDocumentFragment();
    for (const item of meta.roles || []) {
      const opt = document.createElement('option');
      opt.value = item.value;
      opt.textContent = `${item.label} (${item.count})`;
      roleFrag.appendChild(opt);
    }
    el.roleFilter.appendChild(roleFrag);

    const toneLabelMap = {
      'светлый': 'Светлый',
      'средний тон': 'Средний',
      'тёмный': 'Тёмный',
    };
    const toneFrag = document.createDocumentFragment();
    for (const item of meta.tones || []) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.dataset.tone = item.value;
      btn.setAttribute('aria-pressed', 'false');
      btn.textContent = `${toneLabelMap[item.value] || item.value}`;
      btn.title = `${item.value} (${item.count})`;
      toneFrag.appendChild(btn);
    }
    el.toneFilters.appendChild(toneFrag);

    const colorFrag = document.createDocumentFragment();
    for (const item of meta.colors || []) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'color-chip';
      btn.dataset.color = item.value;
      btn.style.setProperty('--swatch', item.hex);
      btn.setAttribute('aria-pressed', 'false');
      btn.setAttribute('aria-label', `${item.label} (${item.count})`);
      btn.title = `${item.label} (${item.count})`;
      colorFrag.appendChild(btn);
    }
    el.colorFilters.appendChild(colorFrag);
  };

  const hasActiveFilters = () =>
    Boolean(state.query || state.group || state.role || state.tone || state.color || state.demoOnly || state.sort !== 'curated');

  const cardMatches = (card, tokens) => {
    if (state.demoOnly && !safeRelUrl(card.dm)) return false;
    if (state.group && card.g !== state.group) return false;
    if (state.role && !(card.rl || []).includes(state.role)) return false;
    if (state.tone && card.tn !== state.tone) return false;
    if (state.color && !(card.cf || []).includes(state.color)) return false;
    if (tokens.length === 0) return true;

    const base = card._baseSearch;
    const extra = state.componentTextIndex.get(card.id) || '';
    for (const tok of tokens) {
      if (!base.includes(tok) && !extra.includes(tok)) {
        return false;
      }
    }
    return true;
  };

  const sortCards = (list) => {
    const out = list.slice();
    if (state.sort === 'blocks') {
      out.sort((a, b) => (b.bc || 0) - (a.bc || 0) || a._idx - b._idx);
    } else if (state.sort === 'id') {
      out.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
    } else if (state.sort === 'title') {
      out.sort((a, b) => a.t.localeCompare(b.t, 'ru', { sensitivity: 'base' }));
    } else {
      out.sort((a, b) => a._idx - b._idx);
    }
    return out;
  };

  const capFirst = (str) => {
    const s = String(str ?? '').trim();
    return s ? s.charAt(0).toLocaleUpperCase('ru') + s.slice(1) : '';
  };

  const renderCardHtml = (card) => {
    const dots = (card.p || []).slice(0, 5)
      .map((hex) => `<i style="background:${esc(hex)}" title="${esc(hex)}"></i>`)
      .join('');
    const sub = capFirst(card.ind || card.g);
    const blocksText = `${card.bc} ${plural(card.bc, 'блок', 'блока', 'блоков')}`;
    const demoUrl = safeRelUrl(card.dm);
    const awardBadge = card.aw && card.aw.length
      ? `<div class="card-badges"><span class="badge-float ${demoUrl ? 'badge-float-dark' : 'badge-float-lime'}">${esc(card.aw[0])}</span></div>`
      : '';
    const demoBadge = demoUrl
      ? '<div class="card-badges-left"><span class="badge-float badge-float-demo"><span class="badge-demo-dot" aria-hidden="true"></span>Живое демо</span></div>'
      : '';
    const demoCta = demoUrl
      ? `<a class="card-demo-cta" href="${esc(demoUrl)}" aria-label="Открыть живое демо ${esc(card.t)}">Открыть демо <span class="cta-arrow" aria-hidden="true">→</span></a>`
      : '';

    return `
      <article class="card${demoUrl ? ' card-live' : ''}">
        <button type="button" class="card-trigger" data-card-id="${esc(card.id)}" aria-label="${esc(card.t)} (${esc(card.id)})">
          <div class="card-media">
            <img src="${esc(card.im)}" width="${Number(card.w) || 800}" height="${Number(card.h) || 500}" alt="${esc(card.t)}" loading="lazy" decoding="async">
            ${demoBadge}
            ${awardBadge}
          </div>
          <div class="card-head">
            <span class="card-title">${esc(card.t)}</span>
            <span class="code-pill">${esc(card.id)}</span>
          </div>
          <div class="card-meta">
            <span class="card-sub">${esc(sub)}</span>
            <span class="card-right">
              <span class="dots" aria-hidden="true">${dots}</span>
              <span class="card-blocks">${esc(blocksText)}</span>
            </span>
          </div>
        </button>
        ${demoCta}
      </article>
    `;
  };

  const renderGrid = () => {
    const total = state.filtered.length;
    el.resultCount.textContent =
      `Показано ${formatNum(total)} ${plural(total, 'сайт', 'сайта', 'сайтов')}` +
      (total !== state.cards.length ? ` из ${formatNum(state.cards.length)}` : '');
    el.resetBtn.hidden = !hasActiveFilters();
    el.clearQuery.hidden = !state.query;

    if (total === 0) {
      el.grid.innerHTML = '';
      el.empty.hidden = false;
      el.loadMore.hidden = true;
      return;
    }

    el.empty.hidden = true;
    const slice = state.filtered.slice(0, state.visibleCount);
    el.grid.innerHTML = slice.map(renderCardHtml).join('');

    const remaining = total - slice.length;
    if (remaining > 0) {
      el.loadMore.hidden = false;
      el.loadMore.textContent = `Показать ещё (${Math.min(PAGE_SIZE, remaining)} из ${formatNum(remaining)})`;
    } else {
      el.loadMore.hidden = true;
    }
  };

  const applyFilters = (resetPage = true) => {
    if (resetPage) state.visibleCount = PAGE_SIZE;
    const normalized = norm(state.query);
    const tokens = normalized ? normalized.split(/\s+/).filter(Boolean) : [];
    const exactId = normalized ? state.cardsById.get(normalized.toUpperCase()) : null;

    let matches;
    if (exactId && !state.group && !state.role && !state.tone && !state.color && !state.demoOnly) {
      matches = [exactId];
    } else {
      matches = state.cards.filter((c) => cardMatches(c, tokens));
      matches = sortCards(matches);
    }

    state.filtered = matches;
    renderGrid();
  };

  const resetAll = () => {
    state.query = '';
    state.group = '';
    state.role = '';
    state.tone = '';
    state.color = '';
    state.demoOnly = false;
    state.sort = 'curated';
    el.query.value = '';
    el.groupFilter.value = '';
    el.roleFilter.value = '';
    el.sortSelect.value = 'curated';
    syncFacetPressed();
    applyFilters();
  };

  const syncFacetPressed = () => {
    el.demoFilter.setAttribute('aria-pressed', state.demoOnly ? 'true' : 'false');
    el.demoJumpBtn.setAttribute('aria-pressed', state.demoOnly ? 'true' : 'false');
    for (const btn of el.toneFilters.querySelectorAll('[data-tone]')) {
      btn.setAttribute('aria-pressed', btn.dataset.tone === state.tone ? 'true' : 'false');
    }
    for (const btn of el.colorFilters.querySelectorAll('[data-color]')) {
      btn.setAttribute('aria-pressed', btn.dataset.color === state.color ? 'true' : 'false');
    }
  };

  const renderModalBlocks = (card) => {
    if (!card) return;
    if (!state.components) {
      if (state.componentsFailed) {
        el.blocksCount.textContent = 'Ошибка загрузки';
        el.modalRoleTabs.innerHTML = '';
        el.modalBlocks.innerHTML = '<div class="blocks-empty">Не удалось загрузить описания блоков. <button type="button" class="chip" id="retry-blocks-btn">Повторить</button></div>';
        const retryBtn = document.getElementById('retry-blocks-btn');
        if (retryBtn) {
          retryBtn.addEventListener('click', () => {
            state.componentsFailed = false;
            renderModalBlocks(card);
            ensureComponentsLoaded();
          });
        }
        return;
      }
      el.blocksCount.textContent = 'Загрузка описаний…';
      el.modalRoleTabs.innerHTML = '';
      el.modalBlocks.innerHTML = '<div class="blocks-empty">Загружаем список блоков и приёмов…</div>';
      return;
    }

    const items = state.components[card.id] || [];
    const roleCounts = new Map();
    const roleNames = new Map();
    for (const item of items) {
      const slug = item.r || 'other';
      roleCounts.set(slug, (roleCounts.get(slug) || 0) + 1);
      if (!roleNames.has(slug)) {
        roleNames.set(slug, item.z || state.meta?.roleLabels?.[slug] || slug);
      }
    }

    if (state.activeModalRole && !roleCounts.has(state.activeModalRole)) {
      state.activeModalRole = '';
    }

    if (roleCounts.size > 1) {
      const tabs = [`<button type="button" class="chip" data-modal-role="" aria-pressed="${state.activeModalRole === ''}">Все (${items.length})</button>`];
      for (const [slug, count] of [...roleCounts.entries()].sort((a, b) => b[1] - a[1])) {
        const label = roleNames.get(slug);
        tabs.push(`<button type="button" class="chip" data-modal-role="${esc(slug)}" aria-pressed="${state.activeModalRole === slug}">${esc(label)} (${count})</button>`);
      }
      el.modalRoleTabs.innerHTML = tabs.join('');
    } else {
      el.modalRoleTabs.innerHTML = '';
    }

    const shown = state.activeModalRole
      ? items.filter((b) => (b.r || 'other') === state.activeModalRole)
      : items;

    el.blocksCount.textContent = `${shown.length} ${plural(shown.length, 'блок', 'блока', 'блоков')}`;

    if (shown.length === 0) {
      el.modalBlocks.innerHTML = '<div class="blocks-empty">Подтверждённых блоков пока нет — откройте оригинал, чтобы посмотреть страницу.</div>';
      return;
    }

    el.modalBlocks.innerHTML = shown.map((b) => {
      const roleLabel = b.z || state.meta?.roleLabels?.[b.r] || 'Блок';
      const tags = (b.g || []).map((t) => `<span class="tag-pill">${esc(t)}</span>`).join('');
      return `
        <article class="block-item">
          <div class="block-item-head">
            <div class="block-badges">
              <span class="role-badge">${esc(roleLabel)}</span>
              ${b.m ? '<span class="motion-badge">Движение</span>' : ''}
            </div>
            ${b.id ? `<button type="button" class="code-pill" data-copy-value="${esc(b.id)}" title="Скопировать код блока">${esc(b.id)}</button>` : ''}
          </div>
          <h4>${esc(b.t)}</h4>
          ${b.o ? `<p class="block-text">${esc(b.o)}</p>` : ''}
          ${b.u ? `<p class="block-use"><strong>Как применить:</strong> ${esc(b.u)}</p>` : ''}
          ${tags ? `<div class="block-tags">${tags}</div>` : ''}
        </article>
      `;
    }).join('');
  };

  const openCard = (cardId, updateHash = true) => {
    const card = state.cardsById.get(cardId);
    if (!card) return;
    state.activeCardId = card.id;
    state.activeModalRole = '';

    const idxInFiltered = state.filtered.findIndex((c) => c.id === card.id);
    const navList = idxInFiltered >= 0 ? state.filtered : state.cards;
    const navIdx = navList.findIndex((c) => c.id === card.id);
    el.modalPrev.disabled = navIdx <= 0;
    el.modalNext.disabled = navIdx < 0 || navIdx >= navList.length - 1;
    el.modalPrev.dataset.targetId = navIdx > 0 ? navList[navIdx - 1].id : '';
    el.modalNext.dataset.targetId = navIdx >= 0 && navIdx < navList.length - 1 ? navList[navIdx + 1].id : '';

    const copyIconSvg = '<svg class="copy-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
    el.modalCodeBtn.innerHTML = `${esc(card.id)}${copyIconSvg}`;
    el.modalCodeBtn.dataset.copyValue = card.id;
    el.modalHeadMeta.textContent = [card.g, card.ty].filter(Boolean).join(' · ');

    el.modalImg.src = card.im;
    el.modalImg.alt = card.t;
    el.modalWarn.hidden = !card.cw;

    el.modalTitle.textContent = card.t;
    el.modalDomain.textContent = card.d || '';
    el.modalSummary.textContent = card.sum || '';

    const demoUrl = safeRelUrl(card.dm);
    const href = safeHref(card.u);

    if (demoUrl) {
      el.modalDemoUrl.href = demoUrl;
      el.modalDemoUrl.hidden = false;
      el.modalDemoNote.hidden = false;
      el.modalDemoQueue.hidden = true;
      el.modalOpenUrl.className = 'btn btn-outline modal-secondary-link';
    } else {
      el.modalDemoUrl.href = '#';
      el.modalDemoUrl.hidden = true;
      el.modalDemoNote.hidden = true;
      el.modalDemoQueue.hidden = false;
      el.modalOpenUrl.className = 'btn btn-dark modal-primary-link';
    }

    if (href) {
      el.modalOpenUrl.href = href;
      el.modalOpenUrl.hidden = false;
    } else {
      el.modalOpenUrl.href = '#';
      el.modalOpenUrl.hidden = true;
    }

    const metaPairs = [];
    if (card.ind) metaPairs.push(['Отрасль', card.ind]);
    if (card.ty) metaPairs.push(['Тип', card.ty]);
    if (card.gl) metaPairs.push(['Задача', card.gl]);
    if (card.fn && card.fn.length) metaPairs.push(['Шрифты', card.fn.join(', ')]);
    if (card.rt) metaPairs.push(['Оценка', card.rt]);
    else if (card.sr && card.sr.length) metaPairs.push(['Источник', card.sr.join(', ')]);
    if (card.aw && card.aw.length) metaPairs.push(['Награды', card.aw.join(', ')]);

    el.modalMetaList.innerHTML = metaPairs
      .map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`)
      .join('');

    const palette = card.p || [];
    el.modalSwatches.innerHTML = palette.length
      ? palette.map((hex) => `
          <button type="button" class="swatch" data-copy-value="${esc(hex)}"
                  style="background:${esc(hex)};color:${swatchTextColor(hex)}"
                  title="Скопировать ${esc(hex)}" aria-label="Скопировать цвет ${esc(hex)}">
            <span class="swatch-hex">${esc(hex)}</span>
            <span class="swatch-hint">Копировать</span>
          </button>
        `).join('')
      : '<p class="section-sub">Палитра не определена.</p>';

    ensureComponentsLoaded();
    renderModalBlocks(card);

    if (!el.cardDialog.open) {
      el.cardDialog.showModal();
    }
    el.modalBody.scrollTop = 0;

    if (updateHash && location.hash !== `#${card.id}`) {
      history.replaceState(null, '', `#${card.id}`);
    }
  };

  const closeCardModal = () => {
    if (el.cardDialog.open) {
      el.cardDialog.close();
    }
    state.activeCardId = null;
    if (location.hash) {
      history.replaceState(null, '', location.pathname + location.search);
    }
  };

  const bindEvents = () => {
    el.brandLink.addEventListener('click', (e) => {
      e.preventDefault();
      resetAll();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    const toggleDemoFilter = (scrollToGrid = false) => {
      state.demoOnly = !state.demoOnly;
      syncFacetPressed();
      applyFilters();
      if (scrollToGrid && state.demoOnly) {
        el.demoFilter.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    };

    el.demoFilter.addEventListener('click', () => toggleDemoFilter(false));
    el.demoJumpBtn.addEventListener('click', () => toggleDemoFilter(true));

    let searchTimer = null;
    el.query.addEventListener('input', () => {
      state.query = el.query.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        if (state.query.trim()) ensureComponentsLoaded();
        applyFilters();
      }, 60);
    });

    el.clearQuery.addEventListener('click', () => {
      state.query = '';
      el.query.value = '';
      applyFilters();
      el.query.focus();
    });

    el.groupFilter.addEventListener('change', () => {
      state.group = el.groupFilter.value;
      applyFilters();
    });

    el.roleFilter.addEventListener('change', () => {
      state.role = el.roleFilter.value;
      applyFilters();
    });

    el.sortSelect.addEventListener('change', () => {
      state.sort = el.sortSelect.value;
      applyFilters();
    });

    el.toneFilters.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tone]');
      if (!btn) return;
      const next = btn.dataset.tone;
      state.tone = next === state.tone ? '' : next;
      syncFacetPressed();
      applyFilters();
    });

    el.colorFilters.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-color]');
      if (!btn) return;
      const next = btn.dataset.color;
      state.color = next === state.color ? '' : next;
      syncFacetPressed();
      applyFilters();
    });

    el.resetBtn.addEventListener('click', resetAll);
    el.emptyReset.addEventListener('click', resetAll);

    el.loadMore.addEventListener('click', () => {
      state.visibleCount += PAGE_SIZE;
      renderGrid();
    });

    el.grid.addEventListener('click', (e) => {
      const cardBtn = e.target.closest('[data-card-id]');
      if (!cardBtn) return;
      openCard(cardBtn.dataset.cardId);
    });

    el.modalClose.addEventListener('click', closeCardModal);
    el.cardDialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      closeCardModal();
    });
    el.cardDialog.addEventListener('click', (e) => {
      if (e.target === el.cardDialog) {
        closeCardModal();
        return;
      }
      const copyTarget = e.target.closest('[data-copy-value]');
      if (copyTarget) {
        const val = copyTarget.dataset.copyValue;
        const isHex = val.startsWith('#');
        copyText(val, isHex ? `Цвет скопирован: ${val}` : `Скопировано: ${val}`);
        return;
      }
      const roleTab = e.target.closest('[data-modal-role]');
      if (roleTab) {
        state.activeModalRole = roleTab.dataset.modalRole;
        renderModalBlocks(state.cardsById.get(state.activeCardId));
      }
    });

    el.modalPrev.addEventListener('click', () => {
      if (el.modalPrev.dataset.targetId) openCard(el.modalPrev.dataset.targetId);
    });
    el.modalNext.addEventListener('click', () => {
      if (el.modalNext.dataset.targetId) openCard(el.modalNext.dataset.targetId);
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && !el.cardDialog.open) {
        const tag = (document.activeElement?.tagName || '').toLowerCase();
        if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
          e.preventDefault();
          el.query.focus();
        }
      } else if (el.cardDialog.open && e.key === 'ArrowLeft' && el.modalPrev.dataset.targetId) {
        openCard(el.modalPrev.dataset.targetId);
      } else if (el.cardDialog.open && e.key === 'ArrowRight' && el.modalNext.dataset.targetId) {
        openCard(el.modalNext.dataset.targetId);
      }
    });

    window.addEventListener('hashchange', () => {
      const id = location.hash.replace(/^#/, '').trim().toUpperCase();
      if (id && state.cardsById.has(id)) {
        openCard(id, false);
      } else if (!id && el.cardDialog.open) {
        el.cardDialog.close();
      }
    });
  };

  const init = async () => {
    bindEvents();
    const metaUrl = document.body.dataset.metaUrl;
    const catalogUrl = document.body.dataset.catalogUrl;

    try {
      const [metaRes, catalogRes] = await Promise.all([fetch(metaUrl), fetch(catalogUrl)]);
      if (!metaRes.ok || !catalogRes.ok) {
        throw new Error('Не удалось загрузить индекс каталога');
      }
      state.meta = await metaRes.json();
      const rawCards = await catalogRes.json();

      state.cards = rawCards.map((card, idx) => {
        card._idx = idx;
        card._baseSearch = buildBaseSearchText(card);
        state.cardsById.set(card.id, card);
        return card;
      });

      populateFilters();
      applyFilters();
      el.indexStatus.textContent = 'Загрузка подробных описаний блоков…';

      // Open deep-linked card right away if hash present
      const initialId = location.hash.replace(/^#/, '').trim().toUpperCase();
      if (initialId && state.cardsById.has(initialId)) {
        openCard(initialId, false);
      }

      // Prefetch blocks index quietly so full-text search across descriptions works instantaneously
      if ('requestIdleCallback' in window) {
        window.requestIdleCallback(() => ensureComponentsLoaded(), { timeout: 1200 });
      } else {
        setTimeout(() => ensureComponentsLoaded(), 300);
      }
    } catch (err) {
      el.headerStat.textContent = 'Ошибка загрузки';
      el.grid.innerHTML = '';
      el.empty.hidden = false;
      el.empty.querySelector('h2').textContent = 'Не удалось загрузить каталог';
      el.empty.querySelector('p').textContent = String(err.message || err);
    }
  };

  init();
})();
