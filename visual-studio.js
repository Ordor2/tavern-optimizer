/* Full-viewport AI Studio Visual Workshop & Character Portrait Studio */
import {
    ANIMA_ASPECT_PRESETS,
    ANIMA_DEFAULT_NEGATIVE,
    ANIMA_DEFAULT_PREFIX,
    ANIMA_UPSCALE_MODES,
    ASPECT_PRESETS,
    COMFY_PIPELINES,
    DEFAULT_NEGATIVE_PROMPT,
    DEFAULT_QUALITY_PREFIX,
    DEFAULT_TAG_RULE,
    PREFERRED_MODELS,
    QUALITY_TIERS,
    STORYBOARD_MODES,
    STYLE_PRESETS,
    applyCharacterAvatar,
    applyDraftFormAvatar,
    applyQualityTierToSettings,
    checkBackendHealth,
    ensureVisualSettings,
    exportCharacterCardPng,
    extractVisualTagsWithLLM,
    fetchBackendResources,
    formatBooruTagForPrompt,
    generateImage,
    lookupCharacterBooruTags,
    mergeVisualPrompt,
    pickPreferredModel,
    regenerationRequest,
    saveComfyWorkflowsToLuker,
    uploadImageToLuker,
} from './visual-engine.js';
import { handleImageCopyShortcut, imageCopyButton } from './visual-clipboard.js';

