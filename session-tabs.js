// Both runtimes own their sessions. This view only receives labels, status and
// callbacks. A single strip follows the active document, never moving a frame.
const statusText = {
    running: '回复中', unread: '新回复', draft: '草稿', saving: '保存中', switching: '切换中',
    pending: '待保存', error: '出错', loading: '加载中', waiting: '排队中', confirm: '待确认',
};
const compactStatus = {
    running: '生成', unread: '未读', saving: '保存', pending: '待存', switching: '切换',
    loading: '加载', waiting: '排队', confirm: '确认',
};

export function chatLabel(name, chat) {
    if (!chat) return '最近聊天';
    const prefix = name + ' - ';
    const title = chat.startsWith(prefix) ? chat.slice(prefix.length)
        : chat.replace(/^.* - (?=\d{4}-\d\d-\d\d@\d\dh\d\dm\d\ds\d+ms$)/, '');
    return title.replace(/^\d{4}-(\d\d)-(\d\d)@(\d\d)h(\d\d)m(\d\d)s\d+ms$/, '$1/$2 $3:$4:$5');
}

// Match SillyTavern's filename format, including milliseconds, even on
// repeated clicks in one clock tick. The runtime also checks for collisions.
let lastCreated = 0;
export function newChatName(context, character) {
    lastCreated = Math.max(lastCreated + 1, Date.now());
    // Luker validates new chat names by UTF-8 bytes. Reserve space for
    // a timestamp and a native branch suffix even for CJK / emoji names.
    const suffix = ' - ' + (context.humanizedDateTime?.(lastCreated) || String(lastCreated));
    const encoder = new TextEncoder();
    const limit = 128 - encoder.encode(suffix + ' - Branch #999999999').length;
    const label = String(character.name || '聊天').replace(/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f]/g, '_').trim();
    let name = '', used = 0;
    for (const char of label) {
        const length = encoder.encode(char).length;
        if (used + length > limit) break;
        name += char; used += length;
    }
    return (name.trim() || '聊天') + suffix;
}

function label(button, text) {
    button.title = text;
    button.setAttribute('aria-label', text);
}

