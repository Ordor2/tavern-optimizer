/* World Info Reader & Editor Studio for Tavern Optimizer.
 * Uses only textContent / DOM element construction for lorebook content. */

const POSITION_LABELS = Object.freeze({
    0: '角色前',
    1: '角色后',
    2: '作者注前',
    3: '作者注后',
    5: '示例前',
    6: '示例后',
});

const ROLE_SHORT = ['系', '用', 'AI'];

const POSITION_OPTIONS = [
    [0, '角色定义前 (Before Char)'],
    [1, '角色定义后 (After Char)'],
    [2, '作者注前 (Before AN)'],
    [3, '作者注后 (After AN)'],
    [4, '指定深度 (@ Depth)'],
    [5, '对话示例前 (Before EM)'],
    [6, '对话示例后 (After EM)'],
    [7, '输出槽 (Outlet)'],
];

const LOGIC_OPTIONS = [
    [0, '任意包含 (AND ANY)'],
    [3, '全部包含 (AND ALL)'],
    [1, '排除部分 (NOT ALL)'],
    [2, '全部排除 (NOT ANY)'],
];

const SORT_OPTIONS = [
    ['order', '按顺序'],
    ['uid', '按 UID'],
    ['name', '按标题'],
    ['length', '按字数'],
    ['position', '按位置'],
];

const FILTER_TABS = [
    ['all', '全部'],
    ['enabled', '启用'],
    ['constant', '常驻'],
    ['keyword', '关键词'],
    ['disabled', '禁用'],
];

const STRATEGY_LABELS = {
    constant: '常驻',
    vectorized: '向量',
    normal: '关键词',
};

const normalize = value => String(value || '').normalize('NFKC').toLowerCase().trim();

/**
 * Split keyword text by commas/newlines while keeping `/regex/flags` literals intact.
 * @param {string} raw
 * @param {((input: string) => string[])|null} [nativeSplit]
 * @returns {string[]}
 */
export function parseKeywords(raw, nativeSplit = null) {
    const text = String(raw ?? '');
    if (typeof nativeSplit === 'function') {
        try {
            const list = nativeSplit(text);
            if (Array.isArray(list)) return list.map(item => String(item).trim()).filter(Boolean);
        } catch { /* fall back to local parser */ }
    }
    const result = [];
    let current = '';
    let inRegex = false;
    let escaped = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inRegex) {
            current += ch;
            if (escaped) {
                escaped = false;
            } else if (ch === '\\') {
                escaped = true;
            } else if (ch === '/') {
                inRegex = false;
                while (i + 1 < text.length && /[a-z]/i.test(text[i + 1])) {
                    current += text[++i];
                }
            }
            continue;
        }
        if (ch === '/' && current.trim() === '') {
            inRegex = true;
            current += ch;
            continue;
        }
        if (ch === ',' || ch === '，' || ch === '\n' || ch === '\r') {
            const item = current.trim();
            if (item) result.push(item);
            current = '';
            continue;
        }
        current += ch;
    }
    const tail = current.trim();
    if (tail) result.push(tail);
    return result;
}

/**
 * @param {object} entry
 * @returns {'constant'|'vectorized'|'normal'}
 */
export function strategyOf(entry) {
    if (entry?.constant) return 'constant';
    if (entry?.vectorized) return 'vectorized';
    return 'normal';
}

/**
 * @param {object} entry
 * @returns {string}
 */
export function positionLabel(entry) {
    const pos = Number(entry?.position ?? 0);
    if (pos === 4) {
        const depth = entry?.depth ?? 4;
        const role = ROLE_SHORT[Number(entry?.role) || 0] || '系';
        return `@D${depth}·${role}`;
    }
    if (pos === 7) {
        const outlet = String(entry?.outletName || '').trim();
        return `槽:${outlet || 'Outlet'}`;
    }
    return POSITION_LABELS[pos] || '角色前';
}

/**
 * @param {object} entry
 * @returns {string}
 */
export function entryTitle(entry) {
    const comment = String(entry?.comment || '').trim();
    if (comment) return comment;
    if (Array.isArray(entry?.key) && entry.key.length) {
        const keys = entry.key.map(k => String(k || '').trim()).filter(Boolean).slice(0, 3);
        if (keys.length) return keys.join('、');
    }
    return `条目 #${entry?.uid ?? '?'}`;
}

/**
 * Filter and sort world info entries while computing counts across query matches.
 * @param {object[]} entries
 * @param {{ query?: string, filter?: string, sort?: string }} [options]
 */
export function filterAndSortEntries(entries, { query = '', filter = 'all', sort = 'order' } = {}) {
    const list = Array.isArray(entries) ? entries.filter(Boolean) : [];
    const q = normalize(query);
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const matched = !terms.length ? list : list.filter(entry => {
        const hay = normalize([
            entry.comment,
            Array.isArray(entry.key) ? entry.key.join(' ') : '',
            Array.isArray(entry.keysecondary) ? entry.keysecondary.join(' ') : '',
            entry.content,
            entry.group,
            entry.outletName,
            entry.uid !== undefined ? `#${entry.uid}` : '',
        ].filter(Boolean).join(' '));
        return terms.every(term => hay.includes(term));
    });

    const counts = { all: matched.length, enabled: 0, constant: 0, keyword: 0, vectorized: 0, disabled: 0 };
    for (const entry of matched) {
        if (entry.disable) {
            counts.disabled++;
            continue;
        }
        counts.enabled++;
        if (entry.constant) counts.constant++;
        else if (entry.vectorized) counts.vectorized++;
        else counts.keyword++;
    }

    const filtered = matched.filter(entry => {
        switch (filter) {
            case 'enabled': return !entry.disable;
            case 'disabled': return !!entry.disable;
            case 'constant': return !entry.disable && !!entry.constant;
            case 'keyword': return !entry.disable && !entry.constant && !entry.vectorized;
            case 'vectorized': return !entry.disable && !entry.constant && !!entry.vectorized;
            default: return true;
        }
    });

    const sorted = filtered.slice().sort((a, b) => {
        if (sort === 'uid') return (Number(a.uid) || 0) - (Number(b.uid) || 0);
        if (sort === 'name') return entryTitle(a).localeCompare(entryTitle(b), 'zh-CN') || ((Number(a.uid) || 0) - (Number(b.uid) || 0));
        if (sort === 'length') return (String(b.content || '').length - String(a.content || '').length) || ((Number(a.uid) || 0) - (Number(b.uid) || 0));
        if (sort === 'position') {
            return ((Number(a.position) || 0) - (Number(b.position) || 0))
                || ((Number(a.depth) || 0) - (Number(b.depth) || 0))
                || ((Number(a.order) || 0) - (Number(b.order) || 0))
                || ((Number(a.uid) || 0) - (Number(b.uid) || 0));
        }
        return ((Number(a.order) || 0) - (Number(b.order) || 0)) || ((Number(a.uid) || 0) - (Number(b.uid) || 0));
    });

    return { items: sorted, counts };
}

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function appendHighlightedText(doc, parent, text, highlightRegex) {
    if (!text) return;
    if (!highlightRegex) {
        parent.append(doc.createTextNode(text));
        return;
    }
    highlightRegex.lastIndex = 0;
    let lastIndex = 0;
    let match;
    while ((match = highlightRegex.exec(text)) !== null) {
        if (!match[0]) break;
        if (match.index > lastIndex) {
            parent.append(doc.createTextNode(text.slice(lastIndex, match.index)));
        }
        const mark = doc.createElement('mark');
        mark.className = 'tct-wb-mark';
        mark.textContent = match[0];
        parent.append(mark);
        lastIndex = match.index + match[0].length;
    }
    if (lastIndex < text.length) {
        parent.append(doc.createTextNode(text.slice(lastIndex)));
    }
}

