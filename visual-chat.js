/* Chat Visual Immersion & Inline Light-Novel Illustration Cards for Tavern Optimizer */
import {
    ASPECT_PRESETS,
    QUALITY_TIERS,
    STORYBOARD_MODES,
    cleanStoryTextForVisualExtraction,
    ensureVisualSettings,
    extractFocusTraitAnchor,
    extractSceneImgTags,
    extractVisualTagsWithLLM,
    generateImage,
    getSharedVisualQueue,
    lookupCharacterBooruTags,
    parseStoryboardShots,
    pickIdentityAppearanceTags,
    regenerationRequest,
    uploadImageToLuker,
} from './visual-engine.js';
import { handleImageCopyShortcut, imageCopyButton } from './visual-clipboard.js';

const REGEX_PROVIDER_ID = 'tct-visual-studio';
const PROMPT_KEY = 'tct_visual_scene_tag';
const TAG_STRIP_REGEX = '/<(?:scene_img|img_prompt)>[\\s\\S]*?<\\/(?:scene_img|img_prompt)>/gi';

function hashStr(str) {
    let h = 2166136261;
    const s = String(str || '');
    for (let i = 0; i < s.length; i += 1) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16);
}

function computeFallbackHash(rawText) {
    const clean = cleanStoryTextForVisualExtraction(rawText);
    const norm = String(clean || rawText || '').replace(/\s+/g, ' ').trim();
    return `fb_${hashStr(`${norm.slice(0, 220)}|${norm.length}`)}`;
}

function shouldAutoFallbackText(rawText) {
    const visible = cleanStoryTextForVisualExtraction(rawText);
    return visible.length >= 40;
}