export function createVisualStudio(host, { settings, persist, getActiveWindow, notify } = {}) {
    const doc = host.document;
    const getWin = () => {
        try { return getActiveWindow?.() || host; } catch { return host; }
    };
    const getCtx = () => getWin()?.SillyTavern?.getContext?.() || host.SillyTavern?.getContext?.() || null;
    const getVisual = () => {
        settings.visual = ensureVisualSettings(settings.visual);
        return settings.visual;
    };
    const saveAll = () => {
        persist?.();
        host.dispatchEvent(new host.Event('tct-visual-settings'));
    };
    const say = msg => {
        if (typeof notify === 'function') notify(msg);
        else host.toastr?.info?.(msg);
    };

    const el = (tag, cls, text) => {
        const node = doc.createElement(tag);
        if (cls) node.className = cls;
        if (text !== undefined) node.textContent = text;
        return node;
    };

    let isOpenFlag = false;
    let disposed = false;
    let activeTab = 'character'; // 'character' | 'immersion' | 'engine'
    let returnFocus = null;
    let healthState = { webui: null, comfy: null };
    const resourceCache = { webui: null, comfy: null };
    let selectedAvatar = '';
    let generation = null;
    let candidates = [];
    let testResult = null;
    const booruState = { query: '', busy: false, result: null, error: '' };

    // Character Studio draft state
    const draft = {
        readWorldbook: true,
        appearanceTags: '',
        outfitTags: '',
        poseSceneTags: 'cowboy shot, looking at viewer, expressive eyes, dynamic lighting, detailed background',
        extraNegative: '',
        loras: [],
        aspect: 'portrait',
        qualityTier: 'ultra',
        stylePreset: 'anime_illustration',
        batchCount: 2,
        seed: -1,
    };

    /* ---------- Root Modal Shell ---------- */
    const root = el('div');
    root.id = 'tct-visual-studio';
    root.hidden = true;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'AI Studio 视觉生图工坊');

    const shell = el('div', 'tct-vs-shell');
    const topbar = el('header', 'tct-vs-topbar');
    const titleWrap = el('div', 'tct-vs-title-wrap');
    const titleEl = el('h2', 'tct-vs-title', '🎨 AI Studio 视觉生图工坊');
    const statusPill = el('span', 'tct-vs-status-pill', '未检测引擎');
    titleWrap.append(titleEl, statusPill);

    const topActions = el('div', 'tct-vs-top-actions');
    const visualToggleBtn = el('button', 'tct-vs-btn tct-vs-toggle-btn');
    visualToggleBtn.type = 'button';
    const updateVisualToggleBtn = () => {
        const on = Boolean(getVisual().enabled);
        visualToggleBtn.dataset.enabled = String(on);
        visualToggleBtn.setAttribute('aria-pressed', String(on));
        visualToggleBtn.textContent = on ? '● 生图：开' : '○ 生图：关';
        visualToggleBtn.title = on ? 'AI 生图功能已开启，点击一键关闭' : 'AI 生图功能已关闭，点击一键开启';
    };
    visualToggleBtn.addEventListener('click', () => {
        if (typeof host.__TCT_TOGGLE_VISUAL_ENABLED__ === 'function') {
            host.__TCT_TOGGLE_VISUAL_ENABLED__();
        } else {
            const v = getVisual();
            v.enabled = !v.enabled;
            saveAll();
        }
        updateVisualToggleBtn();
        if (isOpenFlag && activeTab === 'immersion') renderImmersionTab();
    });
    updateVisualToggleBtn();
    const refreshConnBtn = el('button', 'tct-vs-btn', '🔄 检测引擎与拉取模型');
    refreshConnBtn.type = 'button';
    const closeBtn = el('button', 'tct-vs-btn', '✕ 关闭 (Esc)');
    closeBtn.type = 'button';
    topActions.append(visualToggleBtn, refreshConnBtn, closeBtn);
    topbar.append(titleWrap, topActions);

    const tabBar = el('nav', 'tct-vs-tabs');
    const tabButtons = {};
    for (const [id, label] of [
        ['character', '👤 角色卡封面工坊'],
        ['immersion', '💬 对话沉浸与视觉档案'],
        ['engine', '⚙️ 本地引擎与高画质管线'],
    ]) {
        const b = el('button', 'tct-vs-tab', label);
        b.type = 'button';
        b.addEventListener('click', () => {
            activeTab = id;
            renderAll();
        });
        tabButtons[id] = b;
        tabBar.append(b);
    }

    const bodyEl = el('div', 'tct-vs-body');
    const footerStatus = el('div', 'tct-vs-footer-status');
    shell.append(topbar, tabBar, bodyEl, footerStatus);
    root.append(shell);
    doc.body.append(root);

    /* ---------- Preview Overlay inside Studio ---------- */
    const previewModal = el('div', 'tct-vs-preview-modal');
    previewModal.hidden = true;
    const previewImg = el('img');
    const previewMeta = el('div', 'tct-vs-preview-meta');
    const previewCopy = imageCopyButton(previewImg, 'tct-vs-btn', say);
    previewCopy.title = '复制图片 (Ctrl+C)';
    let previewSource = null;
    const previewClose = el('button', 'tct-vs-btn', '✕ 关闭大图');
    previewClose.type = 'button';
    previewClose.addEventListener('click', closePreview);
    previewModal.addEventListener('pointerdown', e => {
        if (e.target === previewModal) closePreview();
    });
    const previewBox = el('div', 'tct-vs-preview-box');
    const previewActions = el('div', 'tct-vs-inline-actions');
    previewBox.append(previewImg, previewMeta, previewActions);
    previewModal.append(previewBox);
    root.append(previewModal);

    function regenerateButton(item, test = false) {
        const btn = el('button', 'tct-vs-btn', generation?.source === item ? '重新生成中…' : '🎲 重新生成');
        btn.type = 'button';
        btn.disabled = Boolean(generation);
        btn.title = test ? '沿用这张测试图的提示词，换一个随机种子' : '沿用这张图的提示词，换一个随机种子，保留原图';
        btn.addEventListener('click', () => { void runStudioGeneration({ source: item, test }); });
        return btn;
    }

    function stopButton() {
        const btn = el('button', 'tct-vs-btn tct-vs-btn-danger', '⏹️ 中断');
        btn.type = 'button';
        btn.hidden = !generation;
        // Abort only this studio job, even if another tab owns the active queue slot.
        btn.addEventListener('click', () => generation?.controller.abort());
        return btn;
    }

    function renderPreviewActions() {
        if (!previewSource) return;
        const { item, test } = previewSource;
        previewActions.replaceChildren(previewCopy, regenerateButton(item, test), stopButton(), previewClose);
    }

    function closePreview() {
        previewSource = null;
        previewModal.hidden = true;
        previewActions.replaceChildren();
    }

    function openPreview(item, test = false) {
        previewSource = { item, test };
        previewImg.src = `data:image/${item.format || 'png'};base64,${item.base64}`;
        previewMeta.textContent = `${item.model || ''} · ${item.width}×${item.height} · Seed ${item.seed} · ${(item.elapsedMs / 1000).toFixed(1)}s`;
        previewModal.hidden = false;
        renderPreviewActions();
        previewCopy.focus({ preventScroll: true });
    }

    function setFooter(text, tone = '') {
        footerStatus.textContent = text || '';
        footerStatus.dataset.tone = tone;
    }

    /* ---------- Engine & Resource Sync ---------- */
    function updateStatusPill() {
        const v = getVisual();
        const activeHealth = v.backend === 'comfy' ? healthState.comfy : healthState.webui;
        const name = v.backend === 'comfy' ? 'ComfyUI :8188' : 'Forge Neo :7860';
        const res = resourceCache[v.backend];
        const modelLabel = v.backend === 'comfy' && v.comfyPipeline === 'jiuguan_v1_anima'
            ? `酒馆v1 · ${String(v.animaUnet || '').replace(/^.*[\\/]/, '').replace(/\.safetensors.*$/i, '')}`
            : (v.model || res?.activeModel || (res?.models?.length ? pickPreferredModel(res.models) : ''));
        if (!activeHealth) {
            statusPill.dataset.state = 'idle';
            statusPill.textContent = `${name} · 待检测`;
        } else if (activeHealth.ok) {
            statusPill.dataset.state = 'ok';
            statusPill.textContent = `● ${name} 在线${modelLabel ? ` · ${String(modelLabel).replace(/\.safetensors.*$/i, '')}` : ''}`;
        } else {
            statusPill.dataset.state = 'err';
            statusPill.textContent = `○ ${name} 未启动`;
        }
    }

    async function refreshHealthAndResources({ silent = false } = {}) {
        const v = getVisual();
        const win = getWin();
        refreshConnBtn.disabled = true;
        refreshConnBtn.textContent = '检测中…';
        try {
            healthState = await checkBackendHealth(win, v);
            const tasks = [];
            if (healthState.webui.ok) {
                tasks.push(fetchBackendResources(win, v, 'webui').then(r => { resourceCache.webui = r; }));
            }
            if (healthState.comfy.ok) {
                tasks.push(fetchBackendResources(win, v, 'comfy').then(r => { resourceCache.comfy = r; }));
            }
            await Promise.all(tasks);

            // Auto-select or revalidate model against active backend's valid checkpoints
            const activeRes = resourceCache[v.backend];
            if (activeRes?.models?.length) {
                const resolved = pickPreferredModel(activeRes.models, v.model);
                if (resolved && resolved !== v.model) {
                    v.model = resolved;
                    saveAll();
                }
            }
            updateStatusPill();
            if (!silent) {
                const online = [
                    healthState.webui.ok ? 'Forge Neo 在线' : 'Forge Neo 未启动',
                    healthState.comfy.ok ? 'ComfyUI 在线' : 'ComfyUI 未启动',
                ].join(' · ');
                setFooter(online, (healthState.webui.ok || healthState.comfy.ok) ? 'good' : 'warn');
            }
            if (isOpenFlag) renderAll();
        } finally {
            refreshConnBtn.disabled = false;
            refreshConnBtn.textContent = '🔄 检测引擎与拉取模型';
        }
    }

    refreshConnBtn.addEventListener('click', () => { void refreshHealthAndResources(); });
    closeBtn.addEventListener('click', close);

    /* ---------- Character Worldbook & Draft Helpers ---------- */
    function getCharactersList() {
        const ctx = getCtx();
        return Array.isArray(ctx?.characters) ? ctx.characters : [];
    }

    function getActiveCharAvatar() {
        const ctx = getCtx();
        if (!ctx || ctx.groupId) return '';
        return String(ctx.characters?.[ctx.characterId]?.avatar || '');
    }

    function isCreateFormDraftVisible() {
        const d = getWin()?.document;
        const pane = d?.getElementById('rm_ch_create_block');
        const pole = d?.getElementById('avatar_url_pole')?.value?.trim();
        return Boolean(pane && pane.style.display !== 'none' && !pole);
    }

    function readCreateFormDraft() {
        const d = getWin()?.document;
        const nameVal = String(d?.getElementById('character_name_pole')?.value || '').trim();
        const description = String(d?.getElementById('description_textarea')?.value || '');
        const personality = String(d?.getElementById('personality_textarea')?.value || '');
        const scenario = String(d?.getElementById('scenario_textarea')?.value || '');
        const firstMes = String(d?.getElementById('firstmessage_textarea')?.value || '');
        const previewSrc = String(d?.getElementById('avatar_load_preview')?.getAttribute('src') || 'img/ai4.png');
        return {
            isDraft: true,
            avatar: '__draft__',
            name: nameVal || '新建角色卡草稿',
            description,
            personality,
            scenario,
            first_mes: firstMes,
            previewSrc,
        };
    }

    function findCharacter(avatar) {
        if (avatar === '__draft__') return readCreateFormDraft();
        return getCharactersList().find(c => c?.avatar === avatar) || null;
    }

    function loadCharacterDraft(avatar) {
        selectedAvatar = avatar || '';
        const ch = findCharacter(selectedAvatar);
        booruState.query = ch?.name || '';
        booruState.result = null;
        booruState.error = '';
        const v = getVisual();
        const saved = selectedAvatar ? v.characterVisuals?.[selectedAvatar] : null;
        if (saved) {
            draft.appearanceTags = saved.appearanceTags || '';
            draft.outfitTags = saved.outfitTags || '';
            draft.extraNegative = saved.extraNegative || '';
            draft.loras = Array.isArray(saved.loras) ? saved.loras.map(l => ({ ...l })) : [];
            draft.aspect = saved.preferredAspect || v.aspect || 'portrait';
            draft.stylePreset = saved.stylePreset || v.stylePreset || 'anime_illustration';
        } else {
            draft.appearanceTags = '';
            draft.outfitTags = '';
            draft.extraNegative = '';
            draft.loras = [];
            draft.aspect = 'portrait';
            draft.stylePreset = v.stylePreset || 'anime_illustration';
        }
        draft.qualityTier = v.qualityTier || 'ultra';
    }

    async function fetchLinkedWorldbookText(ch) {
        if (!ch) return '';
        const ctx = getCtx();
        const bookNames = new Set();
        const primary = ch.data?.extensions?.world;
        if (primary) bookNames.add(String(primary));
        const extra = ctx?.worldInfoData?.charLore || [];
        for (const item of extra) {
            if (item?.name === ch.avatar && Array.isArray(item.extraBooks)) {
                for (const b of item.extraBooks) bookNames.add(String(b));
            }
        }
        if (bookNames.size === 0) return '';

        const chunks = [];
        for (const name of [...bookNames].slice(0, 3)) {
            try {
                let data = null;
                if (typeof ctx?.loadWorldInfo === 'function') {
                    data = await ctx.loadWorldInfo(name);
                } else {
                    const resp = await getWin().fetch('/api/worldinfo/get', {
                        method: 'POST',
                        headers: { ...(ctx?.getRequestHeaders?.() || {}), 'Content-Type': 'application/json' },
                        body: JSON.stringify({ name }),
                    });
                    if (resp.ok) data = await resp.json();
                }
                const entries = Object.values(data?.entries || {});
                const charNameLower = String(ch.name || '').toLowerCase();
                for (const entry of entries) {
                    if (!entry || entry.disable) continue;
                    const comment = String(entry.comment || '');
                    const content = String(entry.content || '');
                    const keys = Array.isArray(entry.key) ? entry.key.join(',').toLowerCase() : '';
                    const relevant = entry.constant
                        || keys.includes(charNameLower)
                        || comment.toLowerCase().includes(charNameLower)
                        || /外貌|外观|服饰|衣着|立绘|appearance|outfit|visual/i.test(`${comment} ${keys}`);
                    if (relevant && content.trim()) {
                        chunks.push(`[${comment || '设定'}] ${content.trim().slice(0, 500)}`);
                    }
                }
            } catch { /* ignore */ }
        }
        return chunks.join('\n').slice(0, 2600);
    }

    function getAvailableLoras() {
        const v = getVisual();
        const active = resourceCache[v.backend]?.loras || [];
        const fallback = resourceCache.comfy?.loras || resourceCache.webui?.loras || [];
        return active.length ? active : fallback;
    }

    async function extractDraftFromCharacter(ch) {
        if (!ch) return false;
        setFooter('正在读取角色卡描述并调用 LLM 提炼视觉 Tag…');
        const wbText = (!ch.isDraft && draft.readWorldbook) ? await fetchLinkedWorldbookText(ch) : '';
        const extracted = await extractVisualTagsWithLLM(getWin(), {
            mode: 'character',
            characterName: ch.name || ch.avatar,
            description: ch.description || ch.data?.description || '',
            personality: ch.personality || ch.data?.personality || '',
            scenario: ch.scenario || ch.data?.scenario || '',
            firstMes: ch.first_mes || ch.data?.first_mes || '',
            worldbookText: wbText,
            availableLoras: getAvailableLoras(),
        });
        if (extracted.appearanceTags) draft.appearanceTags = extracted.appearanceTags;
        if (extracted.outfitTags) draft.outfitTags = extracted.outfitTags;
        if (extracted.poseSceneTags) draft.poseSceneTags = extracted.poseSceneTags;
        if (extracted.booruMatch) booruState.result = extracted.booruMatch;
        if (Array.isArray(extracted.suggestedLoras)) {
            for (const loraName of extracted.suggestedLoras) {
                if (!draft.loras.some(l => l.name.toLowerCase() === loraName.toLowerCase())) {
                    draft.loras.push({ name: loraName, weight: 0.8 });
                }
            }
        }
        const matchedInfo = extracted.booruMatch?.matched
            ? `已精准匹配 Booru 标签（${extracted.booruMatch.characterRawTag}${extracted.booruMatch.seriesRawTag ? ` + ${extracted.booruMatch.seriesRawTag}` : ''}）并完成绘词提炼！`
            : '已提炼角色视觉特征与推荐词条，可直接微调或生图！';
        setFooter(matchedInfo, 'good');
        return true;
    }

    async function runOneClickCover(ch) {
        if (!ch || generation) return;
        if (!draft.appearanceTags.trim()) {
            try {
                await extractDraftFromCharacter(ch);
                renderAll();
            } catch (err) {
                setFooter(`AI 提炼失败：${err?.message || err}`, 'err');
                return;
            }
        }
        await runStudioGeneration();
    }

    /* ---------- Tab 1: Character Card Portrait Studio ---------- */
    function renderCharacterTab() {
        const v = getVisual();
        const chars = getCharactersList();
        const showDraft = selectedAvatar === '__draft__' || isCreateFormDraftVisible();
        if (!selectedAvatar || !findCharacter(selectedAvatar)) {
            selectedAvatar = showDraft ? '__draft__' : (getActiveCharAvatar() || chars[0]?.avatar || '');
            if (selectedAvatar) loadCharacterDraft(selectedAvatar);
        }
        const ch = findCharacter(selectedAvatar);
        const grid = el('div', 'tct-vs-char-layout');

        /* Left Column: Character Source & Prompt Builder */
        const left = el('div', 'tct-vs-col');

        const cardSelectBox = el('div', 'tct-vs-card-box');
        const row = el('div', 'tct-vs-row');
        const lbl = el('label', 'tct-vs-label', '选择角色卡');
        const charSel = el('select', 'tct-vs-select');
        if (showDraft) {
            const draftObj = readCreateFormDraft();
            const dOpt = el('option', '', `📝 当前新建角色卡（${draftObj.name} · 未保存草稿）`);
            dOpt.value = '__draft__';
            if (selectedAvatar === '__draft__') dOpt.selected = true;
            charSel.append(dOpt);
        }
        if (chars.length === 0 && !showDraft) {
            const opt = el('option', '', '当前没有可用角色卡');
            opt.value = '';
            charSel.append(opt);
        } else {
            for (const item of chars) {
                const opt = el('option', '', `${item.name || item.avatar}${item.avatar === getActiveCharAvatar() ? ' (当前对话)' : ''}`);
                opt.value = item.avatar;
                if (item.avatar === selectedAvatar) opt.selected = true;
                charSel.append(opt);
            }
        }
        charSel.addEventListener('change', () => {
            loadCharacterDraft(charSel.value);
            renderAll();
        });
        row.append(lbl, charSel);

        const charPreview = el('div', 'tct-vs-char-preview');
        if (ch) {
            const thumb = el('img', 'tct-vs-char-thumb');
            thumb.src = ch.isDraft
                ? ch.previewSrc
                : `/thumbnail?type=avatar&file=${encodeURIComponent(ch.avatar)}&v=${Date.now()}`;
            thumb.alt = ch.name || '';
            const info = el('div', 'tct-vs-char-info');
            const nameEl = el('div', 'tct-vs-char-name', ch.name || ch.avatar);
            const hasAnchor = !ch.isDraft && Boolean(v.characterVisuals?.[ch.avatar]?.appearanceTags);
            const anchorTag = el('span', 'tct-vs-badge', ch.isDraft ? '📝 未保存新建草稿' : (hasAnchor ? '📌 已建视觉锚点' : '未建锚点'));
            anchorTag.dataset.tone = hasAnchor ? 'good' : '';
            const descSnippet = el('div', 'tct-vs-char-desc', String(ch.description || ch.data?.description || '（角色描述为空）').slice(0, 140));
            info.append(nameEl, anchorTag, descSnippet);
            charPreview.append(thumb, info);
        }

        const wbRow = el('div', 'tct-vs-inline-actions');
        const wbLabel = el('label', 'tct-vs-check');
        const wbCheck = el('input');
        wbCheck.type = 'checkbox';
        wbCheck.checked = draft.readWorldbook;
        wbCheck.disabled = Boolean(ch?.isDraft);
        wbCheck.addEventListener('change', () => { draft.readWorldbook = wbCheck.checked; });
        wbLabel.append(wbCheck, el('span', '', '读取关联世界书外貌条目'));

        const aiBtn = el('button', 'tct-vs-btn tct-vs-btn-accent', '✨ AI 从角色卡提炼绘词');
        aiBtn.type = 'button';
        aiBtn.disabled = !ch;
        aiBtn.addEventListener('click', async () => {
            if (!ch) return;
            aiBtn.disabled = true;
            aiBtn.textContent = '提炼中…';
            try {
                await extractDraftFromCharacter(ch);
                renderAll();
            } catch (err) {
                setFooter(`AI 提炼失败：${err?.message || err}`, 'err');
            } finally {
                aiBtn.disabled = false;
                aiBtn.textContent = '✨ AI 从角色卡提炼绘词';
            }
        });
        wbRow.append(wbLabel, aiBtn);

        const booruBox = el('div', 'tct-vs-booru-box');
        const booruRow = el('div', 'tct-vs-booru-row');
        const booruInput = el('input', 'tct-vs-input');
        booruInput.type = 'text';
        booruInput.placeholder = '输入中/英文角色名查 Rule34 / Danbooru 标签（如 阿狸 / Ahri）…';
        booruInput.value = booruState.query || ch?.name || '';
        booruInput.addEventListener('input', () => { booruState.query = booruInput.value; });

        const runBooruLookup = async () => {
            if (booruState.busy) return;
            booruState.busy = true;
            booruState.error = '';
            renderAll();
            try {
                booruState.result = await lookupCharacterBooruTags(getWin(), {
                    query: booruState.query || ch?.name || '',
                    characterName: ch?.name || '',
                    description: ch?.description || ch?.data?.description || '',
                });
                if (booruState.result?.matched) {
                    setFooter(`Booru 匹配成功：${booruState.result.characterRawTag}${booruState.result.seriesRawTag ? ` + ${booruState.result.seriesRawTag}` : ''}`, 'good');
                } else {
                    setFooter('未找到完全匹配的角色标签，可尝试改用英文原名检索');
                }
            } catch (err) {
                booruState.error = String(err?.message || err);
            } finally {
                booruState.busy = false;
                renderAll();
            }
        };

        booruInput.addEventListener('keydown', e => {
            if (e.key === 'Enter' && !e.isComposing) {
                e.preventDefault();
                void runBooruLookup();
            }
        });
        const booruBtn = el('button', 'tct-vs-btn', booruState.busy ? '查询中…' : '🔍 查 Rule34 / Danbooru');
        booruBtn.type = 'button';
        booruBtn.disabled = booruState.busy;
        booruBtn.addEventListener('click', () => { void runBooruLookup(); });
        booruRow.append(booruInput, booruBtn);
        booruBox.append(booruRow);

        if (booruState.error) {
            booruBox.append(el('small', 'tct-vs-muted', `查询失败：${booruState.error}`));
        } else if (booruState.result) {
            const res = booruState.result;
            if (res.matched) {
                const matchRow = el('div', 'tct-vs-booru-match');
                const tagDesc = `🏷️ ${res.characterRawTag}${res.seriesRawTag ? ` + ${res.seriesRawTag}` : ''}（${res.sources.join('/') || 'Booru'}）`;
                const applyMatchBtn = el('button', 'tct-vs-btn tct-vs-btn-accent', '✨ 写入精准角色+特征词');
                applyMatchBtn.type = 'button';
                applyMatchBtn.addEventListener('click', () => {
                    const injected = mergeVisualPrompt({
                        stylePrefix: '1girl, solo',
                        anchorTags: [res.characterPromptTag, res.seriesPromptTag, ...res.signatureTags].filter(Boolean).join(', '),
                        sceneTags: draft.appearanceTags,
                        backend: 'comfy',
                    });
                    draft.appearanceTags = injected.cleanPrompt;
                    setFooter(`已写入精准角色与 IP 标签：${res.characterPromptTag}${res.seriesPromptTag ? `, ${res.seriesPromptTag}` : ''}`, 'good');
                    renderAll();
                });
                matchRow.append(el('span', 'tct-vs-booru-match-text', tagDesc), applyMatchBtn);
                booruBox.append(matchRow);
            }
            if (Array.isArray(res.candidates) && res.candidates.length > 0) {
                const chipsWrap = el('div', 'tct-vs-booru-chips');
                for (const c of res.candidates) {
                    const cnt = c.postCount >= 1000 ? `${(c.postCount / 1000).toFixed(1)}k` : (c.postCount > 0 ? String(c.postCount) : '');
                    const chipBtn = el('button', 'tct-vs-booru-chip', cnt ? `${c.rawTag} (${cnt})` : c.rawTag);
                    chipBtn.type = 'button';
                    chipBtn.title = `点击添加到固定外貌锚点（格式化为：${c.promptTag || formatBooruTagForPrompt(c.rawTag)}）`;
                    chipBtn.addEventListener('click', () => {
                        const addTag = c.promptTag || formatBooruTagForPrompt(c.rawTag);
                        const merged = mergeVisualPrompt({
                            anchorTags: draft.appearanceTags,
                            sceneTags: addTag,
                            backend: 'comfy',
                        });
                        draft.appearanceTags = merged.cleanPrompt;
                        setFooter(`已追加标签：${addTag}`, 'good');
                        renderAll();
                    });
                    chipsWrap.append(chipBtn);
                }
                booruBox.append(chipsWrap);
            }
        }

        cardSelectBox.append(row, charPreview, wbRow, booruBox);
        left.append(cardSelectBox);

        const mkField = (labelText, value, rows, placeholder, onInput) => {
            const box = el('div', 'tct-vs-field');
            box.append(el('label', 'tct-vs-label', labelText));
            const ta = el('textarea', 'tct-vs-textarea');
            ta.rows = rows;
            ta.value = value;
            ta.placeholder = placeholder;
            ta.addEventListener('input', () => onInput(ta.value));
            box.append(ta);
            return box;
        };

        left.append(
            mkField(
                '固定外貌锚点 (保存到角色档案，对话生图自动继承)',
                draft.appearanceTags,
                3,
                '例如: 1girl, solo, fox_ears, silver_hair, long_hair, golden_eyes, delicate_face...',
                val => { draft.appearanceTags = val; },
            ),
            mkField(
                '默认服饰 / 配饰特征',
                draft.outfitTags,
                2,
                '例如: white_hanfu, gold_trim, silk_ribbon, barefoot...',
                val => { draft.outfitTags = val; },
            ),
            mkField(
                '本次构图 / 姿势 / 场景氛围 (仅本次生图)',
                draft.poseSceneTags,
                2,
                '例如: cowboy shot, sitting on throne, moonlight, cherry blossoms...',
                val => { draft.poseSceneTags = val; },
            ),
            mkField(
                '角色专属负面词 (可选)',
                draft.extraNegative,
                1,
                '例如: glasses, hat, modern_clothes...',
                val => { draft.extraNegative = val; },
            ),
        );

        /* LoRA Picker Box */
        const loraBox = el('div', 'tct-vs-card-box');
        loraBox.append(el('div', 'tct-vs-label', 'LoRA 挂载 (自动适配 Forge Neo 与 ComfyUI)'));
        const loraControls = el('div', 'tct-vs-lora-controls');
        const availLoras = getAvailableLoras();
        const loraInput = el('input', 'tct-vs-input');
        loraInput.type = 'text';
        loraInput.placeholder = availLoras.length ? '搜索或输入 LoRA 名称…' : '输入 LoRA 名（如 AsheIL-21）或先点顶部刷新';
        const dataListId = 'tct-vs-lora-datalist';
        const dataList = el('datalist');
        dataList.id = dataListId;
        for (const name of availLoras) {
            const opt = el('option');
            opt.value = name;
            dataList.append(opt);
        }
        loraInput.setAttribute('list', dataListId);

        const weightInput = el('input', 'tct-vs-input tct-vs-num');
        weightInput.type = 'number';
        weightInput.step = '0.05';
        weightInput.min = '-2';
        weightInput.max = '2';
        weightInput.value = '0.8';
        weightInput.title = 'LoRA 权重';

        const addLoraBtn = el('button', 'tct-vs-btn', '+ 挂载');
        addLoraBtn.type = 'button';
        addLoraBtn.addEventListener('click', () => {
            const name = loraInput.value.trim();
            if (!name) return;
            const weight = Number(weightInput.value) || 0.8;
            const existing = draft.loras.find(l => l.name.toLowerCase() === name.toLowerCase());
            if (existing) existing.weight = weight;
            else draft.loras.push({ name, weight });
            loraInput.value = '';
            renderAll();
        });
        loraControls.append(loraInput, dataList, weightInput, addLoraBtn);

        const loraChips = el('div', 'tct-vs-chips');
        if (draft.loras.length === 0) {
            loraChips.append(el('span', 'tct-vs-muted', '未挂载 LoRA'));
        } else {
            for (let i = 0; i < draft.loras.length; i += 1) {
                const item = draft.loras[i];
                const chip = el('span', 'tct-vs-lora-chip');
                const txt = el('span', '', `${item.name} : ${item.weight}`);
                const del = el('button', 'tct-vs-chip-x', '×');
                del.type = 'button';
                del.addEventListener('click', () => {
                    draft.loras.splice(i, 1);
                    renderAll();
                });
                chip.append(txt, del);
                loraChips.append(chip);
            }
        }
        loraBox.append(loraControls, loraChips);

        const anchorSaveRow = el('div', 'tct-vs-inline-actions');
        const saveAnchorBtn = el('button', 'tct-vs-btn', '📌 仅保存为该角色视觉锚点');
        saveAnchorBtn.type = 'button';
        saveAnchorBtn.disabled = !ch || Boolean(ch.isDraft);
        saveAnchorBtn.addEventListener('click', () => {
            if (!ch || ch.isDraft) return;
            saveCharacterAnchor(ch);
            setFooter(`已保存「${ch.name || ch.avatar}」的视觉锚点，后续对话配图将自动沿用！`, 'good');
            renderAll();
        });
        anchorSaveRow.append(saveAnchorBtn);
        loraBox.append(anchorSaveRow);
        left.append(loraBox);

        /* Right Column: Generation Params & Candidate Gallery */
        const right = el('div', 'tct-vs-col');
        const genBox = el('div', 'tct-vs-card-box');
        const paramGrid = el('div', 'tct-vs-param-grid');

        const mkSelect = (labelText, items, curVal, onChange) => {
            const wrap = el('div', 'tct-vs-field');
            wrap.append(el('label', 'tct-vs-label', labelText));
            const sel = el('select', 'tct-vs-select');
            for (const [val, text] of items) {
                const o = el('option', '', text);
                o.value = val;
                if (val === curVal) o.selected = true;
                sel.append(o);
            }
            sel.addEventListener('change', () => onChange(sel.value));
            wrap.append(sel);
            return wrap;
        };

        const aspectMap = v.backend === 'comfy' && v.comfyPipeline === 'jiuguan_v1_anima' ? ANIMA_ASPECT_PRESETS : ASPECT_PRESETS;
        paramGrid.append(
            mkSelect('画幅比例', Object.values(aspectMap).map(p => [p.id, p.label]), draft.aspect, val => { draft.aspect = val; }),
            mkSelect('画质档位', Object.values(QUALITY_TIERS).map(t => [t.id, t.label]), draft.qualityTier, val => { draft.qualityTier = val; }),
            mkSelect('艺术风格', Object.values(STYLE_PRESETS).map(s => [s.id, s.label]), draft.stylePreset, val => { draft.stylePreset = val; }),
            mkSelect('抽卡数量', [['1', '1 张'], ['2', '2 张对比'], ['4', '4 张精选']], String(draft.batchCount), val => { draft.batchCount = Number(val) || 1; }),
        );

        const ctaRow = el('div', 'tct-vs-cta-row');
        const seedWrap = el('label', 'tct-vs-inline-field');
        seedWrap.append(el('span', '', 'Seed:'));
        const seedInput = el('input', 'tct-vs-input tct-vs-seed');
        seedInput.type = 'number';
        seedInput.value = String(draft.seed);
        seedInput.addEventListener('input', () => { draft.seed = Number(seedInput.value); });
        seedWrap.append(seedInput);

        const oneClickBtn = el('button', 'tct-vs-btn tct-vs-btn-accent', '⚡ 一键提炼并出封面');
        oneClickBtn.type = 'button';
        oneClickBtn.disabled = Boolean(generation) || !ch;
        oneClickBtn.addEventListener('click', () => { void runOneClickCover(ch); });

        const genBtn = el('button', 'tct-vs-btn tct-vs-btn-primary', generation && !generation.test && !generation.source ? '生成中…' : '🎨 按当前词生成封面');
        genBtn.type = 'button';
        genBtn.disabled = Boolean(generation);
        genBtn.addEventListener('click', () => { void runStudioGeneration(); });

        ctaRow.append(seedWrap, oneClickBtn, genBtn, stopButton());
        genBox.append(paramGrid, ctaRow);
        right.append(genBox);

        const gallery = el('div', 'tct-vs-gallery');
        if (candidates.length === 0) {
            const empty = el('div', 'tct-vs-empty', '点击「✨ AI 从角色卡提炼绘词」或手动填写外貌标签后，点击「生成高画质角色立绘」。选中最满意的一张即可一键替换角色卡封面并保存为视觉锚点。');
            gallery.append(empty);
        } else {
            for (const item of candidates) {
                const card = el('div', 'tct-vs-cand-card');
                const img = el('img');
                img.src = `data:image/${item.format || 'png'};base64,${item.base64}`;
                img.alt = item.prompt || '';
                img.addEventListener('click', () => openPreview(item));

                const info = el('div', 'tct-vs-cand-meta', `${item.width}×${item.height} · ${(item.elapsedMs / 1000).toFixed(1)}s · Seed ${item.seed}`);
                const acts = el('div', 'tct-vs-cand-actions');

                const mkAct = (label, cls, fn) => {
                    const b = el('button', cls, label);
                    b.type = 'button';
                    b.addEventListener('click', () => { void fn(b); });
                    return b;
                };

                acts.append(
                    ...(ch?.isDraft ? [
                        mkAct('✅ 填入新建表单封面', 'tct-vs-btn tct-vs-btn-primary', async b => {
                            b.disabled = true;
                            try {
                                await applyDraftFormAvatar(getWin(), {
                                    base64: item.base64,
                                    format: item.format || 'png',
                                    filename: `${(ch.name || 'character').replace(/[\\/:*?"<>|]/g, '_')}_cover.${item.format || 'png'}`,
                                });
                                setFooter(`已将封面填入「${ch.name}」新建角色表单，点击酒馆保存/创建角色即可写入角色卡！`, 'good');
                                say('已填入新建角色卡封面，请记得点创建/保存角色卡');
                            } catch (err) {
                                setFooter(`填入失败：${err?.message || err}`, 'err');
                            } finally { b.disabled = false; }
                        }),
                    ] : [
                        mkAct('✅ 设为角色卡封面', 'tct-vs-btn tct-vs-btn-primary', async b => {
                            if (!ch) return setFooter('请先选择目标角色卡', 'err');
                            b.disabled = true;
                            try {
                                await applyCharacterAvatar(getWin(), {
                                    avatarUrl: ch.avatar,
                                    base64: item.base64,
                                    format: item.format || 'png',
                                });
                                saveCharacterAnchor(ch);
                                setFooter(`已将选中图设为「${ch.name || ch.avatar}」的角色卡封面，并保存视觉锚点！`, 'good');
                                say('角色卡封面已更新！');
                                renderAll();
                            } catch (err) {
                                setFooter(`替换封面失败：${err?.message || err}`, 'err');
                            } finally { b.disabled = false; }
                        }),
                        mkAct('📦 设为封面并导出卡(.png)', 'tct-vs-btn tct-vs-btn-accent', async b => {
                            if (!ch) return setFooter('请先选择目标角色卡', 'err');
                            b.disabled = true;
                            try {
                                await applyCharacterAvatar(getWin(), {
                                    avatarUrl: ch.avatar,
                                    base64: item.base64,
                                    format: item.format || 'png',
                                });
                                saveCharacterAnchor(ch);
                                const exported = await exportCharacterCardPng(getWin(), { avatarUrl: ch.avatar, format: 'png' });
                                setFooter(`已更新封面并导出带新封面的角色卡文件：${exported.filename}`, 'good');
                                say(`已导出角色卡：${exported.filename}`);
                                renderAll();
                            } catch (err) {
                                setFooter(`封面更新或导出失败：${err?.message || err}`, 'err');
                            } finally { b.disabled = false; }
                        }),
                        mkAct('📌 存为锚点', 'tct-vs-btn', async () => {
                            if (!ch) return;
                            const uploaded = item.savedPath || await uploadImageToLuker(getWin(), {
                                base64: item.base64,
                                format: item.format || 'png',
                                chName: ch.name || 'AI_Studio',
                                filename: `anchor_${Date.now()}`,
                            });
                            item.savedPath = uploaded;
                            saveCharacterAnchor(ch, uploaded);
                            setFooter(`已保存「${ch.name || ch.avatar}」视觉锚点！`, 'good');
                            renderAll();
                        }),
                    ]),
                    regenerateButton(item),
                    imageCopyButton(img, 'tct-vs-btn', say),
                    mkAct('🖼️ 存相册', 'tct-vs-btn', async b => {
                        b.disabled = true;
                        try {
                            const p = item.savedPath || await uploadImageToLuker(getWin(), {
                                base64: item.base64,
                                format: item.format || 'png',
                                chName: ch?.name || 'AI_Studio',
                                filename: `portrait_${Date.now()}`,
                            });
                            item.savedPath = p;
                            setFooter(`已保存至 Luker 相册：${p}`, 'good');
                        } catch (err) {
                            setFooter(`保存失败：${err?.message || err}`, 'err');
                        } finally { b.disabled = false; }
                    }),
                    mkAct('💬 插入对话', 'tct-vs-btn', async b => {
                        b.disabled = true;
                        try {
                            const p = item.savedPath || await uploadImageToLuker(getWin(), {
                                base64: item.base64,
                                format: item.format || 'png',
                                chName: ch?.name || 'AI_Studio',
                                filename: `portrait_${Date.now()}`,
                            });
                            item.savedPath = p;
                            host.dispatchEvent(new host.CustomEvent('tct-visual-insert-to-chat', {
                                detail: {
                                    path: p,
                                    scenePrompt: item.scenePrompt,
                                    prompt: item.prompt,
                                    negativePrompt: item.negativePrompt,
                                    backend: item.backend,
                                    comfyPipeline: item.comfyPipeline,
                                    loras: item.loras,
                                    model: item.model,
                                    seed: item.seed,
                                    width: item.width,
                                    height: item.height,
                                    aspect: item.aspect,
                                    qualityTier: item.qualityTier,
                                    elapsedMs: item.elapsedMs,
                                },
                            }));
                            setFooter('已发送插入请求到当前对话最新楼层', 'good');
                        } catch (err) {
                            setFooter(`插入失败：${err?.message || err}`, 'err');
                        } finally { b.disabled = false; }
                    }),
                    mkAct('🔍 大图', 'tct-vs-btn', () => openPreview(item)),
                    mkAct('⬇️ 导出封面图', 'tct-vs-btn', () => {
                        const a = doc.createElement('a');
                        a.href = `data:image/${item.format || 'png'};base64,${item.base64}`;
                        a.download = `${(ch?.name || 'character').replace(/[\\/:*?"<>|]/g, '_')}_${item.seed}.${item.format || 'png'}`;
                        a.click();
                    }),
                );

                card.append(img, info, acts);
                gallery.append(card);
            }
        }
        right.append(gallery);

        grid.append(left, right);
        bodyEl.replaceChildren(grid);
    }

    function saveCharacterAnchor(ch, refPath = '') {
        const v = getVisual();
        v.characterVisuals ||= {};
        const prev = v.characterVisuals[ch.avatar] || {};
        v.characterVisuals[ch.avatar] = {
            name: ch.name || ch.avatar,
            appearanceTags: draft.appearanceTags.trim(),
            outfitTags: draft.outfitTags.trim(),
            extraNegative: draft.extraNegative.trim(),
            stylePreset: draft.stylePreset || v.stylePreset,
            preferredAspect: draft.aspect || 'portrait',
            modelOverride: prev.modelOverride || '',
            loras: draft.loras.map(l => ({ name: l.name, weight: l.weight })),
            referenceCoverPath: refPath || prev.referenceCoverPath || '',
            updatedAt: Date.now(),
        };
        saveAll();
    }

    async function runStudioGeneration({ source = null, test = false } = {}) {
        if (disposed || generation) return;
        const v = getVisual();
        const win = getWin();
        const backend = source?.backend || v.backend;
        const count = source || test ? 1 : Math.max(1, Math.min(4, Number(draft.batchCount) || 1));
        const baseSeed = Number.isInteger(Number(draft.seed)) && Number(draft.seed) >= 0 ? Number(draft.seed) : -1;
        const launchPreview = previewSource?.item === source ? previewSource : null;

        generation = { controller: new AbortController(), test, source };
        const { signal } = generation.controller;
        if (!test && !source) candidates = [];
        renderAll();

        try {
            const res = resourceCache[backend] || await fetchBackendResources(win, v, backend).catch(() => null);
            if (res) resourceCache[backend] = res;

            for (let i = 0; i < count; i += 1) {
                signal.throwIfAborted();
                const label = test ? '测试图' : source ? '候选图' : `第 ${i + 1}/${count} 张候选图`;
                setFooter(`正在使用 ${backend === 'comfy' ? 'ComfyUI' : 'Forge Neo'} ${source ? '重新生成' : '生成'}${label}…`);
                const request = source ? regenerationRequest(source) : test ? {
                    sceneTags: '1girl, solo, silver hair, golden eyes, moonlight balcony, intricate white dress, upper body, looking at viewer, soft wind',
                    aspect: 'portrait',
                } : {
                    anchorTags: draft.appearanceTags,
                    outfitTags: draft.outfitTags,
                    sceneTags: draft.poseSceneTags,
                    extraNegative: draft.extraNegative,
                    loras: draft.loras,
                    aspect: draft.aspect,
                    qualityTier: draft.qualityTier,
                    stylePreset: draft.stylePreset,
                    seed: baseSeed >= 0 ? baseSeed + i : -1,
                };
                const out = await generateImage(win, v, request, { owner: host, resources: res, signal, label });
                signal.throwIfAborted();
                if (test) testResult = out;
                else candidates.push(out);
                if (launchPreview && launchPreview === previewSource) openPreview(out, test);
                if (i + 1 < count) renderAll();
                if (out.warnings?.length) say(out.warnings[0]);
            }
            if (test) {
                setFooter(`验收成功！${testResult.width}×${testResult.height} · 耗时 ${(testResult.elapsedMs / 1000).toFixed(1)}s · Seed ${testResult.seed}`, 'good');
            } else if (source) {
                setFooter(`已新增第 ${candidates.length} 张候选图，原图已保留`, 'good');
            } else {
                setFooter(`生成完成！共 ${candidates.length} 张候选图（单张 ${(candidates[0].elapsedMs / 1000).toFixed(1)}s）`, 'good');
            }
        } catch (err) {
            const canceled = err?.name === 'AbortError';
            const message = canceled ? '已中断生成' : `生成失败：${err?.message || err}`;
            setFooter(message, canceled ? '' : 'err');
            if (!disposed && launchPreview && launchPreview === previewSource) say(message);
        } finally {
            generation = null;
            renderAll();
        }
    }

    /* ---------- Tab 2: Chat Immersion & Visual Profiles ---------- */
    function renderImmersionTab() {
        const v = getVisual();
        const wrap = el('div', 'tct-vs-stack');

        const toggleBox = el('div', 'tct-vs-card-box');
        toggleBox.append(el('h3', 'tct-vs-sec-title', '对话视觉代入设置'));

        const mkToggle = (key, title, desc) => {
            const row = el('div', 'tct-vs-toggle-row');
            const label = el('label', 'tct-vs-check');
            const input = el('input');
            input.type = 'checkbox';
            input.checked = Boolean(v[key]);
            input.addEventListener('change', () => {
                v[key] = input.checked;
                saveAll();
            });
            label.append(input, el('strong', '', title));
            row.append(label);
            if (desc) row.append(el('small', 'tct-vs-muted', desc));
            return row;
        };

        toggleBox.append(
            mkToggle('enabled', '启用对话内嵌生图与视觉卡片', '开启后在消息下方显示高画质插画卡片，支持灯箱、重抽与版本切换。'),
            mkToggle('autoTagGenerate', '自动识别 AI 回复中的 <scene_img> 标签生图', '零额外 LLM 调用开销：主对话模型在剧情高光处附带隐藏画面标签，回复完成即刻后台出图。'),
            mkToggle(
                'autoFallbackExtract',
                'AI 未输出 <scene_img> 标签时自动提炼本楼画面生图（强格式预设兜底）',
                '适配 Meowssiah / 猫神 / 状态栏等强格式预设：若 AI 回复末尾未带 <scene_img> 标签，自动调用当前模型提炼本楼画面并出图，避免对话不生图。',
            ),
            mkToggle('injectTagRule', '自动向对话提示词注入 <scene_img> 引导规则', '关闭后可改为手动把下方规则粘贴到你自己的预设或世界书中。'),
            mkToggle('stripTagDisplay', '正文渲染时隐藏 <scene_img> 原始标签', '让剧情阅读体验保持纯净，不露出英文生图词条。'),
            mkToggle('stripTagPrompt', '发给模型前自动剥离历史 <scene_img> 标签', '节省上下文 Token，避免重复生图干扰主对话剧情。'),
            mkToggle('showMessageButton', '在每条消息操作栏显示 🎨 一键配图按钮', '可随时对任意历史楼层手动提炼画面词并生成/补图。'),
            mkToggle('immersiveStage', '显示右侧/悬浮「当前场景画框」（Galgame 氛围框）', '实时同步展示最新生成的高画质场景图；支持顶部拖拽移动、四角/四边自由缩放及「小/中/大/特大」快捷切换。'),
            mkToggle('autoSetBg', '每次出图自动设为聊天沉浸背景层', '柔化铺底背景，可随时一键恢复默认背景。'),
        );

        const widthRow = el('div', 'tct-vs-inline-field');
        widthRow.append(el('span', '', `消息内图片显示宽度：${v.imageDisplayWidth}%`));
        const range = el('input');
        range.type = 'range';
        range.min = '30';
        range.max = '100';
        range.step = '2';
        range.value = String(v.imageDisplayWidth);
        range.addEventListener('input', () => {
            v.imageDisplayWidth = Number(range.value);
            widthRow.firstChild.textContent = `消息内图片显示宽度：${v.imageDisplayWidth}%`;
            saveAll();
        });
        widthRow.append(range);

        const sbGrid = el('div', 'tct-vs-param-grid');
        const sbModeField = el('div', 'tct-vs-field');
        sbModeField.append(el('label', 'tct-vs-label', '🎬 复杂剧情分镜导演模式'));
        const sbModeSel = el('select', 'tct-vs-select');
        for (const mode of Object.values(STORYBOARD_MODES)) {
            const opt = el('option', '', mode.label);
            opt.value = mode.id;
            opt.selected = v.storyboardMode === mode.id;
            sbModeSel.append(opt);
        }
        sbModeSel.addEventListener('change', () => {
            v.storyboardMode = sbModeSel.value;
            saveAll();
        });
        sbModeField.append(sbModeSel);

        const sbMaxField = el('div', 'tct-vs-field');
        sbMaxField.append(el('label', 'tct-vs-label', '单楼分镜最大镜头数'));
        const sbMaxSel = el('select', 'tct-vs-select');
        for (const [val, txt] of [
            [2, '2 镜 (主镜 + 切镜 / 远近对比)'],
            [3, '3 镜 (全景 + 神态 + 细节特写 · 推荐)'],
            [4, '4 镜 (四格完整电影分镜板)'],
        ]) {
            const opt = el('option', '', txt);
            opt.value = String(val);
            opt.selected = Number(v.storyboardMaxShots) === val;
            sbMaxSel.append(opt);
        }
        sbMaxSel.addEventListener('change', () => {
            v.storyboardMaxShots = Number(sbMaxSel.value);
            saveAll();
        });
        sbMaxField.append(sbMaxSel);

        const sbLayoutField = el('div', 'tct-vs-field');
        sbLayoutField.append(el('label', 'tct-vs-label', '多分镜默认展示方式'));
        const sbLayoutSel = el('select', 'tct-vs-select');
        for (const [val, txt] of [
            ['grid', '⊞ 电影分镜画板 (并排/主副网格直铺)'],
            ['single', '▢ 单张大图轮播 (◀ 1/3 ▶ 翻页)'],
        ]) {
            const opt = el('option', '', txt);
            opt.value = val;
            opt.selected = v.storyboardLayout === val;
            sbLayoutSel.append(opt);
        }
        sbLayoutSel.addEventListener('change', () => {
            v.storyboardLayout = sbLayoutSel.value;
            saveAll();
        });
        sbLayoutField.append(sbLayoutSel);

        sbGrid.append(sbModeField, sbMaxField, sbLayoutField);
        toggleBox.append(widthRow, sbGrid);

        const ruleWrap = el('div', 'tct-vs-field');
        ruleWrap.append(el('label', 'tct-vs-label', '场景标签引导提示词（AI 会在关键剧情结尾自动输出隐藏标签）'));
        const ruleTa = el('textarea', 'tct-vs-textarea');
        ruleTa.rows = 6;
        ruleTa.value = v.tagRulePrompt;
        ruleTa.addEventListener('input', () => {
            v.tagRulePrompt = ruleTa.value;
            saveAll();
        });
        const ruleActions = el('div', 'tct-vs-inline-actions');
        const resetRuleBtn = el('button', 'tct-vs-btn', '恢复默认规则');
        resetRuleBtn.type = 'button';
        resetRuleBtn.addEventListener('click', () => {
            v.tagRulePrompt = DEFAULT_TAG_RULE;
            ruleTa.value = DEFAULT_TAG_RULE;
            saveAll();
        });
        const copyRuleBtn = el('button', 'tct-vs-btn', '📋 复制规则（用于手动放进世界书/预设）');
        copyRuleBtn.type = 'button';
        copyRuleBtn.addEventListener('click', async () => {
            await host.navigator.clipboard?.writeText?.(v.tagRulePrompt).catch(() => {});
            setFooter('已复制标签引导规则到剪贴板', 'good');
        });
        ruleActions.append(resetRuleBtn, copyRuleBtn);
        ruleWrap.append(ruleTa, ruleActions);
        toggleBox.append(ruleWrap);

        /* Character Visual Anchors List */
        const profileBox = el('div', 'tct-vs-card-box');
        profileBox.append(el('h3', 'tct-vs-sec-title', '已绑定的角色视觉档案 (对话生图自动继承外貌与 LoRA)'));
        const entries = Object.entries(v.characterVisuals || {});
        if (entries.length === 0) {
            profileBox.append(el('div', 'tct-vs-muted', '暂无角色视觉档案。可在「角色卡生图工坊」中提炼并保存角色锚点。'));
        } else {
            for (const [avatar, profile] of entries) {
                const item = el('div', 'tct-vs-anchor-row');
                const meta = el('div', 'tct-vs-anchor-meta');
                meta.append(
                    el('strong', '', profile.name || avatar),
                    el('div', 'tct-vs-muted', `${(profile.appearanceTags || '').slice(0, 110)} · ${profile.loras?.length || 0} 个 LoRA`),
                );
                const acts = el('div', 'tct-vs-inline-actions');
                const loadBtn = el('button', 'tct-vs-btn', '载入编辑');
                loadBtn.type = 'button';
                loadBtn.addEventListener('click', () => {
                    loadCharacterDraft(avatar);
                    activeTab = 'character';
                    renderAll();
                });
                const delBtn = el('button', 'tct-vs-btn tct-vs-btn-danger', '删除');
                delBtn.type = 'button';
                delBtn.addEventListener('click', () => {
                    delete v.characterVisuals[avatar];
                    saveAll();
                    renderAll();
                });
                acts.append(loadBtn, delBtn);
                item.append(meta, acts);
                profileBox.append(item);
            }
        }

        wrap.append(toggleBox, profileBox);
        bodyEl.replaceChildren(wrap);
    }

    /* ---------- Tab 3: Local AI Studio Engine & High-Quality Pipeline ---------- */
    function renderEngineTab() {
        const v = getVisual();
        const wrap = el('div', 'tct-vs-stack');

        /* Connection Cards */
        const connGrid = el('div', 'tct-vs-two-col');
        const mkEngineCard = (id, title, urlKey, batHint, isOnline) => {
            const box = el('div', 'tct-vs-card-box');
            const head = el('div', 'tct-vs-row-between');
            head.append(el('strong', '', title));
            const led = el('span', 'tct-vs-led', isOnline === null ? '未检测' : isOnline ? '● 在线' : '○ 未启动');
            led.dataset.state = isOnline === null ? 'idle' : isOnline ? 'ok' : 'err';
            head.append(led);

            const urlInput = el('input', 'tct-vs-input');
            urlInput.type = 'text';
            urlInput.value = v[urlKey];
            urlInput.addEventListener('change', () => {
                v[urlKey] = urlInput.value.trim();
                saveAll();
            });

            box.append(head, urlInput);
            if (id === 'webui') {
                const authInput = el('input', 'tct-vs-input');
                authInput.type = 'text';
                authInput.placeholder = '可选 Basic Auth (user:password，留空即可)';
                authInput.value = v.webuiAuth;
                authInput.addEventListener('change', () => {
                    v.webuiAuth = authInput.value.trim();
                    saveAll();
                });
                box.append(authInput);
            }
            box.append(el('small', 'tct-vs-muted', `启动脚本：${batHint}`));

            const pickBtn = el('button', v.backend === id ? 'tct-vs-btn tct-vs-btn-primary' : 'tct-vs-btn', v.backend === id ? '✓ 当前主力引擎' : '切换为此引擎');
            pickBtn.type = 'button';
            pickBtn.addEventListener('click', () => {
                v.backend = id;
                const res = resourceCache[id];
                if (res?.models?.length) {
                    v.model = pickPreferredModel(res.models, v.model);
                } else {
                    void refreshHealthAndResources({ silent: true });
                }
                saveAll();
                updateStatusPill();
                renderAll();
            });
            box.append(pickBtn);
            return box;
        };

        connGrid.append(
            mkEngineCard('webui', 'SD WebUI Forge Neo (推荐主力 · 自动修脸/LoRA极稳)', 'webuiUrl', 'E:\\AI_Studio\\启动_WebUI_ForgeNeo.bat', healthState.webui?.ok ?? null),
            mkEngineCard('comfy', 'ComfyUI (高阶二段放大 / 工作流管线)', 'comfyUrl', 'E:\\AI_Studio\\启动_ComfyUI.bat', healthState.comfy?.ok ?? null),
        );
        wrap.append(connGrid);

        /* ComfyUI Pipeline Switcher */
        if (v.backend === 'comfy') {
            const pipeBox = el('div', 'tct-vs-card-box');
            pipeBox.append(el('h3', 'tct-vs-sec-title', 'ComfyUI 工作流模式'));
            const pipeRow = el('div', 'tct-vs-tier-row');
            for (const pipe of Object.values(COMFY_PIPELINES)) {
                const b = el('button', v.comfyPipeline === pipe.id ? 'tct-vs-btn tct-vs-btn-primary' : 'tct-vs-btn', pipe.label);
                b.type = 'button';
                b.addEventListener('click', () => {
                    v.comfyPipeline = pipe.id;
                    saveAll();
                    updateStatusPill();
                    renderAll();
                });
                pipeRow.append(b);
            }
            pipeBox.append(pipeRow);
            wrap.append(pipeBox);
        }

        /* Quality Tiers */
        const tierBox = el('div', 'tct-vs-card-box');
        tierBox.append(el('h3', 'tct-vs-sec-title', 'RTX 5090 D 一键高画质预设'));
        const tierRow = el('div', 'tct-vs-tier-row');
        for (const tier of Object.values(QUALITY_TIERS)) {
            const b = el('button', v.qualityTier === tier.id ? 'tct-vs-btn tct-vs-btn-primary' : 'tct-vs-btn', `${tier.label} — ${tier.desc}`);
            b.type = 'button';
            b.addEventListener('click', () => {
                applyQualityTierToSettings(v, tier.id);
                saveAll();
                renderAll();
            });
            tierRow.append(b);
        }
        tierBox.append(tierRow);
        wrap.append(tierBox);

        /* Core Parameters */
        const res = resourceCache[v.backend];
        const isJiuguanAnima = v.backend === 'comfy' && v.comfyPipeline === 'jiuguan_v1_anima';
        const paramBox = el('div', 'tct-vs-card-box');
        paramBox.append(el('h3', 'tct-vs-sec-title', isJiuguanAnima
            ? '🔥 酒馆v1 工作流参数 (Anima + Qwen3 + @anifr + Beta57)'
            : `模型与采样参数 (${v.backend === 'comfy' ? 'ComfyUI' : 'Forge Neo'})`));
        const pGrid = el('div', 'tct-vs-param-grid');

        const mkCombo = (labelText, list, curVal, fallbackList, onChange) => {
            const field = el('div', 'tct-vs-field');
            field.append(el('label', 'tct-vs-label', labelText));
            const sel = el('select', 'tct-vs-select');
            const normalized = (Array.isArray(list) && list.length ? list : fallbackList).map(x =>
                typeof x === 'string' ? { value: x, text: x } : x,
            );
            if (curVal && !normalized.some(x => x.value === curVal)) {
                normalized.unshift({ value: curVal, text: curVal });
            }
            for (const item of normalized) {
                const o = el('option', '', item.text || item.value);
                o.value = item.value;
                if (item.value === curVal) o.selected = true;
                sel.append(o);
            }
            sel.addEventListener('change', () => onChange(sel.value));
            field.append(sel);
            return field;
        };

        const mkNum = (labelText, val, min, max, step, onChange) => {
            const field = el('div', 'tct-vs-field');
            field.append(el('label', 'tct-vs-label', labelText));
            const inp = el('input', 'tct-vs-input');
            inp.type = 'number';
            inp.min = String(min);
            inp.max = String(max);
            inp.step = String(step);
            inp.value = String(val);
            inp.addEventListener('change', () => {
                onChange(Number(inp.value));
                saveAll();
            });
            field.append(inp);
            return field;
        };

        const hqBox = el('div', 'tct-vs-card-box');

        if (isJiuguanAnima) {
            const animaUnets = (res?.unets || []).filter(u => /^anima[\\/]/i.test(u));
            const baseLoras = [{ value: '', text: '不使用画风底包 LoRA' }, ...(res?.loras || []).filter(l => /anima|anifr/i.test(l))];
            pGrid.append(
                mkCombo(
                    'Anima 扩散底模 (UNET)',
                    animaUnets.length ? animaUnets : (res?.unets || []),
                    v.animaUnet,
                    ['Anima\\anima-base-v1.0.safetensors', 'Anima\\anima-aesthetic-v1.1.safetensors', 'Anima\\miaomiaoHarem_anima12.safetensors'],
                    val => { v.animaUnet = val; saveAll(); updateStatusPill(); },
                ),
                mkCombo(
                    '画风底包 LoRA (@anifr)',
                    baseLoras,
                    v.animaBaseLora,
                    [{ value: '', text: '不使用画风底包 LoRA' }, 'Anima\\ANIFR_V1.2_Pb.safetensors'],
                    val => { v.animaBaseLora = val; saveAll(); },
                ),
                mkNum('底包 LoRA 权重', v.animaBaseLoraStrength, -2, 2, 0.05, n => { v.animaBaseLoraStrength = n; }),
                mkNum('采样步数 Steps (推荐 30)', v.animaSteps, 8, 60, 1, n => { v.animaSteps = n; }),
                mkNum('CFG (酒馆v1 推荐 4.5)', v.animaCfg, 1, 12, 0.5, n => { v.animaCfg = n; }),
                mkCombo(
                    '采样器 (KSamplerSelect)',
                    res?.samplers || [],
                    v.animaSampler,
                    ['er_sde', 'dpmpp_2m', 'euler_ancestral'],
                    val => { v.animaSampler = val; saveAll(); },
                ),
                mkNum('Beta Alpha (推荐 0.5)', v.animaBetaAlpha, 0.1, 2.0, 0.05, n => { v.animaBetaAlpha = n; }),
                mkNum('Beta (推荐 0.7)', v.animaBetaBeta, 0.1, 2.0, 0.05, n => { v.animaBetaBeta = n; }),
                mkCombo(
                    '默认画幅 (Anima 原生高清)',
                    Object.values(ANIMA_ASPECT_PRESETS).map(p => ({ value: p.id, text: p.label })),
                    v.aspect,
                    [],
                    val => { v.aspect = val; saveAll(); },
                ),
            );
            paramBox.append(pGrid);
            wrap.append(paramBox);

            const animaUpscaleBox = el('div', 'tct-vs-card-box');
            animaUpscaleBox.append(el('h3', 'tct-vs-sec-title', '🔬 AI Studio Skill 高清放大与精修 (酒馆v1 Anima)'));
            const animaUpGrid = el('div', 'tct-vs-param-grid');
            animaUpGrid.append(
                mkCombo(
                    '放大管线模式',
                    Object.values(ANIMA_UPSCALE_MODES).map(m => ({ value: m.id, text: m.label })),
                    v.animaUpscaleMode,
                    [],
                    val => { v.animaUpscaleMode = val; saveAll(); renderAll(); },
                ),
            );
            if (v.animaUpscaleMode !== 'off') {
                animaUpGrid.append(
                    mkCombo(
                        '放大模型 Upscaler (动漫推荐 YandereNeo-Lite)',
                        res?.upscalers || [],
                        v.animaUpscaler,
                        ['4x_NMKD-YandereNeo-Lite_320k.pth', '4x-AnimeSharp.pth', '4x-ClearRealityV1.pth', '4x-UltraSharp.pth'],
                        val => { v.animaUpscaler = val; saveAll(); },
                    ),
                    mkNum('放大倍率 (推荐 1.5x → 1536×2304)', v.animaUpscaleScale, 1.0, 2.5, 0.1, n => { v.animaUpscaleScale = n; }),
                );
            }
            if (v.animaUpscaleMode === 'refine_2stage' || v.animaUpscaleMode === 'tiled_usdu') {
                animaUpGrid.append(
                    mkCombo(
                        '二段采样器 (Anima 精修推荐 euler 确定性防糊)',
                        ['euler', 'euler_ancestral', 'dpmpp_2m', 'res_multistep'],
                        v.animaUpscaleSampler,
                        [],
                        val => { v.animaUpscaleSampler = val; saveAll(); },
                    ),
                    mkCombo(
                        '二段调度器 (推荐 beta / simple)',
                        ['beta', 'simple', 'normal', 'sgm_uniform'],
                        v.animaUpscaleScheduler,
                        [],
                        val => { v.animaUpscaleScheduler = val; saveAll(); },
                    ),
                    mkNum('二段精修步数 (推荐 12)', v.animaUpscaleSteps, 6, 24, 1, n => { v.animaUpscaleSteps = n; }),
                    mkNum('二段精修 CFG (推荐 3.6 防发灰过曝)', v.animaUpscaleCfg, 1.0, 6.0, 0.2, n => { v.animaUpscaleCfg = n; }),
                    mkNum('二段重绘幅度 Denoise (推荐 0.16~0.20，过高会糊)', v.animaUpscaleDenoise, 0.08, 0.35, 0.02, n => { v.animaUpscaleDenoise = n; }),
                );
            }
            if (v.animaUpscaleMode === 'tiled_usdu') {
                animaUpGrid.append(
                    mkNum('分块大小 Tile Size (Skill 推荐 1024)', v.animaUsduTileSize, 512, 1536, 64, n => { v.animaUsduTileSize = n; }),
                );
            }
            animaUpscaleBox.append(
                animaUpGrid,
                el('small', 'tct-vs-muted', '一阶段保持酒馆v1原生 er_sde + Beta57；二阶段采用 AI Studio 实测方案：4x_NMKD-YandereNeo-Lite_320k.pth + VAETiled(1024/128) + 确定性 euler + beta + CFG 3.6 + Denoise 0.18，彻底避免随机 SDE 涂抹与发灰雾感。'),
            );
            wrap.append(animaUpscaleBox);

            hqBox.append(el('h3', 'tct-vs-sec-title', '酒馆v1 前置质量触发词 & 负向提示词'));
            const preField = el('div', 'tct-vs-field');
            preField.append(el('label', 'tct-vs-label', '前置质量与触发词 (含 @anifr / score_9..7)'));
            const preTa = el('textarea', 'tct-vs-textarea');
            preTa.rows = 2;
            preTa.value = v.animaPrefix;
            preTa.addEventListener('input', () => { v.animaPrefix = preTa.value; saveAll(); });
            preField.append(preTa);

            const negField = el('div', 'tct-vs-field');
            negField.append(el('label', 'tct-vs-label', '酒馆v1 全局负向提示词'));
            const negTa = el('textarea', 'tct-vs-textarea');
            negTa.rows = 3;
            negTa.value = v.animaNegative;
            negTa.addEventListener('input', () => { v.animaNegative = negTa.value; saveAll(); });
            negField.append(negTa);
            hqBox.append(preField, negField);
        } else {
            pGrid.append(
                mkCombo(
                    '底模 Checkpoint (推荐 IllustriousXL)',
                    res?.models || [],
                    v.model,
                    PREFERRED_MODELS.map(m => ({ value: `${m}.safetensors`, text: `${m}.safetensors` })),
                    val => { v.model = val; saveAll(); updateStatusPill(); },
                ),
                mkCombo(
                    'VAE',
                    [{ value: '', text: '自动 / 使用底模内置 VAE (Forge 推荐)' }, ...(res?.vaes || [])],
                    v.vae,
                    [{ value: '', text: '自动 / 使用底模内置 VAE (Forge 推荐)' }, 'sdxlVAE.safetensors', 'purecolorVAE_v10.safetensors'],
                    val => { v.vae = val; saveAll(); },
                ),
                mkCombo(
                    '采样器 Sampler',
                    res?.samplers || [],
                    v.sampler,
                    ['DPM++ 2M', 'DPM++ 2M SDE', 'Euler a', 'Euler'],
                    val => { v.sampler = val; saveAll(); },
                ),
                mkCombo(
                    '调度器 Scheduler',
                    res?.schedulers || [],
                    v.scheduler,
                    ['karras', 'automatic', 'sgm_uniform', 'exponential'],
                    val => { v.scheduler = val; saveAll(); },
                ),
                mkNum('采样步数 Steps', v.steps, 8, 80, 1, n => { v.steps = n; }),
                mkNum('CFG (Illustrious 推荐 4.5~5.5)', v.cfg, 1, 15, 0.5, n => { v.cfg = n; }),
                mkNum('CLIP Skip (推荐 2)', v.clipSkip, 1, 4, 1, n => { v.clipSkip = n; }),
                mkCombo(
                    '默认画幅',
                    Object.values(ASPECT_PRESETS).map(p => ({ value: p.id, text: p.label })),
                    v.aspect,
                    [],
                    val => { v.aspect = val; saveAll(); },
                ),
            );
            paramBox.append(pGrid);
            wrap.append(paramBox);

            /* Hires + ADetailer */
            hqBox.append(el('h3', 'tct-vs-sec-title', '高清修复 (Hires.fix / 二段放大) & ADetailer 自动修脸修手'));
            const hqGrid = el('div', 'tct-vs-param-grid');

            const mkFlag = (key, label) => {
                const f = el('label', 'tct-vs-check');
                const c = el('input');
                c.type = 'checkbox';
                c.checked = Boolean(v[key]);
                c.addEventListener('change', () => { v[key] = c.checked; saveAll(); });
                f.append(c, el('span', '', label));
                return f;
            };

            hqGrid.append(
                mkFlag('enableHires', '开启高清放大精修 (强烈建议，画质质变)'),
                mkCombo(
                    '放大模型 Upscaler',
                    res?.upscalers || [],
                    v.upscaler,
                    ['4x_NMKD-YandereNeo-Lite_320k', '4x-UltraSharp', '4x-AnimeSharp', '4x-ClearRealityV1'],
                    val => { v.upscaler = val; saveAll(); },
                ),
                mkNum('放大倍率 (推荐 1.5)', v.hrScale, 1.0, 2.2, 0.1, n => { v.hrScale = n; }),
                mkNum('二段重绘步数', v.hrSteps, 4, 40, 1, n => { v.hrSteps = n; }),
                mkNum('二段重绘幅度 Denoise', v.hrDenoise, 0.15, 0.75, 0.02, n => { v.hrDenoise = n; }),
                mkFlag('enableAdetailerFace', 'Forge Neo 面部精修 (ADetailer Face)'),
                mkCombo(
                    '面部检测模型',
                    ['face_yolov8m.pt', 'face_yolov8s.pt', 'face_yolov8n.pt', 'mediapipe_face_full.tflite'],
                    v.adFaceModel,
                    [],
                    val => { v.adFaceModel = val; saveAll(); },
                ),
                mkNum('面部重绘分辨率 (px)', v.adFaceRes, 512, 1280, 64, n => { v.adFaceRes = n; }),
                mkNum('面部重绘幅度', v.adFaceDenoise, 0.15, 0.65, 0.02, n => { v.adFaceDenoise = n; }),
                mkFlag('enableAdetailerHand', '手部精修 (ADetailer Hand · 仅特写时建议开)'),
            );
            hqBox.append(hqGrid);

            const promptGrid = el('div', 'tct-vs-field');
            promptGrid.append(el('label', 'tct-vs-label', '全局负面提示词 Negative Prompt'));
            const negTa = el('textarea', 'tct-vs-textarea');
            negTa.rows = 2;
            negTa.value = v.negativePrompt;
            negTa.addEventListener('input', () => { v.negativePrompt = negTa.value; saveAll(); });
            promptGrid.append(negTa);
            hqBox.append(promptGrid);
        }

        const actionRow = el('div', 'tct-vs-inline-actions');
        const testBtn = el('button', 'tct-vs-btn tct-vs-btn-primary', generation?.test && !generation.source ? '生成测试图中…' : '🧪 生成高画质测试图验收');
        testBtn.type = 'button';
        testBtn.disabled = Boolean(generation);
        testBtn.addEventListener('click', () => { void runStudioGeneration({ test: true }); });

        const exportWfBtn = el('button', 'tct-vs-btn', '⚡ 导出高画质 ComfyUI API 工作流到 Luker');
        exportWfBtn.type = 'button';
        exportWfBtn.addEventListener('click', async () => {
            exportWfBtn.disabled = true;
            try {
                const saved = await saveComfyWorkflowsToLuker(getWin(), v);
                setFooter(`已导出到 Luker ComfyUI 工作流列表：${saved.join('、')}`, 'good');
            } catch (err) {
                setFooter(`导出失败：${err?.message || err}`, 'err');
            } finally { exportWfBtn.disabled = false; }
        });

        const resetHqBtn = el('button', 'tct-vs-btn', '恢复默认画质词与负面词');
        resetHqBtn.type = 'button';
        resetHqBtn.addEventListener('click', () => {
            if (isJiuguanAnima) {
                v.animaPrefix = ANIMA_DEFAULT_PREFIX;
                v.animaNegative = ANIMA_DEFAULT_NEGATIVE;
            } else {
                v.qualityPrefix = DEFAULT_QUALITY_PREFIX;
                v.negativePrompt = DEFAULT_NEGATIVE_PROMPT;
            }
            saveAll();
            renderAll();
        });

        actionRow.append(testBtn, stopButton(), exportWfBtn, resetHqBtn);
        hqBox.append(actionRow);

        if (testResult) {
            const preview = el('div', 'tct-vs-test-preview');
            const img = el('img');
            img.src = `data:image/${testResult.format || 'png'};base64,${testResult.base64}`;
            img.addEventListener('click', () => openPreview(testResult, true));
            const cap = el('div', 'tct-vs-muted', `测试结果：${testResult.model} · ${testResult.width}×${testResult.height} · ${(testResult.elapsedMs / 1000).toFixed(1)}s`);
            preview.append(img, cap, regenerateButton(testResult, true), imageCopyButton(img, 'tct-vs-btn', say));
            hqBox.append(preview);
        }

        wrap.append(hqBox);
        bodyEl.replaceChildren(wrap);
    }

    function renderAll() {
        if (disposed) return;
        updateVisualToggleBtn();
        renderPreviewActions();
        updateStatusPill();
        for (const [id, btn] of Object.entries(tabButtons)) {
            btn.dataset.active = String(id === activeTab);
        }
        if (activeTab === 'character') renderCharacterTab();
        else if (activeTab === 'immersion') renderImmersionTab();
        else renderEngineTab();
    }

    /* ---------- Open / Close / Shortcuts ---------- */
    function open(opts = {}) {
        if (disposed) return;
        returnFocus = doc.activeElement;
        if (opts.tab && ['character', 'immersion', 'engine'].includes(opts.tab)) {
            activeTab = opts.tab;
        }
        const targetAvatar = opts.avatar || (isCreateFormDraftVisible() ? '__draft__' : getActiveCharAvatar()) || selectedAvatar;
        if (targetAvatar && (targetAvatar !== selectedAvatar || targetAvatar === '__draft__')) {
            loadCharacterDraft(targetAvatar);
        }
        isOpenFlag = true;
        root.hidden = false;
        renderAll();
        void refreshHealthAndResources({ silent: true });
        if (opts.autoGenerate && !generation) {
            const targetCh = findCharacter(selectedAvatar);
            if (targetCh) void runOneClickCover(targetCh);
        }
    }

    function close() {
        if (!isOpenFlag) return;
        if (!previewModal.hidden) {
            closePreview();
            return;
        }
        isOpenFlag = false;
        root.hidden = true;
        if (returnFocus && typeof returnFocus.focus === 'function' && returnFocus.isConnected) {
            try { returnFocus.focus({ preventScroll: true }); } catch { /* ignore */ }
        }
        returnFocus = null;
    }

    function toggle(opts = {}) {
        if (isOpenFlag) close();
        else open(opts);
    }

    const onBackdrop = e => {
        if (e.target === root) close();
    };
    const onKeyDown = e => {
        if (disposed || e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Escape' && e.target?.matches?.('.tct-vis-copy-menu')) return;
        if (isOpenFlag && !previewModal.hidden) handleImageCopyShortcut(e, previewCopy);
        if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyV') {
            if (doc.querySelector('dialog[open], #tct-alias-editor')) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            toggle();
            return;
        }
        if (isOpenFlag && e.key === 'Escape' && !e.altKey && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            e.stopImmediatePropagation();
            close();
        }
    };

    const onVisualSettingsSync = () => {
        if (disposed) return;
        updateVisualToggleBtn();
        if (isOpenFlag && activeTab === 'immersion') renderImmersionTab();
    };
    root.addEventListener('pointerdown', onBackdrop);
    host.addEventListener('keydown', onKeyDown, true);
    host.addEventListener('tct-visual-settings', onVisualSettingsSync);
    host.addEventListener('tct-extension-settings', onVisualSettingsSync);

    return {
        open,
        close,
        toggle,
        isOpen: () => isOpenFlag,
        theme(night) { root.dataset.night = String(!!night); },
        dispose() {
            disposed = true;
            generation?.controller.abort();
            root.removeEventListener('pointerdown', onBackdrop);
            host.removeEventListener('keydown', onKeyDown, true);
            host.removeEventListener('tct-visual-settings', onVisualSettingsSync);
            host.removeEventListener('tct-extension-settings', onVisualSettingsSync);
            root.remove();
        },
    };
}