function appendInlineMarkdown(doc, parent, text, highlightRegex) {
    const tokenRe = /`([^`\n]+)`|\*\*([^*\n]+?)\*\*|\*([^*\n]+?)\*/g;
    let lastIndex = 0;
    let match;
    while ((match = tokenRe.exec(text)) !== null) {
        if (match.index > lastIndex) {
            appendHighlightedText(doc, parent, text.slice(lastIndex, match.index), highlightRegex);
        }
        if (match[1] !== undefined) {
            const code = doc.createElement('code');
            appendHighlightedText(doc, code, match[1], highlightRegex);
            parent.append(code);
        } else if (match[2] !== undefined) {
            const strong = doc.createElement('strong');
            appendInlineMarkdown(doc, strong, match[2], highlightRegex);
            parent.append(strong);
        } else if (match[3] !== undefined) {
            const em = doc.createElement('em');
            appendInlineMarkdown(doc, em, match[3], highlightRegex);
            parent.append(em);
        }
        lastIndex = match.index + match[0].length;
    }
    if (lastIndex < text.length) {
        appendHighlightedText(doc, parent, text.slice(lastIndex), highlightRegex);
    }
}

function buildHighlightRegex(highlightQuery) {
    const terms = String(highlightQuery || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 8)
        .sort((a, b) => b.length - a.length);
    if (!terms.length) return null;
    try {
        return new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'gi');
    } catch {
        return null;
    }
}

/**
 * Safely render lightweight Markdown into DOM nodes without innerHTML.
 * @param {Document} doc
 * @param {string} text
 * @param {string} [highlightQuery='']
 */
export function renderMarkdownFragment(doc, text, highlightQuery = '') {
    const frag = doc.createDocumentFragment();
    const raw = String(text ?? '').replace(/\r\n?/g, '\n');
    if (!raw.trim()) {
        const empty = doc.createElement('p');
        empty.className = 'tct-wb-empty-text';
        empty.textContent = '（此条目暂无正文内容）';
        frag.append(empty);
        return frag;
    }

    const highlightRegex = buildHighlightRegex(highlightQuery);
    const lines = raw.split('\n');
    let i = 0;

    const appendParagraphLines = (container, paraLines) => {
        paraLines.forEach((line, idx) => {
            if (idx > 0) container.append(doc.createElement('br'));
            appendInlineMarkdown(doc, container, line, highlightRegex);
        });
    };

    while (i < lines.length) {
        const line = lines[i];

        if (/^\s*```/.test(line)) {
            i++;
            const codeLines = [];
            while (i < lines.length && !/^\s*```/.test(lines[i])) {
                codeLines.push(lines[i]);
                i++;
            }
            if (i < lines.length) i++;
            const pre = doc.createElement('pre');
            const code = doc.createElement('code');
            appendHighlightedText(doc, code, codeLines.join('\n'), highlightRegex);
            pre.append(code);
            frag.append(pre);
            continue;
        }

        if (!line.trim()) {
            i++;
            continue;
        }

        if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
            frag.append(doc.createElement('hr'));
            i++;
            continue;
        }

        const heading = /^(#{1,4})\s+(.+)$/.exec(line);
        if (heading) {
            const level = Math.min(5, heading[1].length + 2);
            const node = doc.createElement(`h${level}`);
            appendInlineMarkdown(doc, node, heading[2].trim(), highlightRegex);
            frag.append(node);
            i++;
            continue;
        }

        if (/^\s*>/.test(line)) {
            const quoteLines = [];
            while (i < lines.length && /^\s*>/.test(lines[i])) {
                quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
                i++;
            }
            const bq = doc.createElement('blockquote');
            appendParagraphLines(bq, quoteLines);
            frag.append(bq);
            continue;
        }

        if (/^\s*[-*+]\s+/.test(line)) {
            const ul = doc.createElement('ul');
            while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
                const li = doc.createElement('li');
                appendInlineMarkdown(doc, li, lines[i].replace(/^\s*[-*+]\s+/, ''), highlightRegex);
                ul.append(li);
                i++;
            }
            frag.append(ul);
            continue;
        }

        if (/^\s*\d+[.)]\s+/.test(line)) {
            const ol = doc.createElement('ol');
            while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
                const li = doc.createElement('li');
                appendInlineMarkdown(doc, li, lines[i].replace(/^\s*\d+[.)]\s+/, ''), highlightRegex);
                ol.append(li);
                i++;
            }
            frag.append(ol);
            continue;
        }

        const paraLines = [];
        while (
            i < lines.length
            && lines[i].trim()
            && !/^\s*```/.test(lines[i])
            && !/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(lines[i])
            && !/^(#{1,4})\s+/.test(lines[i])
            && !/^\s*>/.test(lines[i])
            && !/^\s*[-*+]\s+/.test(lines[i])
            && !/^\s*\d+[.)]\s+/.test(lines[i])
        ) {
            paraLines.push(lines[i]);
            i++;
        }
        const p = doc.createElement('p');
        appendParagraphLines(p, paraLines);
        frag.append(p);
    }

    return frag;
}

