/* Each extra conversation runs the native pipeline in an isolated, same-origin document. */
import { createSessionTabs, newChatName, showCharacterRows } from './session-tabs.js';
import { createChatLibrary, createSessionFilter, elapsedTime } from './chat-library.js';
import { createTabPanel } from './panel.js';
import { restoreMainChat } from './modes.js';
import { createReplyReceipts } from './luker.js';

const KEY = '__TAVERN_OPTIMIZER__';
export function start(host, account) {
    if (host !== host.top || host[KEY]) return host[KEY];
    const doc = host.document;
    const VERSION = '1.2.0';
    let previousPageStage = null;
    let currentPageStage = null;
    try { previousPageStage = JSON.parse(host.sessionStorage.getItem('tavern-optimizer.last-stage') || 'null'); } catch {}
    function recordPageStage(stage) {
        currentPageStage = { version: VERSION, stage, time: Date.now(), sessions: sessions.size };
        try { host.sessionStorage.setItem('tavern-optimizer.last-stage', JSON.stringify(currentPageStage)); } catch {}
    }
    const sessions = new Map();
    let bootQueue = Promise.resolve(), requestedId = null;
    recordPageStage('启动扩展');
    const recentChatTimes = new Map();
    const teardown = [];
    const soundKey = 'tavern-optimizer.completion-sound';
    let nightMode = false;
    try { nightMode = host.localStorage.getItem('tavern-optimizer.night-mode') === 'on'; } catch {}
    let soundEnabled = true;
    try { soundEnabled = host.localStorage.getItem(soundKey) !== 'off'; } catch {}
    let audioContext = null;
    const sounding = new Set();
    function unlockSound() {
        if (!soundEnabled || disposed) return;
        try {
            const Audio = host.AudioContext || host.webkitAudioContext;
            if (!Audio) return;
            audioContext ||= new Audio();
            if (audioContext.state === 'suspended') void audioContext.resume().catch(() => {});
        } catch { /* Audio restrictions must not interrupt chat. */ }
    }
    function completionSound() {
        // Never queue a delayed chime: a later user gesture must not replay old completions.
        if (!soundEnabled || disposed || audioContext?.state !== 'running') return;
        try {
            const start = audioContext.currentTime;
            const gain = audioContext.createGain(); gain.connect(audioContext.destination);
            gain.gain.setValueAtTime(0, start);
            gain.gain.linearRampToValueAtTime(0.10, start + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.001, start + 0.6);
            const tone = audioContext.createOscillator(); tone.type = 'sine';
            tone.frequency.setValueAtTime(660, start); tone.frequency.setValueAtTime(880, start + 0.16);
            tone.connect(gain); sounding.add(tone);
            tone.onended = () => { sounding.delete(tone); tone.disconnect(); gain.disconnect(); };
            tone.start(start); tone.stop(start + 0.65);
        } catch { /* A missing output device does not affect generation. */ }
    }
    function bindAudioGesture(w) {
        w.addEventListener('pointerdown', unlockSound, true);
        w.addEventListener('keydown', unlockSound, true);
        return () => { w.removeEventListener('pointerdown', unlockSound, true); w.removeEventListener('keydown', unlockSound, true); };
    }
    teardown.push(bindAudioGesture(host), () => {
        for (const tone of sounding) { try { tone.stop(); } catch {} }
        if (audioContext) void audioContext.close().catch(() => {});
    });
    let enabled = host.__TCT_EXTENSION_CONFIG__?.parallelEnabled !== false;
    let activeId = 'main';
    let disposed = false;
    let panelOpen = false;
    let pickerOpen = false;
    let menuOpen = false;
    let controlsId = null;
    let appHTML = null;
    let renderPending = false;
    let pointerActive = false;
    let lastAction = null;
    let appReady = false;
    const ctx = w => w.SillyTavern.getContext();
    const element = (tag, className, text) => {
        const e = doc.createElement(tag);
        if (className) e.className = className;
        if (text !== undefined) e.textContent = text;
        return e;
    };
    const button = (text, fn, label = text) => {
        const b = element('button', 'tct-button', text);
        b.type = 'button'; b.title = label; b.setAttribute('aria-label', label);
        b.addEventListener('click', fn);
        return b;
    };
    const shortError = error => String(error?.message || error || '未知错误').slice(0, 240);
    function iconButton(label, name, action) {
        const b = button('', action, label); b.classList.add('tct-icon-button');
        const paths = { plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', more: 'M5 12h.01M12 12h.01M19 12h.01', arrow: 'M5 12h14M13 6l6 6-6 6' };
        const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'tct-icon'); svg.setAttribute('aria-hidden', 'true');
        const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', paths[name] || paths.more);
        svg.append(path); b.append(svg); return b;
    }
    function portrait(session) {
        const face = element('span', 'tct-portrait', [...(session.title || '聊')][0]);
        face.setAttribute('aria-hidden', 'true');
        try {
            const url = session.avatar && ctx(host).getThumbnailUrl?.('avatar', session.avatar);
            if (url) {
                const img = doc.createElement('img'); img.alt = ''; img.src = url;
                img.addEventListener('error', () => img.remove(), { once: true }); face.append(img);
            }
        } catch { /* Initials remain available before host thumbnails are ready. */ }
        return face;
    }
    const main = { id: 'main', win: host, ready: true, busy: false, status: '待命', title: '主页面', avatar: null, cleanups: [] };
    sessions.set('main', main);

    const shell = element('div'); shell.id = 'tct-shell'; shell.dataset.ttMobileSurface = 'none';
    doc.body.append(shell);
    // TT can give generic floating containers a zero/auto height. Do not resolve
    // a frame's height through a percentage of that container: size both explicitly.
    function layoutSessions() {
        const viewport = host.visualViewport;
        const width = Math.round(viewport?.width || host.innerWidth || doc.documentElement.clientWidth);
        const height = Math.round(viewport?.height || host.innerHeight || doc.documentElement.clientHeight);
        if (width <= 0 || height <= 0) return;
        const set = (node, values) => {
            for (const [property, value] of Object.entries(values)) {
                if (node.style.getPropertyValue(property) !== value || node.style.getPropertyPriority(property) !== 'important') {
                    node.style.setProperty(property, value, 'important');
                }
            }
        };
        const dimensions = { width: `${width}px`, height: `${height}px`, 'max-width': 'none', 'max-height': 'none',
            'min-width': '0px', 'min-height': '0px', margin: '0px', padding: '0px', border: '0px', 'box-sizing': 'border-box' };
        set(shell, { ...dimensions, position: 'fixed', left: `${viewport?.offsetLeft || 0}px`,
            top: `${viewport?.offsetTop || 0}px`, right: 'auto', bottom: 'auto', overflow: 'hidden', 'pointer-events': 'none' });
        for (const s of sessions.values()) if (s.frame) {
            set(s.frame, { ...dimensions, position: 'absolute', left: '0px', top: '0px', right: 'auto', bottom: 'auto' });
        }
    }
    host.addEventListener('resize', layoutSessions);
    host.visualViewport?.addEventListener('resize', layoutSessions);
    const sessionSizer = typeof host.ResizeObserver === 'function' ? new host.ResizeObserver(layoutSessions) : null;
    sessionSizer?.observe(shell);
    teardown.push(() => {
        sessionSizer?.disconnect(); host.removeEventListener('resize', layoutSessions);
        host.visualViewport?.removeEventListener('resize', layoutSessions);
    });
    layoutSessions();
    const ui = createTabPanel(host, 'multi-window', () => {
        panelOpen = false; pickerOpen = false; menuOpen = false; render();
    });
    const { panel, picker, notify } = ui;
    teardown.push(ui.dispose);
    const library = createChatLibrary(host, { account, panel, notify, render });
    teardown.push(library.dispose);
    const tabs = createSessionTabs(host, {
        mode: 'multi-window',
        chooseMode: () => {
            requestedId = null;
            panelOpen = false; pickerOpen = false; render(); ui.toggleMode();
        },
        openWorldBook: () => {
            requestedId = null;
            panelOpen = false; pickerOpen = false; render();
            host.__TCT_OPEN_WORLDBOOK__?.();
        },
        openVisualStudio: () => {
            requestedId = null;
            panelOpen = false; pickerOpen = false; render();
            host.__TCT_OPEN_VISUAL__?.();
        },
        getVisualEnabled: () => host.__TCT_EXTENSION_CONFIG__?.visual?.enabled !== false,
        toggleVisualEnabled: () => {
            host.__TCT_TOGGLE_VISUAL_ENABLED__?.();
        },
        select: setActive,
        close: id => { const session = sessions.get(id); if (session) closeSession(session); },
        add: () => {
            if (!appReady) return notify('酒馆还在初始化，请稍后再试。');
            requestedId = null;
            showPicker({ intent: 'open' });
        },
        addFresh: () => {
            if (!appReady) return notify('酒馆还在初始化，请稍后再试。');
            requestedId = null;
            showPicker({ intent: 'new' });
        },
        menu: () => {
            requestedId = null;
            panelOpen = !panelOpen || pickerOpen;
            pickerOpen = false; controlsId = null; render();
        },
    });
    teardown.push(tabs.dispose);
    const filter = createSessionFilter(panel, tabs);
    function refreshTabs() {
        const visible = enabled;
        const items = [];
        if (visible) for (const s of sessions.values()) {
            const busy = isGenerating(s), saving = isSaving(s), failed = saveFailed(s);
            const state = s.error ? 'error' : s.needsConfirmation ? 'confirm'
                : !s.ready ? (s.queued ? 'waiting' : 'loading') : busy ? 'running'
                : failed ? 'pending' : saving ? 'saving' : '';
            items.push({
                id: s.id, name: s.title, chat: s.chatId || s.targetChat || (s === main ? '选择角色开始' : ''),
                avatar: s.avatar || s.targetAvatar, state, unread: s.unreadCompletion,
                alias: library.alias(s.avatar || s.targetAvatar, s.chatId || s.targetChat),
                busy, unavailable: !s.ready || !s.avatar || !s.chatId, issue: !!s.error || failed,
                draft: s.ready && !!s.win?.document.getElementById('send_textarea')?.value,
                canClose: s !== main && !busy && !saving && !s.retryingSave,
            });
        }
        tabs.update({ visible, win: sessions.get(activeId)?.win || host, selected: activeId, items });
    }

    function chatTimestamp(value) {
        if (value == null || value === '') return 0;
        const number = Number(value);
        const time = Number.isFinite(number) ? number : Date.parse(value);
        return Number.isFinite(time) && time > 0 ? time : 0;
    }
    function identity(session) {
        if (!session.ready) return;
        try {
            const c = ctx(session.win);
            session.avatar = c.characters[c.characterId]?.avatar || null;
            if (session.avatar) {
                const time = chatTimestamp(c.characters[c.characterId]?.date_last_chat);
                recentChatTimes.set(session.avatar, Math.max(time, recentChatTimes.get(session.avatar) || 0));
            }
            session.title = c.characters[c.characterId]?.name || (c.groupId ? '群聊（原生模式）' : '主页面');
            session.chatId = c.chatId || c.getCurrentChatId?.() || null;
        } catch { /* document may still be loading */ }
    }
    function isGenerating(session) {
        try { return !!(session.busy || session.win.__TCT_CORE__?.is_send_press === true); }
        catch { return !!session.busy; }
    }
    const saveProtection = session => session.writeProtection || session.win?.__TCT_BOOT_TRACE__?.chatProtection;
    const editingMessage = session => !!session.win?.document.querySelector('#chat .edit_textarea, #chat .reasoning_edit_textarea');
    function isSaving(session) {
        try { return session.win.__TCT_CORE__?.isChatSaving === true || saveProtection(session)?.pendingWrites > 0 || saveProtection(session)?.writeFailed === true; }
        catch { return false; }
    }
    function saveFailed(session) {
        const protection = saveProtection(session);
        return !!protection?.writeFailed && !protection.pendingWrites && !session.retryingSave &&
            !isGenerating(session) && !session.win?.__TCT_CORE__?.isChatSaving;
    }
    function activityLabel(session) {
        if (saveFailed(session)) return '未确认保存 · 回复仍在此窗口';
        return isGenerating(session) ? ['正在回复', elapsedTime(session.startedAt)].filter(Boolean).join(' · ') : isSaving(session) ? '正在保存…' : session.status;
    }
    function isBusy(session) {
        try {
            return isGenerating(session) || isSaving(session);
        } catch { return session.busy; }
    }
    function preview(session) {
        try {
            const messages = ctx(session.win).chat;
            for (let i = messages.length - 1; i >= 0; i--) {
                if (messages[i] && !messages[i].is_user && !messages[i].is_system) return String(messages[i].mes || '').slice(-420);
            }
        } catch { /* not ready */ }
        return '';
    }
    panel.addEventListener('pointerdown', () => { pointerActive = true; }, true);
    host.addEventListener('pointerup', releasePointer, true);
    host.addEventListener('pointercancel', releasePointer, true);
    function releasePointer() { pointerActive = false; }
    teardown.push(() => { host.removeEventListener('pointerup', releasePointer, true); host.removeEventListener('pointercancel', releasePointer, true); });
    function queueRender() {
        if (renderPending || disposed) return;
        renderPending = true;
        host.setTimeout(() => { renderPending = false; if (!disposed) { if (pointerActive) queueRender(); else render(); } }, 160);
    }
    function chatScroller(w) {
        const d = w.document;
        let node = d.querySelector('#chat .mes[mesid], .mes[mesid]')?.parentElement;
        while (node && node !== d.body) {
            if (node.clientHeight > 0 && node.scrollHeight > node.clientHeight && /auto|scroll/.test(w.getComputedStyle(node).overflowY)) return node;
            node = node.parentElement;
        }
        return d.querySelector('#chat, #dialogue, .chat-container, #chat_story_container, .list-messages, .chatdisplay') || d.scrollingElement;
    }
    function rememberReading(session) {
        if (!session?.win || !session.ready) return;
        try {
            const w = session.win, el = chatScroller(w);
            if (!el) return;
            const top = el === w.document.scrollingElement ? 0 : el.getBoundingClientRect().top + el.clientTop;
            const anchor = [...el.querySelectorAll('.mes[mesid]')].find(n => n.getBoundingClientRect().bottom > top && n.getBoundingClientRect().height > 0);
            session.reading = { chatId: ctx(w).chatId || ctx(w).getCurrentChatId?.(),
                scrollTop: el.scrollTop, bottom: el.scrollHeight - el.clientHeight - el.scrollTop < 8,
                mesid: anchor?.getAttribute('mesid'), offset: anchor ? anchor.getBoundingClientRect().top - top : 0 };
        } catch {}
    }
    function restoreReading(session) {
        cancelReadingRestore();
        const saved = session?.reading, w = session?.win;
        if (!saved || !w) return;
        let cancelled = false;
        const cancel = () => { cancelled = true; };
        const inputs = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
        for (const name of inputs) w.addEventListener(name, cancel, { capture: true, passive: true });
        const apply = () => {
            if (cancelled || disposed || activeId !== session.id || (ctx(w).chatId || ctx(w).getCurrentChatId?.()) !== saved.chatId) return;
            const el = chatScroller(w); if (!el) return;
            const anchor = [...el.querySelectorAll('.mes[mesid]')].find(n => n.getAttribute('mesid') === saved.mesid);
            const top = el === w.document.scrollingElement ? 0 : el.getBoundingClientRect().top + el.clientTop;
            const value = saved.bottom ? el.scrollHeight - el.clientHeight : anchor ? el.scrollTop + anchor.getBoundingClientRect().top - top - saved.offset : saved.scrollTop;
            el.scrollTo({ top: value, behavior: 'instant' });
        };
        const raf = host.requestAnimationFrame(() => { apply(); });
        const timer = host.setTimeout(() => { apply(); cleanup(); }, 180);
        const cleanup = () => { cancel(); host.cancelAnimationFrame(raf); host.clearTimeout(timer); for (const name of inputs) w.removeEventListener(name, cancel, true); };
        cancelReadingRestore = cleanup;
    }
    let cancelReadingRestore = () => {};
    teardown.push(() => cancelReadingRestore());
    function setActive(id) {
        if (host.__TCT_BRANCH__ && id !== activeId) return notify('请等待分支保存完成。');
        lastAction = { action: 'view-session', session: id, time: new Date().toISOString() };
        if (!sessions.has(id)) return;
        requestedId = null;
        if (!sessions.get(id).ready && !sessions.get(id).needsConfirmation) {
            const target = sessions.get(id);
            if (!target.error) requestedId = id;
            panelOpen = !!target.error; pickerOpen = false; render();
            notify(target.error || '就绪后会自动切到「' + target.title + '」。');
            return;
        }
        const switching = activeId !== id;
        if (switching) { sessions.get(activeId)?.profile?.flush(); void sessions.get(id).profile?.activate(); }
        if (switching) { cancelReadingRestore(); rememberReading(sessions.get(activeId)); }
        activeId = id;
        sessions.get(id).unreadCompletion = false;
        layoutSessions();
        for (const session of sessions.values()) {
            if (session.frame) {
                const hidden = session.id !== id;
                session.frame.classList.toggle('tct-hidden', hidden);
                session.frame.setAttribute('aria-hidden', String(hidden));
                session.frame.inert = hidden;
            }
        }
        panelOpen = false; pickerOpen = false; render();
        if (switching) {
            const target = sessions.get(id);
            restoreReading(target);
            // An inert iframe may still be the browser's keyboard target after
            // an Alt shortcut. Transfer focus before the next key is pressed.
            const win = target.win;
            if (win && !doc.hidden) {
                win.focus();
                const input = win.document.getElementById('send_textarea');
                if (target.ready && input && !win.document.querySelector('dialog[open]') && host.matchMedia?.('(pointer:fine)').matches) {
                    input.focus({ preventScroll: true });
                }
            }
        }
        // Do not move or remove frames: doing so can tear down their browsing context.
    }
    const titlePrefix = /^\(\d+\) /;
    let titledUnread = 0;
    function updateUnreadTitle(count) {
        const n = host.__TCT_EXTENSION_CONFIG__?.completionAlert !== false && !disposed ? count : 0;
        try {
            const base = doc.title.replace(titlePrefix, '');
            const next = n > 0 ? `(${n}) ${base}` : (titledUnread > 0 ? base : doc.title);
            if (doc.title !== next) doc.title = next;
            titledUnread = n;
        } catch {}
    }
    teardown.push(() => updateUnreadTitle(0));
    // 后台会话完成时的额外提醒：振动、系统通知。当前可见会话且页面可见时不打扰。
    function completionAlert(session) {
        const config = host.__TCT_EXTENSION_CONFIG__ || {};
        if (config.completionAlert === false || disposed) return;
        let hidden = false;
        try { hidden = doc.hidden === true; } catch {}
        if (activeId === session.id && !hidden) return;
        try { host.navigator.vibrate?.([120, 60, 120]); } catch {}
        if (config.completionNotify !== true || !hidden) return;
        try {
            if (host.Notification?.permission !== 'granted') return;
            let icon;
            try { icon = (session.avatar && ctx(host).getThumbnailUrl?.('avatar', session.avatar)) || undefined; } catch {}
            const note = new host.Notification('酒馆优化', { body: `${session.title} 的回复已完成`, tag: 'tct-' + session.id, ...(icon ? { icon } : {}) });
            note.onclick = () => {
                try { host.focus(); } catch {}
                try { if (!disposed && sessions.get(session.id) === session) setActive(session.id); } catch {}
                try { note.close(); } catch {}
            };
        } catch {}
    }
    function updateTabs() {
        refreshTabs();
        const completed = enabled ? [...sessions.values()].filter(session => session.unreadCompletion).length : 0;
        updateUnreadTitle(completed);
    }
    function applyTheme() { ui.theme(nightMode); host.__TCT_WORLDBOOK_THEME__?.(nightMode); host.__TCT_VISUAL_THEME__?.(nightMode); host.__TCT_CHAR_FS_THEME__?.(nightMode); }
    function setNightMode(value) {
        nightMode = !!value;
        try { host.localStorage.setItem('tavern-optimizer.night-mode', nightMode ? 'on' : 'off'); } catch {}
        applyTheme(); render();
        host.dispatchEvent(new host.CustomEvent('tct-night-mode', { detail: nightMode }));
    }
    function render() {
        applyTheme();
        if (disposed) return;
        for (const session of sessions.values()) identity(session);
        updateTabs();
        ui.update(panelOpen, pickerOpen);
        if (!panelOpen || pickerOpen || !enabled) filter.reset();
        if (library.editing(panelOpen && !pickerOpen && enabled) || !panelOpen) return;
        if (pickerOpen) {
            if (picker.parentNode !== panel) panel.replaceChildren(picker);
            return; // Preserve the search input and focus during status refreshes.
        }
        const content = doc.createDocumentFragment();
        const row = element('div', 'tct-row');
        const heading = element('span', 'tct-heading', '全部对话');
        row.append(heading);
        const fresh = button('＋ 新建对话', () => showPicker({ intent: 'new' }), '新建对话');
        fresh.classList.add('tct-add');
        row.append(fresh);
        const add = button('打开对话', () => showPicker({ intent: 'open' }), '按文件夹浏览并打开对话');
        row.append(add);
        row.append(iconButton('收起', 'minus', () => { panelOpen = false; render(); }));
        content.append(row);
        const list = element('div', 'tct-session-list'); content.append(list);
        for (const session of sessions.values()) {
            const card = element('div', `tct-card${activeId === session.id ? ' tct-active' : ''}`);
            card.dataset.session = session.id;
            card.dataset.busy = String(isGenerating(session)); card.dataset.unread = String(!!session.unreadCompletion);
            card.dataset.error = String(!!session.error);
            const sessionRow = element('div', 'tct-session-row');
            const open = button('', () => setActive(session.id), '查看此会话'); open.classList.add('tct-session-open');
            const copy = element('span', 'tct-session-copy');
            const title = element('span', 'tct-title');
            title.append(element('span', 'tct-name', session.title));
            if (activeId === session.id) title.append(element('span', 'tct-current', '当前'));
            else if (session.unreadCompletion) title.append(element('span', 'tct-completed', '新回复'));
            copy.append(title, element('span', 'tct-chat-name', session.chatId || session.targetChat || '最近聊天'), element('span', 'tct-preview', preview(session).replace(/\s+/g, ' ') || '点击进入对话'), element('span', 'tct-status', `${session.id === 'main' ? '主页面 · ' : ''}${activityLabel(session)}`));
            open.append(portrait(session), copy); sessionRow.append(open);
            const more = iconButton('会话操作', 'more', () => { controlsId = controlsId === session.id ? null : session.id; render(); });
            more.setAttribute('aria-expanded', String(controlsId === session.id)); sessionRow.append(more); card.append(sessionRow);
            if (session.error) card.append(element('p', 'tct-error', session.error));
            if (controlsId === session.id) {
                const controls = element('div', 'tct-actions');
                const sAvatar = session.avatar || session.targetAvatar;
                if (sAvatar) {
                    controls.append(button('＋ 新开对话', () => void openCharacter(sAvatar, null, true), `与「${session.title || sAvatar}」新建空白对话`));
                }
                if (isGenerating(session)) controls.append(button('停止生成', () => stopSession(session)));
                if (saveFailed(session) || session.retryingSave) {
                    const retry = button('重试原生保存', () => void retrySessionSave(session));
                    retry.disabled = !!session.retryingSave; controls.append(retry);
                }
                if (session.id === 'main' && saveFailed(session)) {
                    controls.append(button('我已确认保存，解除保护', releaseMainProtection));
                }
                if (session.id !== 'main') {
                    const close = button('关闭窗口', () => closeSession(session));
                    close.disabled = isBusy(session); controls.append(close);
                }
                const parent = session.id === activeId && session.ready && ctx(session.win).chatMetadata?.main_chat;
                library.addActions(controls, tabs.item(session.id), parent, openCharacter);
                if (!controls.childElementCount) controls.append(element('span', 'tct-muted', '这是主页面，无需关闭'));
                card.append(controls);
            }
            list.append(card);
        }
        const footer = element('div', 'tct-footer');
        footer.append(button('关闭并行', endParallel), element('span', '', '多页面'), button('更多', () => { menuOpen = !menuOpen; render(); })); content.append(footer);
        if (menuOpen) {
            const menu = element('div', 'tct-menu');
            menu.append(button('复制诊断', exportDiagnostics));
            const theme = button('夜间模式：' + (nightMode ? '开启' : '关闭'), () => setNightMode(!nightMode), '夜间模式');
            theme.setAttribute('role', 'switch'); theme.setAttribute('aria-checked', String(nightMode)); menu.append(theme);
            const sound = button(`完成提示音：${soundEnabled ? '开启' : '关闭'}`, () => {
                soundEnabled = !soundEnabled;
                try { host.localStorage.setItem(soundKey, soundEnabled ? 'on' : 'off'); } catch {}
                if (soundEnabled) unlockSound();
                else for (const tone of sounding) { try { tone.stop(); } catch {} }
                render();
            }, '完成提示音');
            sound.setAttribute('role', 'switch'); sound.setAttribute('aria-checked', String(soundEnabled)); menu.append(sound);
            content.insertBefore(menu, footer);
        }
        filter.show(content, list);
    }
    function refreshLiveStatus() {
        if (pointerActive || !enabled || doc.hidden || disposed) return;
        updateTabs();
        if (!panelOpen || pickerOpen) return;
        filter.refresh();
        for (const card of panel.querySelectorAll('.tct-card[data-session]:not([hidden])')) {
            const session = sessions.get(card.dataset.session);
            if (!session) continue;
            const status = card.querySelector('.tct-status');
            const next = `${session.id === 'main' ? '主页面 · ' : ''}${activityLabel(session)}`;
            if (status && status.textContent !== next) status.textContent = next;
            card.dataset.busy = String(isGenerating(session)); card.dataset.error = String(!!session.error);
            const snippet = card.querySelector('.tct-preview'), text = preview(session).replace(/\s+/g, ' ') || '点击进入对话';
            if (snippet && snippet.textContent !== text) snippet.textContent = text;
        }
    }
    // 角色搜索的排序方式，和名称搜索叠加使用；选择记在本机。
    const SORT_KEY = 'tavern-optimizer.picker-sort';
    const SORT_MODES = [['recent', '最近'], ['newest', '最新'], ['fav', '收藏'], ['most-chat', '最多聊天'], ['least-chat', '最少聊天']];
    function sortSelect() {
        const select = element('select'); select.id = 'tct-sort'; select.setAttribute('aria-label', '角色排序方式');
        for (const [value, label] of SORT_MODES) { const option = element('option', '', label); option.value = value; select.append(option); }
        let saved = 'recent';
        try { saved = host.localStorage.getItem(SORT_KEY) || saved; } catch {}
        select.value = SORT_MODES.some(([value]) => value === saved) ? saved : 'recent';
        return select;
    }
    function saveSortMode(value) { try { host.localStorage.setItem(SORT_KEY, value); } catch {} }
    function sortCharacters(characters, mode, recentTime) {
        const added = c => chatTimestamp(c.date_added) || chatTimestamp(c.create_date);
        const size = c => Number(c.chat_size) || 0;
        const fav = c => c.fav === true || c.fav === 'true' ? 1 : 0;
        const key = { newest: c => added(c), fav, 'most-chat': size, 'least-chat': c => -size(c) }[mode] || recentTime;
        // 每次填充只计算一次排序键，比较时不再重复解析日期。
        const keys = new Map(characters.map(c => [c, [key(c), recentTime(c)]]));
        // 相同时按最近聊天排，保证结果稳定。
        return characters.sort((a, b) => {
            const x = keys.get(a), y = keys.get(b);
            return (y[0] - x[0]) || (y[1] - x[1]);
        });
    }
    // 聊天记录时间：优先 last_mes，其次文件名里的时间。
    // 酒馆对没有聊天文件的角色返回 { error: true }。只有角色卡上的聊天大小明确为 0、
    // 且没有最后聊天时间时才当作“没有聊天”；字段缺失时保守处理，仍视为读取失败。
    function isEmptyHistory(data, character) {
        return !!data && typeof data === 'object' && !!data.error
            && Number(character?.chat_size) === 0 && !chatTimestamp(character?.date_last_chat);
    }
    function historyTime(chat) {
        const raw = String(chat?.last_mes || '');
        // “June 5, 2024 9:00pm” 需在 am/pm 前补空格才能解析；旧版 @ 格式可能不补零。
        const human = chatTimestamp(raw.replace(/(\d)\s*([ap])\.?m\.?$/i, '$1 $2m'));
        if (human) return human;
        const pattern = /(\d{4})-(\d{1,2})-(\d{1,2})@(\d{1,2})h(\d{1,2})m(\d{1,2})s/;
        const match = raw.match(pattern) || String(chat?.file_name || '').match(pattern);
        if (!match) return 0;
        const p = match.slice(1).map(v => v.padStart(2, '0'));
        return Date.parse(`${p[0]}-${p[1]}-${p[2]}T${p[3]}:${p[4]}:${p[5]}`) || 0;
    }
    // 从“其他对话”返回时恢复搜索词、排序和滚动位置。
    let pickerState = null;
    let searchTimer = 0;
    teardown.push(() => host.clearTimeout(searchTimer));
    function showPicker(restore) {
        recordPageStage('打开角色搜索');
        if (!enabled) return;
        const saved = restore === true
            ? pickerState
            : (restore && typeof restore === 'object' && !('target' in restore) ? restore : null);
        pickerState = null;
        pickerOpen = true; panelOpen = true;

        const charFs = host.__TCT_CHAR_FS__;
        const activeSession = sessions.get(activeId);
        if (activeSession) identity(activeSession);
        const curAvatar = activeSession?.avatar || activeSession?.targetAvatar || '';
        const curChar = curAvatar ? ctx(host).characters.find(c => c?.avatar === curAvatar) || null : null;

        if (charFs && typeof charFs.renderPickerView === 'function') {
            for (const session of sessions.values()) identity(session);
            let savedSort = 'recent';
            try { savedSort = host.localStorage.getItem(SORT_KEY) || savedSort; } catch {}
            if (!SORT_MODES.some(([v]) => v === savedSort)) savedSort = 'recent';
            const recentTime = c => Math.max(chatTimestamp(c.date_last_chat), recentChatTimes.get(c.avatar) || 0);

            charFs.renderPickerView({
                doc,
                container: picker,
                panel,
                characters: ctx(host).characters,
                currentCharacter: curChar,
                initialState: saved,
                sortModes: SORT_MODES,
                initialSort: savedSort,
                onSaveSort: saveSortMode,
                sortCharactersFn: (listArr, sortVal) => sortCharacters(listArr, sortVal, recentTime),
                renderPortraitFn: c => {
                    const face = portrait({ title: c.name, avatar: c.avatar });
                    const image = face.querySelector('img');
                    if (image) { image.loading = 'lazy'; image.decoding = 'async'; }
                    return face;
                },
                showRowsFn: showCharacterRows,
                onOpenRecent: c => void openCharacter(c.avatar),
                onStartNew: c => void openCharacter(c.avatar, null, true),
                onOpenHistory: (c, snapState) => {
                    pickerState = snapState;
                    void showHistory(c);
                },
                onClosePicker: () => {
                    pickerOpen = false;
                    panelOpen = true;
                    render();
                },
                onLayout: () => ui.position(),
            });
            render();
            if (saved?.scroll) panel.scrollTop = saved.scroll || 0;
            return;
        }

        picker.replaceChildren();
        const row = element('div', 'tct-row');
        row.append(element('span', 'tct-heading', '打开对话'), button('返回', () => { pickerOpen = false; panelOpen = true; render(); }));
        const search = element('input'); search.id = 'tct-search'; search.placeholder = '搜索角色名称'; search.setAttribute('aria-label', '搜索角色名称');
        const sort = sortSelect();
        if (saved?.search) search.value = saved.search;
        if (saved?.sort && SORT_MODES.some(([value]) => value === saved.sort)) sort.value = saved.sort;
        const bar = element('div', 'tct-search-bar'); bar.append(search, sort);
        const list = element('div'); list.id = 'tct-character-list';
        const fill = () => {
            host.clearTimeout(searchTimer);
            list.replaceChildren();
            const filter = search.value.toLocaleLowerCase();
            for (const session of sessions.values()) identity(session);
            const characters = ctx(host).characters.filter(c => c?.avatar && c.name?.toLocaleLowerCase().includes(filter));
            const recentTime = c => Math.max(chatTimestamp(c.date_last_chat), recentChatTimes.get(c.avatar) || 0);
            sortCharacters(characters, sort.value, recentTime);
            showCharacterRows(list, characters, c => {
                const item = element('div', 'tct-character-choice');
                const recent = button('', () => void openCharacter(c.avatar), c.name);
                const face = portrait({ title: c.name, avatar: c.avatar });
                const image = face.querySelector('img');
                if (image) { image.loading = 'lazy'; image.decoding = 'async'; }
                const copy = element('span', 'tct-character-copy', c.name);
                copy.append(element('span', 'tct-muted', '最近聊天'));
                recent.append(face, copy);
                const freshBtn = button('＋ 新建', () => void openCharacter(c.avatar, null, true), `与「${c.name}」新建对话`);
                const history = button('历史', () => {
                    pickerState = { search: search.value, sort: sort.value, scroll: panel.scrollTop, count: list.querySelectorAll('.tct-character-choice').length };
                    void showHistory(c);
                }, `${c.name}的其他对话`);
                const arrow = element('span', 'tct-history-arrow', '→'); arrow.setAttribute('aria-hidden', 'true'); history.append(arrow);
                item.append(recent, freshBtn, history); return item;
            }, saved?.count);
            if (!characters.length) list.append(element('p', 'tct-muted', '没有匹配角色'));
        };
        search.addEventListener('input', () => { host.clearTimeout(searchTimer); searchTimer = host.setTimeout(fill, 150); });
        sort.addEventListener('change', () => { saveSortMode(sort.value); fill(); });
        picker.append(row, bar, list); fill(); render();
        let finePointer = false;
        try { finePointer = host.matchMedia('(pointer:fine)').matches; } catch {}
        if (finePointer && !saved) { try { search.focus({ preventScroll: true }); } catch {} }
        if (saved?.scroll) panel.scrollTop = saved.scroll || 0;
    }
    async function showHistory(character) {
        pickerOpen = true; panelOpen = true; picker.replaceChildren();
        const row = element('div', 'tct-row');
        row.append(element('span', 'tct-heading', character.name), button('＋ 新对话', () => void openCharacter(character.avatar, null, true)), button('返回', () => showPicker(true)));
        const list = element('div', 'tct-history-list');
        list.id = 'tct-history-list';
        list.append(element('p', 'tct-muted', '正在读取聊天记录…')); picker.append(row, list); render();
        try {
            const response = await host.fetch(new URL('api/characters/chats', host.location.href).href, {
                method: 'POST', headers: ctx(host).getRequestHeaders(), body: JSON.stringify({ avatar_url: character.avatar, ch_name: character.name }),
            });
            if (!response.ok) throw new Error(`读取聊天记录失败（HTTP ${response.status}）`);
            const data = await response.json();
            const noChats = isEmptyHistory(data, character);
            if (!noChats && (!data || data.error)) throw new Error('宿主未能返回聊天记录');
            if (!list.isConnected || !pickerOpen) return;
            const chats = noChats ? [] : Object.values(data).filter(x => x && typeof x.file_name === 'string');
            const times = new Map(chats.map(chat => [chat, historyTime(chat)]));
            chats.sort((a, b) => times.get(b) - times.get(a));
            list.replaceChildren();
            if (chats.length) library.history(list, character, chats, name => void openCharacter(character.avatar, name));
            else list.append(element('p', 'tct-muted', '暂无其他聊天记录，可返回打开最近聊天。'));
        } catch (error) {
            if (!list.isConnected || !pickerOpen) return;
            list.replaceChildren(element('p', 'tct-error', shortError(error)), button('重试', () => void showHistory(character)));
        }
    }
    function on(emitter, name, fn, session) {
        if (!name || !emitter?.on) return;
        const live = (...args) => { if (!disposed && sessions.get(session.id) === session) return fn(...args); };
        emitter.on(name, live);
        session.cleanups.push(() => {
            if (emitter.removeListener) emitter.removeListener(name, live);
            else emitter.off?.(name, live);
        });
    }
    function attachSession(session) {
        if (host.__TCT_INSTALL_CHARACTER_PROFILES__ && !session.profile) {
            session.profile = host.__TCT_INSTALL_CHARACTER_PROFILES__(session.win, { busy: () => isBusy(session), notify });
            session.cleanups.push(() => session.profile.dispose());
        }
        if (host.__TCT_INSTALL_SCROLL_QR_COMPAT__) session.cleanups.push(host.__TCT_INSTALL_SCROLL_QR_COMPAT__(session.win, () => sessions.get(activeId)?.win || host));
        const w = session.win, c = ctx(w), events = c.eventTypes || c.event_types;
        const receipts = createReplyReceipts(w);
        w.__TCT_OBSERVE_CHAT_WRITE__ = (path, body) => path.endsWith('/delete') ? library.trackDeletion(body) : receipts.observe(path, body);
        session.cleanups.push(() => { receipts.end(); delete w.__TCT_OBSERVE_CHAT_WRITE__; });
        session.cleanups.push(() => tabs.release(w));
        if (w !== host) session.cleanups.push(ui.listen(w));
        const input = w.document.getElementById('send_textarea');
        let draft = !!input?.value;
        const onInput = event => {
            if (event.isTrusted && activeId === session.id) requestedId = null;
            if (draft !== !!input.value) { draft = !!input.value; refreshTabs(); if (panelOpen && !pickerOpen) filter.refresh(); }
        };
        input?.addEventListener('input', onInput);
        session.cleanups.push(() => input?.removeEventListener('input', onInput));
        if (w !== host) session.cleanups.push(bindAudioGesture(w));
        on(c.eventSource, events.GENERATION_STARTED, (type, _options, dryRun) => {
            if (dryRun) return;
            // 后台总结等 quiet 生成不算回复：不提示、不标记完成。
            // 不置 busy，于是其结束事件里 wasBusy 为假，不会响铃或标记完成。
            if (type === 'quiet') return;
            receipts.begin();
            session.generationSeen = true;
            session.startedAt = Date.now();
            session.unreadCompletion = false;
            session.busy = true; session.status = '生成中'; session.error = null; queueRender();
        }, session);
        on(c.eventSource, events.GENERATION_ENDED, () => {
            // Luker can emit MESSAGE_RECEIVED after unlocking the UI.
            // Keep its one-use receipt for that event, scoped to this round.
            receipts.finish();
            const wasBusy = session.busy; session.busy = false; session.status = '生成已结束';
            if (wasBusy && enabled) completionSound();
            if (wasBusy && enabled && activeId !== session.id) session.unreadCompletion = true;
            if (wasBusy && enabled) completionAlert(session);
            queueRender();
            if (wasBusy && enabled && activeId !== session.id) notify(`标签 ${[...sessions.keys()].indexOf(session.id) + 1}「${session.title}」的回复已完成，可以切回查看。`);
            saveAfterStreamError(session);
        }, session);
        // 宿主的 date_last_chat 不一定及时更新：收发消息时记下本机时间供“最近”排序。
        const touchRecent = () => { identity(session); const avatar = session.avatar || session.targetAvatar; if (avatar) recentChatTimes.set(avatar, Date.now()); };
        on(c.eventSource, events.MESSAGE_SENT, touchRecent, session);
        on(c.eventSource, events.MESSAGE_RECEIVED, touchRecent, session);
        on(c.eventSource, events.GENERATION_STOPPED, () => {
            receipts.end();
            // Native core can still be saving after STOPPED; isBusy also reads it.
            session.busy = false; session.status = '已停止'; queueRender();
        }, session);
        on(c.eventSource, events.MESSAGE_RECEIVED, index => {
            const message = ctx(w).chat?.[index];
            if (session.generationSeen && message && message.is_user === false && !message.is_system) {
                session.generationSeen = false;
                if (!receipts.consumed(index, message)) w.__TCT_MARK_CHAT_DIRTY__?.();
                queueRender();
            }
        }, session);
        on(c.eventSource, events.CHAT_CHANGED, () => { receipts.end(); session.generationSeen = false; identity(session); queueRender(); }, session);
        on(c.eventSource, events.CHAT_RENAMED, data => { library.rename(data); identity(session); queueRender(); }, session);
        const capture = e => {
            if (!enabled || !session.ready || !appReady) return;
            // Leave history management, pinning and batch selection to SillyTavern.
            if (e.target?.closest?.('.renameChatButton, .exportChatButton, .exportRawChatButton, .PastChat_cross, .chatActions, .bulk_select_checkbox, .group_overlay_mode_select')) return;
            const recent = e.target?.closest?.('.recentChat[data-avatar][data-file]');
            if (recent?.dataset.avatar && recent.dataset.file) {
                if (session === main && sessions.size === 1 && !session.avatar) return;
                e.preventDefault(); e.stopImmediatePropagation();
                void openCharacter(recent.dataset.avatar, recent.dataset.file);
                return;
            }
            if (e.target?.closest?.('#newChatFromManageScreenButton, #option_start_new_chat') && session.avatar && !ctx(w).groupId) {
                e.preventDefault(); e.stopImmediatePropagation();
                if (!w.confirm('为「' + session.title + '」新开一个对话标签？当前聊天和草稿会保留。')) return;
                const options = w.document.getElementById('options');
                if (options) options.style.display = 'none';
                w.document.getElementById('select_chat_cross')?.click();
                void openCharacter(session.avatar, null, true);
                return;
            }
            const history = e.target?.closest?.('.select_chat_block[file_name]');
            if (history) {
                identity(session);
                const chat = history.getAttribute('file_name')?.replace(/\.jsonl$/i, '');
                if (!chat || !session.avatar || ctx(w).groupId) return;
                e.preventDefault(); e.stopImmediatePropagation();
                w.document.getElementById('select_chat_cross')?.click();
                // Different histories keep separate native documents and drafts.
                void openCharacter(session.avatar, chat);
                return;
            }
            const target = e.target?.closest?.('.character_select[data-chid], .character_select[chid]');
            if (target) {
                if (w.document.getElementById('rm_print_characters_block')?.classList.contains('group_overlay_mode_select')) return;
                const char = ctx(w).characters[Number(target.dataset.chid ?? target.getAttribute('chid'))];
                if (!char?.avatar) return;
                identity(session);
                if (char.avatar === session.avatar) return;
                if (session === main && sessions.size === 1 && !session.avatar && !isBusy(session)) return;
                e.preventDefault(); e.stopImmediatePropagation();
                void openCharacter(char.avatar);
            } else if (e.target?.closest?.('.group_select, .recentChat.group') && sessions.size > 1) {
                e.preventDefault(); e.stopImmediatePropagation();
                notify('群聊使用酒馆原生模式，请先退出并行或关闭副窗口。');
            }
        };
        w.addEventListener('click', capture, true);
        session.cleanups.push(() => w.removeEventListener('click', capture, true));
        // Read-only access to native busy/save state, imported in that document's realm.
        const core = w.document.createElement('script'); core.type = 'module';
        core.textContent = `import * as core from ${JSON.stringify(new URL('script.js', host.location.href).href)}; window.__TCT_CORE__ = core; if (typeof core.getLastLukerGenerationIdForApi === 'function') { Promise.all([import(${JSON.stringify(new URL('scripts/openai.js', host.location.href).href)}).catch(() => null), import(${JSON.stringify(new URL('scripts/ws-delivery.js', host.location.href).href)}).catch(() => null)]).then(([oai, ws]) => { window.__TCT_LUKER_PERSISTED__ = () => { try { const c = window.SillyTavern?.getContext?.(); if (c?.mainApi === 'openai' && typeof oai?.isLastOpenAIReplyPersistedByServer === 'function' && oai.isLastOpenAIReplyPersistedByServer()) return true; const id = core.getLastLukerGenerationIdForApi?.(); return !!(id && ws?.getLukerResponseMeta?.(null, id)?.persisted === true); } catch { return false; } }; }); }`;
        w.document.head.append(core);
        session.cleanups.push(() => { core.remove(); delete w.__TCT_LUKER_PERSISTED__; });
    }
    // 流式中途出错时酒馆不保存，半截回复会一直标着“待保存”。收尾后按原生方式补存一次。
    function saveAfterStreamError(session) {
        host.setTimeout(() => {
            if (disposed || sessions.get(session.id) !== session) return;
            const core = session.win?.__TCT_CORE__;
            if (!core?.streamingProcessor?.isStopped || core.is_send_press || core.isChatSaving || !saveProtection(session)?.writeFailed) return;
            if (typeof core.saveChatConditional !== 'function') return;
            void Promise.resolve(core.saveChatConditional()).catch(() => {}).finally(queueRender);
        }, 500);
    }
    async function stopSession(session) {
        if (disposed || sessions.get(session.id) !== session) return;
        session.status = '正在停止'; queueRender();
        try { await ctx(session.win).stopGeneration(); if (!disposed && sessions.get(session.id) === session) { session.status = isGenerating(session) ? '正在停止' : '已停止'; queueRender(); } }
        catch (error) { notify(`停止失败：${shortError(error)}`); }
    }
    async function retrySessionSave(session) {
        if (disposed || sessions.get(session.id) !== session || session.retryingSave || isGenerating(session)) return;
        const protection = saveProtection(session);
        if (protection?.pendingWrites || session.win?.__TCT_CORE__?.isChatSaving === true) return notify('保存仍在进行，请稍后重试。');
        const saveChat = session.win?.__TCT_CORE__?.saveChat;
        if (typeof saveChat !== 'function') return notify('宿主没有导出原生保存接口，请在此窗口另存回复或通过宿主重新保存。');
        session.retryingSave = true; render();
        try {
            // No arguments: valid for both the old positional and new object signatures.
            await saveChat();
            if (!disposed && sessions.get(session.id) === session) notify(protection?.writeFailed ? '保存仍未成功，请保留此窗口并另存回复后检查宿主错误。' : '聊天已通过原生接口重新保存。');
        } catch (error) { if (!disposed && sessions.get(session.id) === session) notify(`保存失败：${shortError(error)}`); }
        finally { session.retryingSave = false; if (!disposed && sessions.get(session.id) === session) render(); }
    }
    function closeSession(session, draftsConfirmed = false) {
        if (host.__TCT_BRANCH__) return notify('请等待分支保存完成。');
        if (session.id === 'main' || sessions.get(session.id) !== session) return;
        if (editingMessage(session)) return notify('请先保存或取消这个标签里正在编辑的消息。');
        if (saveProtection(session)?.writeFailed) return notify('此窗口的聊天尚未成功保存，回复仍保留在窗口中。请重试原生保存或另存回复，保存成功后再关闭。');
        if (isBusy(session) || session.retryingSave) return notify('请先停止或等待这个角色生成、保存结束。');
        identity(session);
        if (session.ready) {
            const input = session.win.document.querySelector('#send_textarea');
            if (input?.value && !draftsConfirmed && !host.confirm('这个会话还有未发送的草稿。仍然关闭？')) return;
        }
        if (activeId === session.id) {
            const all = [...sessions.values()];
            const index = all.indexOf(session);
            const source = session.ready && ctx(session.win).chatMetadata?.main_chat;
            const parent = source && all.find(s => s !== session && s.ready && s.avatar === session.avatar && s.chatId === source);
            const nearby = parent || all.slice(index + 1).find(s => s.ready) || all.slice(0, index).reverse().find(s => s.ready);
            setActive(nearby?.id || 'main');
        }
        if (requestedId === session.id) requestedId = null;
        if (controlsId === session.id) controlsId = null;
        host.clearTimeout(session.timeout);
        session.finishBoot?.();
        sessions.delete(session.id);
        releaseFrame(session);
        render();
    }
    function setEnabled(value) {
        if (!!value === enabled) return true;
        if (!value) return endParallel();
        if (!appReady) { notify('酒馆还在初始化，请稍后再试。'); return false; }
        if (ctx(host).groupId) { notify('并行支持单角色聊天，请先打开一个角色。'); return false; }
        enabled = true;
        saveEnabled();
        render();
        return true;
    }
    function saveEnabled() {
        if (host.__TCT_EXTENSION_CONFIG__) host.__TCT_EXTENSION_CONFIG__.parallelEnabled = enabled;
        host.__TCT_SETTINGS_BRIDGE__?.persist?.();
        host.dispatchEvent(new host.CustomEvent('tct-parallel-enabled', { detail: enabled }));
    }
    function endParallel() {
        if (host.__TCT_BRANCH__) { notify('请等待分支保存完成。'); return false; }
        if ([...sessions.values()].some(s => isBusy(s) || s.retryingSave)) { notify('还有角色在生成或保存。请等待完成，或先分别停止。'); return false; }
        const children = [...sessions.values()].filter(s => s !== main);
        if (children.some(editingMessage)) { notify('请先保存或取消其他标签里正在编辑的消息。'); return false; }
        const drafts = children.filter(s => s.ready && s.win?.document.getElementById('send_textarea')?.value);
        if (drafts.length && !host.confirm('有 ' + drafts.length + ' 个副窗口含未发送的草稿。确定丢弃这些草稿并退出并行？')) return false;
        if (activeId !== 'main') setActive('main');
        for (const s of children) closeSession(s, true);
        if (sessions.size > 1) return false;
        enabled = false; saveEnabled(); setActive('main'); panelOpen = false; pickerOpen = false; menuOpen = false; render();
        notify('已关闭标签栏，可在「扩展设置 → 酒馆优化」重新开启。');
        return true;
    }

    async function loadHTML(signal) {
        if (!appHTML) appHTML = (async () => {
            const url = new URL(host.location.href); url.hash = ''; url.search = '';
            const res = await host.fetch(url.href, { credentials: 'same-origin', signal });
            if (!res.ok) throw new Error(`无法读取酒馆页面（HTTP ${res.status}）`);
            const html = await res.text();
            if (!/<html[\s>]/i.test(html) || !/script/i.test(html)) throw new Error('宿主没有返回酒馆页面 HTML');
            return html;
        })().catch(error => { appHTML = null; throw error; });
        return appHTML;
    }

    // This prelude executes BEFORE native scripts in each child document. It uses the
    // existing TT bridge, retains native stream parsing, and isolates settings.
    function childPrelude(id, avatar, baseURL, protectExisting, isolateParent) {
        const parentHost = window.parent;
        window.__TCT_CHILD_ID__ = id;
        // 本插件自己用这份引用找主页面；下面隔离后 window.parent 不再指向主页面。
        Object.defineProperty(window, '__TCT_HOST__', { value: parentHost });
        // Luker restores and debounces the draft through one account-wide
        // localStorage key. Keep that key private to this iframe from the
        // first script onward. All other keys and the host are untouched.
        if (parentHost.Luker) {
            const key = parentHost.__TCT_SETTINGS_BRIDGE__?.inputKey;
            if (key) {
                const prototype = window.Storage.prototype;
                let draft = null;
                for (const method of ['getItem', 'setItem', 'removeItem']) {
                    const original = prototype[method];
                    prototype[method] = function (name, value) {
                        if (this !== window.localStorage || name !== key) return original.apply(this, arguments);
                        if (method === 'getItem') return draft;
                        draft = method === 'setItem' ? String(value) : null;
                    };
                }
            }
        }
        // 让副窗口在其他扩展和酒馆助手脚本眼里就是顶层页面：它们沿 parent 往上找“最外层窗口”时
        // 停在本副窗口，不再越过它挂到主页面上（例如幻想·数据库：多个副窗口抢同一个菜单和界面，只剩一套可用）。
        // window.top 浏览器不允许改，仍指向主页面。
        if (isolateParent) {
            try { Object.defineProperty(window, 'parent', { value: window, writable: true, configurable: true }); } catch {}
        }
        const trace = window.__TCT_BOOT_TRACE__ = { requests: [], resourceErrors: {} };
        trace.parentIsolated = window.parent === window;
        trace.chatProtection = { existingHistory: !!protectExisting, blockedWrites: 0, verified: false, pendingWrites: 0, writeFailed: false };
        const failedWrites = new Set();
        const writeVersions = new Map();
        let nativeCommitVersion;
        const currentChatKey = () => {
            try { const c = window.SillyTavern.getContext(); return JSON.stringify([c.characters[c.characterId]?.avatar, String(c.chatId || c.getCurrentChatId?.() || '').replace(/\.jsonl$/i, '')]); } catch { return '(boot)'; }
        };
        window.__TCT_MARK_CHAT_DIRTY__ = () => {
            const key = currentChatKey();
            writeVersions.set(key, (writeVersions.get(key) || 0) + 1);
            failedWrites.add(key); trace.chatProtection.writeFailed = true;
        };
        window.__TCT_CHAT_WRITE_READY__ = !protectExisting;
        const guardChatWrite = () => {
            if (!parentHost.__TAVERN_OPTIMIZER__?.ownsChild?.(window, id)) {
                trace.chatProtection.blockedWrites++;
                throw new Error('副窗口已关闭，已阻止晚到的聊天写入。');
            }
            if (window.__TCT_CHAT_WRITE_READY__ && window.SillyTavern?.getContext) {
                const c = window.SillyTavern.getContext();
                const chat = c.chatId || c.getCurrentChatId?.();
                const ownerAvatar = c.characters[c.characterId]?.avatar;
                if (chat && ownerAvatar && !parentHost.__TAVERN_OPTIMIZER__?.ownsChat?.(window, id, ownerAvatar, chat)) {
                    failedWrites.add(currentChatKey()); trace.chatProtection.writeFailed = true;
                    trace.chatProtection.blockedWrites++;
                    throw new Error('这份聊天已在另一个窗口打开，已阻止重复写入。请保留回复，关闭冲突窗口后重试保存。');
                }
            }
            if (window.__TCT_CHAT_WRITE_READY__) return;
            trace.chatProtection.blockedWrites++;
            throw new Error('历史聊天尚未验证，已阻止副窗口写入。请关闭此副窗口后重试，不要在空白对话中继续生成。');
        };
        // TT's focus keeper uses instanceof. Host iframe integrations can expose
        // constructors from another realm, or adopt real elements from one.
        // Keep this child realm's constructor and use the native DOM getter as
        // the brand check. A DIV or a tagName-shaped object must still fail.
        const NativeTextarea = window.HTMLTextAreaElement;
        const inputCompat = trace.inputCompat = { installed: false, constructorWrites: 0, foreignNodeMatches: 0, types: {} };
        if (parentHost.__TAURITAVERN__ || parentHost.__TAURI_RUNNING__) {
            const nativeInstance = Function.prototype[Symbol.hasInstance];
            // Each getter performs the browser's native interface brand check.
            // No tag-name duck typing, prototype rewriting or parent mutation.
            const brands = { Node: 'nodeType', Element: 'tagName', HTMLElement: 'title',
                HTMLTextAreaElement: 'value', HTMLInputElement: 'value', HTMLSelectElement: 'selectedIndex',
                HTMLOptionElement: 'selected', HTMLButtonElement: 'disabled', HTMLFormElement: 'name',
                HTMLDivElement: 'align', HTMLDialogElement: 'open', HTMLIFrameElement: 'name',
                HTMLImageElement: 'alt', HTMLAnchorElement: 'target', HTMLLabelElement: 'htmlFor',
                HTMLCanvasElement: 'width', HTMLVideoElement: 'videoWidth', HTMLMediaElement: 'paused',
                CharacterData: 'data', Document: 'documentElement', SVGElement: 'ownerSVGElement' };
            for (const [name, property] of Object.entries(brands)) {
                const Ctor = window[name];
                const getter = Ctor && Object.getOwnPropertyDescriptor(Ctor.prototype, property)?.get;
                if (!getter) continue;
                try {
                    const stats = inputCompat.types[name] = { matches: 0, writes: 0 };
                    Object.defineProperty(Ctor, Symbol.hasInstance, { configurable: true, value(value) {
                        if (nativeInstance.call(this, value)) return true;
                        if (this !== Ctor) return false;
                        try {
                            getter.call(value);
                            if (value !== document && value.ownerDocument !== document) return false;
                            stats.matches++; inputCompat.foreignNodeMatches++;
                            return true;
                        } catch { return false; }
                    } });
                    Object.defineProperty(window, name, { configurable: true,
                        get: () => Ctor,
                        set: value => { if (value !== Ctor) { stats.writes++; inputCompat.constructorWrites++; } } });
                } catch { delete inputCompat.types[name]; }
            }
            inputCompat.installed = !!inputCompat.types.HTMLTextAreaElement && !!inputCompat.types.HTMLElement;
        }
        // Structural facts only. Never retain input values, HTML, or chat text.
        const inputState = () => {
            const input = document.querySelector('#send_textarea');
            return { count: document.querySelectorAll('#send_textarea').length,
                tag: input?.tagName || null, localTextarea: input instanceof HTMLTextAreaElement,
                originalPrototypeMatch: Function.prototype[Symbol.hasInstance].call(NativeTextarea, input),
                originalConstructorActive: window.HTMLTextAreaElement === NativeTextarea,
                connected: !!input?.isConnected, documentReady: document.readyState };
        };
        window.__TCT_INPUT_STATE__ = inputState;
        document.addEventListener('DOMContentLoaded', () => { trace.inputAtDOMContentLoaded = inputState(); }, { once: true });
        const report = (phase, issue) => parentHost.__TAVERN_OPTIMIZER__?.reportChild(window, id, phase, issue);
        function errorDetails(error, file, line, column) {
            const message = String(error?.message || '');
            const kind = /content security|unsafe-eval|unsafe-inline/i.test(message) ? 'CSP' : /fetch|network|load.*module/i.test(message) ? 'RESOURCE_OR_NETWORK' : /not defined/.test(message) ? 'UNDEFINED_GLOBAL' : /Cannot read|Cannot set|undefined|null/.test(message) ? 'MISSING_VALUE' : /not a function/.test(message) ? 'MISSING_FUNCTION' : 'RUNTIME_ERROR';
            const basename = value => { try { const part = new URL(value, baseURL).pathname.split('/').pop(); return /^[\w.-]+\.(?:m?js|html)$/.test(part) ? part : '(inline)'; } catch { return '(unknown)'; } };
            const frames = [...String(error?.stack || '').matchAll(/((?:https?|tauri|asset):\/\/[^\s)]+?):(\d+):(\d+)/g)].slice(0, 5).map(m => ({ file: basename(m[1]), line: Number(m[2]), column: Number(m[3]) }));
            const inputFailure = message === 'Expected #send_textarea to exist';
            if (inputFailure) trace.inputAtError = inputState();
            // 插件自己的写入保护抛出的错误单独标出，诊断里能分清是被拦下的保存还是宿主真的出错。
            const guarded = /已阻止(副窗口|晚到的|重复)写入/.test(message);
            return { name: String(error?.name || 'Error').slice(0, 60), kind: inputFailure ? 'CHAT_INPUT_MISSING' : guarded ? 'TCT_WRITE_BLOCKED' : kind,
                file: file ? basename(file) : null, line: Number(line) || null, column: Number(column) || null, frames };
        }
        report('子页面引导脚本已执行');
        window.addEventListener('error', e => {
            if (e.target?.tagName === 'SCRIPT') report('脚本资源加载失败', { ...errorDetails(null, e.target.src), kind: 'SCRIPT_LOAD_FAILED' });
            else if (e.target !== window) {
                const tag = e.target?.tagName || 'OTHER';
                trace.resourceErrors[tag] = (trace.resourceErrors[tag] || 0) + 1;
            } else if (e.error || e.message) report('子页面执行错误', errorDetails(e.error || { message: e.message }, e.filename, e.lineno, e.colno));
        }, true);
        window.addEventListener('unhandledrejection', e => report('子页面异步错误', errorDetails(e.reason)));
        const originalError = console.error.bind(console);
        console.error = (...args) => {
            const error = args.find(v => v && typeof v === 'object' && typeof v.message === 'string');
            report('子页面记录错误', error ? errorDetails(error) : { kind: 'CONSOLE_ERROR' });
            originalError(...args);
        };
        // Tauri does not consistently inject its JS API into same-origin frames.
        // Public Tauri functions keep their original callback registry in parent.
        const bridgeBytes = trace.bridgeBytes = { arrayBuffers: 0, uint8Arrays: 0 };
        function localizeBinary(value) {
            if (value instanceof ArrayBuffer || value instanceof Uint8Array) return value;
            // Keep IPC and callback ownership in the parent. Only the returned
            // byte value is copied into this realm for TT's instanceof checks.
            try {
                Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get.call(value);
                const copy = new Uint8Array(new Uint8Array(value));
                bridgeBytes.arrayBuffers++;
                return copy.buffer;
            } catch {}
            if (ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === '[object Uint8Array]') {
                const copy = new Uint8Array(value);
                bridgeBytes.uint8Arrays++;
                return copy;
            }
            return value;
        }
        if (parentHost.__TAURI__) {
            const api = parentHost.__TAURI__, core = api.core;
            if (typeof core?.invoke === 'function') {
                const childApi = Object.create(api), childCore = Object.create(core);
                Object.defineProperty(childCore, 'invoke', { value: async (...args) => {
                    const writesChat = /^(?:(?:begin|append|finish)_chat_commit|(?:save|write|append|truncate|delete|rename|commit)_(?:character_|group_)?chat(?:_|$))/.test(args[0]);
                    if (writesChat) guardChatWrite();
                    const writeKey = writesChat ? currentChatKey() : null;
                    let writeVersion = writeVersions.get(writeKey) || 0;
                    if (args[0] === 'begin_chat_commit') nativeCommitVersion = { key: writeKey, version: writeVersion };
                    if (args[0] === 'finish_chat_commit' && nativeCommitVersion?.key === writeKey) writeVersion = nativeCommitVersion.version;
                    if (writesChat) trace.chatProtection.pendingWrites++;
                    try {
                        const result = await (core.__tctChildInvoke ? core.__tctChildInvoke(...args) : core.invoke(...args));
                        if (writesChat && /^(?:finish_chat_commit|(?:save|write|commit)_(?:character_|group_)?chat(?:_|$))/.test(args[0])) {
                            if ((writeVersions.get(writeKey) || 0) === writeVersion) failedWrites.delete(writeKey);
                            trace.chatProtection.writeFailed = failedWrites.size > 0;
                            if (args[0] === 'finish_chat_commit') nativeCommitVersion = null;
                        }
                        return localizeBinary(result);
                    } catch (error) {
                        if (writesChat) { failedWrites.add(writeKey); trace.chatProtection.writeFailed = true; }
                        throw error;
                    } finally { if (writesChat) trace.chatProtection.pendingWrites--; }
                }, configurable: true });
                Object.defineProperty(childApi, 'core', { value: childCore, configurable: true });
                window.__TAURI__ = childApi;
            } else window.__TAURI__ = api;
        }
        if (parentHost.__TAURI_INTERNALS__) window.__TAURI_INTERNALS__ = parentHost.__TAURI_INTERNALS__;
        // 新版 TT 的宿主身份只注入顶层页面（window === window.top），副窗口拿不到会在启动时报错卡住。
        // 沿用主页面那份只读对象。
        if (parentHost.__TAURITAVERN_HOST__ && !window.__TAURITAVERN_HOST__) {
            try { Object.defineProperty(window, '__TAURITAVERN_HOST__', { value: parentHost.__TAURITAVERN_HOST__ }); } catch {}
        }
        const originalFetch = window.fetch.bind(window);
        const isTT = !!parentHost.__TAURITAVERN__ || !!parentHost.__TAURI_RUNNING__;
        let localRevision = null;
        // A host extension may wrap our fetch then assign it back. Mark the
        // options (not HTTP headers) so nested wrappers parse settings only once.
        const fetchPass = Symbol('tavern-optimizer-fetch-pass');
        const wrapFetch = next => async (input, init = {}) => {
            if (init?.[fetchPass]) return next(input, init);
            init = { ...init, [fetchPass]: true };
            const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url, baseURL);
            const method = String(init.method || input?.method || 'GET').toUpperCase();
            const chatWrite = url.origin === new URL(baseURL).origin && method !== 'GET' && /\/api\/chats\/(save|save-metadata|append|patch|meta(?:\/patch)?|rename|delete)$/.test(url.pathname);
            if (chatWrite) guardChatWrite();
            if (chatWrite) init.__tctChildWrite = true;
            let writeKey = chatWrite ? currentChatKey() : null;
            let branchSave = false, verifyWrite = null;
            if (chatWrite && typeof init.body === 'string') {
                let payload; try { payload = JSON.parse(init.body); } catch {}
                const source = parentHost.__TCT_BRANCH__;
                branchSave = source?.win === window && source.matches(payload);
                if (!branchSave) verifyWrite = window.__TCT_OBSERVE_CHAT_WRITE__?.(url.pathname, payload);
                // Native history actions may target a sibling's file instead
                // of the chat currently displayed in this child document.
                const edited = payload?.original_file || payload?.chatfile;
                if (edited && !payload.is_group && !parentHost.__TAVERN_OPTIMIZER__?.ownsChat?.(window, id, payload.avatar_url, edited)) {
                    trace.chatProtection.blockedWrites++;
                    parentHost.__TAVERN_OPTIMIZER__?.notifyConflict?.();
                    return new Response(JSON.stringify({ error: true }), { status: 409, headers: { 'Content-Type': 'application/json' } });
                }
                if (payload?.file_name) writeKey = JSON.stringify([payload.avatar_url || avatar, String(payload.file_name).replace(/\.jsonl$/i, '')]);
                if (payload?.file_name && !parentHost.__TAVERN_OPTIMIZER__?.ownsChat?.(window, id, payload.avatar_url, payload.file_name)) {
                    trace.chatProtection.blockedWrites++;
                    failedWrites.add(writeKey); trace.chatProtection.writeFailed = true;
                    throw new Error('同一角色的这份聊天已在另一个窗口打开，已阻止重复写入。请保留此窗口的回复，关闭冲突窗口后重试保存。');
                }
            }
            if (url.origin === new URL(baseURL).origin && url.pathname.endsWith('/csrf-token')) {
                const headers = parentHost.SillyTavern?.getContext()?.getRequestHeaders?.();
                const token = headers && new Headers(headers).get('x-csrf-token');
                if (token) return new Response(JSON.stringify({ token }), { headers: { 'Content-Type': 'application/json' } });
            }
            if (url.origin === new URL(baseURL).origin && /\/api\/settings\/(save|patch)$/.test(url.pathname) && method === 'POST') {
                return new Response(JSON.stringify({ result: 'ok', ...(localRevision || {}) }), { headers: { 'Content-Type': 'application/json' } });
            }
            // Only route names and status/timing are retained: never bodies, query
            // strings, headers, API addresses or user filenames.
            let request = null;
            if (!window.__TCT_BOOT_DONE__ && url.origin === new URL(baseURL).origin) {
                const match = url.pathname.match(/^\/api\/(settings|secrets|extensions|presets|characters|backgrounds|avatars|tokenizers|worldinfo|chats|users)\/([a-z-]+)$/);
                const route = match ? `/api/${match[1]}/${match[2]}` : ['/version','/csrf-token'].includes(url.pathname) ? url.pathname : '(other local resource)';
                if (route !== '(other local resource)' && trace.requests.length >= 80) { const i = trace.requests.findIndex(r => r.state !== 'pending'); if (i >= 0) trace.requests.splice(i, 1); }
                if (route !== '(other local resource)' && trace.requests.length < 80) { request = { route, state: 'pending', started: Date.now() }; trace.requests.push(request); }
            }
            let response;
            const writeVersion = writeVersions.get(writeKey) || 0;
            if (chatWrite) trace.chatProtection.pendingWrites++;
            try {
                response = branchSave ? await parentHost.__TCT_BRANCH__.recordSave(init, options => next(input, options)) : await next(input, init);
                if (chatWrite && !branchSave) {
                    if (!response.ok || (verifyWrite && !await verifyWrite(response))) failedWrites.add(writeKey);
                    else if (/\/api\/chats\/(save|append|patch)$/.test(url.pathname) && (writeVersions.get(writeKey) || 0) === writeVersion) failedWrites.delete(writeKey);
                    trace.chatProtection.writeFailed = failedWrites.size > 0;
                }
                if (request) { request.state = 'responded'; request.status = response.status; request.elapsedMs = Date.now() - request.started; }
            }
            catch (error) { if (chatWrite && !branchSave) { failedWrites.add(writeKey); trace.chatProtection.writeFailed = true; } if (request) { request.state = 'rejected'; request.elapsedMs = Date.now() - request.started; } throw error; }
            finally { if (chatWrite) trace.chatProtection.pendingWrites--; }
            if (url.origin === new URL(baseURL).origin && /\/api\/settings\/(get|bootstrap)$/.test(url.pathname) && response.ok) {
                const payload = await response.clone().json();
                if (payload.hash_algorithm && payload.settings_hash) localRevision = { hash_algorithm: payload.hash_algorithm, settings_hash: payload.settings_hash };
                else if (payload.tauritavern_settings_revision) localRevision = payload.tauritavern_settings_revision;
                if (typeof payload.settings === 'string') {
                    const settings = JSON.parse(payload.settings);
                    // Open the verified target explicitly after APP_READY, rather
                    // than letting startup silently load/create a stale chat.
                    settings.active_character = null; settings.active_group = null;
                    // Native input recovery is account-wide and would paste the
                    // same draft into every freshly mounted child.
                    if (settings.power_user) settings.power_user.restore_user_input = false;
                    payload.settings = JSON.stringify(settings);
                    return new Response(JSON.stringify(payload), { status: response.status, headers: { 'Content-Type': 'application/json' } });
                }
            }
            return response;
        };
        // Keep settings isolation when the host installs its supported fetch patch.
        let settingsFetch = wrapFetch(isTT ? parentHost.fetch.bind(parentHost) : originalFetch);
        Object.defineProperty(window, 'fetch', { configurable: true, get: () => settingsFetch, set: next => { if (next !== settingsFetch) settingsFetch = wrapFetch(next); } });
        const timer = setInterval(() => {
            if (!window.SillyTavern?.getContext) return;
            if (parentHost.__TAVERN_OPTIMIZER__?.attachChild(window, id)) clearInterval(timer);
        }, 50);
        window.addEventListener('pagehide', () => clearInterval(timer), { once: true });
    }

    async function openCharacter(avatar, chatName = null, fresh = false) {
        if (!enabled || disposed) return;
        if (host.__TCT_BRANCH__) return notify('请等待分支保存完成。');
        const character = ctx(host).characters.find(c => c?.avatar === avatar);
        if (!character) return notify('主页面没有找到这个角色，请先刷新角色列表。');
        const targetChat = fresh ? newChatName(ctx(host), character) : (chatName ? String(chatName).replace(/\.jsonl$/i, '') : null);
        const preferred = String(character.chat || '').replace(/\.jsonl$/i, '');
        for (const s of sessions.values()) {
            identity(s);
            if ((s.avatar || s.targetAvatar) !== avatar || s.released) continue;
            const known = s.chatId || s.targetChat;
            if (targetChat ? known === targetChat : (!known || !preferred || known === preferred)) { setActive(s.id); return; }
        }
        // 允许连续添加：新卡先占位，等前一个副窗口启动完再开始启动（避免同时启动导致内存峰值和弹窗冲突）。
        const queued = [...sessions.values()].some(s => s.id !== 'main' && !s.ready && !s.error);
        const id = `session-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        const s = { id, win: null, frame: null, ready: false, busy: false, status: '正在载入…', title: character.name, avatar: null, targetAvatar: avatar, targetChat, cleanups: [] };
        if (host.__TCT_EXTENSION_CONFIG__?.connectMatchingApi === true) s.sourceId = activeId;
        // Reserve before awaiting, so fast double clicks cannot create duplicates.
        const previous = bootQueue;
        const done = new Promise(resolve => { s.finishBoot = resolve; });
        bootQueue = previous.then(() => done);
        s.queued = queued;
        if (queued) s.status = '排队中…';
        sessions.set(id, s); requestedId = id;
        panelOpen = false;
        pickerOpen = false; render();
        recordPageStage('开始打开副窗口');
        try {
            // Only document boot is serialized. Ready windows continue generating
            // concurrently. Closing a queued window must not let later ones overtake.
            await previous;
            if (disposed || sessions.get(id) !== s) return;
            s.queued = false; s.status = '正在载入…'; queueRender();
            // A stalled history or HTML fetch must not hold the whole queue.
            const boot = new host.AbortController();
            s.cleanups.push(() => boot.abort());
            armLoadWarning(s);
            s.phase = '确认已有聊天记录';
            const historyResponse = await host.fetch(new URL('api/characters/chats', host.location.href).href, {
                signal: boot.signal,
                method: 'POST', headers: ctx(host).getRequestHeaders(), body: JSON.stringify({ avatar_url: avatar, ch_name: character.name }),
            });
            if (disposed || s.error || sessions.get(id) !== s) return;
            if (!historyResponse.ok) throw new Error('无法确认历史聊天，已停止打开副窗口，以免误建新档。');
            const history = await historyResponse.json();
            if (disposed || s.error || sessions.get(id) !== s) return;
            // 角色还没有任何聊天文件时，酒馆返回 { error: true }（原生前端按空列表处理）。
            // 用宿主统计的聊天大小和最后聊天时间核对，确实没有聊天才按新聊天打开；否则仍停止，以免误建新档。
            const noChats = isEmptyHistory(history, character);
            if (!noChats && (!history || typeof history !== 'object' || history.error)) throw new Error('聊天列表读取失败（该角色已有聊天记录），已停止打开副窗口，以免误建新档。请稍后重试。');
            const entries = noChats ? [] : Object.values(history);
            const chats = entries.filter(c => c && typeof c.file_name === 'string');
            if (entries.length !== chats.length) throw new Error('无法识别聊天列表，已停止打开，未创建新档。');
            const fileName = c => c.file_name.replace(/\.jsonl$/i, '');
            if (fresh && chats.some(c => fileName(c) === targetChat)) throw new Error('新聊天名称已被占用，请重试。');
            if (!fresh && targetChat && !chats.some(c => fileName(c) === targetChat)) throw new Error('指定聊天已不在历史列表中，已停止打开，未创建新档。');
            const times = new Map(chats.map(c => [c, historyTime(c)]));
            const latest = [...chats].sort((a, b) => times.get(b) - times.get(a));
            // “最近聊天”优先用宿主记录的当前聊天（文件名只是创建时间），找不到再按时间。
            const chosen = targetChat ? chats.find(c => fileName(c) === targetChat)
                : (preferred && chats.find(c => fileName(c) === preferred)) || latest[0];
            s.targetChat = fresh ? targetChat : chosen ? fileName(chosen) : null;
            s.existingHistory = !!chosen;
            s.expectedMessages = Number(chosen?.chat_items) || 0;
            for (const other of sessions.values()) {
                if (other === s || other.released || (other.avatar || other.targetAvatar) !== avatar) continue;
                if (s.targetChat && (other.chatId || other.targetChat) === s.targetChat) {
                    const focus = requestedId === id;
                    closeSession(s);
                    if (focus) setActive(other.id);
                    return;
                }
            }
            s.phase = '读取宿主 HTML';
            recordPageStage('读取副窗口页面');
            const html = await loadHTML(boot.signal);
            if (disposed || s.error || sessions.get(id) !== s) return;
            s.phase = 'HTML 已读取，准备子页面';
            const parsed = new host.DOMParser().parseFromString(html, 'text/html');
            s.sourceInput = { count: parsed.querySelectorAll('#send_textarea').length,
                tag: parsed.querySelector('#send_textarea')?.tagName || null };
            if (s.sourceInput.count !== 1 || s.sourceInput.tag !== 'TEXTAREA') {
                appHTML = null;
                throw new Error('读取的宿主页面缺少唯一的聊天输入框，已停止启动副窗口。请复制诊断。');
            }
            parsed.querySelectorAll('base').forEach(n => n.remove());
            const base = parsed.createElement('base'); base.href = host.location.href;
            const bootstrap = parsed.createElement('script');
            bootstrap.textContent = `(${childPrelude.toString()})(${JSON.stringify(id)},${JSON.stringify(avatar)},${JSON.stringify(host.location.href)},${s.existingHistory},${host.__TCT_EXTENSION_CONFIG__?.isolateChildParent !== false});`.replace(/<\/script/gi, '<\\/script');
            parsed.head.prepend(bootstrap); parsed.head.prepend(base);
            const frame = element('iframe', 'tct-frame tct-hidden'); frame.title = `并行角色：${character.name}`;
            frame.name = `tct-${id}`; frame.id = `tct-frame-${id}`;
            frame.dataset.ttMobileSurface = 'viewport-host'; frame.setAttribute('aria-hidden', 'true');
            s.frame = frame;
            s.cleanups.push(() => frame.contentWindow?.__TCT_SETTINGS_DISPOSE__?.());
            shell.append(frame);
            recordPageStage('初始化副窗口');
            layoutSessions(); sessionSizer?.observe(frame);
            // Unlike srcdoc, document.open() from the host realm gives this
            // document the actual app URL. TT and ST use location.origin/href.
            // Only the HTML fetched from this user's own host is evaluated.
            const writer = doc.createElement('script');
            const pageHTML = '<!DOCTYPE html>\n' + parsed.documentElement.outerHTML;
            // Only the child document boot requires a script in the host realm.

            writer.textContent = `{
                const f = document.getElementById(${JSON.stringify(frame.id)});
                f.contentDocument.open();
                f.contentDocument.write(${JSON.stringify(pageHTML)});
                f.contentDocument.close();
                f.dataset.tctBootWritten = 'yes';
            }`;
            doc.head.append(writer); writer.remove();
            recordPageStage('副窗口页面已写入');
            if (frame.dataset.tctBootWritten !== 'yes') throw new Error('宿主阻止了子会话启动脚本。并行面板可用，但此环境暂不能打开并行会话。');
            // 副窗口自行重载后是没有引导脚本保护的原生页面：标记失败并释放。
            // iframe 的 WindowProxy 跨导航保持不变，因此以引导标记判断，而非比较 contentWindow。
            const reloaded = () => {
                if (disposed || sessions.get(id) !== s || s.released) return;
                let marked = false;
                try { marked = frame.contentWindow?.__TCT_CHILD_ID__ === id && (!s.win || frame.contentWindow === s.win); } catch {}
                if (!marked) markReloaded(s);
            };
            frame.addEventListener('load', reloaded);
            s.cleanups.push(() => frame.removeEventListener('load', reloaded));
            // 更早的信号：旧文档 pagehide 时新页面尚未执行脚本，立即释放可阻止原生页面启动。
            // 关闭/释放/卸载时 frame 已断开或已标记，不会误判。
            const childWin = frame.contentWindow;
            const leaving = () => host.setTimeout(() => { if (frame.isConnected) reloaded(); }, 0);
            try { childWin.addEventListener('pagehide', leaving); } catch {}
            s.cleanups.push(() => { try { childWin.removeEventListener('pagehide', leaving); } catch {} });
            const watch = host.setInterval(() => {
                if (s.ready || s.released || !sessions.has(id) || disposed) { host.clearInterval(watch); return; }
                try { attachChild(frame.contentWindow, id); revealStartupPopup(s); } catch {}
            }, 250);
            s.cleanups.push(() => host.clearInterval(watch));
        } catch (error) {
            if (disposed || s.error || sessions.get(id) !== s) return;
            recordPageStage('副窗口加载失败');
            failSession(s, shortError(error));
        }
    }

    // 失败的副窗口保留错误标签，释放 iframe 后不再允许写入。
    // 仍有未保存/保存中的写入时保留窗口，以免丢失回复。
    function failSession(s, message, status = '加载失败') {
        if (disposed || sessions.get(s.id) !== s) return;
        s.finishBoot?.();
        if (requestedId === s.id) requestedId = null;
        host.clearTimeout(s.timeout);
        s.ready = false; s.opening = false; s.needsConfirmation = false; s.lastStartupPopup = null; s.busy = false;
        s.status = status; s.error = message;
        const protection = saveProtection(s);
        if (!(protection?.writeFailed || protection?.pendingWrites > 0)) {
            s.released = true;
            // 延后移除：失败可能在子页面自己的调用栈里上报。
            host.setTimeout(() => releaseFrame(s), 0);
        }
        if (activeId === s.id) setActive('main');
        queueRender(); notify(message);
    }
    function releaseFrame(s) {
        for (const clean of s.cleanups.splice(0)) { try { clean(); } catch {} }
        const frame = s.frame; s.frame = null; s.win = null;
        if (frame) { sessionSizer?.unobserve(frame); frame.remove(); }
        if (!disposed) queueRender();
    }
    function markReloaded(s) {
        s.phase = '副窗口被重载';
        failSession(s, '窗口已重载，请关闭后重新打开', '窗口已重载');
    }
    function armLoadWarning(s) {
        host.clearTimeout(s.timeout);
        const pending = () => !disposed && sessions.get(s.id) === s && !s.ready && !s.error && !s.needsConfirmation;
        s.timeout = host.setTimeout(() => {
            if (!pending()) return;
            s.status = '加载较慢，仍在等待'; queueRender();
            // 超过 120 秒仍未就绪：判定失败并释放窗口，让排队的卡继续加载。
            s.timeout = host.setTimeout(() => {
                if (pending()) { s.phase = '加载超时'; failSession(s, '加载超时（超过 120 秒），已释放此窗口。请关闭此卡后重新打开。', '加载超时'); }
            }, 60000);
        }, 60000);
    }
    function revealStartupPopup(s) {
        if (s.ready || s.error) return;
        const w = s.frame?.contentWindow;
        if (!w) return;
        // Display native dialogs for the user to decide; never click approval.
        const popup = [...w.document.querySelectorAll('dialog[open]')].find(node => !node.querySelector('#loader'));
        if (popup) {
            if (!s.needsConfirmation) s.beforePopupPhase = s.phase;
            s.needsConfirmation = true; s.win = w;
            s.phase = '等待用户处理宿主弹窗'; s.status = '等待确认';
            host.clearTimeout(s.timeout);
            if (s.lastStartupPopup !== popup) {
                s.lastStartupPopup = popup;
                if (requestedId === s.id) setActive(s.id);
                else { queueRender(); notify('「' + s.title + '」需要确认，请切到它的标签处理。'); }
            }
        } else if (s.needsConfirmation) {
            s.needsConfirmation = false; s.lastStartupPopup = null;
            s.phase = s.beforePopupPhase || '继续加载角色'; s.status = '正在载入…';
            armLoadWarning(s); queueRender();
        }
    }

    function attachChild(w, id) {
        const s = sessions.get(id);
        if (!s || s.released || s.error || s.frame?.contentWindow !== w) return false;
        if (s.attached) return true;
        if (!w.SillyTavern?.getContext) return false;
        try {
            const c = ctx(w), events = c.eventTypes || c.event_types;
            if (!c.eventSource?.on || !events || typeof c.selectCharacterById !== 'function') return false;
            // Luker 2.10 assembles its bootstrap document from individual
            // settings fields. Configure the child before native autoload.
            if (host.Luker) {
                const configureChild = data => {
                    if (data) { data.active_character = null; data.active_group = null; }
                    const power = data?.power_user || ctx(w).powerUserSettings;
                    if (power) { power.auto_load_chat = false; power.restore_user_input = false; }
                };
                if (events.SETTINGS_LOADED_BEFORE) on(c.eventSource, events.SETTINGS_LOADED_BEFORE, configureChild, s);
                if (events.SETTINGS_LOADED) on(c.eventSource, events.SETTINGS_LOADED, () => configureChild(), s);
                configureChild();
            }
            s.win = w; s.phase = '已找到聊天上下文，等待 APP_READY';
            const ready = () => {
                if (s.opening || s.ready || disposed || sessions.get(id) !== s) return;
                s.opening = true;
                s.appReadyReceived = true;
                if (!s.error) s.status = '正在打开角色…';
                // Keep request diagnostics running through target chat loading.
                s.phase = 'APP_READY 已触发，正在打开目标角色';
                // Don't block native APP_READY dispatch with character navigation.
                host.setTimeout(async () => {
                    if (!sessions.has(id) || disposed || s.ready || s.released || s.error) return;
                    try {
                        const latest = ctx(w);
                        if (typeof latest.selectCharacterById !== 'function') throw new Error('当前版本缺少 selectCharacterById 接口');
                        const index = latest.characters.findIndex(c => c?.avatar === s.targetAvatar);
                        if (index < 0) throw new Error('子会话未找到目标角色');
                        // Fetch the full card before assigning its chat. Otherwise
                        // unshallowCharacter may replace our selection with the old file.
                        if (s.targetChat) {
                            await latest.unshallowCharacter?.(index);
                            if (disposed || sessions.get(id) !== s || s.released) return;
                            const character = ctx(w).characters[index];
                            if (character?.avatar !== s.targetAvatar || character.shallow) throw new Error('角色资料尚未加载完成，请重试。');
                            character.chat = s.targetChat;
                        }
                        await latest.selectCharacterById(index, s.targetChat ? { chatFile: s.targetChat } : {});
                        if (disposed || s.error || sessions.get(id) !== s) return;
                        const loaded = ctx(w);
                        if (loaded.characters[loaded.characterId]?.avatar !== s.targetAvatar) throw new Error('目标角色未成功打开，已保留原会话');
                        if (s.targetChat) {
                            const current = loaded.chatId || loaded.getCurrentChatId?.();
                            if (current !== s.targetChat) {
                                if (typeof loaded.openCharacterChat !== 'function') throw new Error('宿主缺少打开指定聊天记录的接口');
                                await loaded.openCharacterChat(s.targetChat);
                            }
                            const verified = ctx(w);
                            if ((verified.chatId || verified.getCurrentChatId?.()) !== s.targetChat) throw new Error('目标聊天记录未成功打开，请重试');
                        }
                        if (!sessions.has(id) || disposed || s.error) return;
                        if (s.existingHistory) {
                            const verified = ctx(w);
                            // 加载期间其他扩展（如在 CHAT_CHANGED 里存元数据）的写入已被拦下，没写进文件；
                            // 只要目标聊天完整载入就继续，内存里的改动会随下一次正常保存写入。
                            s.blockedBootWrites = w.__TCT_BOOT_TRACE__?.chatProtection?.blockedWrites || 0;
                            if (!Array.isArray(verified.chat) || verified.chat.length === 0 || (s.expectedMessages > 2 && verified.chat.length < 2)) {
                                throw new Error('已有聊天未完整载入，已保持写入保护，未允许空白对话覆盖历史。请复制诊断。');
                            }
                        }
                        w.__TCT_CHAT_WRITE_READY__ = true;
                        if (w.__TCT_BOOT_TRACE__?.chatProtection) w.__TCT_BOOT_TRACE__.chatProtection.verified = true;
                        w.__TCT_BOOT_DONE__ = true;
                        s.needsConfirmation = false; s.lastStartupPopup = null;
                        s.ready = true; s.phase = '就绪'; s.status = '待命'; s.error = null;
                        host.clearTimeout(s.timeout); attachSession(s);
                        s.finishBoot?.();
                        await s.profile?.ready;
                        if (!sessions.has(id) || disposed) return;
                        const from = sessions.get(s.sourceId)?.win;
                        if (from && host.__TCT_EXTENSION_CONFIG__?.connectMatchingApi === true && w.__TCT_CONNECT_MATCHING__) {
                            void w.__TCT_CONNECT_MATCHING__(from).catch(() => {
                                if (!disposed && sessions.has(id) && activeId === id) notify('新页面连接检查未完成，请在酒馆中手动连接。');
                            });
                        }
                        identity(s);
                        if (activeId === id || requestedId === id) setActive(id);
                        else queueRender();
                        recordPageStage('副窗口就绪');
                    } catch (error) { if (disposed || sessions.get(id) !== s) return; s.phase = '目标聊天读取失败'; failSession(s, shortError(error)); }
                }, 0);
            };
            on(c.eventSource, events.APP_INITIALIZED || 'app_initialized', () => { s.appInitializedReceived = true; s.phase = 'APP_INITIALIZED 已触发，等待启动收尾'; }, s);
            on(c.eventSource, events.APP_READY || 'app_ready', ready, s);
            s.attached = true; return true;
        } catch { s.phase = '聊天上下文尚未可用，等待重试'; return false; }
    }

    function reportChild(w, id, phase, issue) {
        const s = sessions.get(id);
        if (!s || s.frame?.contentWindow !== w) return;
        if (!issue) s.phase = String(phase).slice(0, 100);
        else {
            s.lastErrorPhase = String(phase).slice(0, 100);
            s.issues ||= [];
            if (s.issues.length < 15) s.issues.push(typeof issue === 'object' ? JSON.parse(JSON.stringify(issue)) : String(issue).slice(0, 100));
            if (!s.ready && !s.error && issue?.kind === 'CHAT_INPUT_MISSING') {
                s.phase = '输入框初始化失败';
                failSession(s, 'TT 初始化时未找到有效聊天输入框。请复制诊断，无需再等 60 秒。');
            }
        }
    }
    function childState(s) {
        try {
            const w = s.frame?.contentWindow;
            if (!w) return null;
            const rect = s.frame.getBoundingClientRect();
            const computed = host.getComputedStyle(s.frame);
            return { documentReady: w.document.readyState, prelude: !!w.__TCT_CHILD_ID__, tauriBridge: !!w.__TAURI__?.core?.invoke,
                hostABI: !!w.__TAURITAVERN__, sillyTavern: !!w.SillyTavern?.getContext,
                scriptCount: w.document.scripts.length, originMatches: w.location.origin === host.location.origin,
                input: w.__TCT_INPUT_STATE__?.() || null,
                boot: w.__TCT_BOOT_TRACE__ ? { parentIsolated: w.__TCT_BOOT_TRACE__.parentIsolated ?? null, resourceErrors: w.__TCT_BOOT_TRACE__.resourceErrors,
                    bridgeBytes: w.__TCT_BOOT_TRACE__.bridgeBytes || null,
                    chatProtection: w.__TCT_BOOT_TRACE__.chatProtection || null,
                    inputCompat: w.__TCT_BOOT_TRACE__.inputCompat || null,
                    inputAtDOMContentLoaded: w.__TCT_BOOT_TRACE__.inputAtDOMContentLoaded || null,
                    inputAtError: w.__TCT_BOOT_TRACE__.inputAtError || null,
                    requests: w.__TCT_BOOT_TRACE__.requests.map(r => ({ route: r.route, state: r.state, status: r.status ?? null, elapsedMs: r.elapsedMs ?? Date.now() - r.started })) } : null,
                view: { width: Math.round(rect.width), height: Math.round(rect.height), display: computed.display,
                    visibility: computed.visibility, hiddenClass: s.frame.classList.contains('tct-hidden'), inert: s.frame.inert,
                    containerWidth: Math.round(shell.getBoundingClientRect().width), containerHeight: Math.round(shell.getBoundingClientRect().height),
                    viewportWidth: Math.round(host.visualViewport?.width || host.innerWidth), viewportHeight: Math.round(host.visualViewport?.height || host.innerHeight) } };
        } catch { return { accessible: false }; }
    }
    function diagnostics() {
        return {
            script: 'Tavern Optimizer', version: VERSION,
            host: host.__TAURITAVERN__ || host.__TAURI_RUNNING__ ? 'TauriTavern' : 'SillyTavern / browser',
            platformABI: host.__TAURITAVERN__?.abiVersion ?? null,
            previousPageStage, enabled, appReady, activeSession: activeId, lastAction,
            sessions: [...sessions.values()].map(s => ({ id: s.id, ready: s.ready, busy: isBusy(s), generating: isGenerating(s), saving: isSaving(s), generationEventActive: !!s.busy, nativeGenerating: s.win?.__TCT_CORE__?.is_send_press === true, status: s.status, error: s.error || null, hasCore: !!s.win?.__TCT_CORE__, needsConfirmation: !!s.needsConfirmation, attached: !!s.attached, appInitializedReceived: !!s.appInitializedReceived, appReadyReceived: !!s.appReadyReceived, phase: s.phase || null, lastErrorPhase: s.lastErrorPhase || null, blockedBootWrites: s.blockedBootWrites || 0,sourceInput: s.sourceInput || null, issues: s.issues || [], child: childState(s) })),
            // Deliberately exclude prompts, messages, names, URLs and credentials.
            userAgent: host.navigator.userAgent,
        };
    }
    async function exportDiagnostics() {
        const text = JSON.stringify(diagnostics(), null, 2);
        pickerOpen = true; panelOpen = true; picker.replaceChildren();
        const row = element('div', 'tct-row');
        row.append(element('span', 'tct-heading', '诊断信息'), button('返回', () => { pickerOpen = false; render(); }));
        const status = element('p', 'tct-muted', '正在复制到剪贴板…');
        const area = element('textarea'); area.id = 'tct-diagnostic-text'; area.readOnly = true; area.value = text;
        area.setAttribute('aria-label', '可手动复制的诊断信息');
        area.style.cssText = 'box-sizing:border-box;width:calc(100% - 40px);height:220px;background:#f5f0ee;color:#61505a;border:1px solid #e0d4d8;border-radius:12px;padding:10px;font:12px/1.5 monospace;user-select:text';
        const copy = async () => {
            try {
                if (!host.navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
                await host.navigator.clipboard.writeText(text);
                status.textContent = '已复制到剪贴板，可以直接粘贴发给我。';
            } catch {
                area.focus(); area.select();
                let ok = false; try { ok = doc.execCommand('copy'); } catch {}
                status.textContent = ok ? '已复制到剪贴板，可以直接粘贴发给我。' : '自动复制未成功。请在下方长按全选复制，或按 Ctrl+C。';
            }
        };
        picker.append(row, status, area, button('再次复制', copy));
        render(); await copy();
    }
    function dispose() {
        if ([...sessions.values()].some(isBusy)) { notify('会话仍在生成、保存或保存失败，请完成保存后再卸载。'); return false; }
        disposed = true;
        for (const s of sessions.values()) { host.clearTimeout(s.timeout); s.finishBoot?.(); for (const clean of s.cleanups) clean(); s.frame?.remove(); }
        for (const clean of teardown) clean();
        shell.remove();
        delete host[KEY]; return true;
    }
    host[KEY] = {
        version: VERSION, attachChild, reportChild, diagnostics, dispose,
        mode: 'multi-window',
        setEnabled, isEnabled: () => enabled, refreshTabs,
        notify, openBranch: openCharacter,
        canBranch(win) {
            const s = sessions.get(activeId);
            return !disposed && enabled && appReady && s?.win === win && s.ready && !isBusy(s) && !s.profile?.blocked;
        },
        notifyConflict: () => notify('这份聊天正在另一个标签中打开，请先关闭对应标签再改名或删除。'),
        ownsChild: (w, id) => !disposed && !sessions.get(id)?.released && sessions.get(id)?.win === w && sessions.get(id)?.frame?.contentWindow === w,
        ownsChat: (w, id, avatar, chat) => {
            const session = sessions.get(id);
            if (disposed || session?.released || session?.win !== w) return false;
            const ownerAvatar = avatar || session.avatar || session.targetAvatar;
            return ![...sessions.values()].some(other => {
                if (other === session || other.released) return false;
                identity(other);
                return (other.avatar || other.targetAvatar) === ownerAvatar && (other.chatId || other.targetChat) === String(chat).replace(/\.jsonl$/i, '');
            });
        },
        canReload: () => !host.__TCT_BRANCH__ && [...sessions.values()].every(s => {
            // 已失败且没有待保存内容的卡不再阻止刷新。
            if (s.error && !s.ready && !isBusy(s)) return true;
            if (!s.ready || isBusy(s) || s.profile?.blocked) return false;
            try { return !s.win?.document.querySelector('#send_textarea')?.value && !editingMessage(s); } catch { return false; }
        }),
        setNightMode,
        getActiveWindow: () => sessions.get(activeId)?.win || host,
        openTabs() {
            return [...sessions.values()].filter(s => s.ready && s.avatar && s.chatId).map(s => ({
                avatar: s.avatar, chatId: s.chatId, selected: s.id === activeId, unread: !!s.unreadCompletion,
            }));
        },
        async restoreTabs(items) {
            if (!enabled || disposed || isBusy(main) || ctx(host).groupId) return;
            const first = items[0];
            if (first && !ctx(host).characters[ctx(host).characterId]?.avatar) await restoreMainChat(host, first);
            if (!enabled || disposed) return;
            identity(main);
            const matches = (s, item) => (s.avatar || s.targetAvatar) === item.avatar && (s.chatId || s.targetChat) === item.chatId;
            let focus = null;
            for (const item of items) {
                if (!matches(main, item)) void openCharacter(item.avatar, item.chatId);
                const s = [...sessions.values()].find(s => matches(s, item));
                if (!s) continue;
                s.unreadCompletion = !!item.unread && !item.selected;
                if (item.selected) focus = s;
            }
            requestedId = focus && !focus.ready ? focus.id : null;
            if (focus?.ready) setActive(focus.id); else render();
        },
    };
    // Observe the main native page too: saveChat may swallow transport errors.
    // Child-bridged requests are explicitly tagged and remain child-owned.
    const mainWriteState = main.writeProtection = { pendingWrites: 0, writeFailed: false };
    const mainFailedWrites = new Set(), mainWriteVersions = new Map();
    const mainChatKey = () => {
        const c = ctx(host);
        return JSON.stringify([c.characters[c.characterId]?.avatar, String(c.chatId || c.getCurrentChatId?.() || '').replace(/\.jsonl$/i, '')]);
    };
    const oldDirtyMarker = host.__TCT_MARK_CHAT_DIRTY__;
    host.__TCT_MARK_CHAT_DIRTY__ = () => {
        const key = mainChatKey(); mainWriteVersions.set(key, (mainWriteVersions.get(key) || 0) + 1);
        mainFailedWrites.add(key); mainWriteState.writeFailed = true;
    };
    // 保存若走了未被观察的路径，保护可能一直不解除：由用户确认后手动解除，仅针对当前回复版本。
    function releaseMainProtection() {
        if (!mainWriteState.writeFailed || mainWriteState.pendingWrites) return;
        const snapshot = JSON.stringify([...mainWriteVersions]);
        if (!host.confirm('只有在你已确认主页面聊天已经保存（例如刷新聊天后最新回复仍在）时才解除。\n解除后可以退出并行或刷新页面；若实际未保存，最新回复可能丢失。\n之后的新回复仍会重新受保护。确定解除？')) return;
        if (mainWriteState.pendingWrites || JSON.stringify([...mainWriteVersions]) !== snapshot) return notify('期间又有新的回复或保存，请稍后再确认。');
        mainFailedWrites.clear(); mainWriteState.writeFailed = false;
        notify('已解除主页面的保存保护。'); render();
    }
    const originalMainFetch = host.fetch;
    const observedMainFetch = async (input, init = {}) => {
        const url = new URL(typeof input === 'string' || input instanceof host.URL ? String(input) : input.url, host.location.href);
        const method = String(init.method || input?.method || 'GET').toUpperCase();
        const chatWrite = !disposed && !init.__tctChildWrite && url.origin === host.location.origin && method !== 'GET' && /\/api\/chats\/(save|save-metadata|append|patch|meta(?:\/patch)?|rename|delete)$/.test(url.pathname);
        if (!chatWrite) return originalMainFetch.call(host, input, init);
        let key = mainChatKey(), verifyWrite = null;
        if (typeof init.body === 'string') {
            let payload; try { payload = JSON.parse(init.body); } catch {}
            if (host.__TCT_BRANCH__?.win === host && host.__TCT_BRANCH__.matches(payload)) return host.__TCT_BRANCH__.recordSave(init, options => originalMainFetch.call(host, input, options));
            verifyWrite = host.__TCT_OBSERVE_CHAT_WRITE__?.(url.pathname, payload);
            if (payload?.file_name) key = JSON.stringify([payload.avatar_url || ctx(host).characters[ctx(host).characterId]?.avatar, String(payload.file_name).replace(/\.jsonl$/i, '')]);
            // 主页面重命名/删除的聊天正被某个副窗口使用时阻止；主页面自己的保存不受影响。
            if (/\/(rename|delete)$/.test(url.pathname) && payload && !payload.is_group) {
                const strip = name => String(name || '').replace(/\.jsonl$/i, '');
                const avatar = payload.avatar_url || ctx(host).characters[ctx(host).characterId]?.avatar;
                const target = strip(payload.original_file || payload.chatfile || payload.file_name);
                const mainOwn = JSON.parse(mainChatKey());
                const inChild = target && avatar && !(mainOwn[0] === avatar && mainOwn[1] === target) && [...sessions.values()].some(other => {
                    if (other === main || other.released) return false;
                    identity(other);
                    return (other.avatar || other.targetAvatar) === avatar && (other.chatId || other.targetChat) === target;
                });
                if (inChild) {
                    host[KEY].notifyConflict();
                    return new host.Response(JSON.stringify({ error: true }), { status: 409, headers: { 'Content-Type': 'application/json' } });
                }
            }
        }
        const version = mainWriteVersions.get(key) || 0;
        mainWriteState.pendingWrites++;
        try {
            const response = await originalMainFetch.call(host, input, init);
            if (!response.ok || (verifyWrite && !await verifyWrite(response))) mainFailedWrites.add(key);
            else if (/\/api\/chats\/(save|append|patch)$/.test(url.pathname) && (mainWriteVersions.get(key) || 0) === version) mainFailedWrites.delete(key);
            mainWriteState.writeFailed = mainFailedWrites.size > 0;
            return response;
        } catch (error) { mainFailedWrites.add(key); mainWriteState.writeFailed = true; throw error; }
        finally { mainWriteState.pendingWrites--; }
    };
    host.fetch = observedMainFetch;
    const originalMainApi = host.__TAURI__;
    let observedMainApi;
    if (typeof originalMainApi?.core?.invoke === 'function') {
        const originalCore = originalMainApi.core;
        const originalInvoke = (...args) => originalCore.invoke(...args);
        const observedCore = Object.create(originalCore);
        let commitVersion;
        Object.defineProperty(observedCore, '__tctChildInvoke', { value: originalInvoke });
        Object.defineProperty(observedCore, 'invoke', { value: async (...args) => {
            const write = !disposed && /^(?:(?:begin|append|finish)_chat_commit|(?:save|write|append|truncate|delete|rename|commit)_(?:character_|group_)?chat(?:_|$))/.test(args[0]);
            if (!write) return originalInvoke(...args);
            const key = mainChatKey();
            let version = mainWriteVersions.get(key) || 0;
            if (args[0] === 'begin_chat_commit') commitVersion = { key, version };
            if (args[0] === 'finish_chat_commit' && commitVersion?.key === key) version = commitVersion.version;
            mainWriteState.pendingWrites++;
            try {
                const result = await originalInvoke(...args);
                if (/^(?:finish_chat_commit|(?:save|write|commit)_(?:character_|group_)?chat(?:_|$))/.test(args[0])) {
                    if ((mainWriteVersions.get(key) || 0) === version) mainFailedWrites.delete(key);
                    if (args[0] === 'finish_chat_commit') commitVersion = null;
                }
                mainWriteState.writeFailed = mainFailedWrites.size > 0;
                return result;
            } catch (error) { mainFailedWrites.add(key); mainWriteState.writeFailed = true; throw error; }
            finally { mainWriteState.pendingWrites--; }
        } });
        observedMainApi = Object.create(originalMainApi);
        Object.defineProperty(observedMainApi, 'core', { value: observedCore });
        host.__TAURI__ = observedMainApi;
    }
    teardown.push(() => {
        if (host.fetch === observedMainFetch) host.fetch = originalMainFetch;
        if (observedMainApi && host.__TAURI__ === observedMainApi) host.__TAURI__ = originalMainApi;
        if (oldDirtyMarker === undefined) delete host.__TCT_MARK_CHAT_DIRTY__;
        else host.__TCT_MARK_CHAT_DIRTY__ = oldDirtyMarker;
    });
    attachSession(main);
    const events = ctx(host).eventTypes || ctx(host).event_types;
    on(ctx(host).eventSource, events.APP_READY || 'app_ready', () => { appReady = true; queueRender(); }, main);
    // 脚本可能在 APP_READY 之后才启动：角色已载入（或已打开聊天）即视为就绪。
    // 只看 #send_textarea 不够——它在静态 HTML 里就存在。
    try {
        const c = ctx(host);
        if ((Array.isArray(c.characters) && c.characters.length > 0) || (doc.getElementById('send_textarea') && (c.chatId || c.getCurrentChatId?.()))) appReady = true;
    } catch {}
    const refresh = host.setInterval(() => {
        refreshLiveStatus();
    }, 1000);
    teardown.push(() => host.clearInterval(refresh));
    const unload = event => {
        if (enabled && !host[KEY]?.canReload?.()) { event.preventDefault(); event.returnValue = ''; }
    };
    host.addEventListener('beforeunload', unload);
    const leaving = () => { try { host.sessionStorage.setItem('tavern-optimizer.last-stage', JSON.stringify({ ...currentPageStage, pageExitObserved: true })); } catch {} };
    host.addEventListener('pagehide', leaving, true);
    teardown.push(() => host.removeEventListener('pagehide', leaving, true));
    teardown.push(() => host.removeEventListener('beforeunload', unload));
    render();
    return host[KEY];
}
