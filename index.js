import { extension_settings } from '../../../extensions.js';
import { saveSettingsDebounced } from '../../../../script.js';
import * as core from '../../../../script.js';
import { installScrollQrCompatibility } from './qr-compat.js';
import { installCharacterProfiles, sanitizeProfile } from './character-profiles.js';
import * as nativeOpenAI from '../../../openai.js';
import { getCurrentUserHandle } from '../../../user.js';
import { createModeSwitch, saveTabList, takeTabList } from './modes.js';
import { installBranching } from './message-actions.js';
import { createWorldBookStudio } from './world-book-studio.js';
import { ensureVisualSettings } from './visual-engine.js';
import { createVisualStudio } from './visual-studio.js';
import { installChatVisuals } from './visual-chat.js';
import { createCharacterFileSystem, ensureCharacterFs } from './character-fs.js';

const KEY = 'tavern_optimizer';
const CONTROLLER = '__TAVERN_OPTIMIZER__';
const nativeProxyModules = new WeakMap();
const profileInstances = new WeakMap();
const VERSION = '1.4.1';

// One-time import. Do not share mutable objects or credentials with another extension.
function initialSettings(previous) {
    const settings = { runtimeMode: 'low-memory', parallelEnabled: true,
        rememberCharacterSettings: false, characterProfiles: {}, completionNotify: false };
    for (const key of ['completionAlert', 'backgroundWrite', 'backgroundProgress', 'isolateChildParent']) {
        if (typeof previous?.[key] === 'boolean') settings[key] = previous[key];
    }
    if (previous?.profileSchema === 2) {
        const records = Object.entries(previous.characterProfiles || {}).filter(([id]) => id && id.length <= 1000 && id !== '__proto__');
        settings.characterProfiles = Object.fromEntries(records.map(([id, value]) => [id, sanitizeProfile(value)]).filter(([, value]) => value));
        const fallback = sanitizeProfile(previous.defaultProfile);
        if (fallback) settings.defaultProfile = fallback;
    }
    return settings;
}

function getNativeProxySettings(win) {
    if (win === window) return Promise.resolve(nativeOpenAI);
    if (!nativeProxyModules.has(win)) {
        nativeProxyModules.set(win, new Promise((resolve, reject) => {
            // Import in the child document: every conversation owns its native
            // settings and proxy list. A parent import would mix credentials.
            const script = win.document.createElement('script');
            script.type = 'module';
            const cleanup = () => {
                win.clearTimeout(timeout);
                win.removeEventListener('tct-native-proxy-ready', ready);
                script.remove();
            };
            const ready = () => {
                cleanup();
                const childProxy = win.__TCT_NATIVE_PROXY__;
                resolve({
                    // ES module exports stay live; never cache a credential table.
                    get proxies() { return nativeOpenAI.proxies; },
                    get settingsToUpdate() { return childProxy.settingsToUpdate; },
                    refresh(name) {
                        const selected = nativeOpenAI.proxies?.find(proxy => proxy.name === name);
                        if (!selected || typeof selected.url !== 'string' || typeof selected.password !== 'string') throw new Error('原生代理预设已不存在或不完整');
                        if (typeof childProxy.loadProxyPresets !== 'function') throw new Error('宿主不支持刷新原生代理列表');
                        // loadProxyPresets mutates its selected entry: clone both
                        // the list and the authoritative selected value.
                        childProxy.loadProxyPresets({ proxies: nativeOpenAI.proxies.map(proxy => ({ ...proxy })), selected_proxy: { ...selected } });
                    },
                });
            };
            const timeout = win.setTimeout(() => { cleanup(); reject(new Error('读取原生代理预设超时')); }, 10000);
            win.addEventListener('tct-native-proxy-ready', ready, { once: true });
            script.onerror = () => { cleanup(); reject(new Error('无法读取原生代理预设')); };
            script.textContent = `import * as proxy from ${JSON.stringify(new URL('scripts/openai.js', window.location.href).href)}; window.__TCT_NATIVE_PROXY__ = proxy; window.dispatchEvent(new window.Event('tct-native-proxy-ready'));`;
            win.document.head.append(script);
        }));
        // Drop a rejected load so the next attempt can retry.
        nativeProxyModules.get(win).catch(() => { nativeProxyModules.delete(win); });
    }
    return nativeProxyModules.get(win);
}