export function createWorldBookStudio(host, { getActiveWindow, notify } = {}) {
    const doc = host.document;
    const PREFS_KEY = 'tavern-optimizer.wb.prefs.v1';

    let prefs = { fontSize: 16, monoEditor: false, plainRead: false, inspectorOpen: true };
    try {
        const saved = JSON.parse(host.localStorage.getItem(PREFS_KEY) || 'null');
        if (saved && typeof saved === 'object') {
            const size = Number(saved.fontSize);
            if (Number.isFinite(size) && size >= 13 && size <= 22) prefs.fontSize = size;
            if (typeof saved.monoEditor === 'boolean') prefs.monoEditor = saved.monoEditor;
            if (typeof saved.plainRead === 'boolean') prefs.plainRead = saved.plainRead;
            if (typeof saved.inspectorOpen === 'boolean') prefs.inspectorOpen = saved.inspectorOpen;
        }
    } catch { /* optional */ }
    const savePrefs = () => {
        try { host.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* ignore */ }
    };

    let wiModule = null;
    async function loadWi() {
        if (!wiModule) wiModule = await import('../../../world-info.js');
        return wiModule;
    }

    const el = (tag, cls = '', text = '') => {
        const node = doc.createElement(tag);
        if (cls) node.className = cls;
        if (text) node.textContent = text;
        return node;
    };
    const btn = (cls, text, title, onClick) => {
        const b = el('button', cls ? `tct-wb-btn ${cls}` : 'tct-wb-btn', text);
        b.type = 'button';
        if (title) { b.title = title; b.setAttribute('aria-label', title); }
        if (onClick) b.addEventListener('click', onClick);
        return b;
    };

    // Modal DOM
    const root = el('div', 'tct-wb-backdrop');
    root.id = 'tct-worldbook';
    root.hidden = true;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', '世界书阅读与编辑器');
    root.style.setProperty('--tct-wb-font', `${prefs.fontSize}px`);

    const shell = el('div', 'tct-wb-shell');
    const topbar = el('header', 'tct-wb-topbar');
    const body = el('div', 'tct-wb-body');
    const sidebar = el('aside', 'tct-wb-sidebar');
    const main = el('main', 'tct-wb-main');
    const noticeBanner = el('div', 'tct-wb-notice');
    noticeBanner.hidden = true;
    body.append(sidebar, main);
    shell.append(topbar, noticeBanner, body);
    root.append(shell);
    doc.body.append(root);

    // State
    let disposed = false;
    let isOpenFlag = false;
    let currentBook = '';
    let bookData = null;
    let savedEntrySnapshots = new Map();
    let activeUid = null;
    let viewMode = 'read'; // 'read' | 'book' | 'edit'
    let query = '';
    let filterMode = 'all';
    let sortMode = 'order';
    let sidebarLimit = 80;
    let bookFlowLimit = 30;
    let sidebarOpen = false;
    let findOpen = false;
    let findText = '';
    let replaceText = '';
    let findCursor = 0;
    let dirty = false;
    let saveState = 'saved'; // 'saved' | 'dirty' | 'saving' | 'error'
    let saveTimer = 0;
    let selfSaving = 0;
    let externalUpdateFlag = false;
    let deleteArmedUid = null;
    let deleteTimer = 0;
    let tokenTimer = 0;
    let tokenSeq = 0;
    let returnFocus = null;
    let contextBooks = new Map();
    let eventSourceRef = null;
    let worldUpdatedEvent = null;

    const activeCtx = () => {
        try { return getActiveWindow?.()?.SillyTavern?.getContext?.() || host.SillyTavern.getContext(); }
        catch { return host.SillyTavern?.getContext?.(); }
    };
    const hostCtx = () => host.SillyTavern?.getContext?.();

    function allEntries() {
        const raw = bookData?.entries;
        if (!raw || typeof raw !== 'object') return [];
        return Object.values(raw).filter(e => e && typeof e === 'object');
    }

    function snapshotEntry(entry) {
        try { return JSON.stringify(entry); } catch { return ''; }
    }

    function captureSnapshots() {
        savedEntrySnapshots.clear();
        for (const entry of allEntries()) {
            savedEntrySnapshots.set(String(entry.uid), snapshotEntry(entry));
        }
    }

    function currentEntry() {
        if (!bookData?.entries || activeUid === null || activeUid === undefined) return null;
        return bookData.entries[activeUid] || bookData.entries[String(activeUid)] || null;
    }

    function entryDirty(entry) {
        if (!entry) return false;
        const snap = savedEntrySnapshots.get(String(entry.uid));
        return snap !== undefined && snapshotEntry(entry) !== snap;
    }

    function collectContextBooks(wi) {
        const tags = new Map();
        const add = (name, label) => {
            if (!name) return;
            const list = tags.get(name) || [];
            if (!list.includes(label)) list.push(label);
            tags.set(name, list);
        };
        try {
            const c = activeCtx();
            const ch = c?.characters?.[c?.characterId];
            if (ch?.data?.extensions?.world) add(ch.data.extensions.world, '角色');
            if (ch?.avatar && typeof wi.getCharaAuxWorlds === 'function') {
                for (const name of wi.getCharaAuxWorlds(ch.avatar) || []) add(name, '附加');
            }
            if (typeof wi.getChatWorldInfoNames === 'function') {
                for (const name of wi.getChatWorldInfoNames(c?.chatMetadata) || []) add(name, '聊天');
            } else if (c?.chatMetadata?.world_info) {
                add(c.chatMetadata.world_info, '聊天');
            }
        } catch { /* context optional */ }
        return tags;
    }

    function updateSavePill() {
        const pill = topbar.querySelector('.tct-wb-save-pill') || main.querySelector('.tct-wb-save-pill');
        if (!pill) return;
        pill.dataset.state = saveState;
        pill.textContent = saveState === 'saving' ? '保存中…'
            : saveState === 'error' ? '保存失败'
            : saveState === 'dirty' ? '未保存'
            : '已保存';
    }

    function scheduleSave() {
        dirty = true;
        saveState = 'dirty';
        updateSavePill();
        host.clearTimeout(saveTimer);
        saveTimer = host.setTimeout(() => { void flushSave(); }, 800);
    }

    async function flushSave({ silent = false } = {}) {
        host.clearTimeout(saveTimer);
        saveTimer = 0;
        if (!dirty || !currentBook || !bookData) return true;
        saveState = 'saving';
        updateSavePill();
        selfSaving++;
        try {
            const wi = await loadWi();
            await wi.saveWorldInfo(currentBook, bookData, true, { refreshEditor: true });
            dirty = false;
            saveState = 'saved';
            captureSnapshots();
            updateSavePill();
            return true;
        } catch (error) {
            saveState = 'error';
            updateSavePill();
            if (!silent) notify?.(`保存世界书「${currentBook}」失败：${error?.message || '未知错误'}`);
            return false;
        } finally {
            host.setTimeout(() => { selfSaving = Math.max(0, selfSaving - 1); }, 300);
        }
    }

    async function confirmDiscardOrSave(actionLabel = '继续') {
        if (!dirty) return true;
        const ok = await flushSave();
        if (ok) return true;
        return host.confirm(`当前修改尚未成功保存。确定要放弃未保存的改动并${actionLabel}？`);
    }

    function scheduleTokenCount(text, targetNode) {
        host.clearTimeout(tokenTimer);
        const seq = ++tokenSeq;
        if (!targetNode) return;
        const str = String(text || '');
        if (!str.trim()) { targetNode.textContent = '0 tokens'; return; }
        targetNode.textContent = `${str.length} 字 · 计算 tokens…`;
        tokenTimer = host.setTimeout(async () => {
            try {
                const c = hostCtx();
                if (typeof c?.getTokenCountAsync === 'function') {
                    const count = await c.getTokenCountAsync(str, 0);
                    if (seq === tokenSeq && targetNode.isConnected) {
                        targetNode.textContent = `${str.length} 字 · ${count} tokens`;
                        return;
                    }
                }
            } catch { /* fallback */ }
            if (seq === tokenSeq && targetNode.isConnected) {
                targetNode.textContent = `${str.length} 字`;
            }
        }, 250);
    }

    async function selectBook(name, { forceReload = false } = {}) {
        if (!name) {
            currentBook = '';
            bookData = null;
            activeUid = null;
            renderAll();
            return;
        }
        if (name !== currentBook && !(await confirmDiscardOrSave('切换世界书'))) {
            renderTopbar();
            return;
        }
        if (name === currentBook && bookData && !forceReload) return;
        host.clearTimeout(saveTimer);
        saveTimer = 0;
        dirty = false;
        saveState = 'saved';
        externalUpdateFlag = false;
        noticeBanner.hidden = true;
        const wi = await loadWi();
        const loaded = await wi.loadWorldInfo(name);
        if (!loaded || typeof loaded !== 'object') {
            notify?.(`无法加载世界书「${name}」`);
            return;
        }
        currentBook = name;
        bookData = structuredClone(loaded);
        if (!bookData.entries || typeof bookData.entries !== 'object') bookData.entries = {};
        captureSnapshots();
        const { items } = filterAndSortEntries(allEntries(), { query, filter: filterMode, sort: sortMode });
        activeUid = items[0]?.uid ?? allEntries()[0]?.uid ?? null;
        sidebarLimit = 80;
        bookFlowLimit = 30;
        renderAll();
    }

    function renderTopbar() {
        topbar.replaceChildren();
        const wi = wiModule;
        const worldNames = Array.isArray(wi?.world_names) ? wi.world_names.slice() : [];
        const globalSet = new Set(Array.isArray(wi?.selected_world_info) ? wi.selected_world_info : []);
        contextBooks = wi ? collectContextBooks(wi) : new Map();

        const left = el('div', 'tct-wb-bar-group');
        const dirToggle = btn('tct-wb-mobile-dir', '☰ 目录', '展开或收起条目目录', () => {
            sidebarOpen = !sidebarOpen;
            shell.dataset.sidebar = String(sidebarOpen);
        });
        left.append(dirToggle);

        const select = el('select', 'tct-wb-book-select');
        select.setAttribute('aria-label', '选择世界书');
        const appendGroup = (labelText, names) => {
            if (!names.length) return;
            const group = doc.createElement('optgroup');
            group.label = labelText;
            for (const name of names) {
                const tags = [...(contextBooks.get(name) || [])];
                if (globalSet.has(name) && !tags.includes('全局')) tags.push('全局');
                const opt = doc.createElement('option');
                opt.value = name;
                opt.textContent = tags.length ? `${name} [${tags.join('·')}]` : name;
                if (name === currentBook) opt.selected = true;
                group.append(opt);
            }
            select.append(group);
        };

        const ctxNames = [...contextBooks.keys()].filter(n => worldNames.includes(n));
        const globalNames = worldNames.filter(n => globalSet.has(n) && !contextBooks.has(n));
        const otherNames = worldNames.filter(n => !globalSet.has(n) && !contextBooks.has(n))
            .sort((a, b) => a.localeCompare(b, 'zh-CN'));
        appendGroup('当前对话相关', ctxNames);
        appendGroup('全局已启用', globalNames);
        appendGroup('其他世界书', otherNames);
        if (!worldNames.length) {
            const opt = doc.createElement('option');
            opt.value = '';
            opt.textContent = '暂无世界书';
            select.append(opt);
        }
        select.value = currentBook;
        select.addEventListener('change', () => { void selectBook(select.value); });
        left.append(select);

        if (currentBook && typeof wi?.setGlobalWorldInfoSelection === 'function') {
            const isGlobal = globalSet.has(currentBook);
            const globalBtn = btn(isGlobal ? 'is-active' : '', isGlobal ? '全局已启用' : '启用为全局',
                isGlobal ? '从全局启用列表移除' : '加入全局启用列表', async () => {
                    try {
                        await wi.setGlobalWorldInfoSelection(currentBook, !isGlobal);
                        renderTopbar();
                    } catch (error) {
                        notify?.(`切换全局状态失败：${error?.message || '未知错误'}`);
                    }
                });
            left.append(globalBtn);
        }

        const modes = el('div', 'tct-wb-mode-group');
        modes.setAttribute('role', 'tablist');
        for (const [id, labelText] of [['read', '单条阅读'], ['book', '全书连读'], ['edit', '编辑']]) {
            const m = btn(viewMode === id ? 'is-active' : '', labelText, labelText, () => {
                if (viewMode === id) return;
                if (viewMode === 'edit' && dirty) void flushSave();
                viewMode = id;
                sidebarOpen = false;
                shell.dataset.sidebar = 'false';
                renderMain();
                renderTopbar();
            });
            m.setAttribute('role', 'tab');
            m.setAttribute('aria-selected', String(viewMode === id));
            modes.append(m);
        }

        const right = el('div', 'tct-wb-bar-group tct-wb-bar-right');
        right.append(
            btn('tct-wb-font-btn', 'A-', '缩小阅读字号', () => {
                prefs.fontSize = Math.max(13, prefs.fontSize - 1);
                root.style.setProperty('--tct-wb-font', `${prefs.fontSize}px`);
                savePrefs();
            }),
            btn('tct-wb-font-btn', 'A+', '增大阅读字号', () => {
                prefs.fontSize = Math.min(22, prefs.fontSize + 1);
                root.style.setProperty('--tct-wb-font', `${prefs.fontSize}px`);
                savePrefs();
            }),
            btn('tct-wb-primary', '＋ 新建', '在此世界书新建条目', () => { void createEntry(); }),
            btn('', '↻ 刷新', '从服务端重新读取当前世界书', async () => {
                if (!(await confirmDiscardOrSave('重新加载'))) return;
                await wi?.updateWorldInfoList?.();
                await selectBook(currentBook, { forceReload: true });
            }),
            btn('tct-wb-close', '✕', '关闭世界书界面 (Esc / Alt+W)', () => { void close(); }),
        );

        topbar.append(left, modes, right);
    }

    function renderSidebar() {
        const previousSearch = sidebar.querySelector('.tct-wb-search');
        const focusedSearch = previousSearch && doc.activeElement === previousSearch;
        const selectionStart = focusedSearch ? previousSearch.selectionStart : null;
        const selectionEnd = focusedSearch ? previousSearch.selectionEnd : null;
        const prevScroll = sidebar.querySelector('.tct-wb-entry-list')?.scrollTop || 0;

        sidebar.replaceChildren();
        const entries = allEntries();
        const { items, counts } = filterAndSortEntries(entries, { query, filter: filterMode, sort: sortMode });

        const searchWrap = el('div', 'tct-wb-search-wrap');
        const search = el('input', 'tct-wb-search');
        search.type = 'search';
        search.placeholder = '搜索标题、关键词、正文或 #UID';
        search.setAttribute('aria-label', search.placeholder);
        search.value = query;
        search.addEventListener('input', () => {
            query = search.value;
            sidebarLimit = 80;
            bookFlowLimit = 30;
            renderSidebar();
            if (viewMode !== 'edit') renderMain();
        });
        search.addEventListener('keydown', event => {
            if (event.isComposing || event.keyCode === 229) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                stepEntry(event.key === 'ArrowDown' ? 1 : -1, items);
            }
        });
        searchWrap.append(search);

        const filterRow = el('div', 'tct-wb-filters');
        for (const [id, labelText] of FILTER_TABS) {
            const b = btn(filterMode === id ? 'is-active' : '', '', `${labelText} (${counts[id] ?? 0})`, () => {
                filterMode = id;
                sidebarLimit = 80;
                bookFlowLimit = 30;
                renderSidebar();
                if (viewMode !== 'edit') renderMain();
            });
            b.append(doc.createTextNode(labelText), el('span', 'tct-wb-count', String(counts[id] ?? 0)));
            filterRow.append(b);
        }

        const sortRow = el('div', 'tct-wb-sort-row');
        const sortSelect = el('select', 'tct-wb-sort');
        sortSelect.setAttribute('aria-label', '排序方式');
        for (const [val, labelText] of SORT_OPTIONS) {
            const opt = doc.createElement('option');
            opt.value = val;
            opt.textContent = labelText;
            sortSelect.append(opt);
        }
        sortSelect.value = sortMode;
        sortSelect.addEventListener('change', () => {
            sortMode = sortSelect.value;
            renderSidebar();
            if (viewMode === 'book') renderMain();
        });
        const shownStat = el('span', 'tct-wb-muted', `${items.length} / ${entries.length} 条`);
        sortRow.append(sortSelect, shownStat);

        const list = el('div', 'tct-wb-entry-list');
        list.setAttribute('role', 'listbox');
        list.setAttribute('aria-label', '世界书条目目录');

        if (!currentBook) {
            list.append(el('p', 'tct-wb-empty-note', '未选择世界书，请在上方下拉框选择。'));
        } else if (!items.length) {
            list.append(el('p', 'tct-wb-empty-note', entries.length ? '没有符合搜索或筛选条件的条目。' : '这本世界书还没有条目，点击右上角「＋ 新建」添加。'));
        } else {
            const visibleCount = Math.min(sidebarLimit, items.length);
            const frag = doc.createDocumentFragment();
            for (let i = 0; i < visibleCount; i++) {
                const entry = items[i];
                const isSelected = String(entry.uid) === String(activeUid);
                const row = el('div', `tct-wb-entry-item${isSelected ? ' is-selected' : ''}${entry.disable ? ' is-disabled' : ''}`);
                row.dataset.uid = String(entry.uid);
                row.setAttribute('role', 'option');
                row.setAttribute('aria-selected', String(isSelected));
                row.tabIndex = isSelected ? 0 : -1;

                const toggle = el('input', 'tct-wb-entry-toggle');
                toggle.type = 'checkbox';
                toggle.checked = !entry.disable;
                toggle.title = entry.disable ? '点击启用此条目' : '点击禁用此条目';
                toggle.setAttribute('aria-label', toggle.title);
                toggle.addEventListener('click', event => event.stopPropagation());
                toggle.addEventListener('change', () => {
                    entry.disable = !toggle.checked;
                    scheduleSave();
                    renderSidebar();
                    renderMain();
                });

                const info = el('div', 'tct-wb-entry-info');
                const titleLine = el('div', 'tct-wb-entry-title');
                const dot = el('span', `tct-wb-dot is-${entry.disable ? 'disabled' : strategyOf(entry)}`);
                const titleText = el('span', 'tct-wb-entry-name', entryTitle(entry));
                titleLine.append(dot, titleText);

                const keys = Array.isArray(entry.key) ? entry.key.filter(Boolean) : [];
                const keyLine = el('div', 'tct-wb-entry-keys');
                for (const k of keys.slice(0, 3)) {
                    keyLine.append(el('span', 'tct-wb-key-chip', k));
                }
                if (keys.length > 3) keyLine.append(el('span', 'tct-wb-key-more', `+${keys.length - 3}`));

                const meta = el('div', 'tct-wb-entry-meta',
                    `${positionLabel(entry)} · #${entry.order ?? 100} · ${String(entry.content || '').length}字`);

                info.append(titleLine);
                if (keys.length) info.append(keyLine);
                info.append(meta);
                row.append(toggle, info);

                row.addEventListener('click', () => { void selectEntry(entry.uid); });
                row.addEventListener('keydown', event => {
                    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                        event.preventDefault();
                        stepEntry(event.key === 'ArrowDown' ? 1 : -1, items);
                    }
                });
                frag.append(row);
            }
            list.append(frag);
            if (visibleCount < items.length) {
                list.append(btn('tct-wb-load-more', `加载更多（已显示 ${visibleCount} / ${items.length}）`, '', () => {
                    sidebarLimit += 80;
                    renderSidebar();
                }));
            }
        }

        const totalChars = entries.reduce((sum, e) => sum + String(e.content || '').length, 0);
        const enabledTotal = entries.filter(e => !e.disable).length;
        const footer = el('div', 'tct-wb-sidebar-footer', `共 ${entries.length} 条 · 已启 ${enabledTotal} 条 · ${totalChars} 字`);

        sidebar.append(searchWrap, filterRow, sortRow, list, footer);
        list.scrollTop = prevScroll;
        if (focusedSearch) {
            search.focus({ preventScroll: true });
            if (selectionStart !== null) search.setSelectionRange(selectionStart, selectionEnd);
        }
    }

    async function selectEntry(uid) {
        if (String(uid) === String(activeUid)) {
            if (viewMode === 'book') scrollBookChapter(uid);
            sidebarOpen = false;
            shell.dataset.sidebar = 'false';
            return;
        }
        if (viewMode === 'edit' && dirty) {
            await flushSave();
        }
        activeUid = uid;
        deleteArmedUid = null;
        sidebarOpen = false;
        shell.dataset.sidebar = 'false';
        renderSidebar();
        if (viewMode === 'book') {
            scrollBookChapter(uid);
        } else {
            renderMain();
        }
    }

    function stepEntry(delta, items = null) {
        const list = items || filterAndSortEntries(allEntries(), { query, filter: filterMode, sort: sortMode }).items;
        if (!list.length) return;
        const idx = list.findIndex(e => String(e.uid) === String(activeUid));
        const nextIdx = idx < 0 ? 0 : Math.max(0, Math.min(list.length - 1, idx + delta));
        void selectEntry(list[nextIdx].uid);
    }

    function scrollBookChapter(uid) {
        const list = filterAndSortEntries(allEntries(), { query, filter: filterMode, sort: sortMode }).items;
        const idx = list.findIndex(e => String(e.uid) === String(uid));
        if (idx >= 0 && idx >= bookFlowLimit) {
            bookFlowLimit = idx + 15;
            renderMain();
        }
        const chapter = main.querySelector(`.tct-wb-chapter[data-uid="${CSS?.escape ? CSS.escape(String(uid)) : String(uid)}"]`);
        if (chapter) {
            chapter.scrollIntoView({ behavior: 'smooth', block: 'start' });
            for (const c of main.querySelectorAll('.tct-wb-chapter.is-focused')) c.classList.remove('is-focused');
            chapter.classList.add('is-focused');
        }
    }

    async function createEntry() {
        if (!currentBook || !bookData) return notify?.('请先选择一本世界书');
        const wi = await loadWi();
        const entry = wi.createWorldInfoEntry(currentBook, bookData);
        if (!entry) return notify?.('创建条目失败');
        entry.comment = '新建条目';
        activeUid = entry.uid;
        viewMode = 'edit';
        scheduleSave();
        renderAll();
        main.querySelector('.tct-wb-title-input')?.focus({ preventScroll: true });
    }

    async function duplicateCurrentEntry() {
        const entry = currentEntry();
        if (!entry || !currentBook || !bookData) return;
        const wi = await loadWi();
        let copy = null;
        if (typeof wi.duplicateWorldInfoEntry === 'function') {
            const before = new Set(Object.keys(bookData.entries || {}));
            copy = wi.duplicateWorldInfoEntry(bookData, entry.uid);
            if (!copy) {
                const newKey = Object.keys(bookData.entries || {}).find(k => !before.has(k));
                if (newKey) copy = bookData.entries[newKey];
            }
        }
        if (!copy) {
            copy = wi.createWorldInfoEntry(currentBook, bookData);
            if (copy) {
                const cloned = structuredClone(entry);
                cloned.uid = copy.uid;
                cloned.comment = `${entry.comment || entryTitle(entry)} (副本)`;
                bookData.entries[copy.uid] = cloned;
                copy = cloned;
            }
        }
        if (!copy) return notify?.('复制条目失败');
        activeUid = copy.uid;
        scheduleSave();
        renderAll();
    }

    async function deleteCurrentEntry() {
        const entry = currentEntry();
        if (!entry || !currentBook || !bookData) return;
        if (deleteArmedUid !== String(entry.uid)) {
            deleteArmedUid = String(entry.uid);
            host.clearTimeout(deleteTimer);
            deleteTimer = host.setTimeout(() => {
                deleteArmedUid = null;
                if (isOpenFlag && viewMode === 'edit') renderMain();
            }, 4000);
            renderMain();
            return;
        }
        deleteArmedUid = null;
        host.clearTimeout(deleteTimer);
        const wi = await loadWi();
        const { items } = filterAndSortEntries(allEntries(), { query, filter: filterMode, sort: sortMode });
        const idx = items.findIndex(e => String(e.uid) === String(entry.uid));
        const nextUid = items[idx + 1]?.uid ?? items[idx - 1]?.uid ?? null;
        try {
            if (typeof wi.deleteWorldInfoEntry === 'function') {
                await wi.deleteWorldInfoEntry(bookData, entry.uid, { silent: true });
            } else {
                delete bookData.entries[entry.uid];
            }
            activeUid = nextUid;
            scheduleSave();
            await flushSave();
            renderAll();
        } catch (error) {
            notify?.(`删除条目失败：${error?.message || '未知错误'}`);
        }
    }

    function renderReadMode(entry) {
        if (!entry) {
            main.append(el('div', 'tct-wb-empty-main', currentBook ? '请从左侧目录选择一个条目开始阅读。' : '未选择世界书。'));
            return;
        }
        const { items } = filterAndSortEntries(allEntries(), { query, filter: filterMode, sort: sortMode });
        const idx = items.findIndex(e => String(e.uid) === String(entry.uid));

        const article = el('article', 'tct-wb-reader');
        const head = el('header', 'tct-wb-reader-head');
        const titleRow = el('div', 'tct-wb-reader-title-row');
        const h2 = el('h2', 'tct-wb-reader-title', entryTitle(entry));
        const strat = entry.disable ? 'disabled' : strategyOf(entry);
        const badge = el('span', `tct-wb-badge is-${strat}`, entry.disable ? '已禁用' : STRATEGY_LABELS[strat]);
        titleRow.append(h2, badge);

        const metaRow = el('div', 'tct-wb-reader-meta');
        metaRow.append(
            el('span', 'tct-wb-pill', `UID #${entry.uid}`),
            el('span', 'tct-wb-pill', positionLabel(entry)),
            el('span', 'tct-wb-pill', `顺序 ${entry.order ?? 100}`),
        );
        if (entry.useProbability && entry.probability !== 100) {
            metaRow.append(el('span', 'tct-wb-pill', `概率 ${entry.probability}%`));
        }
        if (entry.group) metaRow.append(el('span', 'tct-wb-pill', `分组: ${entry.group}`));
        const tokenSpan = el('span', 'tct-wb-pill tct-wb-token-pill', `${String(entry.content || '').length} 字`);
        metaRow.append(tokenSpan);
        scheduleTokenCount(entry.content, tokenSpan);

        const keysWrap = el('div', 'tct-wb-reader-keys');
        const primary = Array.isArray(entry.key) ? entry.key.filter(Boolean) : [];
        const secondary = Array.isArray(entry.keysecondary) ? entry.keysecondary.filter(Boolean) : [];
        if (primary.length) {
            const line = el('div', 'tct-wb-key-line');
            line.append(el('span', 'tct-wb-key-label', '主关键词：'));
            for (const k of primary) line.append(el('span', 'tct-wb-key-chip', k));
            keysWrap.append(line);
        }
        if (secondary.length) {
            const line = el('div', 'tct-wb-key-line');
            const logicLabel = LOGIC_OPTIONS.find(([v]) => v === Number(entry.selectiveLogic))?.[1] || '次关键词';
            line.append(el('span', 'tct-wb-key-label', `${logicLabel.split(' ')[0]}：`));
            for (const k of secondary) line.append(el('span', 'tct-wb-key-chip is-secondary', k));
            keysWrap.append(line);
        }

        const actions = el('div', 'tct-wb-reader-actions');
        actions.append(
            btn('tct-wb-primary', '✏️ 编辑此条', '切换到编辑模式', () => {
                viewMode = 'edit';
                renderTopbar();
                renderMain();
            }),
            btn('', entry.disable ? '启用条目' : '禁用条目', '切换启用状态', () => {
                entry.disable = !entry.disable;
                scheduleSave();
                renderSidebar();
                renderMain();
            }),
            btn('', prefs.plainRead ? '排版阅读' : '纯文本', '切换 Markdown 排版与纯文本显示', () => {
                prefs.plainRead = !prefs.plainRead;
                savePrefs();
                renderMain();
            }),
            btn('', '复制正文', '复制当前条目正文到剪贴板', async () => {
                try {
                    await host.navigator.clipboard.writeText(String(entry.content || ''));
                    notify?.('已复制条目正文');
                } catch { notify?.('复制失败，请手动选中复制'); }
            }),
            btn('', '← 上一条', '上一条', () => stepEntry(-1, items)),
            btn('', '下一条 →', '下一条', () => stepEntry(1, items)),
        );
        const prevBtn = actions.children[4];
        const nextBtn = actions.children[5];
        if (idx <= 0) prevBtn.disabled = true;
        if (idx < 0 || idx >= items.length - 1) nextBtn.disabled = true;

        head.append(titleRow, metaRow);
        if (keysWrap.childElementCount) head.append(keysWrap);
        head.append(actions);

        const bodyEl = el('div', 'tct-wb-reader-body');
        if (prefs.plainRead) {
            const pre = el('pre', 'tct-wb-plain', String(entry.content || ''));
            bodyEl.append(pre);
        } else {
            bodyEl.append(renderMarkdownFragment(doc, entry.content, query));
        }

        article.append(head, bodyEl);
        main.append(article);
    }

    function renderBookMode() {
        const { items } = filterAndSortEntries(allEntries(), { query, filter: filterMode, sort: sortMode });
        if (!items.length) {
            main.append(el('div', 'tct-wb-empty-main', currentBook ? '没有符合条件的条目可阅读。' : '未选择世界书。'));
            return;
        }
        const container = el('div', 'tct-wb-bookflow');
        const visibleCount = Math.min(bookFlowLimit, items.length);
        const frag = doc.createDocumentFragment();
        for (let i = 0; i < visibleCount; i++) {
            const entry = items[i];
            const chapter = el('article', `tct-wb-chapter${String(entry.uid) === String(activeUid) ? ' is-focused' : ''}${entry.disable ? ' is-disabled' : ''}`);
            chapter.dataset.uid = String(entry.uid);

            const head = el('header', 'tct-wb-chapter-head');
            const titleGroup = el('div', 'tct-wb-chapter-title-wrap');
            const dot = el('span', `tct-wb-dot is-${entry.disable ? 'disabled' : strategyOf(entry)}`);
            const h3 = el('h3', 'tct-wb-chapter-title', entryTitle(entry));
            const meta = el('span', 'tct-wb-muted', `${positionLabel(entry)} · #${entry.order ?? 100} · UID ${entry.uid}`);
            titleGroup.append(dot, h3, meta);

            const tools = el('div', 'tct-wb-chapter-tools');
            const toggle = el('input', 'tct-wb-entry-toggle');
            toggle.type = 'checkbox';
            toggle.checked = !entry.disable;
            toggle.title = entry.disable ? '启用' : '禁用';
            toggle.addEventListener('change', () => {
                entry.disable = !toggle.checked;
                scheduleSave();
                renderSidebar();
                renderMain();
            });
            const editBtn = btn('', '✏️ 编辑', '编辑这一条', () => {
                activeUid = entry.uid;
                viewMode = 'edit';
                renderTopbar();
                renderSidebar();
                renderMain();
            });
            tools.append(toggle, editBtn);
            head.append(titleGroup, tools);

            const keys = Array.isArray(entry.key) ? entry.key.filter(Boolean) : [];
            if (keys.length) {
                const keyRow = el('div', 'tct-wb-chapter-keys');
                for (const k of keys) keyRow.append(el('span', 'tct-wb-key-chip', k));
                chapter.append(head, keyRow);
            } else {
                chapter.append(head);
            }

            const contentEl = el('div', 'tct-wb-reader-body');
            if (prefs.plainRead) contentEl.append(el('pre', 'tct-wb-plain', String(entry.content || '')));
            else contentEl.append(renderMarkdownFragment(doc, entry.content, query));
            chapter.append(contentEl);
            frag.append(chapter);
        }
        container.append(frag);
        if (visibleCount < items.length) {
            container.append(btn('tct-wb-load-more', `继续加载更多章节（已显示 ${visibleCount} / ${items.length}）`, '', () => {
                bookFlowLimit += 30;
                renderMain();
            }));
        }
        main.append(container);
    }

    function buildInspector(entry, onFieldMutate) {
        const inspector = el('aside', 'tct-wb-inspector');
        if (!prefs.inspectorOpen) inspector.hidden = true;

        const addField = (labelText, control) => {
            const wrap = el('label', 'tct-wb-field');
            wrap.append(el('span', 'tct-wb-field-label', labelText), control);
            inspector.append(wrap);
            return wrap;
        };

        const rowTop = el('div', 'tct-wb-inspector-row');
        const enableWrap = el('label', 'tct-wb-check');
        const enableBox = el('input');
        enableBox.type = 'checkbox';
        enableBox.checked = !entry.disable;
        enableBox.addEventListener('change', () => {
            entry.disable = !enableBox.checked;
            onFieldMutate({ sidebar: true });
        });
        enableWrap.append(enableBox, el('span', '', '启用此条目'));

        const strategySelect = el('select', 'tct-wb-select');
        for (const [val, text] of [['normal', '关键词触发'], ['constant', '常驻 (蓝灯)'], ['vectorized', '向量 (锁链)']]) {
            const opt = doc.createElement('option');
            opt.value = val; opt.textContent = text;
            strategySelect.append(opt);
        }
        strategySelect.value = strategyOf(entry);
        strategySelect.addEventListener('change', () => {
            entry.constant = strategySelect.value === 'constant';
            entry.vectorized = strategySelect.value === 'vectorized';
            onFieldMutate({ sidebar: true });
        });
        rowTop.append(enableWrap, strategySelect);
        inspector.append(rowTop);

        const primaryInput = el('textarea', 'tct-wb-key-input');
        primaryInput.rows = 2;
        primaryInput.placeholder = '用逗号或换行分隔，支持 /正则/i';
        primaryInput.value = Array.isArray(entry.key) ? entry.key.join(', ') : '';
        primaryInput.addEventListener('input', () => {
            entry.key = parseKeywords(primaryInput.value, wiModule?.splitKeywordsAndRegexes);
            onFieldMutate({ sidebar: true });
        });
        addField('主关键词 (Primary Keys)', primaryInput);

        const secondaryInput = el('textarea', 'tct-wb-key-input');
        secondaryInput.rows = 2;
        secondaryInput.placeholder = '可选次关键词，用逗号或换行分隔';
        secondaryInput.value = Array.isArray(entry.keysecondary) ? entry.keysecondary.join(', ') : '';
        secondaryInput.addEventListener('input', () => {
            entry.keysecondary = parseKeywords(secondaryInput.value, wiModule?.splitKeywordsAndRegexes);
            onFieldMutate({ sidebar: false });
        });

        const logicRow = el('div', 'tct-wb-inspector-row');
        const selCheck = el('label', 'tct-wb-check');
        const selBox = el('input');
        selBox.type = 'checkbox';
        selBox.checked = entry.selective !== false;
        selBox.addEventListener('change', () => { entry.selective = selBox.checked; onFieldMutate({ sidebar: false }); });
        selCheck.append(selBox, el('span', '', '启用次关键词逻辑'));
        const logicSelect = el('select', 'tct-wb-select');
        for (const [val, text] of LOGIC_OPTIONS) {
            const opt = doc.createElement('option');
            opt.value = String(val); opt.textContent = text;
            logicSelect.append(opt);
        }
        logicSelect.value = String(entry.selectiveLogic ?? 0);
        logicSelect.addEventListener('change', () => { entry.selectiveLogic = Number(logicSelect.value); onFieldMutate({ sidebar: false }); });
        logicRow.append(selCheck, logicSelect);
        addField('次关键词 (Secondary Keys)', secondaryInput);
        inspector.append(logicRow);

        const posSelect = el('select', 'tct-wb-select');
        for (const [val, text] of POSITION_OPTIONS) {
            const opt = doc.createElement('option');
            opt.value = String(val); opt.textContent = text;
            posSelect.append(opt);
        }
        posSelect.value = String(entry.position ?? 0);
        addField('插入位置 (Position)', posSelect);

        const depthWrap = el('div', 'tct-wb-inspector-row');
        const depthField = el('label', 'tct-wb-field');
        const depthInput = el('input', 'tct-wb-input');
        depthInput.type = 'number'; depthInput.min = '0'; depthInput.max = '999';
        depthInput.value = String(entry.depth ?? 4);
        depthInput.addEventListener('input', () => {
            entry.depth = Math.max(0, Number(depthInput.value) || 0);
            onFieldMutate({ sidebar: true });
        });
        depthField.append(el('span', 'tct-wb-field-label', '插入深度 (Depth)'), depthInput);

        const roleField = el('label', 'tct-wb-field');
        const roleSelect = el('select', 'tct-wb-select');
        for (const [val, text] of [['0', 'System'], ['1', 'User'], ['2', 'Assistant']]) {
            const opt = doc.createElement('option'); opt.value = val; opt.textContent = text;
            roleSelect.append(opt);
        }
        roleSelect.value = String(entry.role ?? 0);
        roleSelect.addEventListener('change', () => { entry.role = Number(roleSelect.value); onFieldMutate({ sidebar: true }); });
        roleField.append(el('span', 'tct-wb-field-label', '消息角色 (Role)'), roleSelect);
        depthWrap.append(depthField, roleField);
        depthWrap.hidden = Number(entry.position ?? 0) !== 4;
        inspector.append(depthWrap);

        const outletInput = el('input', 'tct-wb-input');
        outletInput.type = 'text';
        outletInput.placeholder = 'Outlet 名称';
        outletInput.value = String(entry.outletName || '');
        outletInput.addEventListener('input', () => { entry.outletName = outletInput.value; onFieldMutate({ sidebar: true }); });
        const outletWrap = addField('Outlet 名称', outletInput);
        outletWrap.hidden = Number(entry.position ?? 0) !== 7;

        posSelect.addEventListener('change', () => {
            const pos = Number(posSelect.value);
            entry.position = pos;
            depthWrap.hidden = pos !== 4;
            outletWrap.hidden = pos !== 7;
            onFieldMutate({ sidebar: true });
        });

        const orderInput = el('input', 'tct-wb-input');
        orderInput.type = 'number';
        orderInput.value = String(entry.order ?? 100);
        orderInput.addEventListener('input', () => { entry.order = Number(orderInput.value) || 0; onFieldMutate({ sidebar: true }); });
        addField('插入顺序 (Order)', orderInput);

        const adv = el('details', 'tct-wb-advanced');
        adv.append(el('summary', '', '高级触发与时效参数'));

        const numPair = (labelA, keyA, fallbackA, labelB, keyB, fallbackB) => {
            const row = el('div', 'tct-wb-inspector-row');
            for (const [lbl, k, fb] of [[labelA, keyA, fallbackA], [labelB, keyB, fallbackB]]) {
                const f = el('label', 'tct-wb-field');
                const inp = el('input', 'tct-wb-input');
                inp.type = 'number';
                inp.placeholder = fb === null ? '默认' : String(fb);
                inp.value = entry[k] ?? (fb === null ? '' : fb);
                inp.addEventListener('input', () => {
                    entry[k] = inp.value === '' ? (fb === null ? null : fb) : Number(inp.value);
                    onFieldMutate({ sidebar: false });
                });
                f.append(el('span', 'tct-wb-field-label', lbl), inp);
                row.append(f);
            }
            adv.append(row);
        };

        numPair('触发概率 (%)', 'probability', 100, '扫描深度 (留空默认)', 'scanDepth', null);
        numPair('Sticky (持续回合)', 'sticky', null, 'Cooldown (冷却)', 'cooldown', null);
        numPair('Delay (延迟)', 'delay', null, '递归延迟深度', 'delayUntilRecursion', 0);
        numPair('分组权重', 'groupWeight', 100, 'UID (只读)', 'uid', entry.uid);
        adv.lastElementChild.querySelectorAll('input')[1].readOnly = true;

        const probCheck = el('label', 'tct-wb-check');
        const probBox = el('input');
        probBox.type = 'checkbox';
        probBox.checked = entry.useProbability !== false;
        probBox.addEventListener('change', () => { entry.useProbability = probBox.checked; onFieldMutate({ sidebar: false }); });
        probCheck.append(probBox, el('span', '', '启用触发概率 (Probability)'));
        adv.append(probCheck);

        const groupField = el('label', 'tct-wb-field');
        const groupInput = el('input', 'tct-wb-input');
        groupInput.type = 'text';
        groupInput.value = String(entry.group || '');
        groupInput.addEventListener('input', () => { entry.group = groupInput.value; onFieldMutate({ sidebar: false }); });
        groupField.append(el('span', 'tct-wb-field-label', '包含分组 (Inclusion Group)'), groupInput);
        adv.append(groupField);

        for (const [k, labelText] of [
            ['excludeRecursion', '不可被递归触发 (Exclude Recursion)'],
            ['preventRecursion', '阻止继续递归 (Prevent Further Recursion)'],
            ['ignoreBudget', '忽略上下文预算上限 (Ignore Budget)'],
            ['groupOverride', '分组优先覆盖 (Group Override)'],
        ]) {
            const wrap = el('label', 'tct-wb-check');
            const box = el('input'); box.type = 'checkbox'; box.checked = !!entry[k];
            box.addEventListener('change', () => { entry[k] = box.checked; onFieldMutate({ sidebar: false }); });
            wrap.append(box, el('span', '', labelText));
            adv.append(wrap);
        }

        const triRow = el('div', 'tct-wb-inspector-row');
        for (const [k, labelText] of [['caseSensitive', '区分大小写'], ['matchWholeWords', '全词匹配']]) {
            const f = el('label', 'tct-wb-field');
            const sel = el('select', 'tct-wb-select');
            for (const [v, t] of [['null', '跟随全局'], ['true', '是'], ['false', '否']]) {
                const opt = doc.createElement('option'); opt.value = v; opt.textContent = t; sel.append(opt);
            }
            sel.value = entry[k] === true ? 'true' : entry[k] === false ? 'false' : 'null';
            sel.addEventListener('change', () => {
                entry[k] = sel.value === 'true' ? true : sel.value === 'false' ? false : null;
                onFieldMutate({ sidebar: false });
            });
            f.append(el('span', 'tct-wb-field-label', labelText), sel);
            triRow.append(f);
        }
        adv.append(triRow);

        inspector.append(adv);
        return inspector;
    }

    function renderEditMode(entry) {
        if (!entry) {
            main.append(el('div', 'tct-wb-empty-main', currentBook ? '请从左侧目录选择一个条目开始编辑，或点击右上角「＋ 新建」。' : '未选择世界书。'));
            return;
        }
        const editor = el('div', 'tct-wb-editor');
        const toolbar = el('div', 'tct-wb-editor-bar');

        const titleInput = el('input', 'tct-wb-title-input');
        titleInput.type = 'text';
        titleInput.placeholder = '条目标题 / 注释 (Comment)';
        titleInput.setAttribute('aria-label', '条目标题');
        titleInput.value = String(entry.comment || '');

        const savePill = el('span', 'tct-wb-save-pill');
        const saveBtn = btn('tct-wb-primary', '保存', '立即保存 (Ctrl+S)', () => { void flushSave(); });
        const revertBtn = btn('', '撤销', '撤销本条未保存的改动', () => {
            const snap = savedEntrySnapshots.get(String(entry.uid));
            if (!snap) return;
            try {
                bookData.entries[entry.uid] = JSON.parse(snap);
                if (!allEntries().some(entryDirty)) {
                    dirty = false;
                    saveState = 'saved';
                    host.clearTimeout(saveTimer);
                }
                renderSidebar();
                renderMain();
            } catch { /* ignore */ }
        });
        revertBtn.disabled = !entryDirty(entry);

        const findBtn = btn(findOpen ? 'is-active' : '', '查找替换', '在当前正文内查找与替换', () => {
            findOpen = !findOpen;
            renderMain();
            if (findOpen) main.querySelector('.tct-wb-find-input')?.focus({ preventScroll: true });
        });
        const dupBtn = btn('', '复制条目', '复制当前条目', () => { void duplicateCurrentEntry(); });
        const armed = deleteArmedUid === String(entry.uid);
        const delBtn = btn(armed ? 'tct-wb-danger' : '', armed ? '再点确认删除' : '删除', '删除此条目', () => { void deleteCurrentEntry(); });
        const inspectorBtn = btn(prefs.inspectorOpen ? 'is-active' : '', '属性', '展开或收起触发参数面板', () => {
            prefs.inspectorOpen = !prefs.inspectorOpen;
            savePrefs();
            renderMain();
        });

        toolbar.append(titleInput, savePill, saveBtn, revertBtn, findBtn, dupBtn, delBtn, inspectorBtn);

        const findBar = el('div', 'tct-wb-find-bar');
        findBar.hidden = !findOpen;
        const findInput = el('input', 'tct-wb-input tct-wb-find-input');
        findInput.type = 'text';
        findInput.placeholder = '查找文本';
        findInput.value = findText;
        const replaceInput = el('input', 'tct-wb-input');
        replaceInput.type = 'text';
        replaceInput.placeholder = '替换为';
        replaceInput.value = replaceText;
        const findStatus = el('span', 'tct-wb-muted', '');

        const textarea = el('textarea', `tct-wb-textarea${prefs.monoEditor ? ' is-mono' : ''}`);
        textarea.placeholder = '在这里输入或修改世界书条目正文…';
        textarea.setAttribute('aria-label', '条目正文');
        textarea.value = String(entry.content || '');
        textarea.style.setProperty('--tct-wb-font', `${prefs.fontSize}px`);

        const updateFindStatus = () => {
            if (!findText) { findStatus.textContent = ''; return; }
            const content = textarea.value;
            let count = 0, pos = 0;
            while ((pos = content.indexOf(findText, pos)) >= 0) { count++; pos += findText.length; }
            findStatus.textContent = count ? `${count} 处` : '无匹配';
        };
        updateFindStatus();

        findInput.addEventListener('input', () => { findText = findInput.value; findCursor = 0; updateFindStatus(); });
        replaceInput.addEventListener('input', () => { replaceText = replaceInput.value; });

        const findNextBtn = btn('', '下一处', '查找下一处', () => {
            if (!findText) return;
            const text = textarea.value;
            let pos = text.indexOf(findText, Math.max(findCursor, textarea.selectionEnd || 0));
            if (pos < 0) pos = text.indexOf(findText, 0);
            if (pos < 0) { updateFindStatus(); return; }
            findCursor = pos + findText.length;
            textarea.focus({ preventScroll: true });
            textarea.setSelectionRange(pos, findCursor);
        });
        const replaceOneBtn = btn('', '替换', '替换当前或下一处匹配', () => {
            if (!findText) return;
            const text = textarea.value;
            const selected = text.slice(textarea.selectionStart, textarea.selectionEnd);
            if (selected === findText) {
                const start = textarea.selectionStart;
                textarea.value = text.slice(0, start) + replaceText + text.slice(textarea.selectionEnd);
                entry.content = textarea.value;
                textarea.focus({ preventScroll: true });
                textarea.setSelectionRange(start, start + replaceText.length);
                findCursor = start + replaceText.length;
                onFieldMutate({ sidebar: true });
                updateFindStatus();
            } else {
                findNextBtn.click();
            }
        });
        const replaceAllBtn = btn('', '全部替换', '替换此条目中全部匹配项', () => {
            if (!findText || !textarea.value.includes(findText)) return;
            textarea.value = textarea.value.split(findText).join(replaceText);
            entry.content = textarea.value;
            onFieldMutate({ sidebar: true });
            updateFindStatus();
        });
        findBar.append(findInput, replaceInput, findStatus, findNextBtn, replaceOneBtn, replaceAllBtn);

        const statusBar = el('div', 'tct-wb-editor-status');
        const tokenSpan = el('span', 'tct-wb-token-pill', `${textarea.value.length} 字`);
        scheduleTokenCount(textarea.value, tokenSpan);
        const monoBtn = btn('', prefs.monoEditor ? '字体：等宽' : '字体：阅读', '切换编辑区字体', () => {
            prefs.monoEditor = !prefs.monoEditor;
            savePrefs();
            textarea.classList.toggle('is-mono', prefs.monoEditor);
            monoBtn.textContent = prefs.monoEditor ? '字体：等宽' : '字体：阅读';
        });
        const readPreviewBtn = btn('', '📖 预览阅读', '切回阅读视图查看排版效果', () => {
            if (dirty) void flushSave();
            viewMode = 'read';
            renderTopbar();
            renderMain();
        });
        statusBar.append(tokenSpan, el('div', 'tct-wb-editor-status-right'), );
        statusBar.lastElementChild.append(monoBtn, readPreviewBtn);

        function onFieldMutate({ sidebar: updateSidebar = false } = {}) {
            scheduleSave();
            revertBtn.disabled = !entryDirty(entry);
            updateSavePill();
            if (updateSidebar) renderSidebar();
        }

        titleInput.addEventListener('input', () => {
            entry.comment = titleInput.value;
            onFieldMutate({ sidebar: true });
        });
        textarea.addEventListener('input', () => {
            entry.content = textarea.value;
            scheduleTokenCount(textarea.value, tokenSpan);
            onFieldMutate({ sidebar: true });
            if (findOpen) updateFindStatus();
        });

        const workspace = el('div', 'tct-wb-editor-workspace');
        const contentPane = el('div', 'tct-wb-editor-content');
        contentPane.append(findBar, textarea, statusBar);
        const inspector = buildInspector(entry, onFieldMutate);
        workspace.append(contentPane, inspector);

        editor.append(toolbar, workspace);
        main.append(editor);
        updateSavePill();
    }

    function renderMain() {
        main.replaceChildren();
        main.scrollTop = 0;
        const entry = currentEntry();
        if (viewMode === 'book') renderBookMode();
        else if (viewMode === 'edit') renderEditMode(entry);
        else renderReadMode(entry);
    }

    function renderAll() {
        renderTopbar();
        renderSidebar();
        renderMain();
        updateNoticeBanner();
    }

    function updateNoticeBanner() {
        if (!externalUpdateFlag || !currentBook) {
            noticeBanner.hidden = true;
            noticeBanner.replaceChildren();
            return;
        }
        noticeBanner.hidden = false;
        noticeBanner.replaceChildren(
            el('span', '', `世界书「${currentBook}」已被外部更新，当前有未保存修改。`),
            btn('tct-wb-primary', '放弃当前修改并重新加载', '', () => {
                externalUpdateFlag = false;
                void selectBook(currentBook, { forceReload: true });
            }),
            btn('', '保留当前编辑', '', () => {
                externalUpdateFlag = false;
                updateNoticeBanner();
            }),
        );
    }

    function ensureWorldUpdatedListener() {
        try {
            const c = hostCtx();
            const es = c?.eventSource;
            const ev = (c?.eventTypes || c?.event_types)?.WORLDINFO_UPDATED;
            if (!es || !ev || eventSourceRef === es) return;
            eventSourceRef = es;
            worldUpdatedEvent = ev;
            es.on(ev, onWorldUpdated);
        } catch { /* optional */ }
    }

    const onWorldUpdated = name => {
        if (disposed || !isOpenFlag || !currentBook || selfSaving > 0 || name !== currentBook) return;
        if (dirty) {
            externalUpdateFlag = true;
            updateNoticeBanner();
        } else {
            void selectBook(currentBook, { forceReload: true });
        }
    };

    async function open(preferredBook = null) {
        if (disposed) return;
        if (isOpenFlag) {
            if (preferredBook && preferredBook !== currentBook) await selectBook(preferredBook);
            return;
        }
        returnFocus = doc.activeElement;
        try {
            const wi = await loadWi();
            await wi.updateWorldInfoList?.();
            ensureWorldUpdatedListener();
            const ctxTags = collectContextBooks(wi);
            const names = Array.isArray(wi.world_names) ? wi.world_names : [];
            const globalNames = Array.isArray(wi.selected_world_info) ? wi.selected_world_info : [];
            const pick = (preferredBook && names.includes(preferredBook) ? preferredBook : '')
                || [...ctxTags.keys()].find(n => names.includes(n))
                || globalNames.find(n => names.includes(n))
                || (currentBook && names.includes(currentBook) ? currentBook : '')
                || names[0]
                || '';
            isOpenFlag = true;
            root.hidden = false;
            shell.dataset.sidebar = 'false';
            await selectBook(pick, { forceReload: true });
            sidebar.querySelector('.tct-wb-search')?.focus({ preventScroll: true });
        } catch (error) {
            isOpenFlag = false;
            root.hidden = true;
            notify?.(`无法打开世界书界面：${error?.message || '宿主接口不可用'}`);
        }
    }

    async function close() {
        if (!isOpenFlag) return;
        if (!(await confirmDiscardOrSave('关闭'))) return;
        isOpenFlag = false;
        root.hidden = true;
        deleteArmedUid = null;
        host.clearTimeout(deleteTimer);
        if (returnFocus && typeof returnFocus.focus === 'function' && returnFocus.isConnected) {
            try { returnFocus.focus({ preventScroll: true }); } catch { /* ignore */ }
        }
        returnFocus = null;
    }

    function toggle() {
        if (isOpenFlag) void close();
        else void open();
    }

    const onBackdropClick = event => {
        if (event.target === root) void close();
    };
    const onKeyDown = event => {
        if (disposed || event.isComposing || event.keyCode === 229) return;
        if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === 'KeyW') {
            if (doc.querySelector('dialog[open], #tct-alias-editor')) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            toggle();
            return;
        }
        if (!isOpenFlag) return;
        if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
            event.preventDefault();
            event.stopImmediatePropagation();
            void flushSave();
            return;
        }
        if (event.key === 'Escape' && !event.altKey && !event.ctrlKey && !event.metaKey) {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (findOpen && viewMode === 'edit') {
                findOpen = false;
                renderMain();
                return;
            }
            void close();
        }
    };

    root.addEventListener('pointerdown', onBackdropClick);
    host.addEventListener('keydown', onKeyDown, true);

    return {
        open,
        close,
        toggle,
        isOpen: () => isOpenFlag,
        theme(night) { root.dataset.night = String(!!night); },
        dispose() {
            disposed = true;
            host.clearTimeout(saveTimer);
            host.clearTimeout(deleteTimer);
            host.clearTimeout(tokenTimer);
            root.removeEventListener('pointerdown', onBackdropClick);
            host.removeEventListener('keydown', onKeyDown, true);
            if (eventSourceRef && worldUpdatedEvent) {
                if (eventSourceRef.removeListener) eventSourceRef.removeListener(worldUpdatedEvent, onWorldUpdated);
                else eventSourceRef.off?.(worldUpdatedEvent, onWorldUpdated);
            }
            root.remove();
        },
    };
}
