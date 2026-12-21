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
    pilotOnly: false,
    sort: 'curated',
    activeCardId: null,
    activeModalRole: '',
    pilotCache: new Map(),
    pilotPromises: new Map(),
    pilotFailed: new Set(),
  };

  const PILOT_ROLE_LABELS = {
    hero: 'Первый экран',
    header: 'Шапка',
    footer: 'Подвал',
    cards: 'Карточки',
    faq: 'Вопросы и ответы',
    section: 'Секция',
  };

  const SAFE_COLOR_RE = /^(?:#[0-9a-fA-F]{3,8}|(?:rgba?|hsla?|lab|lch|oklab|oklch)\(\s*[\d.,\s/%+-]+\s*\))$/;

  const $ = (id) => document.getElementById(id);

  const el = {
    brandLink: $('brand-link'),
    headerStat: $('header-stat'),
    pilotJumpBtn: $('pilot-jump-btn'),
    pilotJumpLabel: $('pilot-jump-label'),
    query: $('query'),
    clearQuery: $('clear-query'),
    groupFilter: $('group-filter'),
    roleFilter: $('role-filter'),
    sortSelect: $('sort-select'),
    pilotFilter: $('pilot-filter'),
    pilotFilterLabel: $('pilot-filter-label'),
    pilotDivider: $('pilot-divider'),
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
    modalOpenUrl: $('modal-open-url'),
    pilotCtaCard: $('pilot-cta-card'),
    pilotCtaHeading: $('pilot-cta-heading'),
    pilotCtaScroll: $('pilot-cta-scroll'),
    modalMetaList: $('modal-meta-list'),
    modalSwatches: $('modal-swatches'),
    pilotBlocksSection: $('pilot-blocks-section'),
    pilotBlocksMeta: $('pilot-blocks-meta'),
    modalPilotBlocks: $('modal-pilot-blocks'),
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

  const cleanFontName = (raw) => {
    const first = String(raw ?? '').split(',')[0].trim().replace(/^["']+|["']+$/g, '');
    return first || String(raw ?? '').trim();
  };

  const formatKb = (chars) => {
    const kb = Math.max(1, Math.round(Number(chars || 0) / 1024));
    return `${kb} КБ`;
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

    const pilotSites = Number(meta.pilotSitesCount || 0);
    const pilotBlocks = Number(meta.pilotBlocksCount || 0);
    if (pilotSites > 0) {
      el.pilotFilter.hidden = false;
      el.pilotDivider.hidden = false;
      el.pilotFilterLabel.textContent = `С кодом блоков (${formatNum(pilotSites)})`;
      el.pilotJumpBtn.hidden = false;
      el.pilotJumpLabel.textContent =
        pilotBlocks > 0
          ? `Код блоков · ${formatNum(pilotBlocks)}`
          : `С кодом блоков · ${formatNum(pilotSites)}`;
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
    Boolean(state.query || state.group || state.role || state.tone || state.color || state.pilotOnly || state.sort !== 'curated');

  const cardMatches = (card, tokens) => {
    if (state.pilotOnly && !(card.pb > 0)) return false;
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
    const awardBadge = card.aw && card.aw.length
      ? `<div class="card-badges"><span class="badge-float badge-float-lime">${esc(card.aw[0])}</span></div>`
      : '';
    const codeBadge = card.pb > 0
      ? `<div class="card-badges-left"><span class="badge-float badge-float-code"><span class="badge-code-dot" aria-hidden="true"></span>Код · ${card.pb} ${plural(card.pb, 'блок', 'блока', 'блоков')}</span></div>`
      : '';

    return `
      <button type="button" class="card" data-card-id="${esc(card.id)}" aria-label="${esc(card.t)} (${esc(card.id)})">
        <div class="card-media">
          <img src="${esc(card.im)}" width="${Number(card.w) || 800}" height="${Number(card.h) || 500}" alt="${esc(card.t)}" loading="lazy" decoding="async">
          ${codeBadge}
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
    if (exactId && !state.group && !state.role && !state.tone && !state.color && !state.pilotOnly) {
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
    state.pilotOnly = false;
    state.sort = 'curated';
    el.query.value = '';
    el.groupFilter.value = '';
    el.roleFilter.value = '';
    el.sortSelect.value = 'curated';
    syncFacetPressed();
    applyFilters();
  };

  const syncFacetPressed = () => {
    el.pilotFilter.setAttribute('aria-pressed', state.pilotOnly ? 'true' : 'false');
    el.pilotJumpBtn.setAttribute('aria-pressed', state.pilotOnly ? 'true' : 'false');
    for (const btn of el.toneFilters.querySelectorAll('[data-tone]')) {
      btn.setAttribute('aria-pressed', btn.dataset.tone === state.tone ? 'true' : 'false');
    }
    for (const btn of el.colorFilters.querySelectorAll('[data-color]')) {
      btn.setAttribute('aria-pressed', btn.dataset.color === state.color ? 'true' : 'false');
    }
  };

  const ensurePilotBlocksLoaded = (card) => {
    if (!card || !card.pbu) return Promise.resolve(null);
    const url = safeRelUrl(card.pbu);
    if (!url) {
      state.pilotFailed.add(card.id);
      return Promise.resolve(null);
    }
    if (state.pilotCache.has(card.id)) return Promise.resolve(state.pilotCache.get(card.id));
    if (state.pilotPromises.has(card.id)) return state.pilotPromises.get(card.id);

    const promise = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((blocks) => {
        if (!Array.isArray(blocks)) throw new Error('Некорректный формат блоков');
        state.pilotCache.set(card.id, blocks);
        state.pilotFailed.delete(card.id);
        state.pilotPromises.delete(card.id);
        if (state.activeCardId === card.id && el.cardDialog.open) {
          renderPilotBlocks(card);
        }
        return blocks;
      })
      .catch(() => {
        state.pilotPromises.delete(card.id);
        state.pilotFailed.add(card.id);
        if (state.activeCardId === card.id && el.cardDialog.open) {
          renderPilotBlocks(card);
        }
        return null;
      });
    state.pilotPromises.set(card.id, promise);
    return promise;
  };

  const renderPilotBlocks = (card) => {
    if (!card || !card.pbu) {
      el.pilotBlocksSection.hidden = true;
      el.modalPilotBlocks.innerHTML = '';
      return;
    }
    el.pilotBlocksSection.hidden = false;

    const blocks = state.pilotCache.get(card.id);
    if (!blocks) {
      if (state.pilotFailed.has(card.id)) {
        el.pilotBlocksMeta.textContent = 'Ошибка загрузки';
        el.modalPilotBlocks.innerHTML =
          '<div class="blocks-empty">Не удалось загрузить готовые блоки. ' +
          '<button type="button" class="chip" id="retry-pilot-btn">Повторить</button></div>';
        const retryBtn = document.getElementById('retry-pilot-btn');
        if (retryBtn) {
          retryBtn.addEventListener('click', () => {
            state.pilotFailed.delete(card.id);
            renderPilotBlocks(card);
            ensurePilotBlocksLoaded(card);
          });
        }
        return;
      }
      el.pilotBlocksMeta.textContent = 'Загрузка блоков…';
      el.modalPilotBlocks.innerHTML = '<div class="blocks-empty">Загружаем готовые блоки с кодом и промптом…</div>';
      return;
    }

    el.pilotBlocksMeta.textContent =
      `${blocks.length} ${plural(blocks.length, 'блок', 'блока', 'блоков')} · HTML+CSS и промпт прямо в браузере, без расширений`;

    el.modalPilotBlocks.innerHTML = blocks.map((b, idx) => {
      const roleLabel = PILOT_ROLE_LABELS[b.role] || b.role || 'Блок';
      const imgUrl = safeRelUrl(b.image);
      const dims = b.width && b.height ? `${Number(b.width)}×${Number(b.height)} px` : '';
      const rawFonts = Array.isArray(b.fonts) ? b.fonts : [];
      const seenFonts = new Set();
      const fontPills = [];
      for (const f of rawFonts) {
        const clean = cleanFontName(f);
        if (clean && !seenFonts.has(clean.toLowerCase())) {
          seenFonts.add(clean.toLowerCase());
          fontPills.push(`<span class="pilot-font-pill" title="${esc(f)}">${esc(clean)}</span>`);
        }
      }
      const validColors = (Array.isArray(b.colors) ? b.colors : [])
        .map((c) => String(c || '').trim())
        .filter((c) => SAFE_COLOR_RE.test(c))
        .slice(0, 8);
      const colorDots = validColors.length
        ? `<span class="pilot-color-dots" aria-label="Цвета блока">${validColors
            .map((c) => `<i style="background:${esc(c)}" title="${esc(c)}"></i>`)
            .join('')}</span>`
        : '';
      const codeStr = String(b.code || '');
      const hasCode = Boolean(codeStr);
      const hasPrompt = Boolean(b.prompt);
      const copyIco = '<svg class="copy-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

      return `
        <article class="pilot-block-card" data-pilot-idx="${idx}">
          ${imgUrl ? `
            <div class="pilot-block-media">
              <button type="button" class="pilot-block-zoom" data-pilot-zoom="${idx}" aria-expanded="false" aria-label="Увеличить скриншот: ${esc(b.title || 'блок')}">
                <img src="${esc(imgUrl)}" width="${Number(b.width) || 960}" height="${Number(b.height) || 540}" alt="${esc(b.title || 'Готовый блок')}" loading="lazy" decoding="async">
              </button>
            </div>
          ` : ''}
          <div class="pilot-block-body">
            <div class="pilot-block-head">
              <div class="pilot-block-badges">
                <span class="role-badge">${esc(roleLabel)}</span>
                ${b.tag ? `<span class="tag-pill">&lt;${esc(b.tag)}&gt;</span>` : ''}
              </div>
              ${dims ? `<span class="pilot-block-dim">${esc(dims)}</span>` : ''}
            </div>
            <h4 class="pilot-block-title">${esc(b.title || 'Блок')}</h4>
            ${(fontPills.length || colorDots) ? `
              <div class="pilot-block-meta">
                ${fontPills.length ? `<span class="pilot-block-fonts">${fontPills.join('')}</span>` : ''}
                ${colorDots}
              </div>
            ` : ''}
            <div class="pilot-block-actions">
              ${hasPrompt ? `<button type="button" class="btn btn-dark pilot-btn" data-pilot-copy="prompt" data-pilot-idx="${idx}">${copyIco}<span>Копировать промпт</span></button>` : ''}
              ${hasCode ? `<button type="button" class="btn btn-outline pilot-btn" data-pilot-copy="code" data-pilot-idx="${idx}"><span>Копировать HTML+CSS</span></button>` : ''}
              ${hasCode ? `<button type="button" class="pilot-code-toggle" data-pilot-toggle="${idx}" aria-expanded="false">Посмотреть код</button>` : ''}
            </div>
          </div>
          ${hasCode ? `
            <div class="pilot-code-panel" id="pilot-code-panel-${idx}" hidden>
              <div class="pilot-code-bar">
                <span>HTML + CSS · ${esc(formatKb(codeStr.length))}</span>
                <button type="button" class="code-pill" data-pilot-copy="code" data-pilot-idx="${idx}">Копировать</button>
              </div>
              <pre class="pilot-code-pre"><code id="pilot-code-src-${idx}"></code></pre>
            </div>
          ` : ''}
        </article>
      `;
    }).join('');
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

    const href = safeHref(card.u);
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

    if (card.pb > 0 && card.pbu) {
      el.pilotCtaCard.hidden = false;
      el.pilotCtaHeading.textContent =
        `${card.pb} ${plural(card.pb, 'готовый блок', 'готовых блока', 'готовых блоков')} с кодом и промптом`;
    } else {
      el.pilotCtaCard.hidden = true;
    }

    ensureComponentsLoaded();
    if (card.pbu) {
      ensurePilotBlocksLoaded(card);
    }
    renderPilotBlocks(card);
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

    const togglePilotFilter = (scrollToGrid = false) => {
      state.pilotOnly = !state.pilotOnly;
      syncFacetPressed();
      applyFilters();
      if (scrollToGrid && state.pilotOnly) {
        el.pilotFilter.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    };

    el.pilotFilter.addEventListener('click', () => togglePilotFilter(false));
    el.pilotJumpBtn.addEventListener('click', () => togglePilotFilter(true));

    el.pilotCtaScroll.addEventListener('click', () => {
      if (!el.pilotBlocksSection.hidden) {
        el.pilotBlocksSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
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
      const pilotZoom = e.target.closest('[data-pilot-zoom]');
      if (pilotZoom) {
        const expanded = pilotZoom.getAttribute('aria-expanded') === 'true';
        pilotZoom.setAttribute('aria-expanded', expanded ? 'false' : 'true');
        return;
      }
      const pilotCopy = e.target.closest('[data-pilot-copy]');
      if (pilotCopy) {
        const idx = Number(pilotCopy.dataset.pilotIdx);
        const kind = pilotCopy.dataset.pilotCopy;
        const blocks = state.pilotCache.get(state.activeCardId) || [];
        const block = blocks[idx];
        if (!block) return;
        if (kind === 'prompt') {
          copyText(block.prompt, 'Промпт скопирован');
        } else {
          copyText(block.code, 'HTML+CSS скопирован');
        }
        return;
      }
      const pilotToggle = e.target.closest('[data-pilot-toggle]');
      if (pilotToggle) {
        const idx = Number(pilotToggle.dataset.pilotToggle);
        const panel = document.getElementById(`pilot-code-panel-${idx}`);
        const codeEl = document.getElementById(`pilot-code-src-${idx}`);
        if (!panel || !codeEl) return;
        const willOpen = panel.hidden;
        if (willOpen && !codeEl.dataset.filled) {
          const blocks = state.pilotCache.get(state.activeCardId) || [];
          const block = blocks[idx];
          codeEl.textContent = block ? String(block.code || '') : '';
          codeEl.dataset.filled = '1';
        }
        panel.hidden = !willOpen;
        pilotToggle.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        pilotToggle.textContent = willOpen ? 'Скрыть код' : 'Посмотреть код';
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