// Optional for multi-page mode. Only the child checks its own saved provider.
// Never transplant a connection flag, key input or credentials between pages.
async function connectMatchingProvider(from) {
    if (!from?.SillyTavern || from === window || !window.__TCT_CHILD_ID__) return;
    const previous = from.SillyTavern.getContext(), next = window.SillyTavern.getContext();
    if (!previous.onlineStatus || previous.onlineStatus === 'no_connection' || next.onlineStatus !== 'no_connection'
        || previous.mainApi !== 'openai' || next.mainApi !== 'openai' || next.powerUserSettings?.auto_connect) return;
    const a = previous.chatCompletionSettings, b = next.chatCompletionSettings;
    if (!a?.chat_completion_source || a.chat_completion_source !== b?.chat_completion_source) return;
    for (const field of ['custom_url', 'reverse_proxy', 'azure_base_url', 'azure_deployment_name', 'siliconflow_endpoint', 'minimax_endpoint']) {
        if (a[field] !== b[field]) return;
    }
    if (a.chat_completion_source === 'custom' && previous.customProviders?.active?.() !== next.customProviders?.active?.()) return;
    if (nativeOpenAI.isCustomConnectionTransition?.()) return;
    if (typeof nativeOpenAI.connectChatCompletion === 'function') return nativeOpenAI.connectChatCompletion();
    // Luker 2.10 exposes this command through its native Connect button.
    // Avoid submitting any pending secret field from a provider form.
    if (!window.Luker || [...document.querySelectorAll('input[id^="api_key_"], textarea[id^="api_key_"]')].some(field => field.value)) return;
    const button = document.getElementById('api_button_openai');
    if (button && !button.classList.contains('disabled') && !button.hasAttribute('disabled')) button.click();
}

// Child pages show settings too, but only the main page starts the runtime.
if (window.__TCT_CHILD_ID__ || window === window.top) {
    void initialize().catch(error => {
        console.error('[Tavern Optimizer]', error);
        const status = document.getElementById('tct-extension-status');
        if (status) status.textContent = '启动失败，请查看控制台或刷新后重试。';
    });
}