function makeId(prefix = 'vis') {
    return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

function getCtx(win) {
    return win?.SillyTavern?.getContext?.() || null;
}

function activeCharacterInfo(ctx) {
    if (!ctx || ctx.groupId) return null;
    const ch = ctx.characters?.[ctx.characterId];
    if (!ch) return null;
    return {
        avatar: String(ch.avatar || ''),
        name: String(ch.name || 'Character').trim() || 'Character',
        ch,
    };
}

function getSwipeExtraTarget(message) {
    if (!message || typeof message !== 'object') return null;
    const swipeId = Number.isInteger(message.swipe_id) ? message.swipe_id : 0;
    if (Array.isArray(message.swipes) && message.swipes.length > 0) {
        if (!Array.isArray(message.swipe_info)) message.swipe_info = [];
        while (message.swipe_info.length <= swipeId) message.swipe_info.push({});
        if (!message.swipe_info[swipeId] || typeof message.swipe_info[swipeId] !== 'object') {
            message.swipe_info[swipeId] = {};
        }
        if (!message.swipe_info[swipeId].extra || typeof message.swipe_info[swipeId].extra !== 'object') {
            message.swipe_info[swipeId].extra = {};
        }
        return message.swipe_info[swipeId].extra;
    }
    return null;
}

function getMessageVisualStore(message) {
    if (!message || typeof message !== 'object') return null;
    const swipeId = Number.isInteger(message.swipe_id) ? message.swipe_id : 0;
    const swipeStore = message.swipe_info?.[swipeId]?.extra?.tct_visuals;
    if (swipeStore && typeof swipeStore === 'object') return swipeStore;
    const msgStore = message.extra?.tct_visuals;
    if (msgStore && typeof msgStore === 'object') return msgStore;
    return null;
}

function writeMessageVisualStore(message, nextStore) {
    if (!message || typeof message !== 'object') return;
    if (!message.extra || typeof message.extra !== 'object') message.extra = {};
    message.extra.tct_visuals = nextStore;
    const swipeExtra = getSwipeExtraTarget(message);
    if (swipeExtra) swipeExtra.tct_visuals = nextStore;
}

export function installChatVisuals(owner, { settings, persist, openStudio, notify } = {}) {
    const win = window;
    const doc = win.document;
    const controller = () => owner.__TAVERN_OPTIMIZER__;
    const say = msg => {
        if (typeof notify === 'function') notify(msg);
        else controller()?.notify?.(msg) || win.toastr?.info?.(msg);
    };

    const getVisual = () => {
        settings.visual = ensureVisualSettings(settings.visual);
        return settings.visual;
    };

    const pendingStore = (owner.__TCT_PENDING_CHAT_VISUALS__ ||= new Map());
    const autoDispatched = (owner.__TCT_AUTO_VIS_DISPATCHED__ ||= new Map());
    const committedRecords = (owner.__TCT_COMMITTED_CHAT_VISUALS__ ||= new Map());
    const activeJobs = new Map(); // key -> { key, chatId, avatar, messageId, swipeId, label, controller, startedAt }
    let disposed = false;
    let renderTimer = 0;
    let chatSyncTimer = 0;
    let observer = null;
    let regexReg = null;
    let activePopover = null;
    let lightboxState = null;
    let stageCollapsed = false;
    let currentBgUrl = '';
    let charListObserver = null;
    let charListTimer = 0;
    let lastGenType = '';

    function normChatId(raw) {
        return String(raw || '').replace(/\.jsonl$/i, '');
    }

    function markAutoDispatched(key, tagHash) {
        if (autoDispatched.size >= 300) {
            const excess = autoDispatched.size - 249;
            let count = 0;
            for (const k of autoDispatched.keys()) {
                autoDispatched.delete(k);
                count += 1;
                if (count >= excess) break;
            }
        }
        autoDispatched.set(key, tagHash);
    }

    function resolveEditorAvatar() {
        const edited = doc.getElementById('avatar_url_pole')?.value?.trim();
        if (edited) return edited;
        const createPane = doc.getElementById('rm_ch_create_block');
        if (createPane && createPane.style.display !== 'none') return '__draft__';
        return activeCharacterInfo(getCtx(win))?.avatar || '';
    }

    function decorateCharacterListCards() {
        if (disposed) return;
        const container = doc.getElementById('rm_print_characters_block');
        if (!container) return;
        const ctx = getCtx(win);
        for (const card of container.querySelectorAll('.character_select')) {
            const nameBlock = card.querySelector('.character_name_block');
            if (!nameBlock || nameBlock.querySelector('.tct-char-card-cover-btn')) continue;
            const btn = doc.createElement('button');
            btn.type = 'button';
            btn.className = 'tct-char-card-cover-btn';
            btn.textContent = '🎨';
            btn.title = 'AI 生成 / 导出角色卡封面';
            btn.setAttribute('aria-label', 'AI 生成或导出角色卡封面');
            const stopOnly = e => {
                e.preventDefault();
                e.stopPropagation();
            };
            btn.addEventListener('pointerdown', stopOnly);
            btn.addEventListener('mousedown', stopOnly);
            btn.addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                const rawChid = card.getAttribute('data-chid') ?? card.getAttribute('chid');
                const chid = rawChid !== null && rawChid !== '' ? Number(rawChid) : NaN;
                const avatar = (Number.isInteger(chid) && ctx?.characters?.[chid]?.avatar)
                    || card.querySelector('.ch_avatar_url')?.textContent?.trim()
                    || '';
                openStudio?.({ tab: 'character', ...(avatar ? { avatar } : {}) });
            });
            nameBlock.append(btn);
        }
    }

    function mountCharacterCoverEntries() {
        if (disposed) return;
        const bottomBar = doc.querySelector('#avatar_controls .form_create_bottom_buttons_block');
        if (bottomBar && !doc.getElementById('tct-char-cover-icon-btn')) {
            const iconBtn = doc.createElement('button');
            iconBtn.type = 'button';
            iconBtn.id = 'tct-char-cover-icon-btn';
            iconBtn.className = 'menu_button fa-solid fa-wand-magic-sparkles tct-char-cover-icon-btn';
            iconBtn.title = 'AI 生成 / 导出角色卡封面';
            iconBtn.setAttribute('aria-label', 'AI 生成或导出角色卡封面');
            iconBtn.addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                openStudio?.({ tab: 'character', avatar: resolveEditorAvatar() });
            });
            bottomBar.append(iconBtn);
        }

        const avatarControls = doc.getElementById('avatar_controls');
        if (avatarControls && !doc.getElementById('tct-char-cover-bar')) {
            const bar = doc.createElement('div');
            bar.id = 'tct-char-cover-bar';
            bar.className = 'tct-char-cover-bar';

            const openBtn = doc.createElement('button');
            openBtn.type = 'button';
            openBtn.className = 'tct-char-cover-bar-btn';
            openBtn.textContent = '🎨 AI 生成封面';
            openBtn.title = '打开角色卡封面工坊（支持提炼词条、生成候选、设封面与导出 .png 卡）';
            openBtn.addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                openStudio?.({ tab: 'character', avatar: resolveEditorAvatar() });
            });

            const quickBtn = doc.createElement('button');
            quickBtn.type = 'button';
            quickBtn.className = 'tct-char-cover-bar-btn tct-char-cover-bar-btn-accent';
            quickBtn.textContent = '⚡ 一键出封面';
            quickBtn.title = '自动从当前角色卡提炼外貌词条并立即开始生图';
            quickBtn.addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                openStudio?.({ tab: 'character', avatar: resolveEditorAvatar(), autoGenerate: true });
            });

            bar.append(openBtn, quickBtn);
            avatarControls.append(bar);
        }

        const listBar = doc.getElementById('rm_button_bar');
        if (listBar && !doc.getElementById('tct-char-list-cover-btn')) {
            const listBtn = doc.createElement('button');
            listBtn.type = 'button';
            listBtn.id = 'tct-char-list-cover-btn';
            listBtn.className = 'menu_button fa-solid fa-wand-magic-sparkles tct-char-cover-icon-btn';
            listBtn.title = '打开 AI 角色卡封面工坊';
            listBtn.setAttribute('aria-label', '打开 AI 角色卡封面工坊');
            listBtn.addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                openStudio?.({ tab: 'character' });
            });
            listBar.append(listBtn);
        }

        const charListEl = doc.getElementById('rm_print_characters_block');
        if (charListEl && !charListObserver && typeof win.MutationObserver === 'function') {
            charListObserver = new win.MutationObserver(() => {
                if (charListTimer || disposed) return;
                charListTimer = win.setTimeout(() => {
                    charListTimer = 0;
                    decorateCharacterListCards();
                }, 80);
            });
            charListObserver.observe(charListEl, { childList: true });
        }
        decorateCharacterListCards();
    }

    function jobKey(avatar, chatId, messageId, swipeId) {
        return `${avatar || ''}\n${normChatId(chatId)}\n${messageId}\n${swipeId ?? 0}`;
    }

    function currentSnapshot(messageId) {
        const ctx = getCtx(win);
        if (!ctx || !Array.isArray(ctx.chat)) return null;
        const msg = ctx.chat[messageId];
        if (!msg) return null;
        const chInfo = activeCharacterInfo(ctx);
        const swipeId = Number.isInteger(msg.swipe_id) ? msg.swipe_id : 0;
        return {
            ctx,
            msg,
            avatar: chInfo?.avatar || '',
            charName: chInfo?.name || msg.name || 'Character',
            chatId: normChatId(ctx.chatId || ctx.getCurrentChatId?.() || ''),
            messageId,
            swipeId,
            textHead: String(msg.mes || '').slice(0, 120),
            rawText: String(msg.mes || ''),
        };
    }

    function matchesSnapshot(snap) {
        const ctx = getCtx(win);
        if (!ctx || !snap) return false;
        const curChatId = normChatId(ctx.chatId || ctx.getCurrentChatId?.() || '');
        if (curChatId !== normChatId(snap.chatId)) return false;
        const chInfo = activeCharacterInfo(ctx);
        if ((chInfo?.avatar || '') !== snap.avatar) return false;
        const msg = ctx.chat?.[snap.messageId];
        if (!msg) return false;
        const swipeId = Number.isInteger(msg.swipe_id) ? msg.swipe_id : 0;
        if (swipeId !== snap.swipeId) return false;
        const curHead = String(msg.mes || '').trim().slice(0, 60);
        const snapHead = String(snap.textHead || '').trim().slice(0, 60);
        if (curHead === snapHead) return true;
        if (snap.fromBackground === true && !msg.is_user) {
            if (snap.autoTagHash) {
                const msgTags = extractSceneImgTags(msg.mes);
                if (msgTags.length > 0 && hashStr(msgTags.join('\n||\n')) === snap.autoTagHash) return true;
            }
            if (String(msg.mes || '').trim().length > 0) return true;
        }
        return false;
    }

    /* ---------- Regex & Prompt Rule Sync ---------- */
    function syncRegexAndPrompt() {
        const ctx = getCtx(win);
        const v = getVisual();
        if (!ctx) return;

        if (typeof ctx.setExtensionPrompt === 'function') {
            const shouldInject = Boolean(v.enabled && v.autoTagGenerate && v.injectTagRule && v.tagRulePrompt.trim());
            const pos = ctx.extension_prompt_types?.IN_CHAT ?? 1;
            const role = ctx.extension_prompt_roles?.SYSTEM ?? 0;
            try {
                ctx.setExtensionPrompt(PROMPT_KEY, shouldInject ? v.tagRulePrompt.trim() : '', pos, 0, false, role);
            } catch { /* ignore */ }
        }

        if (!regexReg && typeof ctx.regex?.registerRegexProvider === 'function') {
            regexReg = ctx.regex.registerRegexProvider(REGEX_PROVIDER_ID, () => {
                const cur = getVisual();
                if (!cur.enabled) return [];
                const placement = ctx.regex?.placement;
                const userInput = placement?.USER_INPUT ?? 1;
                const aiOutput = placement?.AI_OUTPUT ?? 2;
                const scripts = [];
                if (cur.stripTagDisplay) {
                    scripts.push({
                        id: 'tct-vis-strip-display',
                        scriptName: 'AI Studio · 隐藏消息内 <scene_img> 生图标签',
                        findRegex: TAG_STRIP_REGEX,
                        replaceString: '',
                        trimStrings: [],
                        placement: [aiOutput],
                        disabled: false,
                        markdownOnly: true,
                        promptOnly: false,
                        pluginLanes: [],
                        runOnEdit: true,
                        substituteRegex: 0,
                        minDepth: null,
                        maxDepth: null,
                    });
                }
                if (cur.stripTagPrompt) {
                    scripts.push({
                        id: 'tct-vis-strip-prompt',
                        scriptName: 'AI Studio · 从上下文提示词剥离 <scene_img> 标签',
                        findRegex: TAG_STRIP_REGEX,
                        replaceString: '',
                        trimStrings: [],
                        placement: [userInput, aiOutput],
                        disabled: false,
                        markdownOnly: false,
                        promptOnly: true,
                        pluginLanes: [],
                        runOnEdit: false,
                        substituteRegex: 0,
                        minDepth: null,
                        maxDepth: null,
                    });
                }
                return scripts;
            });
        } else {
            regexReg?.refresh?.();
        }
    }

    /* ---------- Atmosphere Background & Stage ---------- */
    let bgLayer = null;
    let bgResetBtn = null;

    function applyChatBackground(imagePath, { persistBg = false } = {}) {
        const path = String(imagePath || '').trim();
        currentBgUrl = path;
        if (!bgLayer) {
            bgLayer = doc.createElement('div');
            bgLayer.className = 'tct-vis-bg-layer';
            doc.body.append(bgLayer);
        }
        if (!bgResetBtn) {
            bgResetBtn = doc.createElement('button');
            bgResetBtn.type = 'button';
            bgResetBtn.className = 'tct-vis-bg-reset';
            bgResetBtn.textContent = '✕ 恢复默认背景';
            bgResetBtn.addEventListener('click', () => applyChatBackground(''));
            doc.body.append(bgResetBtn);
        }
        if (path) {
            bgLayer.style.backgroundImage = `url("${path.replace(/"/g, '\\"')}")`;
            bgLayer.dataset.active = 'true';
            bgResetBtn.hidden = false;
            if (persistBg) say('已设为当前沉浸背景');
        } else {
            bgLayer.dataset.active = 'false';
            bgLayer.style.backgroundImage = '';
            bgResetBtn.hidden = true;
        }
    }

    function regenerateIllustration(item) {
        const chat = getCtx(win)?.chat;
        // Resolve the actual version on screen, including older entries without IDs.
        const messageId = chat?.findIndex(msg => getMessageVisualStore(msg)?.items?.includes(item)) ?? -1;
        if (messageId < 0) return say('当前对话中找不到这张图片，请重新打开插画');
        void runMessageGeneration(messageId, {
            original: item,
            sceneTags: item.scenePrompt,
            aspect: item.aspect,
            qualityTier: item.qualityTier,
        });
    }

    function regenerateButton(getItem) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'tct-vis-mini-btn';
        button.title = '沿用原图提示词，换随机种子生成新版本，保留原图';
        button.addEventListener('click', event => {
            event.stopPropagation();
            regenerateIllustration(getItem());
        });
        setRegenerateBusy(button, false);
        return button;
    }

    function setRegenerateBusy(button, busy) {
        button.disabled = busy;
        button.textContent = busy ? '生成中…' : '重新生成';
    }

    function refreshRegenerateButtons() {
        const busy = item => [...activeJobs.values()].some(job => getMessageVisualStore(job.msg)?.items?.includes(item));
        if (stageRegenerate) setRegenerateBusy(stageRegenerate, busy(stageItem));
        if (lightboxRegenerate) setRegenerateBusy(lightboxRegenerate, busy(lightboxState?.item));
    }

    const STAGE_PRESETS = [
        { id: 'sm', label: '小', w: 280, h: 400 },
        { id: 'md', label: '中', w: 380, h: 540 },
        { id: 'lg', label: '大', w: 520, h: 740 },
        { id: 'xl', label: '特大', w: 680, h: 860 },
    ];
    let stageEl = null;
    let stageTitleEl = null;
    let stageBody = null;
    let stageImg = null;
    let stageItem = null;
    let stageRegenerate = null;
    let stageSizeBadge = null;
    let stageCaption = null;
    let stageToggleBtn = null;
    let stagePresetBtns = [];

    function applyStageGeometry() {
        if (!stageEl) return;
        const v = getVisual();
        const maxW = Math.max(220, (win.innerWidth || 1280) - 24);
        const maxH = Math.max(220, (win.innerHeight || 800) - 24);
        const w = Math.min(Math.max(220, v.stageWidth || 380), maxW);
        const h = Math.min(Math.max(220, v.stageHeight || 540), maxH);
        const effW = stageCollapsed ? Math.min(w, 340) : w;
        const effH = stageCollapsed ? 42 : h;
        stageEl.style.width = `${Math.round(effW)}px`;
        stageEl.style.height = stageCollapsed ? 'auto' : `${Math.round(effH)}px`;

        if (Number.isFinite(v.stageX) && Number.isFinite(v.stageY)) {
            const clampedX = Math.max(8, Math.min(v.stageX, Math.max(8, (win.innerWidth || 1280) - effW - 8)));
            const clampedY = Math.max(8, Math.min(v.stageY, Math.max(8, (win.innerHeight || 800) - effH - 8)));
            stageEl.style.left = `${Math.round(clampedX)}px`;
            stageEl.style.top = `${Math.round(clampedY)}px`;
            stageEl.style.right = 'auto';
            stageEl.style.bottom = 'auto';
        } else {
            stageEl.style.left = '';
            stageEl.style.top = '';
            stageEl.style.right = '16px';
            stageEl.style.bottom = '58px';
        }

        for (const { btn, preset } of stagePresetBtns) {
            const match = Math.abs((v.stageWidth || 380) - preset.w) <= 12 && Math.abs((v.stageHeight || 540) - preset.h) <= 12;
            btn.dataset.active = String(match);
        }
    }

    function ensureStage() {
        if (stageEl) return stageEl;
        stageEl = doc.createElement('aside');
        stageEl.className = 'tct-vis-stage';
        stageEl.hidden = true;
        stageEl.dataset.night = String(owner.localStorage?.getItem('tavern-optimizer.night-mode') === 'on');

        const header = doc.createElement('div');
        header.className = 'tct-vis-stage-head';
        const title = doc.createElement('span');
        title.className = 'tct-vis-stage-title';
        title.textContent = '🖼️ 场景画框';
        title.title = '按住此处拖拽移动画框；拖拽四角/四边可自由缩放';
        stageTitleEl = title;

        const tools = doc.createElement('div');
        tools.className = 'tct-vis-stage-tools';
        stagePresetBtns = [];
        for (const preset of STAGE_PRESETS) {
            const pBtn = doc.createElement('button');
            pBtn.type = 'button';
            pBtn.className = 'tct-vis-mini-btn tct-vis-stage-btn';
            pBtn.textContent = preset.label;
            pBtn.title = `设为${preset.label}尺寸 (${preset.w}×${preset.h})`;
            pBtn.addEventListener('click', e => {
                e.stopPropagation();
                const v = getVisual();
                v.stageWidth = preset.w;
                v.stageHeight = preset.h;
                stageCollapsed = false;
                stageEl.dataset.collapsed = 'false';
                stageToggleBtn.textContent = '收起';
                applyStageGeometry();
                persist?.();
            });
            stagePresetBtns.push({ btn: pBtn, preset });
            tools.append(pBtn);
        }

        const zoomBtn = doc.createElement('button');
        zoomBtn.type = 'button';
        zoomBtn.className = 'tct-vis-mini-btn tct-vis-stage-btn';
        zoomBtn.textContent = '🔍';
        zoomBtn.title = '全屏灯箱查看';
        zoomBtn.addEventListener('click', e => {
            e.stopPropagation();
            openLightbox(stageItem);
        });

        const resetBtn = doc.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'tct-vis-mini-btn tct-vis-stage-btn';
        resetBtn.textContent = '⟲';
        resetBtn.title = '重置画框位置与默认大小 (380×540)';
        resetBtn.addEventListener('click', e => {
            e.stopPropagation();
            const v = getVisual();
            v.stageWidth = 380;
            v.stageHeight = 540;
            v.stageX = null;
            v.stageY = null;
            stageCollapsed = false;
            stageEl.dataset.collapsed = 'false';
            stageToggleBtn.textContent = '收起';
            applyStageGeometry();
            persist?.();
        });

        stageToggleBtn = doc.createElement('button');
        stageToggleBtn.type = 'button';
        stageToggleBtn.className = 'tct-vis-mini-btn tct-vis-stage-btn';
        stageToggleBtn.textContent = '收起';
        stageToggleBtn.addEventListener('click', e => {
            e.stopPropagation();
            stageCollapsed = !stageCollapsed;
            stageEl.dataset.collapsed = String(stageCollapsed);
            stageToggleBtn.textContent = stageCollapsed ? '展开' : '收起';
            applyStageGeometry();
        });

        tools.append(zoomBtn, resetBtn, stageToggleBtn);
        header.append(title, tools);

        header.addEventListener('pointerdown', e => {
            if (e.button !== 0 || e.target?.closest?.('button')) return;
            e.preventDefault();
            const rect = stageEl.getBoundingClientRect();
            const startX = e.clientX;
            const startY = e.clientY;
            const origLeft = rect.left;
            const origTop = rect.top;
            stageEl.dataset.dragging = 'true';
            header.setPointerCapture?.(e.pointerId);

            const onMove = ev => {
                const v = getVisual();
                const maxLeft = Math.max(8, (win.innerWidth || 1280) - rect.width - 8);
                const maxTop = Math.max(8, (win.innerHeight || 800) - Math.min(rect.height, 44) - 8);
                v.stageX = Math.round(Math.max(8, Math.min(maxLeft, origLeft + (ev.clientX - startX))));
                v.stageY = Math.round(Math.max(8, Math.min(maxTop, origTop + (ev.clientY - startY))));
                applyStageGeometry();
            };
            const onEnd = ev => {
                stageEl.dataset.dragging = 'false';
                header.releasePointerCapture?.(ev.pointerId);
                header.removeEventListener('pointermove', onMove);
                header.removeEventListener('pointerup', onEnd);
                header.removeEventListener('pointercancel', onEnd);
                persist?.();
            };
            header.addEventListener('pointermove', onMove);
            header.addEventListener('pointerup', onEnd);
            header.addEventListener('pointercancel', onEnd);
        });

        stageBody = doc.createElement('div');
        stageBody.className = 'tct-vis-stage-body';
        stageImg = doc.createElement('img');
        stageImg.alt = '场景视觉预览';
        stageImg.addEventListener('click', () => openLightbox(stageItem));
        stageSizeBadge = doc.createElement('div');
        stageSizeBadge.className = 'tct-vis-stage-size-badge';
        stageBody.append(stageImg, stageSizeBadge);

        const footer = doc.createElement('div');
        footer.className = 'tct-vis-stage-cap';
        stageCaption = doc.createElement('span');
        stageRegenerate = regenerateButton(() => stageItem);
        stageRegenerate.classList.add('tct-vis-stage-btn');
        footer.append(stageCaption, imageCopyButton(stageImg, 'tct-vis-mini-btn tct-vis-stage-btn', say), stageRegenerate);
        stageEl.append(header, stageBody, footer);

        for (const dir of ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se']) {
            const handle = doc.createElement('div');
            handle.className = `tct-vis-stage-handle tct-vis-stage-handle-${dir}`;
            handle.dataset.dir = dir;
            handle.title = '拖拽调整场景画框大小';
            handle.addEventListener('pointerdown', e => {
                if (e.button !== 0 || stageCollapsed) return;
                e.preventDefault();
                e.stopPropagation();
                const rect = stageEl.getBoundingClientRect();
                const startX = e.clientX;
                const startY = e.clientY;
                const origLeft = rect.left;
                const origTop = rect.top;
                const origRight = rect.right;
                const origBottom = rect.bottom;
                const origW = rect.width;
                const origH = rect.height;
                const vStart = getVisual();
                const useExplicitPos = Number.isFinite(vStart.stageX) && Number.isFinite(vStart.stageY);
                const maxW = Math.min(1080, Math.max(220, (win.innerWidth || 1280) - 24));
                const maxH = Math.min(1000, Math.max(220, (win.innerHeight || 800) - 24));

                stageEl.dataset.resizing = 'true';
                handle.setPointerCapture?.(e.pointerId);

                const onMove = ev => {
                    const dx = ev.clientX - startX;
                    const dy = ev.clientY - startY;
                    let nextW = origW;
                    let nextH = origH;
                    let nextLeft = origLeft;
                    let nextTop = origTop;

                    if (dir.includes('e')) {
                        nextW = Math.max(220, Math.min(maxW, origW + dx));
                    } else if (dir.includes('w')) {
                        nextW = Math.max(220, Math.min(maxW, origW - dx));
                        nextLeft = origRight - nextW;
                    }
                    if (dir.includes('s')) {
                        nextH = Math.max(220, Math.min(maxH, origH + dy));
                    } else if (dir.includes('n')) {
                        nextH = Math.max(220, Math.min(maxH, origH - dy));
                        nextTop = origBottom - nextH;
                    }

                    const v = getVisual();
                    v.stageWidth = Math.round(nextW);
                    v.stageHeight = Math.round(nextH);
                    if (useExplicitPos || dir.includes('n') || dir.includes('w')) {
                        // Only pin explicit coordinates if user already detached or pulled east/south away from default bottom-right,
                        // OR keep bottom-right dock when pulling nw from default bottom-right anchor.
                        if (useExplicitPos || dir.includes('e') || dir.includes('s')) {
                            v.stageX = Math.round(nextLeft);
                            v.stageY = Math.round(nextTop);
                        }
                    }
                    stageSizeBadge.textContent = `${v.stageWidth} × ${v.stageHeight}`;
                    applyStageGeometry();
                };

                const onEnd = ev => {
                    stageEl.dataset.resizing = 'false';
                    handle.releasePointerCapture?.(ev.pointerId);
                    handle.removeEventListener('pointermove', onMove);
                    handle.removeEventListener('pointerup', onEnd);
                    handle.removeEventListener('pointercancel', onEnd);
                    persist?.();
                };
                handle.addEventListener('pointermove', onMove);
                handle.addEventListener('pointerup', onEnd);
                handle.addEventListener('pointercancel', onEnd);
            });
            stageEl.append(handle);
        }

        doc.body.append(stageEl);
        applyStageGeometry();
        return stageEl;
    }

    function updateStage() {
        const v = getVisual();
        const ctx = getCtx(win);
        const stage = ensureStage();
        stageItem = null;
        stage.dataset.night = String(owner.localStorage?.getItem('tavern-optimizer.night-mode') === 'on');
        if (!v.enabled || !v.immersiveStage || !ctx || !Array.isArray(ctx.chat) || ctx.chat.length === 0) {
            stage.hidden = true;
            return;
        }
        let latest = null;
        for (let i = ctx.chat.length - 1; i >= 0; i -= 1) {
            const store = getMessageVisualStore(ctx.chat[i]);
            if (store && Array.isArray(store.items) && store.items.length > 0) {
                const idx = Math.min(store.items.length - 1, Math.max(0, store.activeIndex ?? store.items.length - 1));
                latest = store.items[idx];
                break;
            }
        }
        if (!latest?.path) {
            stage.hidden = true;
            return;
        }
        stage.hidden = false;
        stage.dataset.collapsed = String(stageCollapsed);
        stageImg.src = latest.path;
        stageItem = latest;
        if (stageTitleEl) {
            stageTitleEl.textContent = latest.shotTotal > 1
                ? `🖼️ 场景画框 · 分镜 ${String(latest.shotIndex || 1).padStart(2, '0')}/${String(latest.shotTotal).padStart(2, '0')}`
                : '🖼️ 场景画框';
        }
        refreshRegenerateButtons();
        stageCaption.textContent = latest.scenePrompt || latest.prompt || '';
        applyStageGeometry();
    }

    /* ---------- Lightbox ---------- */
    let lightboxRoot = null;
    let lightboxImg = null;
    let lightboxCopy = null;
    let lightboxRegenerate = null;
    let lightboxMeta = null;
    let lightboxPrompt = null;

    function ensureLightbox() {
        if (lightboxRoot) return lightboxRoot;
        lightboxRoot = doc.createElement('div');
        lightboxRoot.id = 'tct-vis-lightbox';
        lightboxRoot.hidden = true;
        lightboxRoot.dataset.night = String(owner.localStorage?.getItem('tavern-optimizer.night-mode') === 'on');

        const panel = doc.createElement('div');
        panel.className = 'tct-vis-lb-panel';

        const top = doc.createElement('div');
        top.className = 'tct-vis-lb-top';
        lightboxMeta = doc.createElement('div');
        lightboxMeta.className = 'tct-vis-lb-meta';
        const actions = doc.createElement('div');
        actions.className = 'tct-vis-lb-actions';
        lightboxImg = doc.createElement('img');
        lightboxImg.alt = '高清插画预览';
        lightboxCopy = imageCopyButton(lightboxImg, 'tct-vis-mini-btn', say);
        lightboxCopy.title = '复制图片 (Ctrl+C)';
        lightboxRegenerate = regenerateButton(() => lightboxState?.item);

        const mkBtn = (label, fn) => {
            const b = doc.createElement('button');
            b.type = 'button';
            b.className = 'tct-vis-mini-btn';
            b.textContent = label;
            b.addEventListener('click', fn);
            return b;
        };

        actions.append(
            mkBtn('◀ 上一张', () => stepLightbox(-1)),
            mkBtn('下一张 ▶', () => stepLightbox(1)),
            lightboxCopy,
            lightboxRegenerate,
            mkBtn('🖼️ 设为背景', () => {
                if (lightboxState?.item?.path) applyChatBackground(lightboxState.item.path, { persistBg: true });
            }),
            mkBtn('📋 复制词条', async () => {
                const text = lightboxPrompt.textContent;
                if (!text) return say('这张图片没有提示词');
                try {
                    await win.navigator.clipboard.writeText(text);
                    say('已复制完整生图提示词');
                } catch {
                    say('复制词条失败，请选中下方提示词手动复制');
                }
            }),
            mkBtn('✕ 关闭', closeLightbox),
        );
        top.append(lightboxMeta, actions);

        const body = doc.createElement('div');
        body.className = 'tct-vis-lb-body';
        body.append(lightboxImg);

        lightboxPrompt = doc.createElement('div');
        lightboxPrompt.className = 'tct-vis-lb-prompt';

        panel.append(top, body, lightboxPrompt);
        lightboxRoot.append(panel);
        lightboxRoot.addEventListener('pointerdown', e => {
            if (e.target === lightboxRoot) closeLightbox();
        });
        doc.body.append(lightboxRoot);
        return lightboxRoot;
    }

    function collectChatVisualList() {
        const ctx = getCtx(win);
        const list = [];
        for (const msg of ctx?.chat || []) {
            const store = getMessageVisualStore(msg);
            for (const item of store?.items || []) {
                if (item?.path) list.push(item);
            }
        }
        return list;
    }

    function refreshLightboxList(item) {
        const list = collectChatVisualList();
        const index = list.indexOf(item);
        lightboxState = index < 0 ? { list: [item], index: 0, item } : { list, index, item };
        renderLightbox();
    }

    function openLightbox(item) {
        if (!item?.path) return;
        const lb = ensureLightbox();
        lb.dataset.night = String(owner.localStorage?.getItem('tavern-optimizer.night-mode') === 'on');
        refreshLightboxList(item);
        lb.hidden = false;
        lightboxCopy.focus({ preventScroll: true });
    }

    function renderLightbox() {
        if (!lightboxState) return;
        refreshRegenerateButtons();
        const item = lightboxState.item;
        lightboxImg.src = item.path;
        const shotLabel = item.shotTotal > 1
            ? `分镜 ${item.shotIndex || 1}/${item.shotTotal}${item.shotTitle ? `「${item.shotTitle}」` : ''}`
            : (item.shotTitle ? `「${item.shotTitle}」` : '');
        lightboxMeta.textContent = [
            shotLabel,
            item.model || '',
            item.width && item.height ? `${item.width}×${item.height}` : '',
            item.seed !== undefined ? `Seed ${item.seed}` : '',
            item.backend === 'comfy' ? 'ComfyUI' : 'Forge Neo',
            lightboxState.list.length > 1 ? `${lightboxState.index + 1}/${lightboxState.list.length}` : '',
        ].filter(Boolean).join(' · ');
        lightboxPrompt.textContent = item.prompt || item.scenePrompt || '';
    }

    function stepLightbox(delta) {
        if (!lightboxState || lightboxState.list.length <= 1) return;
        const len = lightboxState.list.length;
        const next = (lightboxState.index + delta + len) % len;
        lightboxState.index = next;
        lightboxState.item = lightboxState.list[next];
        renderLightbox();
    }

    function closeLightbox() {
        if (lightboxRoot) lightboxRoot.hidden = true;
        lightboxState = null;
    }

    /* ---------- Attach / Persist Helper & Anti-Overwrite Guard ---------- */
    function isSameVisualRecord(a, b) {
        if (!a || !b) return false;
        if (a.id && b.id && a.id === b.id) return true;
        if (a.path && b.path && a.path === b.path) return true;
        return false;
    }

    function sortStoryboardGroupItems(items) {
        if (!Array.isArray(items) || items.length < 2) return items;
        const out = [...items];
        // Keep group blocks contiguous while ensuring shots inside the same storyboardGroupId stay ordered by shotIndex (unless newer versions exist)
        const groupIndices = new Map();
        for (let i = 0; i < out.length; i += 1) {
            const gid = out[i]?.storyboardGroupId;
            if (!gid) continue;
            if (!groupIndices.has(gid)) groupIndices.set(gid, []);
            groupIndices.get(gid).push(i);
        }
        for (const indices of groupIndices.values()) {
            if (indices.length < 2) continue;
            const subset = indices.map(idx => out[idx]);
            subset.sort((a, b) => (Number(a.shotIndex) || 0) - (Number(b.shotIndex) || 0) || (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0));
            for (let k = 0; k < indices.length; k += 1) {
                out[indices[k]] = subset[k];
            }
        }
        return out;
    }

    function rememberCommittedRecord(key, record) {
        if (!key || !record?.path) return;
        if (committedRecords.size >= 120 && !committedRecords.has(key)) {
            const oldestKey = committedRecords.keys().next().value;
            if (oldestKey !== undefined) committedRecords.delete(oldestKey);
        }
        const list = committedRecords.get(key) || [];
        if (!list.some(it => isSameVisualRecord(it, record))) {
            list.push(record);
            committedRecords.set(key, list);
        }
    }

    function forgetCommittedRecords(key, predicate) {
        const list = committedRecords.get(key);
        if (!Array.isArray(list) || list.length === 0) return;
        const next = list.filter(it => !predicate(it));
        if (next.length === 0) committedRecords.delete(key);
        else committedRecords.set(key, next);
    }

    function mergeMissingCommittedItems(existingItems, key) {
        const base = Array.isArray(existingItems) ? [...existingItems] : [];
        const cached = committedRecords.get(key);
        if (!Array.isArray(cached) || cached.length === 0) return { items: base, healed: false };
        let healed = false;
        for (const rec of cached) {
            if (!rec?.path) continue;
            if (!base.some(it => isSameVisualRecord(it, rec))) {
                base.push(rec);
                healed = true;
            }
        }
        return {
            items: healed ? sortStoryboardGroupItems(base) : base,
            healed,
        };
    }

    async function attachVisualToSnapshot(snap, record, { setActive = true, preferGridView = false } = {}) {
        const key = jobKey(snap.avatar, snap.chatId, snap.messageId, snap.swipeId);
        rememberCommittedRecord(key, record);
        if (!matchesSnapshot(snap)) {
            const list = pendingStore.get(key) || [];
            if (!list.some(entry => entry.record?.id === record.id || (record.autoTagHash && record.shotIndex === entry.record?.shotIndex && entry.record?.autoTagHash === record.autoTagHash))) {
                list.push({ record, setActive, preferGridView });
                pendingStore.set(key, list);
                if (snap.fromBackground && (!record.shotTotal || record.shotIndex === record.shotTotal)) {
                    say(`🎨 后台对话「${snap.charName || '角色'}」第 ${snap.messageId} 楼配图已就绪`);
                }
            }
            return false;
        }
        const ctx = getCtx(win);
        const msg = ctx.chat[snap.messageId];
        const prev = getMessageVisualStore(msg) || { items: [], activeIndex: 0 };
        const { items: baseItems, healed } = mergeMissingCommittedItems(prev.items, key);
        const alreadyPresent = baseItems.some(item => isSameVisualRecord(item, record) || (record.autoTagHash && record.shotIndex === item.shotIndex && item.autoTagHash === record.autoTagHash));
        if (alreadyPresent && !healed) {
            return true;
        }
        const items = sortStoryboardGroupItems(alreadyPresent ? baseItems : [...baseItems, record]);
        const recordIdx = items.findIndex(it => isSameVisualRecord(it, record));
        const nextStore = {
            ...prev,
            items,
            activeIndex: setActive ? (recordIdx >= 0 ? recordIdx : items.length - 1) : Math.min(items.length - 1, prev.activeIndex ?? 0),
            collapsed: false,
            ...(preferGridView ? { viewMode: getVisual().storyboardLayout === 'single' ? 'single' : 'grid' } : {}),
        };
        delete nextStore.dismissedAutoHash;
        writeMessageVisualStore(msg, nextStore);
        await ctx.saveChat?.().catch(() => {});
        if (getVisual().autoSetBg && record.path && (!record.shotIndex || record.shotIndex === 1)) {
            applyChatBackground(record.path);
        }
        scheduleRender();
        return true;
    }

    async function flushPendingVisuals() {
        const ctx = getCtx(win);
        if (!ctx || !Array.isArray(ctx.chat) || pendingStore.size === 0) return;
        const curChatId = normChatId(ctx.chatId || ctx.getCurrentChatId?.() || '');
        const avatar = activeCharacterInfo(ctx)?.avatar || '';
        let dirty = false;
        for (const [key, list] of [...pendingStore.entries()]) {
            const [kAvatar, kChatId, kMsgId, kSwipeId] = key.split('\n');
            if (kAvatar !== avatar || normChatId(kChatId) !== curChatId) continue;
            const msgId = Number(kMsgId);
            const msg = ctx.chat[msgId];
            if (!msg || (Number.isInteger(msg.swipe_id) ? msg.swipe_id : 0) !== Number(kSwipeId)) continue;
            const prev = getMessageVisualStore(msg) || { items: [], activeIndex: 0 };
            const { items } = mergeMissingCommittedItems(prev.items, key);
            let activeIndex = prev.activeIndex ?? 0;
            let forceGrid = false;
            for (const entry of list) {
                const rec = entry?.record;
                if (!rec) continue;
                rememberCommittedRecord(key, rec);
                const dup = items.some(item => isSameVisualRecord(item, rec) || (rec.autoTagHash && rec.shotIndex === item.shotIndex && item.autoTagHash === rec.autoTagHash));
                if (dup) continue;
                items.push(rec);
                if (entry.setActive) activeIndex = items.length - 1;
                if (entry.preferGridView) forceGrid = true;
            }
            const sortedItems = sortStoryboardGroupItems(items);
            writeMessageVisualStore(msg, {
                ...prev,
                items: sortedItems,
                activeIndex: Math.min(sortedItems.length - 1, Math.max(0, activeIndex)),
                collapsed: false,
                ...(forceGrid ? { viewMode: getVisual().storyboardLayout === 'single' ? 'single' : 'grid' } : {}),
            });
            pendingStore.delete(key);
            dirty = true;
        }
        if (dirty) {
            await ctx.saveChat?.().catch(() => {});
            scheduleRender();
        }
    }

    /* ---------- Generation Runner (Single & Multi-Shot Storyboard) ---------- */
    function stripLowerBodyOutfitForFaceCloseUp(outfitTags, shotTags) {
        if (!outfitTags) return '';
        const normShot = String(shotTags || '').replace(/_/g, ' ').toLowerCase();
        const isFaceCloseUp = /\b(?:close-up|face focus|portrait)\b/.test(normShot)
            && !/\b(?:full body|cowboy shot|sitting on lap|bare legs|barefoot|skirt|pants)\b/.test(normShot);
        if (!isFaceCloseUp) return outfitTags;
        return String(outfitTags)
            .split(/[\n,]+/)
            .map(s => s.trim())
            .filter(s => s && !/\b(?:boots?|shoes?|heels?|socks?|thighhighs?|pantyhose|stockings?|skirt|pants|tight pants|leg wraps|greaves)\b/i.test(s.replace(/_/g, ' ')))
            .join(', ');
    }

    async function buildStoryboardPlan(snap, job, v, {
        sceneTags,
        aspect,
        qualityTier,
        seed,
        storyboardModeOverride = '',
        maxShotsOverride = null,
    }) {
        const charAnchor = snap.avatar ? v.characterVisuals?.[snap.avatar] : null;
        const ctxCharDesc = String(snap.ctx?.characters?.[snap.ctx.characterId]?.description || '').trim();
        let effectiveAnchorTags = charAnchor?.appearanceTags || '';
        let mainCharPromptTag = '';

        if (effectiveAnchorTags) {
            const m = /\b([a-z0-9_.'\-]+(?:_|\s+)\\?\([a-z0-9_.'\-\s]+\\?\))/i.exec(effectiveAnchorTags);
            if (m) mainCharPromptTag = m[1].replace(/\\+([()])/g, '$1').replace(/\s+/g, '_').toLowerCase();
        } else if (snap.charName) {
            const booru = await lookupCharacterBooruTags(win, {
                characterName: snap.charName,
                description: ctxCharDesc,
                signal: job.controller.signal,
            }).catch(() => null);
            if (booru?.matched) {
                mainCharPromptTag = String(booru.characterPromptTag || '').toLowerCase();
                effectiveAnchorTags = [
                    booru.characterPromptTag,
                    booru.seriesPromptTag,
                    ...pickIdentityAppearanceTags(booru.signatureTags),
                ].filter(Boolean).join(', ');
            }
        }

        const effSbMode = STORYBOARD_MODES[storyboardModeOverride]
            ? storyboardModeOverride
            : (STORYBOARD_MODES[v.storyboardMode] ? v.storyboardMode : 'auto');
        const configuredMax = Math.max(1, Math.min(4, Number(maxShotsOverride ?? v.storyboardMaxShots) || 3));
        const defaultAspect = aspect || charAnchor?.preferredAspect || v.aspect;
        const chosenTier = qualityTier || v.qualityTier;

        const rawText = snap.rawText ?? snap.msg?.mes ?? '';
        let rawSceneSource = Array.isArray(sceneTags)
            ? sceneTags.filter(Boolean)
            : (String(sceneTags || '').trim() ? [String(sceneTags).trim()] : []);

        if (rawSceneSource.length === 0 && rawText) {
            const extracted = extractSceneImgTags(rawText);
            if (extracted.length > 0) rawSceneSource = extracted;
        }

        const explicitMultiInInput = rawSceneSource.some(b => b.includes('||') || /\n\s*(?:\[|(?:shot|panel|镜头|分镜)\s*\d+)/i.test(b)) || rawSceneSource.length > 1;

        if (rawSceneSource.length === 0 && rawText.trim()) {
            job.stage = 'extracting';
            scheduleRender();
            const recent = snap.ctx && Array.isArray(snap.ctx.chat)
                ? snap.ctx.chat
                    .slice(Math.max(0, snap.messageId - 4), snap.messageId)
                    .map(m => `${m.name || (m.is_user ? 'User' : 'Char')}: ${cleanStoryTextForVisualExtraction(m.mes).slice(0, 360)}`)
                    .filter(line => !/:\s*$/.test(line))
                    .join('\n')
                : '';
            const llmScene = await extractVisualTagsWithLLM(win, {
                mode: 'scene',
                characterName: snap.charName,
                messageText: rawText,
                recentContext: recent,
                anchorTags: effectiveAnchorTags,
                characterAppearanceHint: charAnchor?.appearanceTags ? '' : ctxCharDesc.slice(0, 500),
                useAnima: v.backend === 'comfy' && v.comfyPipeline === 'jiuguan_v1_anima',
                storyboardMode: effSbMode,
                maxShots: effSbMode === 'single' ? 1 : configuredMax,
                signal: job.controller.signal,
            });
            if (llmScene) rawSceneSource = [llmScene];
            job.stage = 'generating';
            scheduleRender();
        }
        if (rawSceneSource.length === 0) return [];

        const parseLimit = explicitMultiInInput
            ? Math.max(configuredMax, 4)
            : (effSbMode === 'single' ? 1 : configuredMax);

        const parsedShots = parseStoryboardShots(rawSceneSource, {
            defaultAspect,
            maxShots: parseLimit,
            anchorTags: effectiveAnchorTags,
            mainCharPromptTag,
        });
        if (parsedShots.length === 0) return [];

        const groupId = parsedShots.length > 1 ? makeId('sb') : undefined;
        const rawJoinedSource = rawSceneSource.join('\n||\n');

        return parsedShots.map((shot, idx) => {
            let shotAnchor = effectiveAnchorTags;
            let shotOutfit = charAnchor?.outfitTags || '';
            let shotLoras = charAnchor?.loras || [];

            if (shot.role === 'cutaway') {
                shotAnchor = '';
                shotOutfit = '';
                shotLoras = [];
            } else if (shot.role === 'focus') {
                shotAnchor = extractFocusTraitAnchor(effectiveAnchorTags, shot.tags);
                shotOutfit = '';
                shotLoras = [];
            } else {
                if (!charAnchor?.appearanceTags && mainCharPromptTag) {
                    const explicitChars = [...shot.tags.matchAll(/\b([a-z0-9_.'\-]+_\([a-z0-9_.'\-]+\))/gi)].map(m => m[1].toLowerCase());
                    if (explicitChars.length > 0 && !explicitChars.includes(mainCharPromptTag)) {
                        shotAnchor = '';
                        shotOutfit = '';
                        shotLoras = [];
                    }
                }
                shotOutfit = stripLowerBodyOutfitForFaceCloseUp(shotOutfit, shot.tags);
            }

            const chosenShotAspect = (parsedShots.length === 1 && aspect) ? aspect : (shot.aspect || defaultAspect);
            const shotSeed = Number.isInteger(Number(seed)) && Number(seed) >= 0 ? Number(seed) + idx : -1;
            const headerTag = parsedShots.length > 1 || shot.title || shot.role !== 'anchor'
                ? `[${[shot.title || `分镜${shot.index}`, chosenShotAspect, shot.role].join(' | ')}] ${shot.tags}`
                : shot.tags;

            return {
                request: {
                    anchorTags: shotAnchor,
                    outfitTags: shotOutfit,
                    sceneTags: shot.tags,
                    extraNegative: shot.role === 'cutaway' ? '' : (charAnchor?.extraNegative || ''),
                    stylePreset: charAnchor?.stylePreset || v.stylePreset,
                    model: charAnchor?.modelOverride || v.model,
                    loras: shotLoras,
                    aspect: chosenShotAspect,
                    qualityTier: chosenTier,
                    seed: shotSeed,
                },
                shotMeta: {
                    storyboardGroupId: groupId,
                    shotIndex: shot.index,
                    shotTotal: parsedShots.length,
                    shotTitle: shot.title || '',
                    shotRole: shot.role || 'anchor',
                    formattedShotPrompt: headerTag,
                    storyboardScript: parsedShots.length > 1 ? rawJoinedSource : '',
                },
            };
        });
    }

    async function runSnapshotGeneration(snap, {
        original = null,
        sceneTags = '',
        aspect = null,
        qualityTier = null,
        seed = -1,
        storyboardModeOverride = '',
        maxShotsOverride = null,
        replaceShotMeta = null,
        autoTagHash = '',
        isAutoFallback = false,
        silentError = false,
    } = {}) {
        if (!snap) return;
        const v = getVisual();
        const key = jobKey(snap.avatar, snap.chatId, snap.messageId, snap.swipeId);
        if (activeJobs.has(key)) {
            if (original) say('这一楼正在生成图片，请稍候');
            return;
        }

        const ctrl = new AbortController();
        const job = {
            key,
            ...snap,
            backend: original?.backend || v.backend,
            stage: 'generating',
            shotCurrent: 0,
            shotTotal: 1,
            shotTitle: '',
            controller: ctrl,
            startedAt: Date.now(),
        };
        activeJobs.set(key, job);
        refreshRegenerateButtons();
        scheduleRender();

        try {
            const plan = original?.prompt?.trim()
                ? [{
                    request: regenerationRequest(original),
                    shotMeta: {
                        storyboardGroupId: original.storyboardGroupId,
                        shotIndex: original.shotIndex,
                        shotTotal: original.shotTotal,
                        shotTitle: original.shotTitle || '',
                        shotRole: original.shotRole || 'anchor',
                        formattedShotPrompt: original.scenePrompt || '',
                        storyboardScript: original.storyboardScript || '',
                    },
                }]
                : await buildStoryboardPlan(snap, job, v, {
                    sceneTags,
                    aspect,
                    qualityTier,
                    seed,
                    storyboardModeOverride,
                    maxShotsOverride,
                });

            if (!plan || plan.length === 0) {
                if (original) say('缺少原图提示词，请先填写画面词');
                return;
            }

            if (replaceShotMeta && plan.length === 1) {
                plan[0].shotMeta = {
                    ...plan[0].shotMeta,
                    storyboardGroupId: replaceShotMeta.storyboardGroupId,
                    shotIndex: replaceShotMeta.shotIndex,
                    shotTotal: replaceShotMeta.shotTotal,
                    shotTitle: plan[0].shotMeta.shotTitle || replaceShotMeta.shotTitle || '',
                    storyboardScript: replaceShotMeta.storyboardScript || '',
                };
            }

            job.shotTotal = plan.length;
            const isMultiStoryboard = plan.length > 1 || Boolean(plan[0]?.shotMeta?.storyboardGroupId);

            for (let i = 0; i < plan.length; i += 1) {
                ctrl.signal.throwIfAborted();
                const { request, shotMeta } = plan[i];
                job.shotCurrent = i + 1;
                job.shotTitle = shotMeta.shotTitle || (plan.length > 1 ? `镜头 ${i + 1}` : '');
                scheduleRender();

                const labelSuffix = plan.length > 1
                    ? ` 分镜 ${i + 1}/${plan.length}${shotMeta.shotTitle ? `·${shotMeta.shotTitle}` : ''}`
                    : '';
                const result = await generateImage(win, v, request, {
                    owner,
                    signal: ctrl.signal,
                    label: `${snap.charName || '对话'} #${snap.messageId}${labelSuffix}`,
                });

                ctrl.signal.throwIfAborted();
                const savedPath = await uploadImageToLuker(win, {
                    base64: result.base64,
                    format: result.format || 'png',
                    chName: snap.charName || 'AI_Studio',
                    filename: `scene_${Date.now()}_${i + 1}`,
                });

                ctrl.signal.throwIfAborted();
                const record = {
                    id: makeId('vis'),
                    path: savedPath,
                    scenePrompt: shotMeta.formattedShotPrompt || result.scenePrompt,
                    prompt: result.prompt,
                    negativePrompt: result.negativePrompt,
                    backend: result.backend,
                    comfyPipeline: result.comfyPipeline,
                    loras: result.loras,
                    model: result.model,
                    seed: result.seed,
                    width: result.width,
                    height: result.height,
                    aspect: result.aspect,
                    qualityTier: result.qualityTier,
                    storyboardGroupId: shotMeta.storyboardGroupId,
                    shotIndex: shotMeta.shotIndex,
                    shotTotal: shotMeta.shotTotal,
                    shotTitle: shotMeta.shotTitle || undefined,
                    shotRole: shotMeta.shotRole || undefined,
                    storyboardScript: shotMeta.storyboardScript || undefined,
                    autoTagHash: autoTagHash || undefined,
                    elapsedMs: result.elapsedMs,
                    createdAt: Date.now(),
                };

                const attached = await attachVisualToSnapshot(snap, record, {
                    setActive: true,
                    preferGridView: isMultiStoryboard,
                });
                if (original && attached && lightboxState && matchesSnapshot(snap)) {
                    refreshLightboxList(lightboxState.item === original ? record : lightboxState.item);
                }
                if (result.warnings?.length && i === 0) say(result.warnings[0]);
            }
        } catch (err) {
            if (autoTagHash && autoDispatched.get(key) === autoTagHash) {
                autoDispatched.delete(key);
            }
            if (err?.name !== 'AbortError' && !ctrl.signal.aborted) {
                const msg = String(err?.message || err);
                if (!silentError) {
                    say(isAutoFallback ? `自动配图失败：${msg}（可点本楼 🎨 手动补图）` : `生图失败：${msg}`);
                }
            }
        } finally {
            activeJobs.delete(key);
            refreshRegenerateButtons();
            scheduleRender();
        }
    }

    async function runMessageGeneration(messageId, opts = {}) {
        const snap = currentSnapshot(messageId);
        if (!snap) return;
        return runSnapshotGeneration(snap, opts);
    }

    /* ---------- Quick Scene Popover ---------- */
    function closePopover() {
        if (activePopover) {
            activePopover.root.remove();
            activePopover = null;
        }
    }

    function openPromptPopover(anchorEl, messageId, initialPrompt = '', initialAspect = null, popOpts = {}) {
        closePopover();
        const snap = currentSnapshot(messageId);
        if (!snap) return;
        const v = getVisual();
        const charAnchor = snap.avatar ? v.characterVisuals?.[snap.avatar] : null;
        let chosenAspect = initialAspect || charAnchor?.preferredAspect || v.aspect;
        let chosenTier = v.qualityTier;
        const replaceShotMeta = popOpts?.replaceShotMeta || null;
        let chosenSbPreset = replaceShotMeta
            ? 'single'
            : (popOpts?.storyboardPreset || (v.storyboardMode === 'single' ? 'single' : v.storyboardMode === 'multi' ? `multi_${v.storyboardMaxShots || 3}` : 'auto'));

        const pop = doc.createElement('div');
        pop.className = 'tct-vis-popover';
        pop.dataset.night = String(owner.localStorage?.getItem('tavern-optimizer.night-mode') === 'on');

        const head = doc.createElement('div');
        head.className = 'tct-vis-pop-head';
        const title = doc.createElement('strong');
        title.textContent = replaceShotMeta
            ? `🎨 修改分镜 #${replaceShotMeta.shotIndex}${replaceShotMeta.shotTitle ? ` · ${replaceShotMeta.shotTitle}` : ''}`
            : `🎬 第 ${messageId} 楼场景与分镜配图`;
        const closeBtn = doc.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'tct-vis-mini-btn';
        closeBtn.textContent = '✕';
        closeBtn.addEventListener('click', closePopover);
        head.append(title, closeBtn);

        const anchorBadge = doc.createElement('div');
        anchorBadge.className = 'tct-vis-pop-anchor';
        if (charAnchor?.appearanceTags) {
            anchorBadge.textContent = `📌 已绑定角色锚点 (${charAnchor.loras?.length || 0} LoRA · 切镜/特写自动隔离)`;
        } else {
            anchorBadge.textContent = '尚未绑定角色锚点 · ';
            const link = doc.createElement('button');
            link.type = 'button';
            link.className = 'tct-vis-link-btn';
            link.textContent = '去角色工坊设置';
            link.addEventListener('click', () => {
                closePopover();
                openStudio?.({ tab: 'character', avatar: snap.avatar });
            });
            anchorBadge.append(link);
        }

        const extractedMsgTags = extractSceneImgTags(snap.msg.mes);
        const textarea = doc.createElement('textarea');
        textarea.className = 'tct-vis-pop-textarea';
        textarea.rows = 4;
        textarea.placeholder = '输入场景词；多分镜用 || 分隔，如：\n[窗边俯视 | portrait | anchor] 1girl, looking_out_window...\n||\n[街巷打斗 | landscape | cutaway] 3boys, children, fighting, street...\n（留空点“生成”将按下方分镜档位自动导演拆解）';
        textarea.value = initialPrompt || extractedMsgTags.join('\n||\n') || '';

        const sbRow = doc.createElement('div');
        sbRow.className = 'tct-vis-chip-row';
        const sbChoices = replaceShotMeta
            ? [{ id: 'single', label: '当前单镜重绘', title: '仅更新这一格分镜画面' }]
            : [
                { id: 'auto', label: '🎬 智能分镜', title: '简单对话出单图；亲密多动作或跨空间切镜自动出 2~3 镜' },
                { id: 'single', label: '▢ 单张精绘', title: '仅生成 1 张主画面' },
                { id: 'multi_2', label: '⊞ 双镜分镜', title: '拆解为 2 张互补角度或主镜+切镜分镜' },
                { id: 'multi_3', label: '⊟ 三镜演出', title: '拆解为 3 张多角度/神态/局部细节电影分镜' },
            ];
        for (const item of sbChoices) {
            const b = doc.createElement('button');
            b.type = 'button';
            b.className = 'tct-vis-chip';
            b.dataset.active = String(chosenSbPreset === item.id);
            b.textContent = item.label;
            b.title = item.title;
            b.addEventListener('click', () => {
                chosenSbPreset = item.id;
                for (const sib of sbRow.children) sib.dataset.active = String(sib === b);
            });
            sbRow.append(b);
        }

        const aspectRow = doc.createElement('div');
        aspectRow.className = 'tct-vis-chip-row';
        for (const preset of Object.values(ASPECT_PRESETS)) {
            const b = doc.createElement('button');
            b.type = 'button';
            b.className = 'tct-vis-chip';
            b.dataset.active = String(chosenAspect === preset.id);
            b.textContent = preset.label.split(' ')[0];
            b.title = preset.label;
            b.addEventListener('click', () => {
                chosenAspect = preset.id;
                for (const sib of aspectRow.children) sib.dataset.active = String(sib === b);
            });
            aspectRow.append(b);
        }

        const tierRow = doc.createElement('div');
        tierRow.className = 'tct-vis-chip-row';
        for (const tier of Object.values(QUALITY_TIERS)) {
            const b = doc.createElement('button');
            b.type = 'button';
            b.className = 'tct-vis-chip';
            b.dataset.active = String(chosenTier === tier.id);
            b.textContent = tier.label.split(' ')[0];
            b.title = tier.desc;
            b.addEventListener('click', () => {
                chosenTier = tier.id;
                for (const sib of tierRow.children) sib.dataset.active = String(sib === b);
            });
            tierRow.append(b);
        }

        const resolveSbArgs = presetId => {
            if (presetId === 'single') return { mode: 'single', maxShots: 1 };
            if (presetId === 'multi_2') return { mode: 'multi', maxShots: 2 };
            if (presetId === 'multi_3') return { mode: 'multi', maxShots: 3 };
            return { mode: 'auto', maxShots: v.storyboardMaxShots || 3 };
        };

        const foot = doc.createElement('div');
        foot.className = 'tct-vis-pop-foot';
        const leftBtns = doc.createElement('div');
        leftBtns.className = 'tct-vis-card-btns';

        const runExtract = async (btnEl, forceMode, forceMax, origText) => {
            btnEl.disabled = true;
            btnEl.textContent = '导演提炼中…';
            try {
                const recent = snap.ctx.chat
                    .slice(Math.max(0, messageId - 4), messageId)
                    .map(m => `${m.name || (m.is_user ? 'User' : 'Char')}: ${cleanStoryTextForVisualExtraction(m.mes).slice(0, 360)}`)
                    .filter(line => !/:\s*$/.test(line))
                    .join('\n');
                const tags = await extractVisualTagsWithLLM(win, {
                    mode: 'scene',
                    characterName: snap.charName,
                    messageText: snap.msg.mes,
                    recentContext: recent,
                    anchorTags: charAnchor?.appearanceTags || '',
                    characterAppearanceHint: charAnchor?.appearanceTags ? '' : String(snap.ctx?.characters?.[snap.ctx.characterId]?.description || '').slice(0, 500),
                    useAnima: v.backend === 'comfy' && v.comfyPipeline === 'jiuguan_v1_anima',
                    storyboardMode: forceMode,
                    maxShots: forceMax,
                });
                textarea.value = tags;
            } catch (err) {
                say(`提炼失败：${err?.message || err}`);
            } finally {
                btnEl.disabled = false;
                btnEl.textContent = origText;
            }
        };

        const extractSingleBtn = doc.createElement('button');
        extractSingleBtn.type = 'button';
        extractSingleBtn.className = 'tct-vis-mini-btn';
        extractSingleBtn.textContent = '✨ 提炼单图';
        extractSingleBtn.addEventListener('click', () => { void runExtract(extractSingleBtn, 'single', 1, '✨ 提炼单图'); });
        leftBtns.append(extractSingleBtn);

        if (!replaceShotMeta) {
            const extractSbBtn = doc.createElement('button');
            extractSbBtn.type = 'button';
            extractSbBtn.className = 'tct-vis-mini-btn';
            extractSbBtn.textContent = '🎬 AI拆解分镜';
            extractSbBtn.title = '自动把本楼剧情拆解为 2~3 个多角度动作或主镜+切镜分镜脚本';
            extractSbBtn.addEventListener('click', () => {
                const targetMax = chosenSbPreset === 'multi_2' ? 2 : 3;
                chosenSbPreset = targetMax === 2 ? 'multi_2' : 'multi_3';
                for (const sib of sbRow.children) sib.dataset.active = String(sib.textContent.includes(targetMax === 2 ? '双镜' : '三镜'));
                void runExtract(extractSbBtn, 'multi', targetMax, '🎬 AI拆解分镜');
            });
            leftBtns.append(extractSbBtn);
        }

        const goBtn = doc.createElement('button');
        goBtn.type = 'button';
        goBtn.className = 'tct-vis-primary-btn';
        goBtn.textContent = '🎨 立即生成';
        goBtn.addEventListener('click', () => {
            const promptVal = textarea.value.trim();
            const sbArgs = resolveSbArgs(chosenSbPreset);
            closePopover();
            void runMessageGeneration(messageId, {
                sceneTags: promptVal,
                aspect: chosenAspect,
                qualityTier: chosenTier,
                storyboardModeOverride: sbArgs.mode,
                maxShotsOverride: sbArgs.maxShots,
                replaceShotMeta,
            });
        });

        foot.append(leftBtns, goBtn);
        pop.append(head, anchorBadge, sbRow, textarea, aspectRow, tierRow, foot);
        doc.body.append(pop);

        const rect = anchorEl?.getBoundingClientRect?.() || { left: 40, bottom: 120, top: 80 };
        const w = Math.min(440, win.innerWidth - 24);
        pop.style.width = `${w}px`;
        const left = Math.max(12, Math.min(rect.left, win.innerWidth - w - 12));
        const top = Math.max(12, Math.min(rect.bottom + 6, win.innerHeight - 380));
        pop.style.left = `${left}px`;
        pop.style.top = `${top}px`;

        activePopover = { root: pop };
        textarea.focus();
    }

    /* ---------- Storyboard Group Resolver & Inline DOM Rendering ---------- */
    function resolveActiveStoryboardShots(items, activeIdx) {
        if (!Array.isArray(items) || items.length < 2) return null;
        const current = items[activeIdx] || items[items.length - 1];
        const gid = current?.storyboardGroupId;
        if (gid) {
            const groupAll = items.filter(it => it?.storyboardGroupId === gid && it?.path);
            if (groupAll.length >= 2) {
                const byShot = new Map();
                for (const it of groupAll) {
                    const sIdx = Number.isInteger(it.shotIndex) ? it.shotIndex : (byShot.size + 1);
                    const prevEntry = byShot.get(sIdx);
                    byShot.set(sIdx, {
                        item: it,
                        versions: (prevEntry?.versions || 0) + 1,
                    });
                }
                const ordered = [...byShot.entries()]
                    .sort((a, b) => a[0] - b[0])
                    .map(([, v]) => v);
                if (ordered.length >= 2) {
                    return { groupId: gid, shots: ordered };
                }
            }
        }
        return null;
    }

    function roleBadgeSuffix(role) {
        if (role === 'cutaway') return ' · 切镜';
        if (role === 'focus') return ' · 特写';
        return '';
    }

    function buildVisualBlock(messageEl, messageId, msg, store, activeJob) {
        const v = getVisual();
        const block = doc.createElement('div');
        block.className = 'tct-vis-block';
        block.dataset.tctVisBlock = 'true';

        if (activeJob) {
            const loader = doc.createElement('div');
            loader.className = 'tct-vis-loading';
            const spin = doc.createElement('span');
            spin.className = 'tct-vis-spinner';
            const txt = doc.createElement('span');
            const sec = Math.max(1, Math.round((Date.now() - activeJob.startedAt) / 1000));
            const q = getSharedVisualQueue(owner).getStatus();
            const shotProgressText = activeJob.shotTotal > 1
                ? `分镜 ${Math.max(1, activeJob.shotCurrent)}/${activeJob.shotTotal}${activeJob.shotTitle ? `「${activeJob.shotTitle}」` : ''}`
                : '高画质插画';
            txt.textContent = activeJob.stage === 'extracting'
                ? `正在自动导演与拆解本楼分镜画面词 (${sec}s)…`
                : `正在用 ${activeJob.backend === 'comfy' ? 'ComfyUI' : 'Forge Neo'} 绘制${shotProgressText} (${sec}s${q.pending ? ` · 队列 ${q.pending}` : ''})…`;
            const cancelBtn = doc.createElement('button');
            cancelBtn.type = 'button';
            cancelBtn.className = 'tct-vis-mini-btn';
            cancelBtn.textContent = '取消';
            cancelBtn.addEventListener('click', () => activeJob.controller.abort(new DOMException('Cancelled', 'AbortError')));
            loader.append(spin, txt, cancelBtn);
            block.append(loader);
        }

        const items = Array.isArray(store?.items) ? store.items : [];
        if (items.length === 0) return block;

        const idx = Math.min(items.length - 1, Math.max(0, store.activeIndex ?? items.length - 1));
        const current = items[idx];
        const collapsed = store.collapsed === true;
        const sbGroup = resolveActiveStoryboardShots(items, idx);
        const defaultView = sbGroup ? (v.storyboardLayout === 'single' ? 'single' : 'grid') : 'single';
        const isGridView = Boolean(sbGroup) && (store.viewMode ? store.viewMode === 'grid' : defaultView === 'grid');

        const card = doc.createElement('div');
        card.className = isGridView ? 'tct-vis-card tct-vis-card-storyboard' : 'tct-vis-card';
        const baseMaxW = v.imageDisplayWidth || 72;
        card.style.maxWidth = isGridView ? `${Math.max(88, baseMaxW)}%` : `${baseMaxW}%`;

        const mk = (text, title, fn) => {
            const b = doc.createElement('button');
            b.type = 'button';
            b.className = 'tct-vis-mini-btn';
            b.textContent = text;
            b.title = title;
            b.addEventListener('click', e => { e.stopPropagation(); void fn(b); });
            return b;
        };

        let singleImg = null;
        if (!collapsed) {
            if (isGridView && sbGroup) {
                const shots = sbGroup.shots;
                const firstIsWide = (shots[0]?.item?.width || 0) > (shots[0]?.item?.height || 0);
                const heroLayout = shots.length === 3 && (firstIsWide || (shots[1]?.item?.height || 0) >= (shots[1]?.item?.width || 0));

                const grid = doc.createElement('div');
                grid.className = 'tct-vis-sb-grid';
                grid.dataset.count = String(Math.min(4, shots.length));
                grid.dataset.hero = String(heroLayout);

                for (let s = 0; s < shots.length; s += 1) {
                    const { item: shotItem, versions } = shots[s];
                    const cell = doc.createElement('figure');
                    cell.className = 'tct-vis-sb-cell';
                    const isWideShot = (shotItem.width || 0) > (shotItem.height || 0);
                    cell.dataset.orient = isWideShot ? 'landscape' : 'portrait';

                    const media = doc.createElement('div');
                    media.className = 'tct-vis-sb-media';
                    const sImg = doc.createElement('img');
                    sImg.src = shotItem.path;
                    sImg.alt = shotItem.shotTitle || shotItem.scenePrompt || `分镜 ${s + 1}`;
                    sImg.loading = 'lazy';
                    sImg.addEventListener('click', () => openLightbox(shotItem));

                    const badge = doc.createElement('span');
                    badge.className = 'tct-vis-sb-badge';
                    const numStr = String(shotItem.shotIndex || (s + 1)).padStart(2, '0');
                    const titleStr = shotItem.shotTitle || `镜头 ${s + 1}`;
                    badge.textContent = `${numStr} · ${titleStr}${roleBadgeSuffix(shotItem.shotRole)}${versions > 1 ? ` (v${versions})` : ''}`;

                    media.append(sImg, badge);

                    const cellBar = doc.createElement('figcaption');
                    cellBar.className = 'tct-vis-sb-cell-bar';
                    const cellMeta = doc.createElement('span');
                    cellMeta.className = 'tct-vis-card-meta';
                    cellMeta.textContent = `${shotItem.width || '?'}×${shotItem.height || '?'}`;

                    const cellBtns = doc.createElement('div');
                    cellBtns.className = 'tct-vis-card-btns';
                    const shotRegen = regenerateButton(() => shotItem);
                    setRegenerateBusy(shotRegen, Boolean(activeJob));
                    cellBtns.append(
                        imageCopyButton(sImg, 'tct-vis-mini-btn', say),
                        shotRegen,
                        mk('✏️', '单独修改此格分镜词条并重绘', btn => openPromptPopover(
                            btn,
                            messageId,
                            shotItem.scenePrompt || '',
                            shotItem.aspect || v.aspect,
                            {
                                replaceShotMeta: {
                                    storyboardGroupId: shotItem.storyboardGroupId,
                                    shotIndex: shotItem.shotIndex || (s + 1),
                                    shotTotal: shotItem.shotTotal || shots.length,
                                    shotTitle: shotItem.shotTitle || '',
                                    storyboardScript: shotItem.storyboardScript || '',
                                },
                            },
                        )),
                    );
                    cellBar.append(cellMeta, cellBtns);
                    cell.append(media, cellBar);
                    grid.append(cell);
                }
                card.append(grid);
            } else {
                const mediaWrap = doc.createElement('div');
                mediaWrap.className = 'tct-vis-media';
                singleImg = doc.createElement('img');
                singleImg.src = current.path;
                singleImg.alt = current.scenePrompt || 'AI 剧情插画';
                singleImg.loading = 'lazy';
                singleImg.addEventListener('click', () => openLightbox(current));
                if (current.shotTitle || current.shotTotal > 1) {
                    const badge = doc.createElement('span');
                    badge.className = 'tct-vis-sb-badge';
                    const numStr = String(current.shotIndex || 1).padStart(2, '0');
                    badge.textContent = `${numStr}${current.shotTotal > 1 ? `/${String(current.shotTotal).padStart(2, '0')}` : ''} · ${current.shotTitle || '分镜'}${roleBadgeSuffix(current.shotRole)}`;
                    mediaWrap.append(badge);
                }
                mediaWrap.append(singleImg);
                card.append(mediaWrap);
            }
        }

        const bar = doc.createElement('div');
        bar.className = 'tct-vis-card-bar';

        const meta = doc.createElement('span');
        meta.className = 'tct-vis-card-meta';
        if (collapsed) {
            meta.textContent = sbGroup
                ? `🎬 已折叠分镜组 (${sbGroup.shots.length} 镜 / 共 ${items.length} 张)`
                : `🖼️ 已折叠插画 (${items.length} 张)`;
        } else if (isGridView && sbGroup) {
            meta.textContent = `🎬 场景分镜组 (${sbGroup.shots.length} 镜) · ${current.backend === 'comfy' ? 'ComfyUI' : 'Forge'}`;
        } else {
            meta.textContent = `${current.width || '?'}×${current.height || '?'} · ${current.backend === 'comfy' ? 'ComfyUI' : 'Forge'}`;
        }

        const btns = doc.createElement('div');
        btns.className = 'tct-vis-card-btns';

        if (!isGridView && items.length > 1) {
            btns.append(
                mk('◀', '上一张 / 上一分镜', async () => {
                    const ctx = getCtx(win);
                    store.activeIndex = (idx - 1 + items.length) % items.length;
                    writeMessageVisualStore(msg, store);
                    await ctx?.saveChat?.().catch(() => {});
                    scheduleRender();
                }),
            );
            const countSpan = doc.createElement('span');
            countSpan.className = 'tct-vis-ver-count';
            countSpan.textContent = `${idx + 1}/${items.length}`;
            btns.append(countSpan);
            btns.append(
                mk('▶', '下一张 / 下一分镜', async () => {
                    const ctx = getCtx(win);
                    store.activeIndex = (idx + 1) % items.length;
                    writeMessageVisualStore(msg, store);
                    await ctx?.saveChat?.().catch(() => {});
                    scheduleRender();
                }),
            );
        }

        if (sbGroup) {
            btns.append(
                mk(isGridView ? '▢ 单张浏览' : `⊞ 分镜画板 (${sbGroup.shots.length})`, '切换多格分镜画板或单张轮播视图', async () => {
                    const ctx = getCtx(win);
                    store.viewMode = isGridView ? 'single' : 'grid';
                    writeMessageVisualStore(msg, store);
                    await ctx?.saveChat?.().catch(() => {});
                    scheduleRender();
                }),
            );
        }

        if (isGridView && sbGroup) {
            const fullScript = current.storyboardScript
                || sbGroup.shots.map(s => s.item.scenePrompt || '').filter(Boolean).join('\n||\n');
            btns.append(
                mk('🔍 全屏连看', '在灯箱中按顺序全屏浏览整套分镜', () => openLightbox(sbGroup.shots[0].item)),
                mk('🎬 编辑/重拍分镜', '修改整套分镜脚本或重新导演分镜', btn => openPromptPopover(
                    btn,
                    messageId,
                    fullScript,
                    current.aspect || v.aspect,
                    { storyboardPreset: sbGroup.shots.length <= 2 ? 'multi_2' : 'multi_3' },
                )),
                mk(collapsed ? '▾ 展开' : '▴ 折叠', '折叠或展开分镜画板', async () => {
                    const ctx = getCtx(win);
                    store.collapsed = !collapsed;
                    writeMessageVisualStore(msg, store);
                    await ctx?.saveChat?.().catch(() => {});
                    scheduleRender();
                }),
                mk('🗑️', '移除当前这组分镜', async () => {
                    const ctx = getCtx(win);
                    const gid = sbGroup.groupId;
                    const swipeKey = jobKey(activeCharacterInfo(ctx)?.avatar || '', normChatId(ctx?.chatId || ctx?.getCurrentChatId?.() || ''), messageId, Number.isInteger(msg.swipe_id) ? msg.swipe_id : 0);
                    forgetCommittedRecords(swipeKey, it => it?.storyboardGroupId === gid);
                    const remaining = items.filter(it => it?.storyboardGroupId !== gid);
                    store.items = remaining;
                    if (remaining.length === 0) {
                        const tags = extractSceneImgTags(msg.mes);
                        store.dismissedAutoHash = tags.length ? hashStr(tags.join('||')) : 'manual';
                    }
                    store.activeIndex = Math.max(0, remaining.length - 1);
                    writeMessageVisualStore(msg, store);
                    await ctx?.saveChat?.().catch(() => {});
                    scheduleRender();
                }),
            );
        } else {
            const regenerate = regenerateButton(() => current);
            setRegenerateBusy(regenerate, Boolean(activeJob));
            btns.append(
                mk('🔍', '全屏灯箱', () => openLightbox(current)),
                ...(singleImg ? [imageCopyButton(singleImg, 'tct-vis-mini-btn', say)] : []),
                regenerate,
                mk('🎬 分镜/改词', '修改画面词或将本楼拆解为多角度/切镜分镜图', btn => openPromptPopover(btn, messageId, current.storyboardScript || current.scenePrompt || '', current.aspect || v.aspect)),
                mk('🖼️', '设为聊天沉浸背景', () => applyChatBackground(current.path, { persistBg: true })),
                mk(collapsed ? '▾ 展开' : '▴ 折叠', '折叠或展开插画', async () => {
                    const ctx = getCtx(win);
                    store.collapsed = !collapsed;
                    writeMessageVisualStore(msg, store);
                    await ctx?.saveChat?.().catch(() => {});
                    scheduleRender();
                }),
                mk('🗑️', '移除这张插画', async () => {
                    const ctx = getCtx(win);
                    const removed = items[idx];
                    const swipeKey = jobKey(activeCharacterInfo(ctx)?.avatar || '', normChatId(ctx?.chatId || ctx?.getCurrentChatId?.() || ''), messageId, Number.isInteger(msg.swipe_id) ? msg.swipe_id : 0);
                    if (removed) forgetCommittedRecords(swipeKey, it => isSameVisualRecord(it, removed));
                    items.splice(idx, 1);
                    if (items.length === 0) {
                        const tags = extractSceneImgTags(msg.mes);
                        store.dismissedAutoHash = tags.length ? hashStr(tags.join('||')) : 'manual';
                    }
                    store.activeIndex = Math.max(0, Math.min(idx, items.length - 1));
                    writeMessageVisualStore(msg, store);
                    await ctx?.saveChat?.().catch(() => {});
                    if (currentBgUrl === current.path) applyChatBackground('');
                    scheduleRender();
                }),
            );
        }

        bar.append(meta, btns);
        card.append(bar);
        block.append(card);
        return block;
    }

    function createMesVisualButton(messageId) {
        const btn = doc.createElement('div');
        btn.className = 'mes_button tct-vis-mes-btn';
        btn.title = '为此楼生成高画质配图 (AI Studio)';
        btn.setAttribute('role', 'button');
        btn.setAttribute('tabindex', '0');
        const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('aria-hidden', 'true');
        const path = doc.createElementNS(svg.namespaceURI, 'path');
        path.setAttribute('d', 'M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5zm3 11l3.5-4.5 2.5 3 3.5-4.5L19 16H7zm2-7.5A1.5 1.5 0 1 0 9 5.5a1.5 1.5 0 0 0 0 3z');
        svg.append(path);
        btn.append(svg);
        const trigger = e => {
            e.preventDefault();
            e.stopPropagation();
            openPromptPopover(btn, messageId);
        };
        btn.addEventListener('click', trigger);
        btn.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') trigger(e);
        });
        return btn;
    }

    function renderChatVisuals() {
        if (disposed) return;
        const ctx = getCtx(win);
        const v = getVisual();
        const chatEl = doc.getElementById('chat');
        if (!chatEl || !ctx || !Array.isArray(ctx.chat)) return;

        const chInfo = activeCharacterInfo(ctx);
        const chatId = normChatId(ctx.chatId || ctx.getCurrentChatId?.() || '');

        for (const mesNode of chatEl.querySelectorAll(':scope > .mes[mesid]:not(.smallSysMes)')) {
            const messageId = Number(mesNode.getAttribute('mesid'));
            if (!Number.isInteger(messageId) || messageId < 0) continue;
            const msg = ctx.chat[messageId];
            if (!msg) continue;

            const mesButtons = mesNode.querySelector('.mes_block > .ch_name > .mes_buttons');
            if (mesButtons) {
                const existingBtn = mesButtons.querySelector('.tct-vis-mes-btn');
                if (v.enabled && v.showMessageButton) {
                    if (!existingBtn) {
                        const extra = mesButtons.querySelector('.extraMesButtons');
                        const btn = createMesVisualButton(messageId);
                        if (extra) mesButtons.insertBefore(btn, extra);
                        else mesButtons.append(btn);
                    }
                } else if (existingBtn) {
                    existingBtn.remove();
                }
            }

            const mesBlock = mesNode.querySelector('.mes_block');
            if (!mesBlock) continue;
            const oldBlock = mesBlock.querySelector(':scope > [data-tct-vis-block]');
            const swipeId = Number.isInteger(msg.swipe_id) ? msg.swipe_id : 0;
            const key = jobKey(chInfo?.avatar || '', chatId, messageId, swipeId);
            const activeJob = activeJobs.get(key) || null;
            let store = getMessageVisualStore(msg);
            if (!store?.dismissedAutoHash && committedRecords.has(key)) {
                const { items: healedItems, healed } = mergeMissingCommittedItems(store?.items, key);
                if (healed && healedItems.length > 0) {
                    const hasMultiGroup = healedItems.some(it => Boolean(it?.storyboardGroupId));
                    store = {
                        ...(store || {}),
                        items: healedItems,
                        activeIndex: Math.min(healedItems.length - 1, Math.max(0, store?.activeIndex ?? (healedItems.length - 1))),
                        collapsed: Boolean(store?.collapsed),
                        ...(hasMultiGroup && !store?.viewMode ? { viewMode: v.storyboardLayout === 'single' ? 'single' : 'grid' } : {}),
                    };
                    writeMessageVisualStore(msg, store);
                    void ctx.saveChat?.().catch(() => {});
                }
            }
            const hasContent = Boolean(activeJob) || (Array.isArray(store?.items) && store.items.length > 0);

            if (!v.enabled || !hasContent) {
                if (oldBlock) oldBlock.remove();
                continue;
            }

            const sig = JSON.stringify({
                key,
                busy: Boolean(activeJob),
                stage: activeJob?.stage || '',
                shotCur: activeJob?.shotCurrent || 0,
                shotTot: activeJob?.shotTotal || 1,
                elapsed: activeJob ? Math.round((Date.now() - activeJob.startedAt) / 1000) : 0,
                idx: store?.activeIndex ?? 0,
                viewMode: store?.viewMode || '',
                layoutPref: v.storyboardLayout,
                collapsed: Boolean(store?.collapsed),
                width: v.imageDisplayWidth,
                items: (store?.items || []).map(i => i.id || i.path),
            });
            if (oldBlock && oldBlock.dataset.tctVisSig === sig) continue;

            const nextBlock = buildVisualBlock(mesNode, messageId, msg, store, activeJob);
            nextBlock.dataset.tctVisSig = sig;
            if (oldBlock) oldBlock.replaceWith(nextBlock);
            else {
                const mesText = mesBlock.querySelector(':scope > .mes_text');
                if (mesText) mesText.after(nextBlock);
                else mesBlock.append(nextBlock);
            }
        }
        updateStage();
    }

    function scheduleRender() {
        if (disposed || renderTimer) return;
        renderTimer = win.setTimeout(() => {
            renderTimer = 0;
            renderChatVisuals();
        }, 60);
    }

    /* ---------- Event Wiring ---------- */
    const flattenChatMsgText = content => {
        if (typeof content === 'string') return content;
        if (Array.isArray(content)) {
            return content
                .map(part => (typeof part === 'string' ? part : String(part?.text || '')))
                .join('\n');
        }
        return '';
    };

    const onChatCompletionPromptReady = eventData => {
        const v = getVisual();
        if (!v.enabled || !v.autoTagGenerate || !v.injectTagRule) return;
        const rule = String(v.tagRulePrompt || '').trim();
        if (!rule) return;
        const chat = eventData?.chat;
        if (!Array.isArray(chat) || chat.length < 2) return;

        let fullText = '';
        for (const msg of chat) {
            const t = flattenChatMsgText(msg?.content);
            if (!t) continue;
            if (
                t.includes('<<<|catgodml|internalSummaryRpc>>>')
                || t.includes('You are a Stable Diffusion / IllustriousXL')
                || t.includes('You are a senior Danbooru / Rule34')
            ) {
                return;
            }
            fullText += `\n${t}`;
        }
        const tailText = chat.slice(-3).map(m => flattenChatMsgText(m?.content)).join('\n');
        if (tailText.includes('<scene_img>')) return;
        if (fullText.includes(rule)) return;

        const injectMsg = { role: 'system', content: rule };
        if (chat[chat.length - 1]?.role === 'assistant') {
            chat.splice(chat.length - 1, 0, injectMsg);
        } else {
            chat.push(injectMsg);
        }
    };

    function triggerAutoVisualForMessage(messageId) {
        const v = getVisual();
        if (!v.enabled || !v.autoTagGenerate) return;
        const id = Number(messageId);
        if (!Number.isInteger(id) || id < 0) return;
        const snap = currentSnapshot(id);
        if (!snap || snap.msg.is_user || snap.msg.is_system) return;

        const key = jobKey(snap.avatar, snap.chatId, snap.messageId, snap.swipeId);
        const store = getMessageVisualStore(snap.msg);
        const pendingList = pendingStore.get(key);
        const tags = extractSceneImgTags(snap.msg.mes);

        if (tags.length > 0) {
            const joinedTags = tags.join('\n||\n');
            const tagHash = hashStr(joinedTags);
            if (store?.dismissedAutoHash === tagHash) return;
            if (store?.items?.some(item => item.autoTagHash === tagHash)) return;
            if (activeJobs.has(key)) return;
            if (autoDispatched.get(key) === tagHash) return;
            if (Array.isArray(pendingList) && pendingList.some(entry => entry.record?.autoTagHash === tagHash)) return;

            markAutoDispatched(key, tagHash);
            void runSnapshotGeneration(snap, {
                sceneTags: tags,
                autoTagHash: tagHash,
                isAutoFallback: false,
                silentError: false,
            });
            return;
        }

        if (!v.autoFallbackExtract || id < 1 || !shouldAutoFallbackText(snap.msg.mes)) return;
        if (store?.dismissedAutoHash) return;
        if (Array.isArray(store?.items) && store.items.length > 0) return;
        if (activeJobs.has(key)) return;
        if (autoDispatched.has(key)) return;
        if (Array.isArray(pendingList) && pendingList.length > 0) return;

        const fbHash = computeFallbackHash(snap.msg.mes);
        markAutoDispatched(key, fbHash);
        void runSnapshotGeneration(snap, {
            sceneTags: '',
            autoTagHash: fbHash,
            isAutoFallback: true,
            silentError: false,
        });
    }

    const onGenerationStarted = (type, _opts, dryRun) => {
        if (!dryRun) lastGenType = String(type || '');
        syncRegexAndPrompt();
    };

    const onMessageReceived = messageId => {
        const c = getCtx(win);
        const msg = c?.chat?.[Number(messageId)];
        // Defer auto-extraction if the message is an intermediate tool_calls step before final prose settles
        if (lastGenType && msg?.extra?.finish_reason === 'tool_calls') return;
        triggerAutoVisualForMessage(messageId);
    };

    const onGenerationEnded = () => {
        const endedType = lastGenType;
        lastGenType = '';
        if (pendingStore.size > 0) void flushPendingVisuals();
        if (endedType === 'quiet' || endedType === 'impersonate') return;
        const c = getCtx(win);
        if (c && Array.isArray(c.chat) && c.chat.length > 0) {
            triggerAutoVisualForMessage(c.chat.length - 1);
        }
    };

    const onCharacterRendered = () => {
        if (pendingStore.size > 0) void flushPendingVisuals();
        scheduleRender();
    };

    const onBgReplyComplete = event => {
        if (disposed || win !== owner) return;
        const v = getVisual();
        if (!v.enabled || !v.autoTagGenerate) return;
        const detail = event?.detail;
        if (!detail?.text) return;

        const chatId = normChatId(detail.chatId);
        const messageId = Number(detail.messageId);
        if (!Number.isInteger(messageId) || messageId < 0) return;
        const swipeId = Number.isInteger(detail.swipeId) ? detail.swipeId : 0;
        const avatar = String(detail.avatar || '');
        const key = jobKey(avatar, chatId, messageId, swipeId);

        const tags = extractSceneImgTags(detail.text);
        const isFallback = tags.length === 0;
        if (isFallback && (!v.autoFallbackExtract || messageId < 1 || !shouldAutoFallbackText(detail.text))) {
            return;
        }
        const tagHash = isFallback ? computeFallbackHash(detail.text) : hashStr(tags.join('\n||\n'));

        if (activeJobs.has(key)) return;
        if (isFallback ? autoDispatched.has(key) : autoDispatched.get(key) === tagHash) return;
        const pendingList = pendingStore.get(key);
        if (Array.isArray(pendingList) && (isFallback ? pendingList.length > 0 : pendingList.some(entry => entry.record?.autoTagHash === tagHash))) {
            return;
        }

        if (detail.inForeground) {
            const c = getCtx(win);
            const curChatId = normChatId(c?.chatId || c?.getCurrentChatId?.() || '');
            const curAvatar = activeCharacterInfo(c)?.avatar || '';
            const msg = curChatId === chatId && curAvatar === avatar ? c?.chat?.[messageId] : null;
            if (msg) {
                const store = getMessageVisualStore(msg);
                if (isFallback) {
                    if (store?.dismissedAutoHash) return;
                    if (Array.isArray(store?.items) && store.items.length > 0) return;
                } else {
                    if (store?.dismissedAutoHash === tagHash) return;
                    if (store?.items?.some(item => item.autoTagHash === tagHash)) return;
                }
            }
        }

        markAutoDispatched(key, tagHash);
        const fgCtx = detail.inForeground ? getCtx(win) : null;
        const fgMsg = fgCtx?.chat?.[messageId] || null;
        const snap = {
            ctx: fgCtx && fgMsg ? fgCtx : null,
            msg: fgCtx && fgMsg ? fgMsg : null,
            avatar,
            charName: String(detail.name || 'Character').trim() || 'Character',
            chatId,
            messageId,
            swipeId,
            textHead: String(detail.text || '').trim().slice(0, 120),
            rawText: String(detail.text || ''),
            fromBackground: !detail.inForeground,
            autoTagHash: tagHash,
        };
        void runSnapshotGeneration(snap, {
            sceneTags: isFallback ? '' : tags,
            autoTagHash: tagHash,
            isAutoFallback: isFallback,
            silentError: false,
        });
    };

    const onChatChanged = () => {
        closePopover();
        closeLightbox();
        applyChatBackground('');
        syncRegexAndPrompt();
        win.clearTimeout(chatSyncTimer);
        chatSyncTimer = win.setTimeout(() => {
            if (disposed) return;
            syncRegexAndPrompt();
            void flushPendingVisuals();
        }, 180);
        void flushPendingVisuals();
        scheduleRender();
    };

    const onSettingsUpdate = () => {
        const v = getVisual();
        if (!v.enabled) {
            for (const job of activeJobs.values()) {
                job.controller.abort(new DOMException('Visual disabled', 'AbortError'));
            }
            closePopover();
            closeLightbox();
            applyChatBackground('');
        }
        syncRegexAndPrompt();
        const isNight = String(owner.localStorage?.getItem('tavern-optimizer.night-mode') === 'on');
        if (lightboxRoot) lightboxRoot.dataset.night = isNight;
        if (stageEl) stageEl.dataset.night = isNight;
        applyStageGeometry();
        scheduleRender();
    };

    const onInsertFromStudio = async event => {
        const detail = event?.detail;
        if (!detail?.path) return;
        if (controller()?.getActiveWindow && controller().getActiveWindow() !== win) return;
        const ctx = getCtx(win);
        if (!ctx || !Array.isArray(ctx.chat) || ctx.chat.length === 0) {
            say('当前没有打开任何对话，图片已存入相册');
            return;
        }
        const messageId = ctx.chat.length - 1;
        const snap = currentSnapshot(messageId);
        if (!snap) return;
        await attachVisualToSnapshot(snap, {
            id: makeId('vis'),
            path: detail.path,
            scenePrompt: detail.scenePrompt || '',
            prompt: detail.prompt || '',
            negativePrompt: detail.negativePrompt || '',
            backend: detail.backend || 'webui',
            comfyPipeline: detail.comfyPipeline,
            loras: detail.loras,
            model: detail.model || '',
            seed: detail.seed,
            width: detail.width,
            height: detail.height,
            aspect: detail.aspect || 'portrait',
            qualityTier: detail.qualityTier || 'ultra',
            elapsedMs: detail.elapsedMs,
            createdAt: Date.now(),
        }, { setActive: true });
        say(`已插入到第 ${messageId} 楼对话`);
    };

    const onKeyDown = e => {
        if (e.key === 'Escape' && e.target?.matches?.('.tct-vis-copy-menu')) return;
        if (lightboxRoot && !lightboxRoot.hidden) {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                closeLightbox();
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                stepLightbox(-1);
            } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                stepLightbox(1);
            } else {
                handleImageCopyShortcut(e, lightboxCopy);
            }
            return;
        }
        if (e.key === 'Escape' && activePopover) {
            closePopover();
        }
    };

    const onOutsidePointer = e => {
        if (activePopover && !activePopover.root.contains(e.target) && !e.target?.closest?.('.tct-vis-mes-btn')) {
            closePopover();
        }
    };

    const ctx = getCtx(win);
    const events = ctx?.eventTypes || ctx?.event_types || {};
    const es = ctx?.eventSource;
    const listeners = [];
    const bindEvent = (evt, fn) => {
        if (!evt || !es?.on) return;
        es.on(evt, fn);
        listeners.push([evt, fn]);
    };

    bindEvent(events.GENERATION_STARTED, onGenerationStarted);
    bindEvent(events.GENERATE_BEFORE_COMBINE_PROMPTS, syncRegexAndPrompt);
    bindEvent(events.CHAT_COMPLETION_PROMPT_READY, onChatCompletionPromptReady);
    bindEvent(events.MESSAGE_RECEIVED, onMessageReceived);
    bindEvent(events.GENERATION_ENDED, onGenerationEnded);
    bindEvent(events.CHAT_CHANGED, onChatChanged);
    bindEvent(events.CHARACTER_MESSAGE_RENDERED, onCharacterRendered);
    bindEvent(events.USER_MESSAGE_RENDERED, scheduleRender);
    bindEvent(events.MESSAGE_SWIPED, scheduleRender);
    bindEvent(events.MESSAGE_EDITED, scheduleRender);

    const chatEl = doc.getElementById('chat');
    if (chatEl && typeof win.MutationObserver === 'function') {
        observer = new win.MutationObserver(() => scheduleRender());
        observer.observe(chatEl, { childList: true });
    }

    owner.addEventListener('tct-extension-settings', onSettingsUpdate);
    owner.addEventListener('tct-visual-settings', onSettingsUpdate);
    owner.addEventListener('tct-night-mode', onSettingsUpdate);
    owner.addEventListener('tct-visual-insert-to-chat', onInsertFromStudio);
    owner.addEventListener('tct-bg-reply-complete', onBgReplyComplete);
    win.addEventListener('resize', applyStageGeometry);
    win.addEventListener('keydown', onKeyDown, true);
    doc.addEventListener('pointerdown', onOutsidePointer);

    // Tick active loading indicators every second while generating
    const tickTimer = win.setInterval(() => {
        if (activeJobs.size > 0) scheduleRender();
    }, 1000);

    syncRegexAndPrompt();
    mountCharacterCoverEntries();
    void flushPendingVisuals();
    scheduleRender();

    return {
        refresh: scheduleRender,
        dispose() {
            disposed = true;
            win.clearTimeout(renderTimer);
            win.clearTimeout(chatSyncTimer);
            win.clearTimeout(charListTimer);
            win.clearInterval(tickTimer);
            observer?.disconnect();
            charListObserver?.disconnect();
            doc.getElementById('tct-char-cover-icon-btn')?.remove();
            doc.getElementById('tct-char-cover-bar')?.remove();
            doc.getElementById('tct-char-list-cover-btn')?.remove();
            for (const btn of doc.querySelectorAll('.tct-char-card-cover-btn')) btn.remove();
            closePopover();
            closeLightbox();
            lightboxRoot?.remove();
            stageEl?.remove();
            bgLayer?.remove();
            bgResetBtn?.remove();
            regexReg?.unregister?.();
            for (const [evt, fn] of listeners) {
                if (es?.removeListener) es.removeListener(evt, fn);
                else es?.off?.(evt, fn);
            }
            owner.removeEventListener('tct-extension-settings', onSettingsUpdate);
            owner.removeEventListener('tct-visual-settings', onSettingsUpdate);
            owner.removeEventListener('tct-night-mode', onSettingsUpdate);
            owner.removeEventListener('tct-visual-insert-to-chat', onInsertFromStudio);
            owner.removeEventListener('tct-bg-reply-complete', onBgReplyComplete);
            win.removeEventListener('resize', applyStageGeometry);
            win.removeEventListener('keydown', onKeyDown, true);
            doc.removeEventListener('pointerdown', onOutsidePointer);
        },
    };
}
