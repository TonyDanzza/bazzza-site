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
    modalBlocksOpen: false,
  };

  const $ = (id) => document.getElementById(id);

  const el = {
    brandLink: $('brand-link'),
    headerStat: $('header-stat'),
    query: $('query'),
    clearQuery: $('clear-query'),
    groupFilter: $('group-filter'),
    roleFilter: $('role-filter'),
    colorFilter: $('color-filter'),
    sortSelect: $('sort-select'),
    allFilter: $('all-filter'),
    allCount: $('all-count'),
    demoFilter: $('demo-filter'),
    demoFilterCount: $('demo-filter-count'),
    toneFilters: $('tone-filters'),
    resultCount: $('result-count'),
    resetBtn: $('reset-btn'),
    grid: $('grid'),
    empty: $('empty'),
    emptyReset: $('empty-reset'),
    loadMore: $('load-more'),
    indexStatus: $('index-status'),
    cardDialog: $('card-dialog'),
    modalStage: $('modal-stage'),
    modalCard: $('modal-card'),
    modalBody: $('modal-body'),
    modalPeekPrev: $('modal-peek-prev'),
    modalPeekPrevImg: $('modal-peek-prev-img'),
    modalPeekPrevCode: $('modal-peek-prev-code'),
    modalPeekPrevDemo: $('modal-peek-prev-demo'),
    modalPeekPrevTitle: $('modal-peek-prev-title'),
    modalPeekPrevNiche: $('modal-peek-prev-niche'),
    modalPeekNext: $('modal-peek-next'),
    modalPeekNextImg: $('modal-peek-next-img'),
    modalPeekNextCode: $('modal-peek-next-code'),
    modalPeekNextDemo: $('modal-peek-next-demo'),
    modalPeekNextTitle: $('modal-peek-next-title'),
    modalPeekNextNiche: $('modal-peek-next-niche'),
    modalCodeBtn: $('modal-code-btn'),
    modalDomain: $('modal-domain'),
    modalPrev: $('modal-prev'),
    modalNext: $('modal-next'),
    modalClose: $('modal-close'),
    modalImg: $('modal-img'),
    modalTitle: $('modal-title'),
    modalSummary: $('modal-summary'),
    modalTakeaways: $('modal-takeaways'),
    modalTakeawayList: $('modal-takeaway-list'),
    modalActions: $('modal-actions'),
    modalDemoUrl: $('modal-demo-url'),
    modalDemoHint: $('modal-demo-hint'),
    modalCopyCodeBtn: $('modal-copy-code-btn'),
    modalCopyCodeLabel: $('modal-copy-code-label'),
    modalOpenUrl: $('modal-open-url'),
    modalOpenLabel: $('modal-open-label'),
    modalBlocksToggle: $('modal-blocks-toggle'),
    modalBlocksToggleLabel: $('modal-blocks-toggle-label'),
    modalBlocksPanel: $('modal-blocks-panel'),
    modalNiche: $('modal-niche'),
    modalStylePalette: $('modal-style-palette'),
    taxPatternsGroup: $('tax-patterns-group'),
    modalPatterns: $('modal-patterns'),
    taxAwardsGroup: $('tax-awards-group'),
    modalAwards: $('modal-awards'),
    modalRoleTabs: $('modal-role-tabs'),
    modalBlocks: $('modal-blocks'),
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
    const liveDemosCount = Number(meta.liveDemosCount || 0);
    el.headerStat.textContent =
      liveDemosCount > 0
        ? `${formatNum(meta.totalSites)} ${plural(meta.totalSites, 'сайт', 'сайта', 'сайтов')} · ` +
          `${formatNum(liveDemosCount)} ${plural(liveDemosCount, 'живое демо', 'живых демо', 'живых демо')}`
        : `${formatNum(meta.totalSites)} ${plural(meta.totalSites, 'сайт', 'сайта', 'сайтов')}`;

    el.allCount.textContent = formatNum(meta.totalSites);
    if (liveDemosCount > 0) {
      el.demoFilter.hidden = false;
      el.demoFilterCount.textContent = formatNum(liveDemosCount);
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

    const colorFrag = document.createDocumentFragment();
    for (const item of meta.colors || []) {
      const opt = document.createElement('option');
      opt.value = item.value;
      opt.textContent = `${item.label} (${item.count})`;
      colorFrag.appendChild(opt);
    }
    el.colorFilter.appendChild(colorFrag);

    const toneLabelMap = {
      'светлый': 'Светлый',
      'средний тон': 'Средний',
      'тёмный': 'Тёмный',
    };
    const toneFrag = document.createDocumentFragment();
    for (const item of meta.tones || []) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'filter-tab';
      btn.dataset.tone = item.value;
      btn.setAttribute('aria-pressed', 'false');
      const label = document.createElement('span');
      label.textContent = toneLabelMap[item.value] || item.value;
      const count = document.createElement('span');
      count.className = 'tab-count';
      count.textContent = formatNum(item.count);
      btn.append(label, count);
      toneFrag.appendChild(btn);
    }
    el.toneFilters.appendChild(toneFrag);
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
    const sub = capFirst(card.ind || card.g);
    const demoUrl = safeRelUrl(card.dm);
    const badge = !demoUrl && card.aw && card.aw.length
      ? `<div class="card-badges"><span class="badge-float badge-float-dark">${esc(card.aw[0])}</span></div>`
      : '';

    const mediaHtml = `
      <div class="card-media">
        <img src="${esc(card.im)}" width="${Number(card.w) || 800}" height="${Number(card.h) || 500}" alt="${esc(card.t)}" loading="lazy" decoding="async">
        ${badge}
      </div>
    `;

    const metaInner = `<span class="card-sub"><span class="card-code">${esc(card.id)}</span>${esc(sub)}</span>`;
    const demoBadgeLayer = demoUrl
      ? `<div class="card-badge-layer"><a class="badge-float badge-float-demo" href="${esc(demoUrl)}" aria-label="Открыть живое демо ${esc(card.t)} (${esc(card.id)})"><span class="badge-demo-dot" aria-hidden="true"></span>Живое демо</a></div>`
      : '';

    return `
      <article class="card${demoUrl ? ' card-live' : ''}">
        <button type="button" class="card-trigger" data-card-id="${esc(card.id)}" aria-label="${esc(card.t)} (${esc(card.id)})">
          ${mediaHtml}
          <div class="card-head">
            <span class="card-title">${esc(card.t)}</span>
          </div>
          <div class="card-meta">${metaInner}</div>
        </button>
        ${demoBadgeLayer}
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
    el.colorFilter.value = '';
    el.sortSelect.value = 'curated';
    syncFacetPressed();
    applyFilters();
  };

  const syncFacetPressed = () => {
    const allActive = !state.demoOnly && !state.tone;
    el.allFilter.setAttribute('aria-pressed', allActive ? 'true' : 'false');
    el.demoFilter.setAttribute('aria-pressed', state.demoOnly ? 'true' : 'false');
    for (const btn of el.toneFilters.querySelectorAll('[data-tone]')) {
      btn.setAttribute('aria-pressed', !state.demoOnly && btn.dataset.tone === state.tone ? 'true' : 'false');
    }
  };

  const HIGH_VALUE_ROLES = new Set([
    'hero', 'estimate', 'demo', 'offer', 'faq', 'cta',
    'cards', 'gallery', 'works', 'form', 'benefits', 'news', 'pricing', 'plans',
  ]);
  const BOILERPLATE_OBS_RE = /сохранён отдельный кадр|снимок при прокрутке|статичный кадр|крупнейшая надпись/i;

  const cleanTakeawayText = (item) => {
    let text = String(item?.t ?? '').trim();
    const zone = String(item?.z ?? '').trim();
    if (!text) return '';
    if (zone && text.startsWith(`${zone} / `)) {
      text = text.slice(zone.length + 3).trim();
    }
    if (!text || (zone && norm(text) === norm(zone))) return '';
    if (text.length > 96) {
      text = `${text.slice(0, 93).replace(/\s+\S*$/, '')}…`;
    }
    return text;
  };

  const pickTakeaways = (items) => {
    const scored = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const text = cleanTakeawayText(item);
      if (!text) continue;
      const rawTitle = String(item.t || '').trim();
      const obs = String(item.o || '').trim();
      let score = 0;
      if (!rawTitle.includes(' / ')) score += 5;
      if (obs && !BOILERPLATE_OBS_RE.test(obs)) score += 3;
      if (item.m) score += 2;
      if (HIGH_VALUE_ROLES.has(item.r)) score += 1;
      if (text.length >= 16 && text.length <= 72) score += 1;
      scored.push({ text, role: item.r || '', key: norm(text), score, idx: i });
    }
    scored.sort((a, b) => b.score - a.score || a.idx - b.idx);

    const chosen = [];
    const seenKeys = new Set();
    const seenRoles = new Set();
    for (const c of scored) {
      if (chosen.length >= 3) break;
      if (seenKeys.has(c.key)) continue;
      if (c.role && seenRoles.has(c.role)) continue;
      chosen.push(c.text);
      seenKeys.add(c.key);
      if (c.role) seenRoles.add(c.role);
    }
    if (chosen.length < 3) {
      for (const c of scored) {
        if (chosen.length >= 3) break;
        if (seenKeys.has(c.key)) continue;
        chosen.push(c.text);
        seenKeys.add(c.key);
      }
    }
    return chosen;
  };

  const formatAwards = (card) => {
    const out = [];
    const seen = new Set();
    const push = (raw) => {
      const val = String(raw ?? '').trim();
      if (!val) return;
      const key = norm(val);
      if (seen.has(key)) return;
      seen.add(key);
      out.push(val);
    };
    const rt = String(card.rt || '').trim();
    if (rt && !/^bazzza\b/i.test(rt)) {
      const cleanRt = rt
        .replace(/\s*(?:\/\s*10|из\s*10)\s*$/i, '')
        .replace(/\s*[·/]\s*/g, ' ')
        .replace(/\s+Likes\b/i, ' лайков')
        .replace(/\s+/g, ' ')
        .trim();
      push(cleanRt);
    }
    for (const aw of card.aw || []) {
      push(aw);
    }
    return out;
  };

  const syncBlocksToggle = (count) => {
    const label = count > 0 ? `Все блоки (${count})` : 'Все блоки';
    el.modalBlocksToggleLabel.textContent = label;
    el.modalBlocksToggle.setAttribute('aria-expanded', state.modalBlocksOpen ? 'true' : 'false');
    el.modalBlocksPanel.hidden = !state.modalBlocksOpen;
  };

  const renderModalTakeaways = (items) => {
    const picks = pickTakeaways(items);
    if (picks.length === 0) {
      el.modalTakeawayList.innerHTML = '';
      el.modalTakeaways.hidden = true;
      return;
    }
    el.modalTakeawayList.innerHTML = picks.map((line) => `<li>${esc(line)}</li>`).join('');
    el.modalTakeaways.hidden = false;
  };

  const renderModalBlocks = (card) => {
    if (!card) return;
    const fallbackCount = Number(card.bc || 0);
    if (!state.components) {
      el.modalTakeaways.hidden = true;
      syncBlocksToggle(fallbackCount);
      if (state.componentsFailed) {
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
      el.modalRoleTabs.innerHTML = '';
      el.modalBlocks.innerHTML = '<div class="blocks-empty">Загружаем список блоков и приёмов…</div>';
      return;
    }

    const items = state.components[card.id] || [];
    renderModalTakeaways(items);
    syncBlocksToggle(items.length);
    el.modalBlocksToggle.hidden = items.length === 0;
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

  const updatePeekCard = (side, neighbor) => {
    const isPrev = side === 'prev';
    const btn = isPrev ? el.modalPeekPrev : el.modalPeekNext;
    const img = isPrev ? el.modalPeekPrevImg : el.modalPeekNextImg;
    const code = isPrev ? el.modalPeekPrevCode : el.modalPeekNextCode;
    const demo = isPrev ? el.modalPeekPrevDemo : el.modalPeekNextDemo;
    const title = isPrev ? el.modalPeekPrevTitle : el.modalPeekNextTitle;
    const niche = isPrev ? el.modalPeekPrevNiche : el.modalPeekNextNiche;

    if (!neighbor) {
      if (document.activeElement === btn) {
        el.modalCard.focus({ preventScroll: true });
      }
      btn.classList.add('is-empty');
      btn.disabled = true;
      btn.tabIndex = -1;
      btn.setAttribute('aria-hidden', 'true');
      btn.dataset.targetId = '';
      btn.setAttribute('aria-label', isPrev ? 'Предыдущая карточка' : 'Следующая карточка');
      return;
    }

    btn.classList.remove('is-empty');
    btn.disabled = false;
    btn.removeAttribute('tabindex');
    btn.removeAttribute('aria-hidden');
    btn.dataset.targetId = neighbor.id;
    btn.setAttribute(
      'aria-label',
      `${isPrev ? 'Предыдущая' : 'Следующая'} карточка: ${neighbor.t} (${neighbor.id})`
    );
    img.src = neighbor.im;
    img.alt = neighbor.t;
    code.textContent = neighbor.id;
    demo.hidden = !safeRelUrl(neighbor.dm);
    title.textContent = neighbor.t;
    niche.textContent = capFirst(neighbor.ind || neighbor.g || '');
  };

  let swapTimer = null;
  const triggerModalSwap = (direction) => {
    el.modalBody.style.setProperty('--swap-x', direction < 0 ? '-14px' : '14px');
    el.modalBody.classList.remove('is-swapping');
    void el.modalBody.offsetWidth;
    el.modalBody.classList.add('is-swapping');
    clearTimeout(swapTimer);
    swapTimer = setTimeout(() => {
      el.modalBody.classList.remove('is-swapping');
    }, 190);
  };

  const openCard = (cardId, updateHash = true, direction = 0) => {
    const card = state.cardsById.get(cardId);
    if (!card) return;
    const wasOpen = el.cardDialog.open;
    const prevId = state.activeCardId;
    state.activeCardId = card.id;
    state.activeModalRole = '';
    state.modalBlocksOpen = false;

    const idxInFiltered = state.filtered.findIndex((c) => c.id === card.id);
    const navList = idxInFiltered >= 0 ? state.filtered : state.cards;
    const navIdx = navList.findIndex((c) => c.id === card.id);
    const prevCard = navIdx > 0 ? navList[navIdx - 1] : null;
    const nextCard = navIdx >= 0 && navIdx < navList.length - 1 ? navList[navIdx + 1] : null;
    el.modalPrev.disabled = !prevCard;
    el.modalNext.disabled = !nextCard;
    el.modalPrev.dataset.targetId = prevCard ? prevCard.id : '';
    el.modalNext.dataset.targetId = nextCard ? nextCard.id : '';
    updatePeekCard('prev', prevCard);
    updatePeekCard('next', nextCard);

    el.modalImg.src = card.im;
    el.modalImg.alt = card.t;

    el.modalCodeBtn.textContent = card.id;
    el.modalCodeBtn.dataset.copyValue = card.id;
    el.modalDomain.textContent = card.d || '';
    el.modalDomain.hidden = !card.d;

    el.modalTitle.textContent = card.t;
    el.modalSummary.textContent = card.sum || '';
    el.modalSummary.hidden = !card.sum;

    el.modalCopyCodeBtn.dataset.copyValue = card.id;
    el.modalCopyCodeLabel.textContent = `Скопировать код ${card.id}`;

    const demoUrl = safeRelUrl(card.dm);
    const href = safeHref(card.u);

    if (demoUrl) {
      el.modalDemoUrl.href = demoUrl;
      el.modalDemoUrl.hidden = false;
      el.modalDemoHint.hidden = false;
      el.modalOpenUrl.className = 'pill-btn pill-btn-soft';
      el.modalOpenLabel.textContent = 'Открыть сайт';
      el.modalActions.append(el.modalDemoUrl, el.modalCopyCodeBtn, el.modalOpenUrl, el.modalBlocksToggle);
    } else {
      el.modalDemoUrl.href = '#';
      el.modalDemoUrl.hidden = true;
      el.modalDemoHint.hidden = true;
      el.modalOpenUrl.className = 'pill-btn pill-btn-dark';
      el.modalOpenLabel.textContent = 'Открыть сайт';
      el.modalActions.append(el.modalOpenUrl, el.modalCopyCodeBtn, el.modalDemoUrl, el.modalBlocksToggle);
    }

    if (href) {
      el.modalOpenUrl.href = href;
      el.modalOpenUrl.hidden = false;
    } else {
      el.modalOpenUrl.href = '#';
      el.modalOpenUrl.hidden = true;
    }

    // Right column taxonomy
    const nicheLabel = capFirst(card.ind || card.g || '');
    el.modalNiche.innerHTML = nicheLabel ? `<span class="tax-pill">${esc(nicheLabel)}</span>` : '';

    const toneLabel = capFirst(card.tn || 'средний тон');
    const palette = (card.p || []).slice(0, 5);
    const swatchHtml = palette
      .map((hex) => `
          <button type="button" class="swatch" data-copy-value="${esc(hex)}"
                  title="Скопировать ${esc(hex)}" aria-label="Скопировать цвет ${esc(hex)}">
            <span class="swatch-dot" style="background:${esc(hex)}" aria-hidden="true"></span>
            <span class="swatch-hex">${esc(hex)}</span>
          </button>
        `).join('');
    el.modalStylePalette.innerHTML = `<span class="tax-pill">${esc(toneLabel)}</span>${swatchHtml}`;

    const roleLabels = state.meta?.roleLabels || {};
    const patterns = [];
    const seenPatterns = new Set();
    for (const slug of card.rl || []) {
      const label = roleLabels[slug];
      if (!label) continue;
      const key = norm(label);
      if (seenPatterns.has(key)) continue;
      seenPatterns.add(key);
      patterns.push(label);
      if (patterns.length >= 6) break;
    }
    el.modalPatterns.innerHTML = patterns.map((p) => `<span class="tax-pill">${esc(p)}</span>`).join('');
    el.taxPatternsGroup.hidden = patterns.length === 0;

    const awards = formatAwards(card);
    el.modalAwards.innerHTML = awards.map((a) => `<span class="tax-pill">${esc(a)}</span>`).join('');
    el.taxAwardsGroup.hidden = awards.length === 0;

    el.modalBlocksToggle.hidden = Number(card.bc || 0) === 0;
    syncBlocksToggle(Number(card.bc || 0));
    ensureComponentsLoaded();
    renderModalBlocks(card);

    if (!wasOpen) {
      el.cardDialog.showModal();
      el.modalCard.focus({ preventScroll: true });
    } else if (prevId && prevId !== card.id) {
      let dir = direction;
      if (!dir) {
        const prevIdx = navList.findIndex((c) => c.id === prevId);
        dir = prevIdx >= 0 && navIdx < prevIdx ? -1 : 1;
      }
      triggerModalSwap(dir);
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

    el.allFilter.addEventListener('click', () => {
      state.demoOnly = false;
      state.tone = '';
      syncFacetPressed();
      applyFilters();
    });

    el.demoFilter.addEventListener('click', () => {
      state.demoOnly = !state.demoOnly;
      if (state.demoOnly) state.tone = '';
      syncFacetPressed();
      applyFilters();
    });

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

    el.colorFilter.addEventListener('change', () => {
      state.color = el.colorFilter.value;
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
      state.tone = !state.demoOnly && next === state.tone ? '' : next;
      state.demoOnly = false;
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
      if (e.target === el.cardDialog || e.target === el.modalStage) {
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
      if (el.modalPrev.dataset.targetId) openCard(el.modalPrev.dataset.targetId, true, -1);
    });
    el.modalNext.addEventListener('click', () => {
      if (el.modalNext.dataset.targetId) openCard(el.modalNext.dataset.targetId, true, 1);
    });
    el.modalPeekPrev.addEventListener('click', () => {
      if (el.modalPeekPrev.dataset.targetId) openCard(el.modalPeekPrev.dataset.targetId, true, -1);
    });
    el.modalPeekNext.addEventListener('click', () => {
      if (el.modalPeekNext.dataset.targetId) openCard(el.modalPeekNext.dataset.targetId, true, 1);
    });
    el.modalBlocksToggle.addEventListener('click', () => {
      state.modalBlocksOpen = !state.modalBlocksOpen;
      el.modalBlocksPanel.hidden = !state.modalBlocksOpen;
      el.modalBlocksToggle.setAttribute('aria-expanded', state.modalBlocksOpen ? 'true' : 'false');
      if (state.modalBlocksOpen) {
        ensureComponentsLoaded();
        requestAnimationFrame(() => {
          el.modalBlocksPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && !el.cardDialog.open) {
        const tag = (document.activeElement?.tagName || '').toLowerCase();
        if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
          e.preventDefault();
          el.query.focus();
        }
      } else if (el.cardDialog.open && e.key === 'ArrowLeft' && el.modalPrev.dataset.targetId) {
        openCard(el.modalPrev.dataset.targetId, true, -1);
      } else if (el.cardDialog.open && e.key === 'ArrowRight' && el.modalNext.dataset.targetId) {
        openCard(el.modalNext.dataset.targetId, true, 1);
      }
    });

    window.addEventListener('hashchange', () => {
      const id = location.hash.replace(/^#/, '').trim().toUpperCase();
      if (id && state.cardsById.has(id)) {
        openCard(id, false);
      } else if (!id && el.cardDialog.open) {
        el.cardDialog.close();
        state.activeCardId = null;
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