async function initialize() {
    if (document.getElementById('tct-extension-settings')) return;
    const child = !!window.__TCT_CHILD_ID__;
    // 副窗口的 window.parent 已被隔离为自身，主页面引用由引导脚本另存。
    const owner = child ? (window.__TCT_HOST__ || window.parent) : window;
    const bridge = child ? owner.__TCT_SETTINGS_BRIDGE__ : null;
    if (child && !bridge) throw new Error('主页面设置接口尚未就绪，请刷新后重试。');
    const fresh = !child && !extension_settings[KEY];
    const settings = child ? bridge.settings : (extension_settings[KEY] ||= initialSettings(extension_settings.parallel_tavern));
    settings.visual = ensureVisualSettings(settings.visual);
    settings.characterFs = ensureCharacterFs(settings.characterFs);
    const runningMode = child || settings.runtimeMode === 'multi-window' ? 'multi-window' : 'low-memory';
    if (typeof settings.rememberCharacterSettings !== 'boolean') settings.rememberCharacterSettings = false;
    if (!child) settings.runtimeMode = runningMode;
    const persist = child ? bridge.persist : () => {
        saveSettingsDebounced();
        owner.dispatchEvent(new owner.Event('tct-extension-settings'));
    };
    if (typeof settings.parallelEnabled !== 'boolean') settings.parallelEnabled = true;
    if (typeof settings.completionAlert !== 'boolean') settings.completionAlert = true;
    if (typeof settings.completionNotify !== 'boolean') settings.completionNotify = false;
    if (fresh) saveSettingsDebounced();
    if (!child) {
        window.__TCT_SETTINGS_BRIDGE__ = {
            settings, persist, getProfile: win => profileInstances.get(win) || null,
            inputKey: getCurrentUserHandle() + '_userInput',
        };
        window.__TCT_EXTENSION_CONFIG__ = settings;
        window.__TCT_INSTALL_SCROLL_QR_COMPAT__ = installScrollQrCompatibility;
        window.__TCT_INSTALL_CHARACTER_PROFILES__ = (win, options) => {
            const profile = installCharacterProfiles(win, { ...options, settings, save: saveSettingsDebounced, nativeProxy: () => getNativeProxySettings(win) });
            profileInstances.set(win, profile);
            return profile;
        };
    }

    if (child) window.__TCT_CONNECT_MATCHING__ = connectMatchingProvider;
    const root = document.createElement('div');
    root.id = 'tct-extension-settings';
    root.className = 'extension_container';
    // 部分手机主题把 menu_button 压成最小宽度，文字会一字一行竖排；这里固定为横排，按钮放不下时整行换行、文字自动折行。
    root.innerHTML = `
        <style>
        #tct-extension-settings .tct-extension-actions{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}
        #tct-extension-settings .tct-extension-actions .menu_button{flex:1 1 8em;width:auto!important;min-width:0;max-width:100%;margin:0;writing-mode:horizontal-tb;white-space:normal;overflow-wrap:anywhere;word-break:normal;justify-content:center;text-align:center}
        #tct-extension-settings .menu_button:disabled{opacity:.5;cursor:not-allowed}
        #tct-extension-settings details>summary{cursor:pointer;margin:6px 0;font-weight:bold}
        #tct-extension-settings .tct-extension-profile-row{display:flex;align-items:center;gap:6px;margin:4px 0}
        #tct-extension-settings .tct-extension-profile-row>span{flex:1;min-width:0;overflow-wrap:anywhere}
        #tct-extension-settings .tct-extension-profile-row .menu_button{flex:none;width:auto!important;margin:0;writing-mode:horizontal-tb;white-space:nowrap}
        </style>
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>酒馆优化</b><small class="tct-version">v${VERSION}</small>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content">
                <label class="checkbox_label" for="tct-extension-enabled"><input id="tct-extension-enabled" type="checkbox"><span>启用并行标签栏</span></label>
                <label class="checkbox_label" for="tct-extension-visual-enabled"><input id="tct-extension-visual-enabled" type="checkbox"><span>启用 AI 生图功能（自动配图与画框）</span></label>
                <label class="checkbox_label" for="tct-extension-actions-below"><input id="tct-extension-actions-below" type="checkbox"><span>将消息操作移到正文下方</span></label>
                <div class="tct-extension-actions">
                <button type="button" class="menu_button" id="tct-extension-open-char-fs">📁 角色卡文件管理系统 (Alt+C)</button>
                <button type="button" class="menu_button" id="tct-extension-open-worldbook">📖 打开世界书阅读与编辑器 (Alt+W)</button>
                <button type="button" class="menu_button" id="tct-extension-open-visual">🎨 打开 AI Studio 视觉生图工坊 (Alt+V)</button>
                <button type="button" class="menu_button" id="tct-extension-open-char-cover">🖼️ 角色卡封面工坊</button>
                </div>
                <small>开启标签栏后，单角色聊天创建分支会自动在新标签打开，原聊天留在原位。</small>
                <div id="tct-extension-mode-box"></div>
                <small>点 ＋ 选择角色，在「其他对话」里可另开新聊天。标签可滑动或滚轮横移，点左侧数字搜索。Alt + 1–9 直达前九个，Alt + [ / ] 循环切换。插件不限会话数，实际并发取决于设备与接口。</small>
                ${runningMode === 'low-memory' ? '<label class="checkbox_label" for="tct-extension-background-write"><input id="tct-extension-background-write" type="checkbox"><span>后台回复直接存入聊天</span></label><label class="checkbox_label" for="tct-extension-background-progress"><input id="tct-extension-background-progress" type="checkbox"><span>生成途中定时保存进度</span></label><small>进度保存默认关闭，长聊天会增加写入开销。宿主不支持后台写入时，切回会话再处理回复。</small>' : ''}
                ${runningMode === 'multi-window' ? '<label class="checkbox_label" for="tct-extension-isolate-parent"><input id="tct-extension-isolate-parent" type="checkbox"><span>副窗口独立运行其他扩展</span></label><small>默认开启。让数据库等扩展在每个副窗口各自运行，不再挂到主页面上互相抢占。如果某个扩展在副窗口里反而失效，可关闭此项，之后新打开的副窗口生效。</small>' : ''}
                ${runningMode === 'multi-window' ? '<label class="checkbox_label" for="tct-extension-link-api"><input id="tct-extension-link-api" type="checkbox"><span>新页面自动连接相同的聊天补全 API</span></label><small>仅在来源页已连接、接口与地址一致时，由新页面调用酒馆的连接检查。每个新页面最多补查一次。默认关闭。</small>' : ''}
                <label class="checkbox_label" for="tct-extension-night"><input id="tct-extension-night" type="checkbox"><span>夜间模式</span></label>
                <label class="checkbox_label" for="tct-extension-completion-alert"><input id="tct-extension-completion-alert" type="checkbox"><span>后台回复完成时提醒</span></label>
                <small>标签页标题显示未读数，支持的手机会振动。</small>
                <label class="checkbox_label" for="tct-extension-completion-notify"><input id="tct-extension-completion-notify" type="checkbox"><span>同时发送系统通知</span></label>
                <small>页面在后台时弹出系统通知。</small>
                <label class="checkbox_label" for="tct-extension-character-settings"><input id="tct-extension-character-settings" type="checkbox"><span>按角色记住预设、模型与代理</span></label>
                <small>默认关闭，所有标签沿用当前 API 配置。开启后可为角色单独保存预设、模型和代理名称，切换配置时可能需要重新连接。密钥和地址仍由酒馆管理。</small>
                <div class="tct-extension-actions">
                <button type="button" class="menu_button" id="tct-extension-adopt-profile">保存为本角色设置</button>
                <button type="button" class="menu_button" id="tct-extension-clear-profile">清除本角色设置</button>
                <button type="button" class="menu_button" id="tct-extension-default-profile">以当前设置为默认配置</button>
                </div>
                <small id="tct-extension-profile-state" style="display:block"></small>
                <details id="tct-extension-profiles">
                <summary>角色设置记录</summary>
                <div id="tct-extension-profile-list"></div>
                <div class="tct-extension-actions">
                <button type="button" class="menu_button" id="tct-extension-export">导出</button>
                <button type="button" class="menu_button" id="tct-extension-import">导入</button>
                </div>
                <input id="tct-extension-import-file" type="file" accept="application/json,.json" hidden>
                <small>导出文件只含角色头像文件名与预设、模型、代理名称，不含代理网址和密钥。</small>
                </details>
                <small id="tct-extension-status" role="status"></small>
            </div>
        </div>`;
    const container = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!container) throw new Error('Extension settings container unavailable');
    container.append(root);
    const status = root.querySelector('#tct-extension-status');
    // 子页面的角色设置实例装在主页面，通过设置接口查询。
    const lookupProfile = win => (child ? bridge.getProfile?.(win) : profileInstances.get(win)) || null;
    const activeProfile = () => lookupProfile(owner[CONTROLLER]?.getActiveWindow?.() || owner);
    const profileState = root.querySelector('#tct-extension-profile-state');
    const refreshProfile = () => {
        let d = null;
        try { d = activeProfile()?.describe?.() || null; } catch {}
        const names = value => ` · 预设 ${value.preset || '—'} · 模型 ${value.model || '—'} · 代理 ${value.proxy || '—'}`;
        profileState.textContent = !d ? '本角色：尚未连接' : d.state === 'off' ? '按角色记住已关闭。'
            : d.state === 'no-character' ? '本角色：当前没有打开单角色聊天'
            : `本角色（${d.name}）：${{ own: '专属设置', default: '使用默认配置', none: '未记录' }[d.state]}${names(d)}${d.failed ? ' · 恢复失败' : ''}`;
    };
    const profileAction = (id, run) => root.querySelector(id).addEventListener('click', () => {
        try {
            const profile = activeProfile();
            if (!profile) throw new Error('当前窗口的角色设置尚未连接，请稍后再试');
            status.textContent = run(profile);
        } catch (error) { status.textContent = String(error?.message || '操作失败'); }
        refreshProfile();
    });
    profileAction('#tct-extension-adopt-profile', p => { p.adoptCurrent(); return '已保存为本角色设置；只保存预设、模型和代理名称。'; });
    profileAction('#tct-extension-clear-profile', p => !p.clearCurrent() ? '这个角色本来就没有专属设置，设置保持不变。'
        : settings.defaultProfile ? '已清除本角色设置，改用默认配置。' : '已清除本角色设置；还没有默认配置，当前设置保持不变。');
    // 以正在看的窗口的当前设置为默认配置。
    profileAction('#tct-extension-default-profile', p => { p.saveDefault(); return '已把当前设置存为默认配置。'; });
    const profileButtons = ['#tct-extension-adopt-profile', '#tct-extension-clear-profile', '#tct-extension-default-profile'].map(id => root.querySelector(id));
    let applying = false;
    async function switchMode(next, reopen, report) {
        if (applying) return report('正在切换模式，请稍候。');
        if (!['low-memory', 'multi-window'].includes(next) || next === runningMode) return;
        const controller = owner[CONTROLLER];
        const reason = () => controller?.switchBlocker?.() || (!controller?.canReload?.() ? '请等生成和保存结束，处理完后台回复，并先发送或另存所有标签的草稿。' : '');
        const blocked = reason();
        if (blocked) return report(blocked);
        applying = true;
        const account = getCurrentUserHandle();
        let reloading = false;
        try {
            report('正在保存模式选择…');
            settings.runtimeMode = next;
            await saveNow();
            if (await readBackMode() !== next) throw new Error('酒馆没有确认模式选择');
            const changed = reason();
            if (changed) throw new Error(changed);
            const snapshot = reopen && settings.parallelEnabled ? controller.openTabs() : [];
            saveTabList(owner, account, next, snapshot);
            report('模式已保存，正在刷新酒馆…');
            owner.location.reload();
            reloading = true;
        } catch (error) {
            report('未切换。' + String(error?.message || error).slice(0, 140));
        } finally {
            if (!reloading) { settings.runtimeMode = runningMode; saveSettingsDebounced(); applying = false; }
        }
    }
    if (!child) window.__TCT_SETTINGS_BRIDGE__.switchMode = switchMode;
    const choose = child ? bridge.switchMode : switchMode;
    root.querySelector('#tct-extension-mode-box').append(createModeSwitch(document, runningMode, choose));
    // 立即保存一次：宿主保存事件、保存函数返回，任一先到即可；最长等 20 秒。
    function saveNow() {
        const context = owner.SillyTavern.getContext();
        const updated = (context.eventTypes || context.event_types)?.SETTINGS_UPDATED;
        const source = context.eventSource;
        return new Promise((resolve, reject) => {
            const remove = () => { if (updated && source) source.removeListener ? source.removeListener(updated, done) : source.off?.(updated, done); };
            const done = () => { owner.clearTimeout(timeout); remove(); resolve(); };
            const timeout = owner.setTimeout(() => { remove(); reject(new Error('保存超时')); }, 20000);
            if (updated && source?.on) source.on(updated, done);
            Promise.resolve(core.saveSettings()).then(done, error => { owner.clearTimeout(timeout); remove(); reject(error); });
        });
    }
    // 从服务器读回扩展设置里的运行模式；读不到时返回 null。
    async function readBackMode() {
        const context = owner.SillyTavern.getContext();
        const response = await owner.fetch(new URL('api/settings/get', owner.location.href).href, {
            method: 'POST', headers: context.getRequestHeaders(), body: JSON.stringify({}),
        });
        if (!response.ok) throw new Error(`读取设置失败（HTTP ${response.status}）`);
        const payload = await response.json();
        const stored = typeof payload?.settings === 'string' ? JSON.parse(payload.settings) : payload?.settings;
        return stored?.extension_settings?.[KEY]?.runtimeMode ?? null;
    }
    const actionsBox = root.querySelector('#tct-extension-actions-below');
    function syncActions() {
        actionsBox.checked = settings.actionsBelow !== false;
        document.documentElement.classList.toggle('tct-actions-bottom', actionsBox.checked);
    }
    syncActions();
    actionsBox.addEventListener('change', () => { settings.actionsBelow = actionsBox.checked; persist(); });
    const enabledBox = root.querySelector('#tct-extension-enabled');
    if (enabledBox) {
        enabledBox.checked = settings.parallelEnabled === true;
        enabledBox.addEventListener('change', () => {
            owner[CONTROLLER]?.setEnabled?.(enabledBox.checked);
            enabledBox.checked = settings.parallelEnabled === true;
        });
    }
    const visualEnabledBox = root.querySelector('#tct-extension-visual-enabled');
    const setVisualEnabled = (next, { silent = false } = {}) => {
        settings.visual = ensureVisualSettings(settings.visual);
        const val = Boolean(next);
        if (settings.visual.enabled === val) return val;
        settings.visual.enabled = val;
        persist();
        owner.dispatchEvent(new owner.Event('tct-visual-settings'));
        if (!silent) {
            const msg = val ? 'AI 生图功能已开启' : 'AI 生图功能已关闭';
            owner[CONTROLLER]?.notify?.(msg) || owner.toastr?.info?.(msg);
        }
        return val;
    };
    const toggleVisualEnabled = opts => {
        settings.visual = ensureVisualSettings(settings.visual);
        return setVisualEnabled(!settings.visual.enabled, opts);
    };
    if (!child) {
        window.__TCT_SET_VISUAL_ENABLED__ = setVisualEnabled;
        window.__TCT_TOGGLE_VISUAL_ENABLED__ = toggleVisualEnabled;
    }
    if (visualEnabledBox) {
        visualEnabledBox.checked = ensureVisualSettings(settings.visual).enabled !== false;
        visualEnabledBox.addEventListener('change', () => {
            (owner.__TCT_SET_VISUAL_ENABLED__ || setVisualEnabled)(visualEnabledBox.checked);
            visualEnabledBox.checked = ensureVisualSettings(settings.visual).enabled !== false;
        });
    }
    for (const [id, key, fallback] of [['tct-extension-background-write', 'backgroundWrite', true], ['tct-extension-background-progress', 'backgroundProgress', false]]) {
        const input = root.querySelector(`#${id}`);
        if (!input) continue;
        input.checked = typeof settings[key] === 'boolean' ? settings[key] : fallback;
        input.addEventListener('change', () => { settings[key] = input.checked; persist(); });
    }
    const isolateBox = root.querySelector('#tct-extension-isolate-parent');
    const linkBox = root.querySelector('#tct-extension-link-api');
    if (linkBox) {
        linkBox.checked = settings.connectMatchingApi === true;
        linkBox.addEventListener('change', () => { settings.connectMatchingApi = linkBox.checked; persist(); });
    }
    if (isolateBox) {
        isolateBox.checked = settings.isolateChildParent !== false;
        isolateBox.addEventListener('change', () => {
            settings.isolateChildParent = isolateBox.checked; persist();
            status.textContent = '已保存。之后新打开的副窗口生效，已打开的请关闭后重开。';
        });
    }
    const night = root.querySelector('#tct-extension-night');
    const remember = root.querySelector('#tct-extension-character-settings');
    const syncProfileButtons = () => { for (const button of profileButtons) button.disabled = !remember.checked; };
    remember.checked = settings.rememberCharacterSettings !== false;
    syncProfileButtons();
    remember.addEventListener('change', () => {
        settings.rememberCharacterSettings = remember.checked; persist();
        syncProfileButtons(); refreshProfile();
        // 开启后立即为正在看的角色套用记录。
        if (remember.checked) Promise.resolve(activeProfile()?.activate?.()).catch(() => {}).finally(refreshProfile);
    });
    try { night.checked = owner.localStorage.getItem('tavern-optimizer.night-mode') === 'on'; } catch {}
    night.addEventListener('change', () => {
        try { owner.localStorage.setItem('tavern-optimizer.night-mode', night.checked ? 'on' : 'off'); } catch {}
        owner[CONTROLLER]?.setNightMode?.(night.checked);
        owner.__TCT_WORLDBOOK_THEME__?.(night.checked);
        owner.__TCT_VISUAL_THEME__?.(night.checked);
        owner.__TCT_CHAR_FS_THEME__?.(night.checked);
    });
    root.querySelector('#tct-extension-open-char-fs')?.addEventListener('click', () => {
        owner.__TCT_OPEN_CHAR_FS__?.();
    });
    root.querySelector('#tct-extension-open-worldbook')?.addEventListener('click', () => {
        owner.__TCT_OPEN_WORLDBOOK__?.();
    });
    root.querySelector('#tct-extension-open-visual')?.addEventListener('click', () => {
        owner.__TCT_OPEN_VISUAL__?.();
    });
    root.querySelector('#tct-extension-open-char-cover')?.addEventListener('click', () => {
        owner.__TCT_OPEN_VISUAL__?.({ tab: 'character' });
    });
    const alertBox = root.querySelector('#tct-extension-completion-alert');
    const notifyBox = root.querySelector('#tct-extension-completion-notify');
    const syncAlert = () => {
        alertBox.checked = settings.completionAlert !== false;
        notifyBox.checked = settings.completionNotify === true;
        notifyBox.disabled = !alertBox.checked;
    };
    syncAlert();
    alertBox.addEventListener('change', () => { settings.completionAlert = alertBox.checked; persist(); syncAlert(); });
    notifyBox.addEventListener('change', async () => {
        if (!notifyBox.checked) { settings.completionNotify = false; persist(); return; }
        // 运行时在主页面发通知，所以向主页面申请权限；必须在这次点击里同步发起。
        const N = owner.Notification;
        let permission = 'unsupported';
        try {
            if (typeof N?.requestPermission === 'function') {
                permission = N.permission === 'granted' ? 'granted' : await new Promise(resolve => {
                    // 旧版 Safari 只支持回调写法。
                    const result = N.requestPermission(resolve);
                    if (result?.then) result.then(resolve, () => resolve('denied'));
                });
            }
        } catch { permission = 'denied'; }
        if (permission === 'granted') { settings.completionNotify = true; persist(); status.textContent = '已开启系统通知。'; return; }
        settings.completionNotify = false; notifyBox.checked = false; persist();
        status.textContent = permission === 'unsupported' ? '当前浏览器不支持系统通知；iOS 需添加到主屏幕后才支持。' : '浏览器未允许通知，可在网站设置中开启；iOS 需添加到主屏幕后才支持。';
    });
    const details = root.querySelector('#tct-extension-profiles');
    const list = root.querySelector('#tct-extension-profile-list');
    const describeRecord = p => `预设 ${p?.preset || '—'} · 模型 ${p?.model || '—'}${p?.api === 'openai' ? ` · 代理 ${p.proxy?.preset || '—'}` : ''}`;
    // 优先用酒馆弹窗确认；内容用 textContent 放入，不当作 HTML。
    const ask = async text => {
        try {
            const c = window.SillyTavern.getContext();
            if (typeof c.callGenericPopup === 'function' && c.POPUP_TYPE?.CONFIRM != null) {
                const body = document.createElement('div'); body.textContent = text;
                return await c.callGenericPopup(body, c.POPUP_TYPE.CONFIRM) === (c.POPUP_RESULT?.AFFIRMATIVE ?? 1);
            }
        } catch {}
        return window.confirm(text);
    };
    // 只在展开「角色设置记录」时渲染。
    const renderProfiles = () => {
        if (!details.open) return;
        let characters = [];
        try { characters = window.SillyTavern.getContext().characters || []; } catch {}
        const names = new Map(characters.map(c => [c?.avatar, c?.name]));
        const row = (label, text, remove) => {
            const line = document.createElement('div'); line.className = 'tct-extension-profile-row';
            const span = document.createElement('span'), title = document.createElement('b');
            title.textContent = label; span.append(title, document.createTextNode(` ${text}`)); line.append(span);
            if (remove) {
                const button = document.createElement('button'); button.type = 'button'; button.className = 'menu_button';
                button.textContent = '删除'; button.setAttribute('aria-label', `删除「${label}」的角色设置`);
                button.addEventListener('click', remove); line.append(button);
            }
            return line;
        };
        const rows = [row('默认配置', settings.defaultProfile ? describeRecord(settings.defaultProfile) : '尚未设置')];
        const entries = Object.entries(settings.characterProfiles || {});
        if (!entries.length) rows.push(row('', '还没有角色专属设置。'));
        for (const [id, p] of entries) {
            const name = names.get(id) || id;
            rows.push(row(name, describeRecord(p), async () => {
                if (!await ask(`删除「${name}」的角色设置？`)) return;
                if (settings.characterProfiles && Object.hasOwn(settings.characterProfiles, id)) delete settings.characterProfiles[id];
                persist(); renderProfiles(); refreshProfile();
                status.textContent = `已删除「${name}」的角色设置。`;
            }));
        }
        list.replaceChildren(...rows);
    };
    details.addEventListener('toggle', renderProfiles);
    root.querySelector('#tct-extension-export').addEventListener('click', () => {
        const characterProfiles = {};
        for (const [id, p] of Object.entries(settings.characterProfiles || {})) { const clean = sanitizeProfile(p); if (clean) characterProfiles[id] = clean; }
        const data = { version: 1, characterProfiles, defaultProfile: sanitizeProfile(settings.defaultProfile) };
        const d = new Date(), stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
        const link = document.createElement('a'); link.href = url; link.download = `tavern-optimizer-profiles-${stamp}.json`;
        document.body.append(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        status.textContent = `已导出 ${Object.keys(characterProfiles).length} 条角色设置${data.defaultProfile ? '和默认配置' : ''}。`;
    });
    const fileInput = root.querySelector('#tct-extension-import-file');
    root.querySelector('#tct-extension-import').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0]; fileInput.value = '';
        if (!file) return;
        try {
            if (file.size > 1048576) throw new Error('文件过大');
            const data = JSON.parse(await file.text());
            const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
            if (!isObject(data) || data.version !== 1 || !isObject(data.characterProfiles)) throw new Error('不是酒馆优化导出的角色设置文件');
            // 逐条过滤：只保留名称字段，网址、密钥等其他字段全部丢弃。
            const entries = []; let skipped = 0;
            for (const [id, value] of Object.entries(data.characterProfiles)) {
                const clean = id && id.length <= 1000 && id !== '__proto__' ? sanitizeProfile(value) : null;
                if (clean) entries.push([id, clean]); else skipped++;
            }
            const fallback = data.defaultProfile == null ? null : sanitizeProfile(data.defaultProfile);
            if (data.defaultProfile != null && !fallback) skipped++;
            if (!entries.length && !fallback) throw new Error('文件中没有可用的记录');
            if (!await ask(`合并到现有记录？将导入 ${entries.length} 条角色设置${fallback ? '和默认配置' : ''}，同一角色的现有记录会被覆盖。`)) { status.textContent = '已取消导入。'; return; }
            settings.characterProfiles ||= {};
            for (const [id, clean] of entries) Object.defineProperty(settings.characterProfiles, id, { value: clean, enumerable: true, configurable: true, writable: true });
            if (fallback) settings.defaultProfile = fallback;
            persist(); renderProfiles(); refreshProfile();
            status.textContent = `已导入 ${entries.length} 条角色设置${fallback ? '和默认配置' : ''}${skipped ? `，跳过 ${skipped} 条无效记录` : ''}。`;
        } catch (error) { status.textContent = `导入失败：${error instanceof SyntaxError ? '文件不是有效的 JSON' : error.message}`; }
    });
    root.querySelector('.inline-drawer-toggle').addEventListener('click', refreshProfile);
    refreshProfile();
    const sync = () => {
        syncActions();
        remember.checked = settings.rememberCharacterSettings !== false;
        if (enabledBox) enabledBox.checked = settings.parallelEnabled === true;
        if (visualEnabledBox) visualEnabledBox.checked = ensureVisualSettings(settings.visual).enabled !== false;
        if (isolateBox) isolateBox.checked = settings.isolateChildParent !== false;
        if (linkBox) linkBox.checked = settings.connectMatchingApi === true;
        try { night.checked = owner.localStorage.getItem('tavern-optimizer.night-mode') === 'on'; } catch {}
        owner.__TCT_WORLDBOOK_THEME__?.(night.checked);
        owner.__TCT_VISUAL_THEME__?.(night.checked);
        owner.__TCT_CHAR_FS_THEME__?.(night.checked);
        syncAlert(); syncProfileButtons(); refreshProfile(); renderProfiles();
    };
    owner.addEventListener('tct-extension-settings', sync);
    owner.addEventListener('tct-visual-settings', sync);
    owner.addEventListener('tct-night-mode', sync);
    owner.addEventListener('tct-parallel-enabled', sync);
    const worldBook = child ? null : createWorldBookStudio(window, {
        getActiveWindow: () => owner[CONTROLLER]?.getActiveWindow?.() || window,
        notify: msg => owner[CONTROLLER]?.notify?.(msg) || window.toastr?.info?.(msg),
    });
    if (worldBook) {
        worldBook.theme(night.checked);
        window.__TCT_OPEN_WORLDBOOK__ = name => worldBook.open(name);
        window.__TCT_WORLDBOOK_THEME__ = value => worldBook.theme(value);
    }
    const visualStudio = child ? null : createVisualStudio(window, {
        settings,
        persist,
        getActiveWindow: () => owner[CONTROLLER]?.getActiveWindow?.() || window,
        notify: msg => owner[CONTROLLER]?.notify?.(msg) || window.toastr?.info?.(msg),
    });
    if (visualStudio) {
        visualStudio.theme(night.checked);
        window.__TCT_OPEN_VISUAL__ = opts => visualStudio.open(opts);
        window.__TCT_VISUAL_THEME__ = value => visualStudio.theme(value);
    }
    const characterFs = child ? null : createCharacterFileSystem(window, {
        settings,
        persist,
        nativeCore: core,
        getActiveWindow: () => owner[CONTROLLER]?.getActiveWindow?.() || window,
        openVisualStudio: opts => window.__TCT_OPEN_VISUAL__?.(opts),
        openWorldBook: name => window.__TCT_OPEN_WORLDBOOK__?.(name),
        notify: msg => owner[CONTROLLER]?.notify?.(msg) || window.toastr?.info?.(msg),
    });
    if (characterFs) {
        characterFs.theme(night.checked);
        window.__TCT_CHAR_FS__ = characterFs;
        window.__TCT_OPEN_CHAR_FS__ = folderId => characterFs.open(folderId);
        window.__TCT_CHAR_FS_THEME__ = value => characterFs.theme(value);
    }
    const chatVisuals = installChatVisuals(owner, {
        settings,
        persist,
        openStudio: opts => owner.__TCT_OPEN_VISUAL__?.(opts),
        notify: msg => owner[CONTROLLER]?.notify?.(msg) || window.toastr?.info?.(msg),
    });
    // 进入往返缓存（bfcache）的页面恢复后还要用这些监听，只在真正卸载时移除。
    const onPageHide = event => { if (!event.persisted) disposeSettings(); };
    const disposeBranching = installBranching(owner);
    const disposeSettings = () => {
        disposeBranching();
        chatVisuals?.dispose?.();
        characterFs?.dispose?.();
        worldBook?.dispose();
        visualStudio?.dispose();
        if (characterFs) {
            delete window.__TCT_CHAR_FS__;
            delete window.__TCT_OPEN_CHAR_FS__;
            delete window.__TCT_CHAR_FS_THEME__;
        }
        if (worldBook) {
            delete window.__TCT_OPEN_WORLDBOOK__;
            delete window.__TCT_WORLDBOOK_THEME__;
        }
        if (visualStudio) {
            delete window.__TCT_OPEN_VISUAL__;
            delete window.__TCT_VISUAL_THEME__;
        }
        if (!child) {
            delete window.__TCT_SET_VISUAL_ENABLED__;
            delete window.__TCT_TOGGLE_VISUAL_ENABLED__;
        }
        owner.removeEventListener('tct-extension-settings', sync);
        owner.removeEventListener('tct-visual-settings', sync);
        owner.removeEventListener('tct-night-mode', sync);
        owner.removeEventListener('tct-parallel-enabled', sync);
        window.removeEventListener('pagehide', onPageHide);
    };
    window.__TCT_SETTINGS_DISPOSE__ = disposeSettings;
    window.addEventListener('pagehide', onPageHide);
    if (child) return;
    if (owner[CONTROLLER]) return;
    if (owner.__PARALLEL_TAVERN_V2__ || document.getElementById('pt-extension-settings')) {
        status.textContent = '旧版并行插件正在运行，请停用旧版并刷新，避免两个插件同时接管聊天。';
        return;
    }
    window.__TCT_CORE__ = core;
    if (runningMode === 'low-memory') {
        let regexEngine = null;
        try { regexEngine = await import('../../regex/engine.js'); } catch {}
        const { start } = await import('./single-page.js');
        start({ settings, save: saveSettingsDebounced, nativeBusy: () => core.is_send_press, nativeSaving: () => core.isChatSaving,
            nativeCore: core, regexEngine, installProfiles: (win, options) => window.__TCT_INSTALL_CHARACTER_PROFILES__(win, options), account: getCurrentUserHandle() });
    } else {
        const { start } = await import('./multi-page.js');
        start(window, getCurrentUserHandle());
    }
    const toRestore = takeTabList(window, getCurrentUserHandle(), runningMode);
    if (toRestore.length && settings.parallelEnabled) {
        const c = window.SillyTavern.getContext();
        const ready = (c.eventTypes || c.event_types).APP_READY;
        c.eventSource.once(ready, () => window.setTimeout(() => {
            owner[CONTROLLER]?.restoreTabs(toRestore).catch(() => owner.toastr?.warning?.('部分标签没有恢复，可从历史记录重新打开。'));
        }, 0));
    }
}