export function createSessionTabs(host, { select, close, add, addFresh, menu, mode, chooseMode, openWorldBook, openVisualStudio, getVisualEnabled, toggleVisualEnabled }) {
    const doc = host.document;
    const el = (tag, cls, text) => {
        const node = doc.createElement(tag);
        node.className = cls;
        if (text) node.textContent = text;
        return node;
    };
    const button = (cls, title, path, click) => {
        const node = el('button', cls);
        node.type = 'button';
        label(node, title);
        if (path) {
            const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
            const line = doc.createElementNS(svg.namespaceURI, 'path');
            svg.setAttribute('viewBox', '0 0 24 24');
            svg.setAttribute('aria-hidden', 'true');
            line.setAttribute('d', path);
            svg.append(line);
            node.append(svg);
        }
        node.addEventListener('click', click);
        return node;
    };
    const bar = el('nav', 'tct-tabs');
    bar.id = 'tct-chat-tabs';
    bar.setAttribute('aria-label', '酒馆优化');
    // Swipes inside #sheld normally regenerate the last message.
    bar.dataset.swipeIgnore = 'true';
    for (const event of ['swiped-left', 'swiped-right', 'touchstart']) {
        bar.addEventListener(event, e => e.stopPropagation(), { passive: true });
    }
    const list = button('tct-tabs-list', '全部对话', 'M4 6h2m4 0h10M4 12h2m4 0h10M4 18h2m4 0h10', menu);
    const count = el('span', 'tct-tabs-count');
    list.append(count);
    const track = el('div', 'tct-tabs-track');
    track.setAttribute('role', 'tablist');
    track.setAttribute('aria-label', '已打开的对话');
    const hint = el('span', 'tct-tabs-hint', '点右侧 ＋ 打开对话');
    hint.hidden = true;
    const prev = button('tct-tabs-page', '向左滚动标签', 'M15 5l-7 7 7 7', () => scroll(-1));
    const next = button('tct-tabs-page', '向右滚动标签', 'M9 5l7 7-7 7', () => scroll(1));
    const freshBtn = typeof addFresh === 'function'
        ? button('tct-tabs-new', '新建对话（为当前角色或从文件夹选择角色新建空白对话）', 'M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5zM12 8v7M8.5 11.5h7', addFresh)
        : null;
    if (freshBtn) {
        freshBtn.append(el('span', 'tct-new-name', '新对话'));
    }
    const plus = button('tct-tabs-add', '打开对话（按文件夹浏览角色并打开最近聊天或历史）', 'M5 12h14M12 5v14', add);
    prev.hidden = next.hidden = true;
    const multi = mode === 'multi-window';
    const modeName = multi ? '多页面' : '单页面';
    const change = button('tct-tabs-mode', '当前使用' + modeName + '，点击切换运行模式',
        multi ? 'M7 7h14v13H7zM17 7V3H3v13h4' : 'M3 4h18v16H3zM3 9h18', chooseMode);
    change.append(el('span', 'tct-mode-name', modeName));
    change.dataset.mode = mode;
    const worldBtn = typeof openWorldBook === 'function'
        ? button('tct-tabs-world', '世界书阅读与编辑 (Alt+W)', 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z', openWorldBook)
        : null;
    if (worldBtn) {
        worldBtn.append(el('span', 'tct-world-name', '世界书'));
        worldBtn.setAttribute('aria-haspopup', 'dialog');
    }
    const visualBtn = typeof openVisualStudio === 'function'
        ? button('tct-tabs-visual', 'AI Studio 视觉生图工坊 (Alt+V)', 'M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5zm3 11l3.5-4.5 2.5 3 3.5-4.5L19 16H7z', openVisualStudio)
        : null;
    if (visualBtn) {
        visualBtn.append(el('span', 'tct-visual-name', '视觉工坊'));
        visualBtn.setAttribute('aria-haspopup', 'dialog');
    }
    const readVisualEnabled = () => {
        if (typeof getVisualEnabled === 'function') return Boolean(getVisualEnabled());
        return host.__TCT_EXTENSION_CONFIG__?.visual?.enabled !== false;
    };
    const handleVisualToggle = () => {
        if (typeof toggleVisualEnabled === 'function') toggleVisualEnabled();
        else host.__TCT_TOGGLE_VISUAL_ENABLED__?.();
        syncVisualToggle();
    };
    const visualToggleBtn = (typeof toggleVisualEnabled === 'function' || typeof openVisualStudio === 'function')
        ? button('tct-tabs-vis-toggle', '点击一键开启或关闭 AI 生图功能', '', handleVisualToggle)
        : null;
    let visualToggleDot = null;
    let visualToggleText = null;
    function syncVisualToggle() {
        if (!visualToggleBtn) return;
        const on = readVisualEnabled();
        visualToggleBtn.dataset.enabled = String(on);
        visualToggleBtn.setAttribute('aria-pressed', String(on));
        if (visualToggleText) visualToggleText.textContent = on ? '生图开' : '生图关';
        label(visualToggleBtn, on ? 'AI 生图功能已开启，点击一键关闭' : 'AI 生图功能已关闭，点击一键开启');
    }
    if (visualToggleBtn) {
        visualToggleDot = el('span', 'tct-vis-dot');
        visualToggleDot.setAttribute('aria-hidden', 'true');
        visualToggleText = el('span', 'tct-vis-toggle-name');
        visualToggleBtn.append(visualToggleDot, visualToggleText);
        syncVisualToggle();
        host.addEventListener('tct-visual-settings', syncVisualToggle);
        host.addEventListener('tct-extension-settings', syncVisualToggle);
    }
    for (const control of [list, plus, change, ...(freshBtn ? [freshBtn] : [])]) {
        control.setAttribute('aria-haspopup', 'dialog');
        control.setAttribute('aria-expanded', 'false');
    }
    bar.append(list, prev, track, hint, next, ...(visualToggleBtn ? [visualToggleBtn] : []), ...(visualBtn ? [visualBtn] : []), ...(worldBtn ? [worldBtn] : []), change, ...(freshBtn ? [freshBtn] : []), plus);

    const slots = new Map(), nodes = new Map();
    let currentDoc = null, active = null, lastActive = null, order = [], frame = 0, reveal = false;
    const itemsById = new Map();
    function nextUnread() {
        const start = order.indexOf(active);
        for (let step = 1; step <= order.length; step++) {
            const id = order[(start + step) % order.length];
            if (id !== active && itemsById.get(id)?.unread) return id;
        }
        return null;
    }
    function scroll(direction) {
        const step = (track.firstElementChild?.getBoundingClientRect().width || 0) + 4;
        const columns = Math.max(1, Math.round((track.clientWidth + 4) / step));
        track.scrollBy({ left: direction * columns * step, behavior: 'auto' });
    }
    function updateArrows() {
        prev.disabled = track.scrollLeft < 1;
        next.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 1;
    }
    function layout(showSelected = false) {
        reveal ||= showSelected;
        if (frame) return;
        frame = host.requestAnimationFrame(() => {
            frame = 0;
            if (!bar.isConnected || !track.clientWidth) return;
            const available = track.clientWidth + prev.offsetWidth + next.offsetWidth;
            // Fit a whole number of tabs even on a narrow phone. The scroll
            // buttons take their own space only once the strip overflows.
            const compact = bar.clientWidth <= 560;
            const perPage = width => Math.max(1, Math.floor((width + 4) / (compact ? 99 : 163)));
            const hide = order.length <= perPage(available);
            if (prev.hidden !== hide) prev.hidden = next.hidden = hide;
            const columns = Math.max(1, Math.min(order.length, perPage(track.clientWidth)));
            const columnWidth = (track.clientWidth + 4) / columns - 4;
            const itemWidth = hide ? Math.min(compact ? 164 : 198, columnWidth) : columnWidth;
            track.dataset.narrow = String(itemWidth < 154);
            track.style.setProperty('--tct-tab-width', itemWidth + 'px');
            const item = nodes.get(active)?.root;
            if (item && reveal) {
                // scrollIntoView would also scroll the host page on phones.
                const view = track.getBoundingClientRect(), tab = item.getBoundingClientRect();
                if (tab.right > view.right) track.scrollLeft += tab.right - view.right;
                if (tab.left < view.left) track.scrollLeft -= view.left - tab.left;
            }
            reveal = false;
            updateArrows();
        });
    }
    const resize = typeof host.ResizeObserver === 'function' ? new host.ResizeObserver(() => layout(true)) : null;
    track.addEventListener('scroll', updateArrows, { passive: true });
    track.addEventListener('wheel', event => {
        if (event.ctrlKey || event.metaKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY) || track.scrollWidth <= track.clientWidth) return;
        event.preventDefault();
        track.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? track.clientWidth : 1);
    }, { passive: false });

    function onKey(event) {
        if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.shiftKey || !order.length) return;
        const tab = event.target?.closest?.('.tct-tabs-select');
        let index = order.indexOf(active);
        if (event.altKey) {
            if (event.code === 'KeyW' && typeof openWorldBook === 'function') {
                if (currentDoc?.querySelector('dialog[open]') || doc.querySelector('dialog[open], #tct-alias-editor')) return;
                event.preventDefault();
                event.stopImmediatePropagation();
                openWorldBook();
                return;
            }
            if (event.code === 'KeyV' && typeof openVisualStudio === 'function') {
                if (currentDoc?.querySelector('dialog[open]') || doc.querySelector('dialog[open], #tct-alias-editor')) return;
                event.preventDefault();
                event.stopImmediatePropagation();
                openVisualStudio();
                return;
            }
            if (currentDoc?.querySelector('dialog[open]') || doc.querySelector('dialog[open], #tct-alias-editor, #tct-worldbook:not([hidden]), #tct-visual-studio:not([hidden]), #tct-vis-lightbox:not([hidden])')) return;
            if (/^Digit[1-9]$/.test(event.code)) index = Number(event.code.slice(-1)) - 1;
            else if (event.code === 'Digit0') index = order.indexOf(lastActive);
            else if (event.code === 'KeyU') index = order.indexOf(nextUnread());
            else if (event.code === 'BracketLeft') index = (index - 1 + order.length) % order.length;
            else if (event.code === 'BracketRight') index = (index + 1) % order.length;
            else return;
        } else if (tab && track.contains(tab)) {
            if (event.key === 'ArrowLeft') index = (index - 1 + order.length) % order.length;
            else if (event.key === 'ArrowRight') index = (index + 1) % order.length;
            else if (event.key === 'Home') index = 0;
            else if (event.key === 'End') index = order.length - 1;
            else if (event.key === 'Delete' && !nodes.get(active)?.remove.hidden) {
                event.preventDefault(); event.stopImmediatePropagation();
                close(active);
                return;
            } else return;
        } else return;
        if (!order[index]) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const target = order[index];
        Promise.resolve(select(target)).then(() => {
            if (tab && target === active) nodes.get(target)?.open.focus({ preventScroll: true });
        });
    }

    function unmount() {
        currentDoc?.removeEventListener('keydown', onKey, true);
        currentDoc = null;
        resize?.disconnect();
        bar.remove();
        if (bar.ownerDocument !== doc) doc.adoptNode(bar);
    }
    function release(win) {
        const slot = slots.get(win);
        if (!slot) return;
        if (slot.contains(bar)) unmount();
        slot.remove();
        slots.delete(win);
    }
    function mount(win) {
        const target = win.document;
        const chat = target.getElementById('chat');
        if (!chat?.parentElement) return false;
        let slot = slots.get(win);
        if (!slot?.isConnected || slot.parentElement !== chat.parentElement) {
            release(win);
            slot = target.createElement('div');
            slot.className = 'tct-tabs-slot';
            chat.before(slot);
            slots.set(win, slot);
        }
        if (slot.contains(bar)) return false;
        unmount();
        slot.append(bar);
        currentDoc = target;
        currentDoc.addEventListener('keydown', onKey, true);
        resize?.observe(bar);
        return true;
    }
    function createTab(id) {
        const root = el('div', 'tct-tabs-item');
        root.setAttribute('role', 'presentation');
        const open = button('tct-tabs-select', '切换对话', '', () => select(id));
        open.setAttribute('role', 'tab');
        const portrait = el('span', 'tct-tabs-face');
        portrait.setAttribute('aria-hidden', 'true');
        const copy = el('span', 'tct-tabs-copy');
        const heading = el('span', 'tct-tabs-heading');
        const name = el('span', 'tct-tabs-name'), status = el('span', 'tct-tabs-state'), chat = el('span', 'tct-tabs-chat');
        heading.append(name, status);
        copy.append(heading, chat);
        open.append(portrait, copy);
        const remove = button('tct-tabs-close', '关闭标签', 'M6 6l12 12M6 18L18 6', () => close(id));
        remove.tabIndex = -1;
        root.append(open, remove);
        return { root, open, portrait, name, chat, status, remove };
    }
    function paint(node, item, index) {
        const selected = item.id === active;
        const state = item.state || (item.unread ? 'unread' : item.draft ? 'draft' : '');
        const summary = item.progress || statusText[state] || '';
        const signature = JSON.stringify([selected, item.name, item.chat, item.alias, item.avatar, state, summary, item.draft, item.canClose, index]);
        if (node.signature === signature) return;
        node.signature = signature;
        node.root.dataset.active = String(selected);
        node.root.dataset.state = state;
        node.open.setAttribute('aria-selected', String(selected));
        node.open.tabIndex = selected || (!active && index === 0) ? 0 : -1;
        node.name.textContent = item.name;
        const title = chatLabel(item.name, item.chat);
        const branch = /^(.*) - Branch #(\d+)$/.exec(title);
        if (item.alias) {
            node.chat.textContent = item.alias;
        } else if (branch) {
            node.chat.textContent = '分支 ' + branch[2];
            node.chat.append(el('span', 'tct-tabs-parent', ' · ' + branch[1]));
        } else node.chat.textContent = title;
        node.status.textContent = summary;
        node.status.dataset.compact = item.progress === '等首字' ? '等待' : item.progress?.slice(0, 2) || compactStatus[state] || summary;
        node.status.hidden = !summary;
        const full = [item.name, item.alias, item.chat, summary, item.draft && state !== 'draft' ? '有草稿' : ''].filter(Boolean).join(' · ');
        label(node.open, full + (index < 9 ? '  (Alt+' + (index + 1) + ')' : ''));
        node.remove.hidden = !item.canClose;
        label(node.remove, '关闭标签 · ' + item.name + ' · ' + (item.alias || item.chat || '最近聊天'));
        if (node.avatar !== item.avatar || node.initial !== item.name) {
            node.avatar = item.avatar;
            node.initial = item.name;
            node.portrait.textContent = Array.from(item.name || '聊')[0];
            const url = item.avatar && host.SillyTavern.getContext().getThumbnailUrl?.('avatar', item.avatar);
            if (url) {
                const image = el('img', 'tct-tabs-image');
                image.alt = ''; image.loading = 'lazy'; image.decoding = 'async';
                image.addEventListener('error', () => image.remove(), { once: true });
                image.src = url;
                node.portrait.append(image);
            }
        }
    }
    function update({ visible, win, selected, items, transitioning = false }) {
        if (!visible) {
            if (currentDoc) unmount();
            for (const key of slots.keys()) release(key);
            nodes.clear(); itemsById.clear(); track.replaceChildren(); order = []; active = lastActive = null;
            return;
        }
        const moved = mount(win);
        if (transitioning && active) selected = active;
        const changed = active !== selected;
        // Only confirmed selections enter the history. A queued switch may
        // be superseded or cancelled before the native chat actually opens.
        if (changed && selected && active && itemsById.has(active)) lastActive = active;
        active = selected;
        const previous = order;
        order = items.map(item => item.id);
        itemsById.clear();
        for (const item of items) itemsById.set(item.id, item);
        if (!itemsById.has(lastActive) || lastActive === active) lastActive = null;
        for (const [id, node] of nodes) if (!itemsById.has(id)) { node.root.remove(); nodes.delete(id); }
        let unread = 0, running = 0;
        for (const [index, item] of items.entries()) {
            let node = nodes.get(item.id);
            if (!node) { node = createTab(item.id); nodes.set(item.id, node); }
            paint(node, item, index);
            const position = track.children[index];
            if (position !== node.root) track.insertBefore(node.root, position || null);
            if (item.unread) unread++;
            if (item.busy) running++;
        }
        const total = String(items.length);
        if (count.textContent !== total) count.textContent = total;
        const signal = unread ? 'unread' : running ? 'running' : '';
        if (list.dataset.signal !== signal) list.dataset.signal = signal;
        const text = '全部对话 · ' + total + ' 个，' + running + ' 个回复中，' + unread + ' 个新回复' +
            (unread ? '\nAlt+U 下一个未读' : '') + (lastActive ? '\nAlt+0 返回上个标签' : '');
        if (list.title !== text) label(list, text);
        if (hint.hidden !== !!items.length) {
            hint.hidden = !!items.length; track.hidden = !items.length;
            if (!items.length) prev.hidden = next.hidden = true;
        }
        if (moved || changed || previous.length !== order.length || previous.some((id, i) => id !== order[i])) layout(true);
    }
    function dispose() {
        if (visualToggleBtn) {
            host.removeEventListener('tct-visual-settings', syncVisualToggle);
            host.removeEventListener('tct-extension-settings', syncVisualToggle);
        }
        unmount();
        for (const win of slots.keys()) release(win);
        if (frame) host.cancelAnimationFrame(frame);
        nodes.clear(); itemsById.clear();
    }
    return { update, dispose, release, item: id => itemsById.get(id), nextUnread,
        jumpUnread() { const id = nextUnread(); if (id) return select(id); } };
}

// Build large character libraries in batches. All matches remain reachable
// even when many characters have the same name.
export function showCharacterRows(list, characters, build, initialCount = 0) {
    const batch = 80;
    let shown = 0;
    const more = list.ownerDocument.createElement('button');
    more.type = 'button';
    more.className = 'tct-button tct-load-more';
    const append = count => {
        const end = Math.min(characters.length, shown + count);
        const rows = list.ownerDocument.createDocumentFragment();
        while (shown < end) rows.append(build(characters[shown++]));
        list.insertBefore(rows, more);
        if (shown === characters.length) more.remove();
        else more.textContent = '显示更多角色（' + shown + ' / ' + characters.length + '）';
    };
    more.addEventListener('click', () => append(batch));
    list.replaceChildren(more);
    append(Math.max(initialCount, batch));
}
