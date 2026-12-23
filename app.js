(() => {
  'use strict';

  const PAGE_SIZE = 36;

  const state = {
    meta: null,
    cards: [],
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
        el.indexStatus.textContent = 'Подробные описания блоков временно недоступны.';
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
  const niche = (card) => capFirst(card.ind || card.g);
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

  function populateFilters() {
    const { groups, tones, roles, colors, totalSites, liveDemosCount } = state.meta;
    $('header-stat').textContent = `${siteCount(totalSites)}, ${liveDemosCount} живых демо`;
    $('all-count').textContent = totalSites;
    $('demo-filter-count').textContent = liveDemosCount;
    for (const { value, count } of groups) {
      $('categories').insertAdjacentHTML('beforeend',
        `<button class="pill" data-group="${esc(value)}">${esc(value)} <small>${count}</small></button>`);
    }
    setupDropdown('role-filter', 'role-menu', roles, 'Любой блок', 'role', false);
    setupDropdown('tone-filter', 'tone-menu', tones.map((t) => ({ ...t, label: capFirst(t.value) })), 'Любой тон', 'tone', true);
    for (const { value, label, hex } of colors) {
      $('color-swatches').insertAdjacentHTML('beforeend',
        `<button data-color="${esc(value)}" data-cursor="Цвет" title="${esc(label)}" aria-label="${esc(label)}">${dot(hex)}</button>`);
    }
    const quick = [
      ['demoOnly', true, `Живые демо (${liveDemosCount})`],
      ...['foot', 'plans', 'cta', 'form', 'cards', 'faq', 'reviews', 'gallery']
        .map((role) => ['role', role, state.meta.roleLabels[role]]),
    ];
    for (const [field, value, label] of quick) {
      const btn = document.createElement('button');
      btn.className = 'pill';
      btn.textContent = label;
      btn.onclick = () => showCatalog({ [field]: value });
      $('quick-links').append(btn);
    }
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
        const role = rolesByPhrase.get(value);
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
    if (exact) return [exact];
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
        : card.rl.some((r) => norm(state.meta.roleLabels[r]) === q) ? 2
        : card._baseSearch.includes(q) ? 1 : 0;
      const previewBonus = shownRole ? (shownRole === requestedRole ? 6 : 4) : 0;
      matches.push({ card, score: score + previewBonus + (card.dm ? 0.5 : 0) });
    }
    return matches.sort((a, b) => b.score - a.score).map((m) => m.card);
  }

  function cardMarkup(card, index, role) {
    const preview = previewImage(card, role);
    const demo = safeDemoUrl(card.dm);
    const award = !role && card.aw?.find((a) => /^(SOTD|FOTD)$/i.test(a));
    const label = niche(card);
    return `<article class="card" data-id="${esc(card.id)}" style="--delay:${Math.min(index, 11) * 24}ms">
      <button class="card-trigger" data-cursor="Открыть" aria-haspopup="dialog">
        <span class="cover${preview.role ? ' is-block-crop' : ''}">
          <img src="${esc(preview.src)}" alt="" loading="${index < 8 ? 'eager' : 'lazy'}" width="800" height="500">
          <span class="overlay mono" aria-hidden="true">
            <span class="${award ? 'award' : ''}">${esc(award || label)}</span>
            <span>${card.bc} ${plural(card.bc, 'блок', 'блока', 'блоков')}</span>
          </span>
        </span>
        <span class="card-name">${esc(card.t)}</span>
      </button>
      <div class="card-foot">
        <span class="card-meta mono"><span>${esc(card.id)}</span><span class="card-meta-text">${esc(preview.role ? state.meta.roleLabels[preview.role] : label)}</span></span>
        ${demo ? `<a class="card-demo-pill" href="${esc(demo)}" data-cursor="Демо"><i class="live"></i>Демо</a>` : ''}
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
    if (state.query && !state.components && !state.componentsFailed) {
      el.indexStatus.textContent = 'Ищем в описаниях блоков…';
      ensureComponentsLoaded();
    }
    let list = search(state.query).filter((c) =>
      (!demoOnly || safeDemoUrl(c.dm)) && (!group || c.g === group) &&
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
    $('result-count').textContent = list.length === state.cards.length ? siteCount(list.length) : `${list.length} из ${state.cards.length}`;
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
    if (q && !state.components && !state.componentsFailed) ensureComponentsLoaded();
    const role = inferRole(q);
    results = q ? search(q) : [];
    $('cmd-start').hidden = !!q;
    $('cmd-all').hidden = !results.length;
    $('cmd-all').textContent = `Показать все ${results.length} в каталоге →`;
    $('cmd-status').textContent = !q ? '' : state.componentsFailed ? 'Поиск по описаниям блоков недоступен.'
      : !state.components ? 'Ищем в описаниях блоков…' : results.length ? '' : 'Ничего не найдено';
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
    $('modal-ambient-glow').style.setProperty('--glow-color', card.p[saturated] || '#524e47');
    $('modal-palette').innerHTML = card.p.map((hex) => `
      <span class="hex">
        <button class="hex-copy-btn" data-hex="${hex}" data-cursor="Взять" aria-label="Скопировать ${hex}">${dot(hex)}${hex}</button>
        <button class="hex-find-btn" data-find="${hex}" data-cursor="Цвет" title="Найти сайты с похожим цветом" aria-label="Найти сайты с цветом, похожим на ${hex}"><svg><use href="#filter-hex"/></svg></button>
      </span>`).join('');
  }

  function renderPreview(card, role) {
    const preview = previewImage(card, role);
    const image = $('modal-img');
    image.src = preview.src;
    image.alt = preview.role ? `${state.meta.roleLabels[preview.role]} — ${card.t}` : `Главная страница сайта ${card.t}`;
    image.classList.toggle('is-block-crop', !!preview.role);
    active($('modal-view-block'), !!preview.role);
    active($('modal-view-hero'), !preview.role);
    return preview.role;
  }

  function openCard(id, role = dialog.open ? state.previewRole : activeBlockRole()) {
    const card = state.cardsById.get(id);
    if (!card) return;
    if (cmd.open) cmd.close();
    state.activeCardId = id;
    state.activeModalRole = '';
    state.modalBlocksOpen = false;
    el.toast.hidden = true;
    $('modal-title').textContent = card.t;
    $('modal-group').textContent = card.g;
    $('modal-domain').textContent = card.d;
    $('modal-copy-code-label').textContent = `Код ${id}`;
    $('modal-summary').textContent = card.sum || capFirst(card.ty);
    state.previewRole = role;
    const shownRole = renderPreview(card, role);
    $('modal-view-switch').hidden = !shownRole;
    $('modal-view-block').textContent = state.meta.roleLabels[shownRole] || '';
    const demo = safeDemoUrl(card.dm);
    $('modal-demo-url').hidden = $('modal-demo-hint').hidden = !demo;
    if (demo) $('modal-demo-url').href = demo;
    else $('modal-demo-url').removeAttribute('href');
    $('modal-open-url').href = safeHref(card.u);
    $('modal-open-url').classList.toggle('primary', !demo);
    $('modal-patterns').innerHTML = card.rl.slice(0, 6).map((role) =>
      `<button class="chip" data-role="${esc(role)}">${esc(state.meta.roleLabels[role])}</button>`).join('');
    $('modal-niche').textContent = niche(card);
    $('modal-tone').textContent = capFirst(card.tn);
    const awards = formatAwards(card);
    if (awards.length) {
      $('modal-third-dt').textContent = 'Награды';
      $('modal-awards').textContent = awards.join(', ');
    } else {
      $('modal-third-dt').textContent = 'Блоки';
      $('modal-awards').textContent = `${card.bc} ${plural(card.bc, 'блок', 'блока', 'блоков')}`;
    }
    renderPalette(card);
    renderModalBlocks(card);
    updateNeighbors();
    ensureComponentsLoaded();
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
    dialog.close();
    state.activeCardId = null;
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  }

  function syncHash() {
    const id = location.hash.slice(1).toUpperCase();
    if (state.cardsById.has(id)) openCard(id);
    else if (dialog.open) closeCard();
  }

  function bindCard() {
    $('grid').onclick = (event) => {
      const button = event.target.closest('.card-trigger');
      if (button) openCard(button.closest('.card').dataset.id);
    };
    $('modal-view-block').onclick = () => renderPreview(state.cardsById.get(state.activeCardId), state.previewRole);
    $('modal-view-hero').onclick = () => renderPreview(state.cardsById.get(state.activeCardId), '');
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
        if (!cmd.open) openCommand();
      } else if (dialog.open && !event.metaKey && !event.ctrlKey) {
        if (event.key === 'ArrowLeft') $('modal-prev').click();
        if (event.key === 'ArrowRight') $('modal-next').click();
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
    cursor.classList.toggle('hidden', !target || !!target.closest('input,textarea,select'));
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
      refreshPointer();
    });
    root.addEventListener('pointerleave', hide);
    window.addEventListener('blur', hide);
    document.addEventListener('keydown', hide);
    document.addEventListener('scroll', refreshPointer, { capture: true, passive: true });
  }

  function bindFilters() {
    const categories = $('categories');
    const catNext = $('cat-scroll-next');
    const syncFade = () => {
      const atEnd = categories.scrollWidth <= categories.clientWidth + categories.scrollLeft + 2;
      categories.classList.toggle('end', atEnd);
      if (catNext) catNext.hidden = atEnd;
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
    const { metaUrl, catalogUrl } = document.body.dataset;
    try {
      [state.meta, state.cards] = await Promise.all([load(metaUrl), load(catalogUrl)]);
      for (const card of state.cards) {
        card.p = card.p.filter((hex) => /^#[0-9a-f]{6}$/i.test(hex));
        card._colors = card.p.map(rgb);
        card._baseSearch = buildBaseSearchText(card);
        state.cardsById.set(card.id, card);
      }
      populateFilters();
      bindFilters();
      bindCommand();
      bindCard();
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
