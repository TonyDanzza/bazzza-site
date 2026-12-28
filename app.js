(() => {
  'use strict';

  const PAGE_SIZE = 36;

  const state = {
    meta: null,
    cards: [],
    sections: {},
    section: 'sites',
    cardsById: new Map(),
    components: null,
    componentsPromise: null,
    componentsFailed: false,
    componentTextIndex: new Map(),
    filtered: [],
    ...defaults(),
    activeCardId: null,
    activeModalRole: '',
    previewRole: '',
    modalBlocksOpen: false,
  };

  function defaults() {
    return { query: '', group: '', role: '', tone: '', color: '', hex: '', demoOnly: false, sort: 'curated' };
  }

  const $ = (id) => document.getElementById(id);
  const el = {
    toast: $('toast'),
    indexStatus: $('index-status'),
    cardDialog: $('card-dialog'),
    modalBlocksToggle: $('modal-blocks-toggle'),
    modalBlocksToggleLabel: $('modal-blocks-toggle-label'),
    modalBlocksPanel: $('modal-blocks-panel'),
    modalBlocks: $('modal-blocks'),
    modalTakeaways: $('modal-takeaways'),
    modalTakeawayList: $('modal-takeaway-list'),
    modalRoleTabs: $('modal-role-tabs'),
  };
  const cmd = $('cmd-dialog');
  const dialog = el.cardDialog;
  const lightbox = $('lightbox');
  const query = $('query');
  const cursor = $('cursor');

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
    if (!raw || /^[\/]|[\\\x00-\x1f]/.test(raw) || raw.includes('..') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) {
      return '';
    }
    return raw;
  };

  const DEMO_HOSTS = new Set(['demos.bazzza.art', 's3.twcstorage.ru']);
  const safeDemoUrl = (url) => {
    const rel = safeRelUrl(url);
    if (rel) return rel;
    try {
      const parsed = new URL(String(url ?? '').trim());
      if (parsed.protocol === 'https:' && DEMO_HOSTS.has(parsed.hostname.toLowerCase())) {
        return parsed.href;
      }
    } catch {
      // ignore invalid URL
    }
    return '';
  };

  const fallbackCopy = (text) => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    const focused = document.activeElement;
    (dialog.open ? dialog : document.body).appendChild(ta);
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
      focused?.focus({ preventScroll: true });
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
      card.sub,
      card.src,
      (card.tags || []).join(' '),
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
        el.indexStatus.textContent = '';
        if (cmd.open) renderCommand();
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
        if (cmd.open) renderCommand();
        if (state.section === 'sites') el.indexStatus.textContent = 'Подробные описания блоков временно недоступны.';
        if (state.activeCardId && el.cardDialog.open) {
          renderModalBlocks(state.cardsById.get(state.activeCardId));
        }
        return null;
      });
    return state.componentsPromise;
  };

  const capFirst = (str) => {
    const s = String(str ?? '').trim();
    return s ? s.charAt(0).toLocaleUpperCase('ru') + s.slice(1) : '';
  };

  const HIGH_VALUE_ROLES = new Set([
    'hero', 'estimate', 'demo', 'offer', 'faq', 'cta',
    'cards', 'gallery', 'works', 'form', 'benefits', 'news', 'pricing', 'plans',
  ]);
  const BOILERPLATE_OBS_RE = /сохранён отдельный кадр|снимок при прокрутке|статичный кадр|крупнейшая надпись/i;

  const cleanTakeawayText = (item) => {
    let text = String(item?.t ?? '').trim();
    const zone = String(item?.z ?? '').trim();
    if (!text || /^Фрагмент\s*\//i.test(text)) return '';
    if (zone && text.startsWith(`${zone} / `)) {
      text = text.slice(zone.length + 3).trim();
    }
    if (!/[а-яё]/i.test(text) || (zone && norm(text) === norm(zone))) return '';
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
      const val = String(raw ?? '').replace(/[\xB7\u{2022}]/gu, ',').trim();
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
        .replace(/\s*[\xB7/]\s*/g, ' ')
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
    const label = count > 0 ? `Все блоки сайта (${count})` : 'Все блоки';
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
    if (card.sec) {
      el.modalTakeaways.hidden = el.modalBlocksToggle.hidden = el.modalBlocksPanel.hidden = true;
      return;
    }
    el.modalBlocksToggle.hidden = false;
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
            ${b.id ? `<button type="button" class="code-pill" data-cursor="Взять" data-copy-value="${esc(b.id)}" title="Скопировать код блока">${esc(b.id)}</button>` : ''}
          </div>
          <h4>${esc(b.t)}</h4>
          ${b.o ? `<p class="block-text">${esc(b.o)}</p>` : ''}
          ${b.u ? `<p class="block-use"><strong>Как применить:</strong> ${esc(b.u)}</p>` : ''}
          ${tags ? `<div class="block-tags">${tags}</div>` : ''}
        </article>
      `;
    }).join('');
  };

  const rgb = (hex) => hex.slice(1).match(/../g).map((part) => parseInt(part, 16));
  const colorDistance = (card, target) => Math.min(
    ...card._colors.slice(0, 3).map(
      ([r, g, b], idx) => Math.hypot(r - target[0], g - target[1], b - target[2]) + idx * 22
    )
  );
  const dot = (hex) => `<i class="swatch" style="--color:${esc(hex)}"></i>`;
  const siteCount = (n) => `${formatNum(n)} ${plural(n, 'сайт', 'сайта', 'сайтов')}`;
  const sectionCount = (n) => {
    if (state.section === 'sites') return siteCount(n);
    if (state.section === 'webapp') return `${formatNum(n)} ${plural(n, 'приложение', 'приложения', 'приложений')}`;
    if (state.section === 'shots') return `${formatNum(n)} ${plural(n, 'шот', 'шота', 'шотов')}`;
    return `${formatNum(n)} ${plural(n, 'презентация', 'презентации', 'презентаций')}`;
  };
  const niche = (card) => capFirst(card.sub || card.ind || card.g);
  const active = (node, yes) => node.setAttribute('aria-pressed', String(yes));

  const dropdowns = [];
  function closeDropdowns(except = null) {
    for (const dd of dropdowns) {
      if (dd === except || dd.menu.hidden) continue;
      dd.menu.hidden = true;
      dd.trigger.setAttribute('aria-expanded', 'false');
    }
  }
  function setupDropdown(triggerId, menuId, items, defaultLabel, stateKey, toneDots = false) {
    const trigger = $(triggerId);
    const menu = $(menuId);
    const toneClass = (v) => v === 'светлый' ? 'tone-dot-light' : v === 'тёмный' ? 'tone-dot-dark' : 'tone-dot-mid';
    const allBtn = `<button type="button" class="dropdown-opt dropdown-opt-all" role="option" data-val="" aria-selected="true"><span class="dropdown-opt-name">${esc(defaultLabel)}</span></button>`;
    const opts = items.map(({ value, label, count }) => `
      <button type="button" class="dropdown-opt" role="option" data-val="${esc(value)}" aria-selected="false">
        <span class="dropdown-opt-name">${toneDots ? `<i class="tone-dot ${toneClass(value)}" aria-hidden="true"></i>` : ''}${esc(label)}</span>
        <span class="dropdown-opt-count">${formatNum(count)}</span>
      </button>`).join('');
    menu.innerHTML = allBtn + opts;
    const dd = { trigger, menu, defaultLabel, stateKey };
    dropdowns.push(dd);
    trigger.onclick = (e) => {
      e.stopPropagation();
      const opening = menu.hidden;
      closeDropdowns(dd);
      menu.hidden = !opening;
      trigger.setAttribute('aria-expanded', String(opening));
      if (opening) (menu.querySelector('[aria-selected=true]') || menu.firstElementChild)?.focus({ preventScroll: true });
    };
    menu.onclick = (e) => {
      const opt = e.target.closest('.dropdown-opt');
      if (!opt) return;
      state[stateKey] = opt.dataset.val;
      closeDropdowns();
      applyFilters();
      trigger.focus({ preventScroll: true });
    };
    menu.onkeydown = (e) => {
      const list = [...menu.querySelectorAll('.dropdown-opt')];
      const idx = list.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); closeDropdowns(); trigger.focus(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); list[(idx + 1) % list.length]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); list[(idx - 1 + list.length) % list.length]?.focus(); }
      else if (e.key === 'Home') { e.preventDefault(); list[0]?.focus(); }
      else if (e.key === 'End') { e.preventDefault(); list[list.length - 1]?.focus(); }
    };
  }
  function syncDropdown(triggerId, menuId, value, defaultLabel, labelMap) {
    const trigger = $(triggerId);
    const menu = $(menuId);
    trigger.dataset.value = value;
    trigger.dataset.active = String(!!value);
    trigger.querySelector('.dropdown-label').textContent = value ? (labelMap ? (labelMap[value] || value) : capFirst(value)) : defaultLabel;
    menu.querySelectorAll('.dropdown-opt').forEach((opt) => {
      opt.setAttribute('aria-selected', String(opt.dataset.val === value));
    });
  }

  const sectionCopy = {
    sites: [$('section-label').textContent, $('section-intro').textContent, query.placeholder, $('cmd-query').placeholder],
    webapp: ['WebApp', 'Откройте живое демо и выберите таблицу, график или панель, чтобы скопировать промпт.', 'Найти дашборд, таблицу или код W008…'],
    decks: ['Презентации', 'Листайте слайды и копируйте промпт или снимок всего слайда либо его части.', 'Найти презентацию, бренд или код PR001…'],
    shots: ['Шоты', 'Отдельные UI-кадры от топовых дизайн-студий — скопируйте промпт, снимок или выделите компонент.', 'Найти шот, студию или код SH001…'],
  };

  function countsBy(field) {
    const counts = new Map();
    for (const card of state.cards) counts.set(card[field], (counts.get(card[field]) || 0) + 1);
    return Array.from(counts, ([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
  }

  function selectSection(section) {
    closeDropdowns();
    dropdowns.length = 0;
    state.section = section;
    state.cards = state.sections[section];
    Object.assign(state, defaults());
    const sites = section === 'sites';
    const { roles, colors } = state.meta;
    const groups = sites ? state.meta.groups : countsBy('sub');
    const tones = sites ? state.meta.tones : countsBy('tn');
    const demos = state.cards.filter((card) => safeDemoUrl(card.dm)).length;
    const [label, intro, placeholder, cmdPlaceholder] = sectionCopy[section];
    $('section-label').textContent = label;
    $('section-intro').textContent = intro;
    query.placeholder = placeholder;
    $('cmd-query').placeholder = cmdPlaceholder || placeholder;
    $('header-stat').textContent = sites ? `${siteCount(state.cards.length)}, ${demos} живых демо` : sectionCount(state.cards.length);
    $('grid').setAttribute('aria-label', sites ? 'Сайты' : label);
    const randomLabel = sites ? 'Случайный сайт' : section === 'webapp' ? 'Случайное приложение' : section === 'shots' ? 'Случайный шот' : 'Случайная презентация';
    $('random-site-btn').setAttribute('aria-label', randomLabel);
    $('modal-random').lastChild.textContent = randomLabel;
    $('role-dropdown').hidden = !sites;
    document.querySelector('[data-sort="blocks"]').hidden = !sites;
    el.indexStatus.textContent = '';
    $('all-count').textContent = state.cards.length;
    $('demo-filter').hidden = !demos;
    $('demo-filter-count').textContent = demos;
    for (const btn of $('sections').children) {
      const key = btn.dataset.section;
      btn.hidden = !state.sections[key].length;
      btn.querySelector('small').textContent = state.sections[key].length;
      active(btn, key === section);
    }
    $('sections').hidden = !state.sections.webapp.length && !state.sections.decks.length && !state.sections.shots.length;
    $('categories').querySelectorAll('[data-group]').forEach((btn) => btn.remove());
    $('categories').scrollLeft = 0;
    for (const { value, count } of groups) {
      $('categories').insertAdjacentHTML('beforeend',
        `<button class="pill" data-group="${esc(value)}">${esc(value)} <small>${count}</small></button>`);
    }
    setupDropdown('role-filter', 'role-menu', roles, 'Любой блок', 'role');
    setupDropdown('tone-filter', 'tone-menu', tones.map((t) => ({ ...t, label: capFirst(t.value) })), 'Любой тон', 'tone', true);
    $('color-swatches').querySelectorAll('button').forEach((btn) => btn.remove());
    for (const { value, label, hex } of colors) {
      if (!sites && !state.cards.some((c) => c.cf.includes(value))) continue;
      $('color-swatches').insertAdjacentHTML('beforeend',
        `<button data-color="${esc(value)}" data-cursor="Цвет" title="${esc(label)}" aria-label="${esc(label)}">${dot(hex)}</button>`);
    }
    const quick = sites ? [
      ['demoOnly', true, `Живые демо (${demos})`],
      ...['foot', 'plans', 'cta', 'form', 'cards', 'faq', 'reviews', 'gallery']
        .map((role) => ['role', role, state.meta.roleLabels[role]]),
    ] : groups.map(({ value }) => ['group', value, value]);
    $('quick-links').replaceChildren();
    for (const [field, value, label] of quick) {
      const btn = document.createElement('button');
      btn.className = 'pill';
      btn.textContent = label;
      btn.onclick = () => showCatalog({ [field]: value });
      $('quick-links').append(btn);
    }
    requestAnimationFrame(syncFade);
  }

  const ROLE_SYNONYMS = {
    foot: ['футер', 'футеры', 'футтер', 'футтеры', 'подвал', 'подвалы', 'footer', 'footers', 'низ сайта'],
    plans: ['тариф', 'тарифы', 'цена', 'цены', 'прайс', 'прайсы', 'стоимость', 'pricing', 'price', 'plans'],
    cta: ['cta', 'цта', 'призыв', 'призыв к действию', 'кнопка', 'кнопки', 'блок кнопки', 'блок с кнопкой', 'button', 'buttons'],
    form: ['форма', 'формы', 'инпут', 'инпуты', 'текстфилд', 'текстфилды', 'textfield', 'textfields', 'input', 'inputs',
      'поле ввода', 'поля ввода', 'заявка', 'обратная связь', 'form', 'forms'],
    subscribe: ['подписка', 'рассылка', 'newsletter', 'email'],
    faq: ['faq', 'фак', 'вопросы', 'частые вопросы', 'вопросы и ответы', 'аккордеон', 'accordion'],
    cards: ['карточка', 'карточки', 'сетка карточек', 'бэнто', 'бенто', 'bento', 'cards'],
    switch: ['вкладки', 'табы', 'таб', 'переключатель', 'переключатели', 'tabs', 'switch', 'toggle'],
    reviews: ['отзыв', 'отзывы', 'testimonials', 'reviews'],
    gallery: ['галерея', 'галереи', 'слайдер', 'карусель', 'gallery', 'slider', 'carousel'],
    services: ['услуги', 'услуга', 'сервисы', 'services'],
    team: ['команда', 'сотрудники', 'team'],
    works: ['портфолио', 'кейсы', 'проекты', 'portfolio', 'cases'],
    clients: ['клиенты', 'логотипы', 'партнеры', 'партнёры', 'clients', 'logos'],
    metrics: ['цифры', 'статистика', 'метрики', 'показатели', 'metrics', 'stats'],
    steps: ['этапы', 'шаги', 'процесс', 'как работает', 'steps'],
    contact: ['контакты', 'контакт', 'contact', 'contacts'],
    mobile: ['меню', 'мобильное меню', 'бургер', 'навигация', 'menu', 'nav'],
    hero: ['хиро', 'герой', 'первый экран', 'главный экран', 'hero'],
  };
  const rolesByPhrase = new Map(Object.entries(ROLE_SYNONYMS)
    .flatMap(([role, phrases]) => phrases.map((phrase) => [norm(phrase), role])));
  const maxPhraseWords = Math.max(...Array.from(rolesByPhrase.keys(), (phrase) => phrase.split(' ').length));
  const formRoles = ['form', 'subscribe', 'contact'];

  // Match the longest phrase first so "вопросы и ответы" consumes all three words.
  function queryTerms(text) {
    const words = text.trim().split(/\s+/);
    const terms = [];
    for (let i = 0; i < words.length;) {
      for (let n = Math.min(maxPhraseWords, words.length - i); n > 0; n--) {
        const raw = words.slice(i, i + n).join(' ');
        const value = norm(raw);
        const role = state.section === 'sites' && rolesByPhrase.get(value);
        if (!role && n > 1) continue;
        terms.push({ raw, value, role });
        i += n;
        break;
      }
    }
    return terms;
  }

  function inferRole(text) {
    return queryTerms(text).find((term) => term.role)?.role || '';
  }

  function activeBlockRole() {
    if (state.role && state.role !== 'hero') return state.role;
    const role = inferRole(state.query);
    return role === 'hero' ? '' : role;
  }

  function previewImage(card, role) {
    const shownRole = role === 'form' ? formRoles.find((r) => card.bi?.[r]) : role;
    const crop = shownRole && shownRole !== 'hero' && safeRelUrl(card.bi?.[shownRole]);
    return { src: crop || safeRelUrl(card.im), role: crop ? shownRole : '' };
  }

  function search(text) {
    const q = norm(text);
    if (!q) return state.cards;
    const exact = state.cardsById.get(q.toUpperCase());
    if (exact) return state.cards.includes(exact) ? [exact] : [];
    const terms = queryTerms(q);
    const requestedRole = terms.find((term) => term.role)?.role;
    const matches = [];
    for (const card of state.cards) {
      const extra = state.componentTextIndex.get(card.id) || '';
      if (!terms.every(({ role, value }) => {
        if (role === 'form') return formRoles.some((r) => card.rl.includes(r));
        if (role) return card.rl.includes(role);
        return card._baseSearch.includes(value) || extra.includes(value);
      })) continue;
      const shownRole = requestedRole && previewImage(card, requestedRole).role;
      const score = requestedRole && terms.length === 1 ? 0
        : norm(card.t).startsWith(q) || norm(card.id).startsWith(q) ? 3
        : card.rl?.some((r) => norm(state.meta.roleLabels[r]) === q) ? 2
        : card._baseSearch.includes(q) ? 1 : 0;
      const previewBonus = shownRole ? (shownRole === requestedRole ? 6 : 4) : 0;
      matches.push({ card, score: score + previewBonus + (card.dm ? 0.5 : 0) });
    }
    return matches.sort((a, b) => b.score - a.score).map((m) => m.card);
  }

  function cardMarkup(card, index, role) {
    const preview = previewImage(card, role);
    const demo = safeDemoUrl(card.dm);
    const count = card.slides?.length;
    const award = !role && card.aw?.find((a) => /^(SOTD|FOTD)$/i.test(a));
    const label = niche(card);
    return `<article class="card" data-id="${esc(card.id)}"${card.sec ? ` data-sec="${esc(card.sec)}"` : ''} style="--delay:${Math.min(index, 11) * 24}ms">
      <button class="card-trigger" data-cursor="Открыть" aria-haspopup="dialog">
        <span class="cover${preview.role ? ' is-block-crop' : ''}">
          <img src="${esc(preview.src)}" alt="" loading="${index < 8 ? 'eager' : 'lazy'}" width="800" height="500">
          <span class="overlay mono" aria-hidden="true">
            <span class="${award ? 'award' : ''}">${esc(award || label)}</span>
            <span>${card.sec ? `${card.w} × ${card.h} px` : `${card.bc} ${plural(card.bc, 'блок', 'блока', 'блоков')}`}</span>
          </span>
        </span>
        <span class="card-name">${esc(card.t)}</span>
      </button>
      <div class="card-foot">
        <span class="card-meta mono"><span>${esc(card.id)}</span><span class="card-meta-text">${esc(preview.role ? state.meta.roleLabels[preview.role] : label)}</span>${card.sec ? `<span class="card-source">${esc(card.src)}</span>` : ''}</span>
        ${demo ? `<a class="card-demo-pill" href="${esc(demo)}" data-cursor="Демо"><i class="live"></i>Демо</a>` : ''}
        ${count ? `<span class="slide-count">${count} ${plural(count, 'слайд', 'слайда', 'слайдов')}</span>` : ''}
      </div>
    </article>`;
  }

  function appendPage() {
    const start = $('grid').childElementCount;
    const batch = state.filtered.slice(start, start + PAGE_SIZE);
    const role = activeBlockRole();
    $('grid').insertAdjacentHTML('beforeend', batch.map((card, i) => cardMarkup(card, i, role)).join(''));
    $('load-more').hidden = start + batch.length >= state.filtered.length;
  }

  function applyFilters() {
    const { group, role, tone, demoOnly, color, hex, sort } = state;
    if (state.section === 'sites' && state.query && !state.components && !state.componentsFailed) {
      el.indexStatus.textContent = 'Ищем в описаниях блоков…';
      ensureComponentsLoaded();
    }
    let list = search(state.query).filter((c) =>
      (!demoOnly || safeDemoUrl(c.dm)) && (!group || (c.sub || c.g) === group) &&
      (!role || c.rl.includes(role)) && (!tone || c.tn === tone) && (!color || c.cf.includes(color)));
    if (sort === 'blocks') list.sort((a, b) => b.bc - a.bc);
    if (sort === 'id') list.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
    if (hex) {
      const target = rgb(hex);
      list = list.map((card) => ({ card, distance: colorDistance(card, target) }))
        .filter((m) => m.distance <= 64).sort((a, b) => a.distance - b.distance).map((m) => m.card);
    }
    state.filtered = list;
    $('grid').replaceChildren();
    appendPage();
    $('empty').hidden = list.length > 0;
    $('random-site-btn').disabled = !list.length;
    $('result-count').textContent = list.length === state.cards.length
      ? sectionCount(list.length) : `${list.length} из ${state.cards.length}`;
    $('reset-btn').hidden = Object.entries(defaults()).every(([key, val]) => state[key] === val);
    if (query.value !== state.query) query.value = state.query;
    $('clear-query').hidden = !state.query;
    syncDropdown('role-filter', 'role-menu', role, 'Любой блок', state.meta.roleLabels);
    syncDropdown('tone-filter', 'tone-menu', tone, 'Любой тон', null);
    const blockRole = activeBlockRole();
    const chip = $('block-mode-chip');
    chip.hidden = !blockRole;
    if (blockRole) {
      const label = state.meta.roleLabels[blockRole];
      chip.textContent = `Блоки: ${label} ×`;
      chip.setAttribute('aria-label', `Снять фильтр «${label}»`);
    }
    $('hex-filter-chip').hidden = !hex;
    if (hex) $('hex-filter-chip').innerHTML = `${dot(hex)} ${esc(hex)} ×`;
    active($('all-filter'), !demoOnly && !group);
    active($('demo-filter'), demoOnly);
    document.querySelectorAll('[data-group]').forEach((btn) => active(btn, btn.dataset.group === group));
    document.querySelectorAll('[data-color]').forEach((btn) => active(btn, btn.dataset.color === color));
    document.querySelectorAll('[data-sort]').forEach((btn) => active(btn, btn.dataset.sort === sort));
    if (dialog.open) updateNeighbors();
    refreshPointer();
  }

  function showCatalog(filters = {}) {
    if (cmd.open) cmd.close();
    if (dialog.open) closeCard();
    Object.assign(state, defaults(), filters);
    applyFilters();
    $('categories').scrollLeft = 0;
    window.scrollTo(0, 0);
    $('topbar').classList.remove('away');
  }

  let results = [];
  let selected = 0;
  function selectResult(index) {
    const options = $('cmd-results').children;
    if (!options.length) return;
    selected = (index + options.length) % options.length;
    Array.from(options).forEach((item, i) => item.setAttribute('aria-selected', String(i === selected)));
    $('cmd-query').setAttribute('aria-activedescendant', options[selected].id);
    options[selected].scrollIntoView({ block: 'nearest' });
  }

  function matchReason(card, q) {
    if (!q) return '';
    const nq = norm(q);
    if (norm(card.id) === nq) return 'Код';
    for (const r of card.rl || []) {
      const label = state.meta?.roleLabels?.[r] || '';
      if (label && (norm(label).includes(nq) || nq.includes(norm(label)))) return `Блок: ${label}`;
    }
    const items = state.components?.[card.id] || [];
    for (const b of items) {
      if (norm([b.t, b.z, b.o, b.u, (b.g || []).join(' ')].join(' ')).includes(nq)) {
        return `Блок: ${b.z || state.meta?.roleLabels?.[b.r] || 'элемент'}`;
      }
    }
    if (norm(card.ind || '').includes(nq) || norm(card.g || '').includes(nq)) return 'Ниша';
    return '';
  }

  function renderCommand() {
    const input = $('cmd-query');
    const q = input.value.trim();
    const sites = state.section === 'sites';
    if (sites && q && !state.components && !state.componentsFailed) ensureComponentsLoaded();
    const role = inferRole(q);
    results = q ? search(q) : [];
    $('cmd-start').hidden = !!q;
    $('cmd-all').hidden = !results.length;
    $('cmd-all').textContent = `Показать все ${results.length} в каталоге →`;
    $('cmd-status').textContent = !q ? '' : sites && state.componentsFailed ? 'Поиск по описаниям блоков недоступен.'
      : sites && !state.components ? 'Ищем в описаниях блоков…' : results.length ? '' : 'Ничего не найдено';
    input.setAttribute('aria-expanded', String(!!results.length));
    input.removeAttribute('aria-activedescendant');
    $('cmd-results').innerHTML = results.slice(0, 6).map((card, i) => {
      const preview = previewImage(card, role);
      const reason = preview.role ? `Блок: ${state.meta.roleLabels[preview.role]}` : matchReason(card, q);
      return `
      <button id="match-${i}" role="option" tabindex="-1" data-index="${i}">
        <img class="${preview.role ? 'is-block-crop' : ''}" src="${esc(preview.src)}" width="56" height="35" alt="">
        <span>${esc(card.t)}<small class="mono">${esc(card.id)}<span>${esc(niche(card))}</span></small></span>
        <span class="cmd-match-right">
          ${reason ? `<span class="cmd-reason">${esc(reason)}</span>` : ''}
          ${card.dm ? '<i class="live" aria-label="Есть демо"></i>' : ''}
        </span>
      </button>`;
    }).join('');
    selectResult(0);
  }

  function openCommand() {
    if (dialog.open) closeCard();
    $('cmd-query').value = '';
    cmd.showModal();
    cmd.append(cursor);
    renderCommand();
    $('cmd-query').focus();
    refreshPointer();
  }

  function chooseResult(i) {
    if (!results[i]) return;
    cmd.close();
    openCard(results[i].id, inferRole($('cmd-query').value));
  }

  function bindCommand() {
    $('open-cmd-search').onclick = openCommand;
    $('cmd-close').onclick = () => cmd.close();
    cmd.onclick = (event) => {
      if (event.target === cmd) cmd.close();
      const option = event.target.closest('[data-index]');
      if (option) chooseResult(Number(option.dataset.index));
    };
    $('cmd-query').oninput = renderCommand;
    $('cmd-query').onkeydown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cmd.close();
        return;
      }
      if (event.isComposing || !results.length) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        chooseResult(selected);
      }
      if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        selectResult(selected + (event.key === 'ArrowDown' ? 1 : -1));
      }
    };
    $('cmd-all').onclick = () => showCatalog({ query: $('cmd-query').value.trim() });
  }

  function navigationList() {
    const current = state.cardsById.get(state.activeCardId);
    return state.filtered.includes(current) ? state.filtered : state.cards;
  }

  function updateNeighbors() {
    const list = navigationList();
    const i = list.indexOf(state.cardsById.get(state.activeCardId));
    $('modal-counter').textContent = `${i + 1} из ${list.length}`;
    for (const [id, topId, delta] of [['modal-prev', 'modal-top-prev', -1], ['modal-next', 'modal-top-next', 1]]) {
      const neighbor = list[(i + delta + list.length) % list.length];
      $(id).disabled = $(topId).disabled = list.length < 2;
      $(id).dataset.id = $(topId).dataset.id = neighbor.id;
      $(id).querySelector('strong').textContent = neighbor.t;
    }
    $('modal-random').disabled = list.length < 2;
  }

  function randomCard() {
    const options = dialog.open ? navigationList().filter((c) => c.id !== state.activeCardId) : state.filtered;
    if (options.length) openCard(options[Math.floor(Math.random() * options.length)].id);
  }

  function renderPalette(card) {
    const saturated = card._colors.findIndex((v) => Math.max(...v) - Math.min(...v) >= 48);
    $('modal-ambient-glow').style.setProperty('--glow-color', card.p[saturated] || 'var(--faint)');
    $('modal-palette').innerHTML = card.p.map((hex) => `
      <span class="hex">
        <button class="hex-copy-btn" data-hex="${hex}" data-cursor="Взять" aria-label="Скопировать ${hex}">${dot(hex)}${hex}</button>
        <button class="hex-find-btn" data-find="${hex}" data-cursor="Цвет" title="Найти карточки с похожим цветом" aria-label="Найти карточки с цветом, похожим на ${hex}"><svg><use href="#filter-hex"/></svg></button>
      </span>`).join('');
  }

  function renderPreview(card, role) {
    const preview = previewImage(card, role);
    const image = $('modal-img');
    image.src = preview.src;
    image.alt = preview.role ? `${state.meta.roleLabels[preview.role]} — ${card.t}` : card.sec ? card.t : `Главная страница сайта ${card.t}`;
    image.classList.toggle('is-block-crop', !!preview.role);
    active($('modal-view-block'), !!preview.role);
    active($('modal-view-hero'), !preview.role);
    return preview.role;
  }

  function openCard(id, role = dialog.open ? state.previewRole : activeBlockRole()) {
    const card = state.cardsById.get(id);
    if (!card) return;
    closeLightbox(false);
    if (cmd.open) cmd.close();
    const section = card.sec || 'sites';
    if (section !== state.section) {
      selectSection(section);
      applyFilters();
      role = '';
    }
    state.activeCardId = id;
    const demo = safeDemoUrl(card.dm);
    const webapp = card.sec === 'webapp';
    const deck = section === 'decks' && card.slides?.length > 1;
    const shot = section === 'shots';
    configureDeck(deck ? card : null, shot ? card : null);
    setCropMode(false);
    dialog.classList.toggle('curated', !!card.sec);
    dialog.classList.toggle('shot', shot);
    dialog.classList.toggle('tall-frame', !!card.sec && !deck && !shot && isTallFrame(card.w, card.h));
    frameViewport.scrollTop = 0;
    $('modal-crop-btn').hidden = !card.sec || !!demo;
    if (card.sec) {
      dialog.style.setProperty('--frame-ratio', card.w / card.h);
      const framePresets = section === 'decks' || section === 'shots';
      for (const button of $('crop-presets').querySelectorAll('[data-preset]')) {
        const preset = button.dataset.preset;
        if (preset === 'full') button.textContent = framePresets ? 'Весь кадр' : 'Весь экран';
        else button.hidden = (preset === 'center') !== framePresets;
      }
    }
    state.activeModalRole = '';
    state.modalBlocksOpen = false;
    el.toast.hidden = true;
    $('modal-title').textContent = card.t;
    $('modal-group').textContent = card.g;
    $('modal-domain').textContent = card.sec ? card.src : card.d;
    $('modal-copy-code-label').textContent = `Код ${id}`;
    $('modal-summary').textContent = card.sec ? card.sub : card.sum || capFirst(card.ty);
    state.previewRole = role;
    const shownRole = deck ? '' : renderPreview(card, role);
    $('modal-view-switch').hidden = !shownRole;
    $('modal-view-block').textContent = state.meta.roleLabels[shownRole] || '';
    $('modal-demo-url').textContent = webapp ? 'Открыть живой WebApp' : 'Демо сайта';
    $('modal-demo-hint').textContent = webapp
      ? 'Откроется интерактивный дашборд: кликните по сайдбару, таблице или графику, чтобы скопировать промпт 1-в-1'
      : siteDemoHint;
    $('modal-demo-url').hidden = $('modal-demo-hint').hidden = !demo;
    if (demo) $('modal-demo-url').href = demo;
    else $('modal-demo-url').removeAttribute('href');
    $('modal-open-url').dataset.cursor = card.sec ? 'Источник' : 'Сайт ↗';
    $('modal-open-url').href = safeHref(card.u);
    $('modal-open-url').hidden = !safeHref(card.u);
    $('modal-open-url').textContent = card.sec ? 'Источник ↗' : 'Открыть сайт ↗';
    $('modal-open-url').classList.toggle('primary', !demo && !card.sec);
    $('patterns-title').textContent = card.sec ? 'Приёмы' : 'Приёмы и блоки';
    $('modal-niche-label').textContent = card.sec ? 'Размер кадра' : 'Ниша';
    $('modal-patterns').innerHTML = card.sec
      ? card.tags.map((tag) => `<span class="chip">${esc(tag)}</span>`).join('')
      : card.rl.slice(0, 6).map((role) =>
        `<button class="chip" data-role="${esc(role)}">${esc(state.meta.roleLabels[role])}</button>`).join('');
    $('modal-niche').textContent = card.sec ? `${card.w} × ${card.h} px` : niche(card);
    $('modal-tone').textContent = capFirst(card.tn);
    const awards = formatAwards(card);
    if (card.sec) {
      $('modal-third-dt').textContent = 'Код';
      $('modal-awards').textContent = card.id;
    } else if (awards.length) {
      $('modal-third-dt').textContent = 'Награды';
      $('modal-awards').textContent = awards.join(', ');
    } else {
      $('modal-third-dt').textContent = 'Блоки';
      $('modal-awards').textContent = `${card.bc} ${plural(card.bc, 'блок', 'блока', 'блоков')}`;
    }
    if (deck) showSlide(0);
    else {
      renderPalette(card);
      if (shot) updateFramePalette();
    }
    renderModalBlocks(card);
    updateNeighbors();
    if (!card.sec) ensureComponentsLoaded();
    if (!dialog.open) {
      dialog.showModal();
      dialog.append(cursor, el.toast);
      dialog.focus({ preventScroll: true });
    }
    dialog.scrollTop = 0;
    refreshPointer();
    if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
  }

  function closeCard() {
    closeLightbox(false);
    setCropMode(false);
    dialog.close();
    deckCard = null;
    shotCard = null;
    state.activeCardId = null;
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  }

  function syncLightbox() {
    if (!lightbox.open) return;
    const card = state.cardsById.get(state.activeCardId);
    if (!card || !cropImage.src) return;
    const img = $('lightbox-img');
    const demo = safeDemoUrl(card.dm);
    const w = deckCard ? deckCard.slides[slideIndex].w : (cropImage.naturalWidth || card.w || 800);
    const h = deckCard ? deckCard.slides[slideIndex].h : (cropImage.naturalHeight || card.h || 500);
    const maxW = w >= 1200 ? w : Math.round(w * 1.35);
    img.style.setProperty('--lb-max-w', `${maxW}px`);
    img.style.setProperty('--lb-ratio', String(w / h));
    img.src = deckCard ? safeRelUrl(deckCard.slides[slideIndex].im) : (cropImage.currentSrc || cropImage.src);
    img.alt = cropImage.alt;
    $('lightbox-title').textContent = card.t;
    $('lightbox-sub').textContent = deckCard
      ? `${padSlide(slideIndex + 1)} / ${padSlide(deckCard.slides.length)} — ${deckCard.slides[slideIndex].label}`
      : `${w} × ${h} px`;
    $('lightbox-demo').hidden = !demo;
    if (demo) $('lightbox-demo').href = demo;
    else $('lightbox-demo').removeAttribute('href');
    $('lightbox-prev').hidden = $('lightbox-next').hidden = !deckCard;
    if (deckCard) {
      $('lightbox-prev').disabled = slideIndex === 0;
      $('lightbox-next').disabled = slideIndex === deckCard.slides.length - 1;
    }
  }

  function openLightbox() {
    if (!dialog.open || !cropLayer.hidden || !cropImage.complete || !cropImage.naturalWidth) return;
    if (!lightbox.open) {
      lightbox.showModal();
      lightbox.append(cursor);
    }
    syncLightbox();
    lightbox.focus({ preventScroll: true });
    refreshPointer();
  }

  function closeLightbox(restoreFocus = true) {
    if (!lightbox.open) return;
    lightbox.close();
    if (restoreFocus && dialog.open) cropImage.focus({ preventScroll: true });
  }

  function syncHash() {
    const id = location.hash.slice(1).toUpperCase();
    if (state.cardsById.has(id)) openCard(id);
    else if (dialog.open) closeCard();
  }

  // Coordinates stay in the original WebP's pixel grid, including after a resize.
  const frameViewport = $('frame-viewport');
  const cropLayer = $('crop-layer');
  const cropImage = $('modal-img');
  const siteDemoHint = $('modal-demo-hint').textContent;
  const thumbs = $('deck-thumbs');
  const padSlide = (n) => String(n).padStart(2, '0');
  // Only free text and numeric ratios may enter a prompt, never source URLs or file paths.
  const safePromptText = (value) => {
    const text = String(value ?? '').trim();
    return /^[\p{L}\p{N} ,()+–-]+$/u.test(text.replace(/(\d):(\d)/g, '$1 $2')) ? text : '';
  };
  const safeTags = (card) => card.tags.filter((tag) => safePromptText(tag));
  let deckCard = null;
  let shotCard = null;
  let slideIndex = 0;
  let slidePalette = null;

  function syncThumbFade() {
    thumbs.classList.toggle('end', thumbs.scrollWidth - thumbs.clientWidth - thumbs.scrollLeft <= 1);
  }

  function configureDeck(card, shot = null) {
    deckCard = card;
    shotCard = shot;
    slidePalette = null;
    const quickFrame = !!(card || shot);
    dialog.classList.toggle('deck', !!card);
    $('deck-viewer').hidden = !card;
    $('deck-copy-prompt').hidden = $('deck-copy-image').hidden = !quickFrame;
    $('deck-copy-prompt').lastChild.textContent = shot ? 'Промпт шота' : 'Промпт слайда';
    $('deck-copy-image').lastChild.textContent = shot ? 'Скрин шота' : 'Скрин слайда';
    $('deck-copy-prompt').disabled = $('deck-copy-image').disabled = quickFrame;
    $('modal-crop-btn').disabled = quickFrame;
    dialog.querySelector('.key-hint').textContent = card
      ? 'Стрелки ← → листают слайды. Esc закрывает презентацию.'
      : 'Используйте стрелки ← → на клавиатуре. Esc закрывает карточку.';
    thumbs.replaceChildren();
    if (!card) return;
    thumbs.innerHTML = card.slides.map((slide, i) => `
      <button data-slide="${i}" aria-label="Слайд ${i + 1} из ${card.slides.length}" aria-controls="modal-img">
        <img src="${esc(safeRelUrl(slide.im))}" alt="">
        <span>${padSlide(i + 1)}</span>
      </button>`).join('');
    thumbs.scrollLeft = 0;
    syncThumbFade();
  }

  function showSlide(index) {
    const slides = deckCard.slides;
    if (index < 0 || index >= slides.length) return;
    if (!cropLayer.hidden) setCropMode(false);
    slideIndex = index;
    slidePalette = null;
    $('deck-copy-prompt').disabled = $('deck-copy-image').disabled = $('modal-crop-btn').disabled = true;
    $('modal-palette').replaceChildren();
    $('modal-tone').textContent = '';
    const slide = slides[index];
    $('deck-counter').textContent = `${padSlide(index + 1)} / ${padSlide(slides.length)}`;
    $('deck-label').textContent = slide.label;
    $('deck-prev').disabled = index === 0;
    $('deck-next').disabled = index === slides.length - 1;
    $('modal-niche').textContent = `${slide.w} × ${slide.h} px`;
    dialog.style.setProperty('--frame-ratio', slide.w / slide.h);
    cropImage.alt = `${deckCard.t}, ${slide.label}`;
    cropImage.classList.remove('is-block-crop');
    cropImage.src = safeRelUrl(slide.im);
    const current = thumbs.children[index];
    const previous = thumbs.querySelector('[aria-current=true]');
    previous?.removeAttribute('aria-current');
    current.setAttribute('aria-current', 'true');
    if (dialog.open) {
      if (previous === document.activeElement) current.focus({ preventScroll: true });
      const { left, right } = current.getBoundingClientRect();
      const bounds = thumbs.getBoundingClientRect();
      const fade = thumbs.classList.contains('end') ? 0 : parseFloat(getComputedStyle(thumbs).getPropertyValue('--fade-width'));
      const delta = Math.min(0, left - bounds.left) || Math.max(0, right + fade - bounds.right);
      if (delta) thumbs.scrollBy({ left: delta, behavior: reduced.matches ? 'instant' : 'smooth' });
    }
  }

  function updateFramePalette() {
    if ((!deckCard && !shotCard) || !cropImage.complete || !cropImage.naturalWidth || cropImage.currentSrc !== cropImage.src) return;
    const { naturalWidth: w, naturalHeight: h } = cropImage;
    slidePalette = localPalette({ x: 0, y: 0, w, h });
    const p = slidePalette.colors.map((c) => c.hex);
    renderPalette({ p, _colors: p.map(rgb) });
    $('modal-tone').textContent = capFirst(slidePalette.tone);
    $('deck-copy-prompt').disabled = $('deck-copy-image').disabled = $('modal-crop-btn').disabled = false;
  }

  function bindDeck() {
    thumbs.addEventListener('scroll', syncThumbFade, { passive: true });
    new ResizeObserver(syncThumbFade).observe(thumbs);
    cropImage.addEventListener('load', updateFramePalette);
    cropImage.addEventListener('error', () => {
      if (deckCard) $('deck-label').textContent = 'Не удалось загрузить слайд';
    });
    $('deck-prev').onclick = () => showSlide(slideIndex - 1);
    $('deck-next').onclick = () => showSlide(slideIndex + 1);
    thumbs.onclick = (event) => {
      const button = event.target.closest('[data-slide]');
      if (button && !button.hasAttribute('aria-current')) showSlide(Number(button.dataset.slide));
    };
    $('deck-copy-image').onclick = () => {
      if (!cropImage.complete || !cropImage.naturalWidth || cropImage.currentSrc !== cropImage.src) return;
      const { naturalWidth: w, naturalHeight: h } = cropImage;
      const filename = deckCard
        ? `${deckCard.id}-slide-${padSlide(slideIndex + 1)}.png`
        : `${shotCard.id}.png`;
      copyImage({ x: 0, y: 0, w, h }, filename);
    };
    $('deck-copy-prompt').onclick = () => {
      const activeCard = deckCard || shotCard;
      if (!activeCard || !cropImage.complete || !cropImage.naturalWidth || cropImage.currentSrc !== cropImage.src) return;
      if (!slidePalette) updateFramePalette();
      const { naturalWidth: w, naturalHeight: h } = cropImage;
      const tags = safeTags(activeCard);
      const colors = slidePalette ? slidePalette.colors.map((c) => c.hex) : activeCard.p;
      const tone = safePromptText(slidePalette ? slidePalette.tone : activeCard.tn) || 'нейтральный';
      const sub = safePromptText(activeCard.sub);
      const prompt = deckCard ? [
        `Слайд ${slideIndex + 1} из ${deckCard.slides.length}. Размер ${w} × ${h} px, пропорции ${cropRatio(w, h)}.`,
        `Тон ${tone}. Палитра ${colors.join(', ')}.`,
        tags.length ? `Приёмы — ${tags.join(', ')}.` : '',
        `Воспроизведи композицию, сетку и типографику по приложенному слайду. Сохрани поля, интервалы, масштаб, кегль, межстрочный шаг и долю обрезки букв по краям холста ${w} × ${h} px.`,
        'Собери слайд из редактируемых элементов. НЕ вырезай растровые фрагменты из приложенного референса в base64 — фото и 3D заменяй лёгкими чистыми заглушками нужных пропорций и тона. Не запускай image-generator и не используй внешние ссылки.',
      ] : [
        `${sub ? `UI-шот (${sub})` : 'UI-шот'}. Размер ${w} × ${h} px, пропорции ${cropRatio(w, h)}.`,
        `Тон ${tone}. Палитра ${colors.join(', ')}.`,
        tags.length ? `Приёмы — ${tags.join(', ')}.` : '',
        'Используй кадр как референс интерфейса, сетки, отступов, типографики и палитры. Воспроизведи вёрстку, иерархию и границы блоков 1-в-1.',
        'Собери интерфейс в виде редактируемого HTML/CSS. НЕ вырезай растровые фрагменты из приложенного скриншота в base64 — фото и 3D-объекты заменяй лёгкими чистыми заглушками нужных пропорций и тона под контент пользователя. Не запускай image-generator и не используй внешние ссылки.',
      ];
      copyText(prompt.filter(Boolean).join('\n'), deckCard ? 'Промпт слайда скопирован' : 'Промпт шота скопирован');
    };
  }

  const sample = document.createElement('canvas');
  const sampleCtx = sample.getContext('2d', { willReadFrequently: true });
  let selection = null;
  let drag = null;

  function localPalette({ x, y, w, h }) {
    // Nearest-neighbour sampling keeps the reported colours in the source region.
    sample.width = Math.min(w, 200);
    sample.height = Math.min(h, 200);
    sampleCtx.imageSmoothingEnabled = false;
    sampleCtx.drawImage(cropImage, x, y, w, h, 0, 0, sample.width, sample.height);
    const pixels = sampleCtx.getImageData(0, 0, sample.width, sample.height).data;
    const bins = new Map();
    function addPixel(r, g, b, shift) {
      const key = ((r >> shift) << 16) | ((g >> shift) << 8) | (b >> shift);
      const bin = bins.get(key);
      if (bin) {
        bin.count++;
      } else {
        const hex = '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0').toUpperCase();
        bins.set(key, { hex, r, g, b, count: 1, luma: .213 * r + .715 * g + .072 * b,
          chroma: Math.max(r, g, b) - Math.min(r, g, b) });
      }
    }
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3]) addPixel(pixels[i], pixels[i + 1], pixels[i + 2], 4);
    }
    // Keep distinct shades when the whole selection fits in a few coarse bins.
    if (bins.size < 4) {
      bins.clear();
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3]) addPixel(pixels[i], pixels[i + 1], pixels[i + 2], 0);
      }
    }
    const candidates = [...bins.values()].sort((a, b) => b.count - a.count);
    const colors = [];
    const distinct = (c, gap) => colors.every((other) =>
      Math.hypot(c.r - other.r, c.g - other.g, c.b - other.b) >= gap);
    function pick(name, score) {
      let best, max = 0;
      for (const c of candidates) {
        if (!distinct(c, 36)) continue;
        const weight = score(c);
        if (weight > max) { best = c; max = weight; }
      }
      if (best) {
        best.name = name;
        colors.push(best);
      }
    }
    pick('Поверхность', (c) => c.count);
    const base = colors[0];
    pick('Контраст', (c) => (Math.abs(c.luma - base.luma) - 48) * Math.pow(c.count, .1));
    const contrast = colors[1];
    const isBlendEdge = (c) => {
      if (!base || !contrast || Math.abs(base.luma - contrast.luma) < 64) return false;
      if (c.count >= Math.min(base.count, contrast.count) * .45) return false;
      const dr = contrast.r - base.r, dg = contrast.g - base.g, db = contrast.b - base.b;
      const lenSq = dr * dr + dg * dg + db * db;
      if (!lenSq) return false;
      const t = ((c.r - base.r) * dr + (c.g - base.g) * dg + (c.b - base.b) * db) / lenSq;
      if (t <= .05 || t >= .95) return false;
      return Math.hypot(c.r - (base.r + t * dr), c.g - (base.g + t * dg), c.b - (base.b + t * db)) < 16;
    };
    pick('Акцент', (c) => isBlendEdge(c) ? 0 : (c.chroma - 32) * Math.pow(c.count, .2));
    pick('Граница', (c) => isBlendEdge(c) ? 0 : c.count / (1 + Math.abs(Math.abs(c.luma - base.luma) - 25)));
    for (const gap of [36, 18]) {
      for (const c of candidates) {
        if (colors.length === 5) break;
        if (isBlendEdge(c) || !distinct(c, gap)) continue;
        c.name = 'Вторичный';
        colors.push(c);
      }
    }
    const tone = !base ? 'прозрачный'
      : base.chroma >= 85 && base.luma >= 85 && base.luma <= 215 ? 'яркий'
      : base.luma < 135 ? 'тёмный' : 'светлый';
    return { colors, tone };
  }

  function isTallFrame(width, height) {
    return height > width * 1.15;
  }

  function presetRect(preset, width, height) {
    if (preset === 'center') {
      const w = Math.round(width * .7), h = Math.round(height * .7);
      return { x: Math.round((width - w) / 2), y: Math.round((height - h) / 2), w, h };
    }
    if (preset === 'full') return { x: 0, y: 0, w: width, h: height };
    const sidebar = Math.round(width * .19);
    const h = isTallFrame(width, height) ? Math.min(height, Math.round(width * .68)) : height;
    return preset === 'sidebar' ? { x: 0, y: 0, w: sidebar, h } : { x: sidebar, y: 0, w: width - sidebar, h };
  }

  function cropRatio(w, h) {
    const portrait = h > w;
    const ratio = portrait ? h / w : w / h;
    const format = (a, b) => portrait ? `${b}:${a}` : `${a}:${b}`;
    for (const [a, b] of [[1, 1], [10, 9], [6, 5], [5, 4], [4, 3], [3, 2], [16, 10], [16, 9], [2, 1], [3, 1]]) {
      if (ratio === a / b) return format(a, b);
      if (Math.abs(ratio / (a / b) - 1) < .02) return '~' + format(a, b);
    }
    const rounded = Number(ratio.toFixed(ratio < 1.1 ? 2 : 1));
    return (rounded === ratio ? '' : '~') + format(rounded, 1);
  }

  function cropRole({ x, y, w, h }, width, height, preset) {
    const fraction = w / width;
    const percent = Math.max(1, Math.round(100 * fraction));
    if (w === width && h === height) return (state.section === 'decks' || state.section === 'shots') ? 'Весь кадр' : 'Весь экран';
    if (preset === 'center') return 'Центр кадра';
    if (preset === 'sidebar') return `Левый сайдбар (~${percent}% ширины)`;
    if (preset === 'main') return `Основная область (~${percent}% ширины)`;
    if (y < height * .08 && fraction > .55 && h < height * .24) return 'Верхняя панель навигации';
    if (fraction < .4 && h >= height * .55) {
      if (x < width * .08) return `Левый сайдбар (~${percent}% ширины)`;
      if (x + w > width * .92) return `Правая колонка (~${percent}% ширины)`;
    }
    if (fraction >= .55 && h >= height * .55) return `Основная область (~${percent}% ширины)`;
    const cx = (x + w / 2) / width, cy = (y + h / 2) / height;
    if (cx < .3) return 'Блок слева';
    if (cx > .7) return 'Блок справа';
    if (cy < .3) return 'Блок вверху';
    if (cy > .7) return 'Блок внизу';
    return 'Центральный блок или карточка';
  }

  function cropPrompt(card, area) {
    const kind = card.sec === 'webapp' ? 'WebApp' : card.id.startsWith('PR') ? 'Презентация' : 'UI-шот';
    const tags = safeTags(card);
    return [
      deckCard ? `Слайд ${slideIndex + 1} из ${deckCard.slides.length}.` : '',
      `Воспроизведи выделенный компонент 1-в-1 по приложенному кадру. Тип интерфейса — ${kind}.`,
      `Предполагаемая роль — ${area.role}. Левый верхний угол (x, y) — (${area.x}, ${area.y}) px в кадре ${cropImage.naturalWidth} × ${cropImage.naturalHeight} px.`,
      `Размер — ${area.size}. Соотношение сторон — ${area.ratio}. Тон — ${area.tone}.`,
      'Палитра области',
      ...area.colors.map((c) => `${c.name} ${c.hex}`),
      tags.length ? `Приёмы исходного кадра — ${tags.join(', ')}.` : '',
      'Повтори сетку, отступы, шрифты и границы видимой части. Сохрани только элементы внутри выделения.',
      'Сверь итоговый рендер с приложенным скриншотом выделенной области 1-в-1, не добавляй лишний декор.',
      (deckCard || card.sec === 'decks')
        ? 'Собери слайд из редактируемых элементов. НЕ вырезай растровые фрагменты из приложенного референса в base64 — фото и 3D заменяй лёгкими чистыми заглушками. Не запускай image-generator и не используй внешние ссылки.'
        : 'Собери интерфейс в виде редактируемого HTML/CSS. НЕ вырезай растровые фрагменты из приложенного скриншота в base64 — фото и 3D заменяй лёгкими чистыми заглушками нужных пропорций и тона. Не запускай image-generator и не используй внешние ссылки.',
    ].filter(Boolean).join('\n');
  }

  function positionCropBadge() {
    if (!selection) return;
    const badge = $('crop-badge');
    const x = selection.x * cropLayer.clientWidth / cropImage.naturalWidth;
    const y = selection.y * cropLayer.clientHeight / cropImage.naturalHeight - frameViewport.scrollTop;
    badge.style.left = `${Math.min(0, cropLayer.clientWidth - x - badge.offsetWidth)}px`;
    badge.classList.toggle('inside', y < 28);
  }

  function setSelection(rect, preset = '') {
    selection = null;
    $('crop-box').hidden = $('crop-result').hidden = !rect;
    $('crop-hint').hidden = !!rect;
    $('crop-reset').disabled = !rect;
    document.querySelectorAll('[data-preset]').forEach((btn) => active(btn, btn.dataset.preset === preset));
    if (!rect) {
      $('crop-palette').replaceChildren();
      return;
    }
    const { naturalWidth: width, naturalHeight: height } = cropImage;
    const { x, y, w, h } = rect;
    const size = `${w} × ${h} px`;
    $('crop-badge').textContent = size;
    $('crop-box').style.cssText = `left:${100 * x / width}%;top:${100 * y / height}%;width:${100 * w / width}%;height:${100 * h / height}%`;
    const role = cropRole(rect, width, height, preset);
    const ratio = cropRatio(w, h);
    const { colors, tone } = localPalette(rect);
    selection = { ...rect, size, ratio, role, colors, tone };
    positionCropBadge();
    $('crop-role').textContent = role;
    $('crop-metrics').textContent = `${size}  /  ${ratio}  /  X ${x}  Y ${y}`;
    $('crop-tone').textContent = tone;
    $('crop-limited').hidden = colors.length >= 4;
    $('crop-palette').innerHTML = colors.map(({ hex, name }) =>
      `<span class="hex"><button class="hex-copy-btn" data-hex="${hex}" title="${name}. Скопировать ${hex}">${dot(hex)}${hex}</button></span>`
    ).join('');
  }

  function activeDemoUrl() {
    const card = state.cardsById.get(state.activeCardId);
    return card ? safeDemoUrl(card.dm) : '';
  }

  function syncPreviewAction() {
    const card = state.cardsById.get(state.activeCardId);
    const demo = card ? safeDemoUrl(card.dm) : '';
    if (!cropLayer.hidden) {
      cropImage.removeAttribute('data-cursor');
      cropImage.removeAttribute('aria-label');
      cropImage.setAttribute('role', 'img');
      return;
    }
    if (demo) {
      cropImage.dataset.cursor = 'Демо';
      cropImage.setAttribute('role', 'link');
      cropImage.setAttribute('aria-label', card.sec === 'webapp' ? 'Открыть живой WebApp' : 'Открыть демо сайта');
    } else {
      cropImage.dataset.cursor = 'Увеличить';
      cropImage.setAttribute('role', 'button');
      cropImage.setAttribute('aria-label', 'Увеличить изображение');
    }
  }

  function activatePreview(event = null) {
    if (!dialog.open || !cropLayer.hidden) return;
    const demo = activeDemoUrl();
    if (demo) {
      if (event && (event.metaKey || event.ctrlKey || event.shiftKey)) {
        window.open(demo, '_blank', 'noopener,noreferrer');
      } else {
        location.href = demo;
      }
      return;
    }
    openLightbox();
  }

  function setCropMode(enabled) {
    drag = null;
    setSelection(null);
    dialog.classList.toggle('inspecting', enabled);
    $('crop-presets').hidden = cropLayer.hidden = $('crop-panel').hidden = !enabled;
    active($('modal-crop-btn'), enabled);
    $('modal-crop-btn').querySelector('span').textContent = enabled ? 'Выйти из выделения' : (deckCard || shotCard) ? 'Выделить область' : 'Выделить компонент';
    syncPreviewAction();
    if (enabled) dialog.scrollTop = 0;
    refreshPointer();
  }

  async function copyImage({ x, y, w, h }, filename) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(cropImage, x, y, w, h, 0, 0, w, h);
    // Hand the promise to ClipboardItem during the click, before user activation expires.
    const png = new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (navigator.clipboard?.write && window.ClipboardItem) {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
        showToast('✓ Скрин скопирован');
        return;
      } catch {
        // Clipboard permission was denied, or image writes are unavailable.
      }
    }
    const blob = await png;
    if (!blob) return showToast('Не удалось создать PNG');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    showToast('Скрин сохранён в PNG');
  }

  function bindCrop() {
    frameViewport.addEventListener('scroll', positionCropBadge, { passive: true });
    new ResizeObserver(positionCropBadge).observe(cropLayer);
    $('modal-crop-btn').onclick = () => {
      if (!cropImage.complete || !cropImage.naturalWidth) return showToast('Кадр ещё не загружен');
      setCropMode(cropLayer.hidden);
    };
    $('crop-presets').onclick = (event) => {
      const preset = event.target.dataset.preset;
      if (!preset) return;
      const rect = presetRect(preset, cropImage.naturalWidth, cropImage.naturalHeight);
      frameViewport.scrollTop = rect.y * cropLayer.clientHeight / cropImage.naturalHeight - 34;
      setSelection(rect, preset);
    };
    $('crop-reset').onclick = () => setSelection(null);
    $('crop-copy-prompt').onclick = () => {
      if (selection) copyText(cropPrompt(state.cardsById.get(state.activeCardId), selection), '✓ Промпт скопирован');
    };
    $('crop-copy-image').onclick = () => {
      if (selection) copyImage(selection, `bazzza-crop-${state.activeCardId}.png`);
    };
    const point = (event) => {
      const bounds = cropLayer.getBoundingClientRect();
      const pixel = (offset, length, total) => Math.max(0, Math.min(total, Math.round(offset * total / length)));
      return {
        x: pixel(event.clientX - bounds.left, bounds.width, cropImage.naturalWidth),
        y: pixel(event.clientY - bounds.top, bounds.height, cropImage.naturalHeight),
      };
    };
    cropLayer.onpointerdown = (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      cropLayer.setPointerCapture(event.pointerId);
      drag = { ...point(event), id: event.pointerId };
    };
    cropLayer.onpointermove = cropLayer.onpointerup = (event) => {
      if (!drag || drag.id !== event.pointerId) return;
      const { x, y } = point(event);
      const w = Math.abs(x - drag.x), h = Math.abs(y - drag.y);
      if (w && h) setSelection({ x: Math.min(x, drag.x), y: Math.min(y, drag.y), w, h });
      if (event.type === 'pointerup') drag = null;
    };
    cropLayer.onlostpointercapture = () => { drag = null; };
  }

  function bindCard() {
    $('grid').onclick = (event) => {
      const button = event.target.closest('.card-trigger');
      if (button) openCard(button.closest('.card').dataset.id);
    };
    $('modal-view-block').onclick = () => renderPreview(state.cardsById.get(state.activeCardId), state.previewRole);
    $('modal-view-hero').onclick = () => renderPreview(state.cardsById.get(state.activeCardId), '');
    cropImage.onclick = (event) => activatePreview(event);
    cropImage.onkeydown = (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        activatePreview(event);
      }
    };
    $('lightbox-close').onclick = () => closeLightbox();
    $('lightbox-prev').onclick = () => { if (deckCard) { showSlide(slideIndex - 1); syncLightbox(); } };
    $('lightbox-next').onclick = () => { if (deckCard) { showSlide(slideIndex + 1); syncLightbox(); } };
    lightbox.querySelector('.lightbox-stage').onclick = (event) => {
      if (event.target === event.currentTarget) closeLightbox();
    };
    lightbox.oncancel = (event) => {
      event.preventDefault();
      closeLightbox();
    };
    lightbox.onclose = () => {
      if (lightbox.open) return;
      if (lightbox.contains(cursor)) (dialog.open ? dialog : document.body).append(cursor);
      refreshPointer();
    };
    $('modal-close').onclick = $('modal-back').onclick = closeCard;
    dialog.oncancel = (event) => {
      event.preventDefault();
      closeCard();
    };
    for (const panel of [dialog, cmd]) {
      panel.onclose = () => {
        if (panel.open) return;
        if (panel.contains(cursor)) document.body.append(cursor);
        if (panel === dialog) {
          el.toast.hidden = true;
          document.body.append(el.toast);
        }
        refreshPointer();
      };
    }
    $('modal-copy-code-btn').onclick = () => copyText(state.activeCardId);
    $('modal-prev').onclick = $('modal-next').onclick = $('modal-top-prev').onclick = $('modal-top-next').onclick =
      (e) => openCard(e.currentTarget.dataset.id);
    $('modal-random').onclick = $('random-site-btn').onclick = randomCard;
    el.modalBlocksToggle.onclick = () => {
      state.modalBlocksOpen = !state.modalBlocksOpen;
      syncBlocksToggle(state.cardsById.get(state.activeCardId).bc);
    };
    dialog.onclick = (event) => {
      const button = event.target.closest('button');
      if (!button) return;
      const { hex, find, role, modalRole, copyValue } = button.dataset;
      if (hex) copyText(hex, `Цвет скопирован: ${hex}`);
      if (find) showCatalog({ hex: find });
      if (role) showCatalog({ role });
      if (copyValue) copyText(copyValue);
      if (modalRole !== undefined) {
        state.activeModalRole = modalRole;
        renderModalBlocks(state.cardsById.get(state.activeCardId));
        el.modalRoleTabs.querySelector('[aria-pressed=true]').focus({ preventScroll: true });
      }
    };
    window.addEventListener('hashchange', syncHash);
    document.addEventListener('keydown', (event) => {
      if (event.isComposing || event.altKey) return;
      const shortcut = (event.metaKey || event.ctrlKey) && event.code === 'KeyK';
      const slash = event.key === '/' && !event.target.closest('input,textarea,select,[contenteditable]');
      if (shortcut || slash) {
        event.preventDefault();
        if (lightbox.open) closeLightbox(false);
        if (!cmd.open) openCommand();
      } else if (lightbox.open && !event.metaKey && !event.ctrlKey) {
        if (!deckCard || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        $(`lightbox-${event.key === 'ArrowLeft' ? 'prev' : 'next'}`).click();
      } else if (dialog.open && !event.metaKey && !event.ctrlKey) {
        if (!cropLayer.hidden || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        const direction = event.key === 'ArrowLeft' ? 'prev' : 'next';
        $(`${deckCard ? 'deck' : 'modal'}-${direction}`).click();
      }
    });
  }

  const fine = matchMedia('(pointer: fine) and (hover: hover)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const ring = $('cursor-ring');
  const pointer = { x: 0, y: 0, rx: 0, ry: 0, frame: 0 };
  const root = document.documentElement;
  let tilted;
  function followPointer() {
    const amount = reduced.matches ? 1 : 0.18;
    pointer.rx += (pointer.x - pointer.rx) * amount;
    pointer.ry += (pointer.y - pointer.ry) * amount;
    ring.style.transform = `translate3d(${pointer.rx}px,${pointer.ry}px,0) translate(-50%,-50%)`;
    pointer.frame = Math.hypot(pointer.x - pointer.rx, pointer.y - pointer.ry) > 0.2
      ? requestAnimationFrame(followPointer) : 0;
  }

  function refreshPointer() {
    const target = root.classList.contains('has-cursor') && document.elementFromPoint(pointer.x, pointer.y);
    cursor.classList.toggle('hidden', !target || !!target.closest('input,textarea,select,#crop-layer'));
    const label = target && target.closest('[data-cursor]')?.dataset.cursor;
    if (ring.textContent !== (label || '')) ring.textContent = label || '';
    cursor.classList.toggle('badge', !!label);
    const card = target && !reduced.matches && target.closest('.card-trigger');
    if (tilted && tilted !== card) tilted.removeAttribute('style');
    tilted = card;
    if (card) {
      const rect = card.getBoundingClientRect();
      const x = (pointer.x - rect.left) / rect.width;
      const y = Math.min(1, (pointer.y - rect.top) / (rect.width * 0.625));
      card.style.cssText = `--rx:${(0.5 - y) * 7}deg;--ry:${(x - 0.5) * 7}deg;--gx:${100 * x}%;--gy:${100 * y}%`;
    }
  }

  function bindPointer() {
    let refreshFrame = 0;
    const queueRefresh = () => {
      if (refreshFrame || !root.classList.contains('has-cursor')) return;
      refreshFrame = requestAnimationFrame(() => {
        refreshFrame = 0;
        refreshPointer();
      });
    };
    const hide = () => {
      root.classList.remove('has-cursor');
      refreshPointer();
    };
    document.addEventListener('pointermove', (e) => {
      if (!fine.matches || e.pointerType !== 'mouse') return hide();
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      if (!root.classList.contains('has-cursor')) {
        root.classList.add('has-cursor');
        pointer.rx = pointer.x;
        pointer.ry = pointer.y;
      }
      $('cursor-dot').style.transform = `translate3d(${pointer.x}px,${pointer.y}px,0) translate(-50%,-50%)`;
      if (!pointer.frame) followPointer();
      queueRefresh();
    });
    root.addEventListener('pointerleave', hide);
    window.addEventListener('blur', hide);
    document.addEventListener('keydown', hide);
    document.addEventListener('scroll', queueRefresh, { capture: true, passive: true });
  }

  function syncFade() {
    const categories = $('categories');
    const atEnd = categories.scrollWidth <= categories.clientWidth + categories.scrollLeft + 2;
    categories.classList.toggle('end', atEnd);
    $('cat-scroll-next').hidden = atEnd;
  }

  function bindFilters() {
    const categories = $('categories');
    const catNext = $('cat-scroll-next');
    $('sections').onclick = (event) => {
      const key = event.target.closest('button')?.dataset.section;
      if (!key || key === state.section) return;
      selectSection(key);
      showCatalog();
    };
    categories.onscroll = syncFade;
    if (catNext) catNext.onclick = () => categories.scrollBy({ left: 280, behavior: 'smooth' });
    new ResizeObserver(syncFade).observe(categories);
    document.fonts.ready.then(syncFade);
    categories.onclick = (e) => {
      const button = e.target.closest('button');
      if (!button) return;
      if (button.id === 'all-filter') return showCatalog();
      const group = button.dataset.group || '';
      state.group = group === state.group ? '' : group;
      state.demoOnly = button.id === 'demo-filter' && !state.demoOnly;
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      applyFilters();
    };
    $('sort-segmented').onclick = (e) => {
      if (!e.target.dataset.sort) return;
      state.sort = e.target.dataset.sort;
      applyFilters();
    };
    $('color-swatches').onclick = (e) => {
      const color = e.target.closest('button')?.dataset.color;
      if (!color) return;
      state.hex = '';
      state.color = state.color === color ? '' : color;
      applyFilters();
    };
    $('block-mode-chip').onclick = () => {
      const role = activeBlockRole();
      if (state.role === role) state.role = '';
      state.query = queryTerms(state.query).filter((term) => term.role !== role).map((term) => term.raw).join(' ');
      applyFilters();
    };
    $('hex-filter-chip').onclick = () => { state.hex = ''; applyFilters(); };
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.dropdown')) closeDropdowns();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeDropdowns();
    });
    query.oninput = () => { state.query = query.value; applyFilters(); };
    $('clear-query').onclick = () => { state.query = ''; applyFilters(); query.focus(); };
    $('brand-link').onclick = $('reset-btn').onclick = $('empty-reset').onclick = (e) => {
      e.preventDefault();
      if (e.currentTarget.id === 'brand-link' && state.section !== 'sites') selectSection('sites');
      showCatalog();
    };
    $('load-more').onclick = appendPage;
    let last = window.scrollY;
    const updateBar = () => {
      const y = Math.max(0, window.scrollY);
      $('topbar').classList.toggle('glass', y >= 24);
      if (y < 24 || Math.abs(y - last) >= 3) {
        $('topbar').classList.toggle('away', y >= 24 && y > last);
        last = y;
      }
    };
    window.addEventListener('scroll', updateBar, { passive: true });
    updateBar();
  }

  async function init() {
    const load = async (url) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Ошибка загрузки каталога (${response.status})`);
      return response.json();
    };
    const { metaUrl, catalogUrl, curatedUrl } = document.body.dataset;
    try {
      const [meta, sites, curated] = await Promise.all([
        load(metaUrl), load(catalogUrl), load(curatedUrl).catch(() => {
          showToast('Не удалось загрузить дополнительные разделы');
          return [];
        }),
      ]);
      state.meta = meta;
      state.sections = {
        sites,
        webapp: curated.filter((card) => card.sec === 'webapp'),
        decks: curated.filter((card) => card.sec === 'decks'),
        shots: curated.filter((card) => card.sec === 'shots'),
      };
      for (const card of [...sites, ...curated]) {
        card.p = card.p.filter((hex) => /^#[0-9a-f]{6}$/i.test(hex));
        card._colors = card.p.map(rgb);
        card._baseSearch = buildBaseSearchText(card);
        state.cardsById.set(card.id, card);
      }
      selectSection('sites');
      bindFilters();
      bindCommand();
      bindCard();
      bindDeck();
      bindCrop();
      bindPointer();
      state.query = query.value;
      applyFilters();
      syncHash();
    } catch (error) {
      $('header-stat').textContent = 'Ошибка загрузки';
      $('empty').hidden = false;
      $('empty').querySelector('h2').textContent = 'Не удалось загрузить каталог';
      $('empty').querySelector('p').textContent = error.message;
      $('empty-reset').textContent = 'Повторить';
      $('empty-reset').onclick = () => location.reload();
    }
  }
  init();
})();
