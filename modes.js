const choices = [
    {
        id: 'multi-window', title: '多页面', note: '独立运行',
        description: '每个对话单独运行一套酒馆和扩展。切换快，但更占内存，新页面可能需要重新连接 API。',
    },
    {
        id: 'low-memory', title: '单页面', note: '共享连接 · 推荐',
        description: '共用当前酒馆和 API 连接，开新对话更省内存。支持的回复在后台继续接收，切回时接上进度。',
    },
];

/** The toolbar and the extension drawer share the same switch and guards. */
export function createModeSwitch(doc, active, apply) {
    const root = doc.createElement('div');
    root.className = 'tct-mode-switch';
    root.innerHTML = '<div class="tct-mode-options" role="group" aria-label="选择运行模式"></div>'
        + '<label class="tct-reopen"><input type="checkbox" checked>切换后重新打开已保存的对话</label>'
        + '<small class="tct-mode-notice">切换模式会刷新酒馆。请先处理所有草稿和未保存的回复。</small>'
        + '<button type="button" class="tct-apply-mode"></button>'
        + '<div class="tct-mode-feedback" role="status" aria-live="polite"></div>';
    const options = root.querySelector('.tct-mode-options');
    const reopen = root.querySelector('input');
    const save = root.querySelector('.tct-apply-mode');
    const feedback = root.querySelector('.tct-mode-feedback');
    let selected = active;
    function choose(id) {
        selected = id;
        for (const button of options.children) button.setAttribute('aria-pressed', String(button.dataset.mode === id));
        save.disabled = selected === active;
        save.textContent = selected === active ? '选择另一种模式以切换' : '切换到' + choices.find(item => item.id === id).title + '并刷新';
        feedback.textContent = '';
    }
    for (const item of [...choices].reverse()) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'tct-mode-choice';
        button.dataset.mode = item.id;
        const name = doc.createElement('strong'), note = doc.createElement('span'), body = doc.createElement('small');
        name.textContent = item.title;
        note.textContent = item.note;
        body.textContent = item.description;
        button.append(name, note);
        if (item.id === active) {
            const current = doc.createElement('em');
            current.textContent = '当前';
            button.append(current);
        }
        button.append(body);
        button.addEventListener('click', () => choose(item.id));
        options.append(button);
    }
    save.addEventListener('click', async () => {
        if (selected === active || save.disabled) return;
        const inputs = root.querySelectorAll('button,input');
        for (const input of inputs) input.disabled = true;
        try {
            await apply(selected, reopen.checked, text => { feedback.textContent = text; });
        } finally {
            for (const input of inputs) input.disabled = false;
            save.disabled = selected === active;
        }
    });
    choose(active);
    return root;
}

// A one-use handover between the two runtimes in the same browser tab.
// Do not store prompts, drafts, generated content, role settings or credentials.
const storageKey = account => 'tavern-optimizer.reopen.' + encodeURIComponent(account);
export function saveTabList(win, account, mode, items) {
    try {
        const key = storageKey(account);
        if (!items.length) { win.sessionStorage.removeItem(key); return; }
        const tabs = items.map(({ avatar, chatId, selected, unread }) => ({ avatar, chatId, selected, unread }));
        win.sessionStorage.setItem(key, JSON.stringify({ mode, at: Date.now(), tabs }));
    } catch {
        if (items.length) throw new Error('浏览器无法暂存标签列表。可取消勾选「重新打开」后再试。');
    }
}
export function takeTabList(win, account, mode) {
    try {
        const key = storageKey(account);
        const raw = win.sessionStorage.getItem(key);
        if (!raw) return [];
        win.sessionStorage.removeItem(key);
        const value = JSON.parse(raw);
        if (value.mode !== mode || !Number.isFinite(value.at) || Math.abs(Date.now() - value.at) > 300000 || !Array.isArray(value.tabs)) return [];
        const seen = new Set(), result = [];
        for (const item of value.tabs) {
            if (![item?.avatar, item?.chatId].every(s => typeof s === 'string' && s && !/[\r\n\0\\/]/.test(s))) continue;
            const id = item.avatar + '\n' + item.chatId;
            if (seen.has(id)) continue;
            seen.add(id);
            result.push({ avatar: item.avatar, chatId: item.chatId, selected: item.selected === true, unread: item.unread === true });
        }
        return result;
    } catch { return []; }
}

// Only fill a welcome page. Never replace an active chat, a draft or a group
// and never invent a chat file if a previously open history has disappeared.
export async function restoreMainChat(host, item) {
    const context = () => host.SillyTavern.getContext();
    const empty = () => {
        const c = context();
        return !c.groupId && !c.characters[c.characterId]?.avatar && !host.document.getElementById('send_textarea')?.value
            && !host.__TCT_CORE__?.is_send_press && !host.__TCT_CORE__?.isChatSaving;
    };
    if (!empty()) return;
    const initial = context();
    const index = initial.characters.findIndex(c => c?.avatar === item.avatar);
    if (index < 0) return;
    const res = await host.fetch('/api/characters/chats', {
        method: 'POST', headers: initial.getRequestHeaders(),
        body: JSON.stringify({ avatar_url: item.avatar, ch_name: initial.characters[index].name, simple: true }),
    });
    if (!res.ok) return;
    const data = await res.json();
    if (!data || !Object.values(data).some(c => c?.file_name?.replace(/\.jsonl$/i, '') === item.chatId)) return;
    await initial.unshallowCharacter?.(index);
    const character = context().characters[index];
    if (!empty() || character?.avatar !== item.avatar || character.shallow) return;
    const original = character.chat;
    character.chat = item.chatId;
    try {
        await context().selectCharacterById(index, { switchMenu: false, chatFile: item.chatId });
    } finally {
        if (empty() && character.chat === item.chatId) character.chat = original;
    }
}
