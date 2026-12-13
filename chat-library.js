import { chatLabel } from './session-tabs.js';

export function elapsedTime(start) {
    if (!Number.isFinite(start)) return '';
    const seconds = Math.max(0, Math.floor((Date.now() - start) / 1000));
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

// Accept the label on the tab, the native filename and common ways of
// entering a branch number. Keep #3 distinct from #30 and #31.
const normalize = value => String(value || '').normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');
const branchSuffix = / - Branch #(\d+)$/i;
const matchAll = () => true;
function searchIndex(name, chat, alias) {
    const branch = branchSuffix.exec(chat)?.[1] || '';
    const text = [name, alias, chat, chatLabel(name, chat), branch && '分支 ' + branch].filter(Boolean).join(' ');
    return { text: normalize(text), branch };
}
function matcher(query) {
    if (!query.trim()) return matchAll;
    const terms = normalize(query).replace(/(?:分支|branch)\s*#?\s*(\d+)|#\s*(\d+)/g, (_, a, b) => ' #' + (a || b) + ' ').trim().split(/\s+/);
    return ({ text, branch }) => terms.every(term => /^#\d+$/.test(term)
        ? branch === term.slice(1)
        : text.includes(term));
}

const action = (doc, text, run) => {
    const button = doc.createElement('button');
    button.className = 'tct-button';
    button.type = 'button';
    button.textContent = text;
    button.addEventListener('click', run);
    return button;
};
function searchBox(doc, id, placeholder, openFirst) {
    const input = doc.createElement('input');
    input.id = id;
    input.type = 'search';
    input.autocomplete = 'off';
    input.placeholder = placeholder;
    input.setAttribute('aria-label', placeholder);
    input.addEventListener('keydown', event => {
        if (event.isComposing || event.keyCode === 229 || event.key !== 'Enter') return;
        event.preventDefault(); event.stopPropagation();
        openFirst();
    });
    return input;
}

// The alias index contains only explicitly labelled chats, never drafts,
// message previews or a copy of the user's complete chat history.
export function createChatLibrary(host, { account, panel, notify, render }) {
    const doc = panel.ownerDocument;
    const key = 'tavern-optimizer.aliases.v1.' + encodeURIComponent(account);
    const identity = (avatar, chat) => JSON.stringify([avatar, chat]);
    const clean = value => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, 60) : '';
    let aliases = new Map(), temporary = false, editor = null;
    function read() {
        try {
            const data = JSON.parse(host.localStorage.getItem(key) || '[]');
            if (!Array.isArray(data)) return;
            aliases = new Map(data.filter(row => Array.isArray(row) && typeof row[0] === 'string' && clean(row[1])).map(([id, value]) => [id, clean(value)]));
        } catch { /* Browser storage is optional. */ }
    }
    function save() {
        try {
            if (aliases.size) host.localStorage.setItem(key, JSON.stringify([...aliases]));
            else host.localStorage.removeItem(key);
            temporary = false;
        } catch {
            temporary = true;
            notify('浏览器未能保存别名，本次更改仅在当前页面生效。');
        }
    }
    function onStorage(event) {
        if ((event.key === key || event.key === null) && !temporary) { read(); render(); }
    }
    read();
    host.addEventListener('storage', onStorage);
    const alias = (avatar, chat) => aliases.size && avatar && chat ? aliases.get(identity(avatar, chat)) || '' : '';
    function rename({ avatarId, groupId, oldFileName, newFileName } = {}) {
        if (!avatarId || groupId || !oldFileName || !newFileName) return;
        const from = identity(avatarId, oldFileName.replace(/\.jsonl$/i, ''));
        const to = identity(avatarId, newFileName.replace(/\.jsonl$/i, ''));
        if (from === to) return;
        if (editor?.id === from) editor = null;
        if (!temporary) read();
        if (!aliases.has(from)) return;
        aliases.set(to, aliases.get(from));
        aliases.delete(from); save();
    }
    // Native CHAT_DELETED lacks the avatar and may refer to another
    // character. Clear a label only after an identified delete succeeds.
    function trackDeletion(body) {
        const avatar = body?.avatar_url;
        const chat = typeof body?.chatfile === 'string' ? body.chatfile.replace(/\.jsonl$/i, '') : '';
        if (body?.is_group || !alias(avatar, chat)) return null;
        const id = identity(avatar, chat);
        return async response => {
            try {
                if ((await response.clone().json())?.ok === true) {
                    if (!temporary) read();
                    if (aliases.delete(id)) save();
                }
            } catch { /* Preserve the label when the result is unclear. */ }
            return true;
        };
    }
    function addActions(controls, item, parent, openParent) {
        if (!item?.avatar || !item.chat || item.unavailable) return;
        const parentChat = typeof parent === 'string' ? parent.replace(/\.jsonl$/i, '') : '';
        if (parentChat && parentChat !== item.chat && !/[\r\n\0\\/]/.test(parentChat)) {
            const jump = action(doc, '回到父对话', () => openParent(item.avatar, parentChat));
            jump.title = '打开 ' + (alias(item.avatar, parentChat) || parentChat) + '，保留当前分支';
            controls.prepend(jump);
        }
        const edit = action(doc, item.alias ? '修改别名' : '设置别名', () => {
            const id = identity(item.avatar, item.chat);
            const box = doc.createElement('div');
            box.id = 'tct-alias-editor';
            const title = doc.createElement('strong');
            title.className = 'tct-heading';
            title.textContent = '标签别名';
            const original = doc.createElement('p');
            original.textContent = item.name + ' · ' + item.chat;
            const input = doc.createElement('input');
            input.type = 'text'; input.id = 'tct-alias-input'; input.maxLength = 60;
            input.autocomplete = 'off'; input.placeholder = '例如 雨夜结局';
            input.setAttribute('aria-label', '标签别名');
            input.value = alias(item.avatar, item.chat);
            const hint = doc.createElement('p');
            hint.className = 'tct-muted';
            hint.textContent = '别名保存在本机当前账号下，聊天文件名保持原样。';
            const buttons = doc.createElement('div');
            buttons.className = 'tct-alias-actions';
            const finish = value => {
                if (editor?.box !== box) return;
                if (value !== undefined) {
                    if (!temporary) read();
                    const next = clean(value);
                    if (next) aliases.set(id, next); else aliases.delete(id);
                    save();
                }
                const scroll = editor.scroll;
                editor = null; render(); panel.scrollTop = scroll;
                const card = [...panel.querySelectorAll('.tct-card:not([hidden])')].find(node => node.dataset.session === item.id);
                (card?.querySelector('.tct-alias-button') || panel.querySelector('#tct-session-search'))?.focus({ preventScroll: true });
            };
            const submit = action(doc, '保存', () => finish(input.value));
            submit.classList.add('tct-add');
            if (input.value) buttons.append(action(doc, '恢复原名', () => finish('')));
            const cancel = action(doc, '取消', () => finish());
            cancel.classList.add('tct-alias-cancel');
            buttons.append(cancel, submit);
            input.addEventListener('keydown', event => {
                if (event.isComposing || event.keyCode === 229 || event.key !== 'Enter') return;
                event.preventDefault(); event.stopPropagation();
                finish(input.value);
            });
            box.append(title, original, input, hint, buttons);
            editor = { box, id, scroll: panel.scrollTop };
            panel.replaceChildren(box); panel.scrollTop = 0;
            panel.setAttribute('aria-label', '标签别名');
            input.focus({ preventScroll: true }); input.select();
        });
        edit.classList.add('tct-alias-button');
        controls.append(edit);
    }
    function editing(open) {
        if (!open) editor?.box.remove();
        if (!open || !editor?.box.isConnected) editor = null;
        if (editor) panel.setAttribute('aria-label', '标签别名');
        return !!editor;
    }

    function history(list, character, chats, open) {
        const entries = chats.map(chat => {
            const name = chat.file_name.replace(/\.jsonl$/i, '');
            const label = alias(character.avatar, name);
            return { chat, name, label, index: searchIndex(character.name, name, label) };
        });
        const search = searchBox(doc, 'tct-history-search', '搜索聊天名、别名或分支编号', () => list.querySelector('.tct-history-entry')?.click());
        const bar = doc.createElement('div'); bar.className = 'tct-search-bar';
        const count = entries.filter(entry => entry.index.branch).length;
        const branches = action(doc, '只看分支', () => {
            branches.setAttribute('aria-pressed', String(branches.getAttribute('aria-pressed') !== 'true'));
            update();
        });
        branches.setAttribute('aria-pressed', 'false'); branches.classList.add('tct-filter');
        branches.title = '共 ' + count + ' 个分支';
        bar.append(search);
        if (count) bar.append(branches);
        list.before(bar);
        function update() {
            const matches = matcher(search.value);
            const branchOnly = branches.getAttribute('aria-pressed') === 'true';
            const found = entries.filter(entry => (!branchOnly || entry.index.branch) && matches(entry.index));
            list.replaceChildren();
            if (!found.length) {
                const empty = doc.createElement('p'); empty.className = 'tct-muted'; empty.textContent = '没有匹配的聊天记录';
                list.append(empty); return;
            }
            let shown = 0;
            const more = action(doc, '', append);
            more.classList.add('tct-load-more');
            function append() {
                const batch = doc.createDocumentFragment();
                const end = Math.min(shown + 60, found.length);
                while (shown < end) {
                    const { name, label, chat, index } = found[shown++];
                    const item = action(doc, '', () => open(name));
                    item.classList.add('tct-history-entry');
                    item.title = label ? label + ' · ' + name : name;
                    item.setAttribute('aria-label', item.title);
                    const title = doc.createElement('span'); title.className = 'tct-history-name';
                    title.textContent = label || (index.branch ? '分支 ' + index.branch + ' · ' + name.replace(branchSuffix, '') : name);
                    const detail = doc.createElement('span'); detail.className = 'tct-muted';
                    detail.textContent = label ? name : [chat.last_mes, String(chat.mes || '').replace(/\s+/g, ' ').slice(-90)].filter(Boolean).join(' · ');
                    item.append(title, detail); batch.append(item);
                }
                list.insertBefore(batch, more);
                if (shown === found.length) more.remove();
                else more.textContent = '显示更多记录（' + shown + ' / ' + found.length + '）';
            }
            list.append(more); append();
        }
        search.addEventListener('input', update); update();
    }
    return { alias, rename, trackDeletion, addActions, editing, history, dispose() { host.removeEventListener('storage', onStorage); } };
}

// Keep the actual input in the document while the card list refreshes.
// Detaching a focused search box cancels CJK composition on several browsers.
export function createSessionFilter(panel, tabs) {
    const doc = panel.ownerDocument;
    const toolbar = doc.createElement('div');
    toolbar.className = 'tct-session-tools';
    const search = searchBox(doc, 'tct-session-search', '搜索角色、别名或分支编号',
        () => panel.querySelector('.tct-card:not([hidden]) .tct-session-open')?.click());
    const group = doc.createElement('div');
    group.className = 'tct-filters'; group.setAttribute('role', 'group'); group.setAttribute('aria-label', '按对话状态筛选');
    const empty = doc.createElement('p');
    empty.className = 'tct-muted'; empty.setAttribute('role', 'status');
    const jump = action(doc, '下个未读', () => tabs.jumpUnread());
    jump.classList.add('tct-jump'); jump.title = '下一个未读对话 (Alt+U)';
    let active = 'all', rows = [], matches = matchAll;
    const filters = [['all', '全部'], ['busy', '生成'], ['unread', '未读'], ['draft', '草稿'], ['issue', '异常']].map(([id, text]) => {
        const button = action(doc, text, () => {
            active = id === active ? 'all' : id;
            refresh();
        });
        const count = doc.createElement('span');
        button.classList.add('tct-filter');
        button.dataset.filter = id;
        button.append(count); group.append(button);
        return { id, text, count, button };
    });
    toolbar.append(search, group);
    search.addEventListener('input', () => { matches = matcher(search.value); refresh(); });
    function refresh() {
        if (!toolbar.isConnected) return;
        const totals = { all: 0, busy: 0, unread: 0, draft: 0, issue: 0 };
        let visible = 0;
        for (const { card, index, badge } of rows) {
            const item = tabs.item(card.dataset.session);
            const hit = item && matches(index);
            if (hit) {
                totals.all++;
                for (const id of ['busy', 'unread', 'draft', 'issue']) if (item[id]) totals[id]++;
            }
            const show = !!hit && (active === 'all' || !!item[active]);
            if (show) visible++;
            if (card.hidden === show) card.hidden = !show;
            if (badge.hidden === !!item?.draft) badge.hidden = !item?.draft;
            if (card.dataset.issue !== String(!!item?.issue)) card.dataset.issue = String(!!item?.issue);
        }
        for (const { id, text, count, button } of filters) {
            const pressed = id === active;
            if (count.textContent !== String(totals[id])) count.textContent = String(totals[id]);
            if (button.getAttribute('aria-pressed') !== String(pressed)) button.setAttribute('aria-pressed', String(pressed));
            if (pressed && !visible) {
                const hint = search.value ? '没有匹配的对话，试试清空搜索或切换筛选。' : '目前没有「' + text + '」对话';
                if (empty.textContent !== hint) empty.textContent = hint;
            }
        }
        empty.hidden = visible > 0;
        jump.hidden = !!search.value || !tabs.nextUnread();
    }
    return {
        refresh,
        reset() {
            if (!rows.length && !search.value && active === 'all') return;
            search.value = ''; matches = matchAll; active = 'all'; rows = [];
        },
        show(content, list) {
            const scroll = panel.scrollTop;
            const cards = [...list.querySelectorAll('.tct-card[data-session]')];
            if (!cards.length) { panel.replaceChildren(content); rows = []; return; }
            rows = cards.map(card => {
                const item = tabs.item(card.dataset.session);
                const badge = doc.createElement('span');
                badge.className = 'tct-has-draft'; badge.textContent = '草稿';
                card.querySelector('.tct-title').append(badge);
                const chat = card.querySelector('.tct-chat-name');
                const badgeText = card.querySelector('.tct-completed');
                if (badgeText && item?.issue) badgeText.textContent = '待处理';
                if (item?.alias) {
                    chat.classList.add('tct-has-alias');
                    chat.textContent = item.alias + ' · ' + item.chat;
                }
                const open = card.querySelector('.tct-session-open');
                const label = [item?.name, item?.alias, item?.chat].filter(Boolean).join(' · ');
                open.title = label; open.setAttribute('aria-label', '打开 ' + label);
                return { card, index: searchIndex(item?.name, item?.chat, item?.alias), badge };
            });
            const add = content.querySelector('.tct-add');
            add.before(jump);
            const head = doc.createDocumentFragment();
            while (content.firstChild && content.firstChild !== list) head.append(content.firstChild);
            for (const child of [...panel.children]) if (child !== toolbar) child.remove();
            if (toolbar.parentNode !== panel) panel.append(toolbar);
            toolbar.before(head); list.append(empty); panel.append(content);
            refresh();
            panel.scrollTop = scroll;
        },
    };
}
