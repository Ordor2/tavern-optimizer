/* Virtual Folder File System & Fullscreen Explorer for Character Cards.
 * Keeps disk `characters/*.png` flat as required by Luker/SillyTavern backend validation,
 * while providing hierarchical folders, drag-and-drop, bulk move, sidebar integration,
 * and automatic series classification (LOL / Pleasure Castle / Custom). */

import { exportCharacterCardPng } from './visual-engine.js';

export const ALL_CHARACTERS_VIEW = '__all__';
export const ROOT_FOLDER_VIEW = '';
const FILTER_KEY = 'tct_character_fs';

export const FOLDER_COLORS = [
    '#3b82f6',
    '#38bdf8',
    '#ec4899',
    '#a855f7',
    '#f59e0b',
    '#10b981',
    '#ef4444',
    '#6366f1',
];

export const DEFAULT_PRESET_FOLDERS = Object.freeze([
    { id: 'fld_lol', name: '英雄联盟 (LOL)', parentId: '', order: 10, color: '#3b82f6' },
    { id: 'fld_lol_pure', name: '原味纯欲系', parentId: 'fld_lol', order: 10, color: '#38bdf8' },
    { id: 'fld_lol_pleasure', name: '欢愉系', parentId: 'fld_lol', order: 20, color: '#ec4899' },
    { id: 'fld_lol_castle_xp', name: '城堡重度XP系', parentId: 'fld_lol', order: 30, color: '#a855f7' },
    { id: 'fld_castle', name: '欢愉城堡', parentId: '', order: 20, color: '#f59e0b' },
    { id: 'fld_castle_story', name: '正剧与日常角色', parentId: 'fld_castle', order: 10, color: '#10b981' },
    { id: 'fld_castle_r18', name: 'R18专属城堡XP', parentId: 'fld_castle', order: 20, color: '#ef4444' },
]);

function makeFolderId() {
    return `fld_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function cleanFolderName(raw) {
    return String(raw || '')
        .replace(/[\r\n\t/\\]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60);
}

export function defaultCharacterFsState() {
    return {
        version: 1,
        autoSeeded: false,
        sidebarEnabled: true,
        includeSubfolders: false,
        autoClassifyNew: true,
        activeFolderId: ROOT_FOLDER_VIEW,
        folders: DEFAULT_PRESET_FOLDERS.map(f => ({ ...f })),
        assignments: {},
        manualRoot: {},
    };
}

export function wouldCreateFolderCycle(folders, folderId, nextParentId) {
    const targetId = String(folderId || '');
    let cursor = String(nextParentId || '');
    if (!targetId || !cursor) return false;
    if (targetId === cursor) return true;
    const byId = new Map((Array.isArray(folders) ? folders : []).map(f => [f.id, f]));
    const visited = new Set([targetId]);
    while (cursor) {
        if (visited.has(cursor)) return true;
        visited.add(cursor);
        const node = byId.get(cursor);
        cursor = node ? String(node.parentId || '') : '';
    }
    return false;
}

export function ensureCharacterFs(raw) {
    const base = defaultCharacterFsState();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;

    const out = {
        version: 1,
        autoSeeded: raw.autoSeeded === true,
        sidebarEnabled: raw.sidebarEnabled !== false,
        includeSubfolders: raw.includeSubfolders === true,
        autoClassifyNew: raw.autoClassifyNew !== false,
        activeFolderId: typeof raw.activeFolderId === 'string' ? raw.activeFolderId : ROOT_FOLDER_VIEW,
        folders: [],
        assignments: {},
        manualRoot: {},
    };

    if (Array.isArray(raw.folders)) {
        const seen = new Set();
        let idx = 0;
        for (const item of raw.folders) {
            if (!item || typeof item !== 'object') continue;
            const id = String(item.id || '').trim().slice(0, 80);
            const name = cleanFolderName(item.name);
            if (!id || !name || id === ALL_CHARACTERS_VIEW || id === '__proto__' || seen.has(id)) continue;
            seen.add(id);
            idx += 1;
            out.folders.push({
                id,
                name,
                parentId: typeof item.parentId === 'string' ? item.parentId.trim().slice(0, 80) : '',
                order: Number.isFinite(Number(item.order)) ? Number(item.order) : idx * 10,
                color: typeof item.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(item.color.trim())
                    ? item.color.trim()
                    : FOLDER_COLORS[(idx - 1) % FOLDER_COLORS.length],
            });
        }
    } else {
        out.folders = base.folders;
    }

    const validIds = new Set(out.folders.map(f => f.id));
    for (const f of out.folders) {
        if (!f.parentId || !validIds.has(f.parentId) || wouldCreateFolderCycle(out.folders, f.id, f.parentId)) {
            f.parentId = '';
        }
    }

    if (out.activeFolderId !== ALL_CHARACTERS_VIEW && out.activeFolderId !== ROOT_FOLDER_VIEW && !validIds.has(out.activeFolderId)) {
        out.activeFolderId = ROOT_FOLDER_VIEW;
    }

    if (raw.assignments && typeof raw.assignments === 'object' && !Array.isArray(raw.assignments)) {
        for (const [avatar, folderId] of Object.entries(raw.assignments)) {
            if (!avatar || avatar === '__proto__' || avatar.length > 400) continue;
            const fid = String(folderId || '').trim();
            if (fid && validIds.has(fid)) {
                out.assignments[avatar] = fid;
            }
        }
    }

    if (raw.manualRoot && typeof raw.manualRoot === 'object' && !Array.isArray(raw.manualRoot)) {
        for (const [avatar, flag] of Object.entries(raw.manualRoot)) {
            if (!avatar || avatar === '__proto__' || avatar.length > 400) continue;
            if (flag === true && !out.assignments[avatar]) {
                out.manualRoot[avatar] = true;
            }
        }
    }

    return out;
}

function getWorldNameOfChar(character) {
    return String(
        character?.data?.extensions?.world
        || character?.world
        || '',
    ).trim();
}

export function classifyCharacterToPresetFolder(character, folders = DEFAULT_PRESET_FOLDERS) {
    if (!character || typeof character !== 'object') return '';
    const avatar = String(character.avatar || '').trim();
    const stem = avatar.replace(/\.(png|webp|jpg|jpeg|json)$/i, '').trim();
    const name = String(character.name || '').trim();
    const world = getWorldNameOfChar(character);
    const head = `${stem}\n${name}\n${world}`;

    const existingIds = new Set((Array.isArray(folders) ? folders : []).map(f => f.id));
    const pick = (...candidates) => candidates.find(id => existingIds.has(id)) || '';

    // 1. League of Legends (LOL) family
    if (/^LOL原味[_·\s-]|LOL原味|符文之地纪行.*纯欲/i.test(head) || /LOL_04_.*原味纯欲/i.test(world)) {
        return pick('fld_lol_pure', 'fld_lol');
    }
    if (/^LOL城堡XP[_·\s-]|LOL城堡XP|符文城堡.*(?:女王|RBQ)/i.test(head) || /LOL_05_.*符文城堡/i.test(world)) {
        return pick('fld_lol_castle_xp', 'fld_lol');
    }
    if (/^LOL欢愉[_·\s-]|LOL欢愉|符文群芳谱/i.test(head) || /LOL_0[23]_.*欢愉符文之地/i.test(world)) {
        return pick('fld_lol_pleasure', 'fld_lol');
    }
    if (/^(?:LOL|LoL|英雄联盟)[_·\s-]/i.test(head) || /LOL_01_|符文之地|league of legends/i.test(world)) {
        return pick('fld_lol');
    }

    // 2. Pleasure Castle (欢愉城堡) family
    if (/(?:^|\d+[_·\s-])欢愉城堡.*R18|(?:^|\d+[_·\s-])城堡XP[_·\s-]/i.test(head)) {
        return pick('fld_castle_r18', 'fld_castle');
    }
    if (
        /^欢愉城堡$/i.test(stem)
        || /^00_青见与城堡少女们/i.test(stem)
        || /^0[1-6]_(?:世界树圣女|永光圣女|飞龙岛贵族|绯月冒险小队|米格镇烘焙娘|青囊草药学徒)/i.test(stem)
        || /(?:02_欢愉城堡|青见与少女们|03_SSSR欢愉地牢)/i.test(world)
    ) {
        return pick('fld_castle_story', 'fld_castle');
    }
    if (/欢愉城堡|城堡少女/i.test(head)) {
        return pick('fld_castle');
    }

    return '';
}

export function ensurePresetFoldersPresent(fsState) {
    const existingIds = new Set(fsState.folders.map(f => f.id));
    let added = 0;
    for (const preset of DEFAULT_PRESET_FOLDERS) {
        if (!existingIds.has(preset.id)) {
            const parentExists = !preset.parentId || existingIds.has(preset.parentId);
            fsState.folders.push({
                ...preset,
                parentId: parentExists ? preset.parentId : '',
            });
            existingIds.add(preset.id);
            added += 1;
        }
    }
    return added;
}

export function autoClassifyCharacters(fsState, characters, { overwriteManual = false } = {}) {
    const list = Array.isArray(characters) ? characters.filter(c => c?.avatar) : [];
    if (!list.length) return { moved: 0, seededFolders: 0 };

    const seededFolders = overwriteManual || !fsState.autoSeeded ? ensurePresetFoldersPresent(fsState) : 0;
    if (overwriteManual) {
        fsState.manualRoot = {};
    }

    let moved = 0;
    const validIds = new Set(fsState.folders.map(f => f.id));
    for (const ch of list) {
        const avatar = String(ch.avatar || '').trim();
        if (!avatar) continue;
        const cur = fsState.assignments[avatar];
        if (!overwriteManual) {
            if (cur && validIds.has(cur)) continue;
            if (fsState.manualRoot[avatar]) continue;
        }
        const targetId = classifyCharacterToPresetFolder(ch, fsState.folders);
        if (targetId && validIds.has(targetId) && cur !== targetId) {
            fsState.assignments[avatar] = targetId;
            delete fsState.manualRoot[avatar];
            moved += 1;
        }
    }
    fsState.autoSeeded = true;
    return { moved, seededFolders };
}

export function sortFolders(folders) {
    return [...(Array.isArray(folders) ? folders : [])].sort((a, b) => (
        (Number(a.order) || 0) - (Number(b.order) || 0)
        || String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN')
    ));
}

export function getChildFolders(fsState, parentId = '') {
    const pid = String(parentId || '');
    return sortFolders(fsState.folders.filter(f => String(f.parentId || '') === pid));
}

export function getDescendantFolderIds(fsState, folderId) {
    const out = new Set();
    if (!folderId || folderId === ALL_CHARACTERS_VIEW) return out;
    const byParent = new Map();
    for (const f of fsState.folders) {
        const p = String(f.parentId || '');
        if (!byParent.has(p)) byParent.set(p, []);
        byParent.get(p).push(f.id);
    }
    const stack = [folderId];
    while (stack.length) {
        const cur = stack.pop();
        if (out.has(cur)) continue;
        out.add(cur);
        for (const childId of byParent.get(cur) || []) {
            stack.push(childId);
        }
    }
    return out;
}

export function getFolderPathChain(fsState, folderId) {
    if (!folderId || folderId === ALL_CHARACTERS_VIEW) return [];
    const byId = new Map(fsState.folders.map(f => [f.id, f]));
    const chain = [];
    const seen = new Set();
    let cur = byId.get(folderId);
    while (cur && !seen.has(cur.id)) {
        seen.add(cur.id);
        chain.unshift(cur);
        cur = cur.parentId ? byId.get(cur.parentId) : null;
    }
    return chain;
}

export function getFolderPathLabel(fsState, folderId, separator = ' / ') {
    if (folderId === ALL_CHARACTERS_VIEW) return '全部角色';
    if (!folderId) return '根目录';
    const chain = getFolderPathChain(fsState, folderId);
    return chain.length ? chain.map(f => f.name).join(separator) : '根目录';
}

export function getCharacterFolderId(fsState, avatar) {
    const fid = fsState?.assignments?.[avatar] || '';
    if (!fid) return '';
    return fsState.folders.some(f => f.id === fid) ? fid : '';
}

export function computeFolderCounts(fsState, characters = []) {
    const direct = new Map();
    const recursive = new Map();
    let rootCount = 0;
    let totalCount = 0;
    const byId = new Map(fsState.folders.map(f => [f.id, f]));

    for (const f of fsState.folders) {
        direct.set(f.id, 0);
        recursive.set(f.id, 0);
    }

    for (const ch of Array.isArray(characters) ? characters : []) {
        if (!ch?.avatar) continue;
        totalCount += 1;
        const fid = fsState.assignments[ch.avatar];
        if (!fid || !byId.has(fid)) {
            rootCount += 1;
            continue;
        }
        direct.set(fid, (direct.get(fid) || 0) + 1);
        const seen = new Set();
        let cur = byId.get(fid);
        while (cur && !seen.has(cur.id)) {
            seen.add(cur.id);
            recursive.set(cur.id, (recursive.get(cur.id) || 0) + 1);
            cur = cur.parentId ? byId.get(cur.parentId) : null;
        }
    }

    return { totalCount, rootCount, direct, recursive };
}

export function matchesFolderView(fsState, avatar, viewId, { includeSubfolders = false } = {}) {
    if (viewId === ALL_CHARACTERS_VIEW) return true;
    const charFid = getCharacterFolderId(fsState, avatar);
    if (!viewId) {
        return includeSubfolders ? true : charFid === '';
    }
    if (!includeSubfolders) {
        return charFid === viewId;
    }
    const allowed = getDescendantFolderIds(fsState, viewId);
    return allowed.has(charFid);
}

export function flattenFolderTreeOptions(fsState, counts = null) {
    const rows = [];
    const walk = (parentId, depth) => {
        for (const f of getChildFolders(fsState, parentId)) {
            const cnt = counts?.recursive?.get(f.id);
            const indent = depth > 0 ? `${'　'.repeat(depth)}└ ` : '';
            rows.push({
                id: f.id,
                folder: f,
                depth,
                count: cnt ?? 0,
                label: `${indent}${f.name}${cnt !== undefined ? ` (${cnt})` : ''}`,
            });
            walk(f.id, depth + 1);
        }
    };
    walk('', 0);
    return rows;
}

export function assignCharactersToFolder(fsState, avatars, targetFolderId) {
    const fid = String(targetFolderId || '').trim();
    const isRoot = !fid;
    const valid = isRoot || fsState.folders.some(f => f.id === fid);
    if (!valid) return 0;
    let changed = 0;
    for (const raw of Array.isArray(avatars) ? avatars : [avatars]) {
        const avatar = String(raw || '').trim();
        if (!avatar || avatar === '__proto__') continue;
        if (isRoot) {
            if (fsState.assignments[avatar] || !fsState.manualRoot[avatar]) {
                delete fsState.assignments[avatar];
                fsState.manualRoot[avatar] = true;
                changed += 1;
            }
        } else if (fsState.assignments[avatar] !== fid) {
            fsState.assignments[avatar] = fid;
            delete fsState.manualRoot[avatar];
            changed += 1;
        }
    }
    return changed;
}

export function createFolderInState(fsState, { name, parentId = '', color = '' } = {}) {
    const clean = cleanFolderName(name);
    if (!clean) throw new Error('文件夹名称不能为空');
    const pid = parentId && fsState.folders.some(f => f.id === parentId) ? parentId : '';
    const siblings = getChildFolders(fsState, pid);
    if (siblings.some(s => s.name.toLowerCase() === clean.toLowerCase())) {
        throw new Error(`同级目录下已存在「${clean}」`);
    }
    const maxOrder = siblings.reduce((m, f) => Math.max(m, Number(f.order) || 0), 0);
    const folder = {
        id: makeFolderId(),
        name: clean,
        parentId: pid,
        order: maxOrder + 10,
        color: color && /^#[0-9a-f]{3,8}$/i.test(color)
            ? color
            : FOLDER_COLORS[fsState.folders.length % FOLDER_COLORS.length],
    };
    fsState.folders.push(folder);
    return folder;
}

export function renameFolderInState(fsState, folderId, nextName) {
    const folder = fsState.folders.find(f => f.id === folderId);
    if (!folder) throw new Error('未找到目标文件夹');
    const clean = cleanFolderName(nextName);
    if (!clean) throw new Error('文件夹名称不能为空');
    const siblings = getChildFolders(fsState, folder.parentId).filter(f => f.id !== folder.id);
    if (siblings.some(s => s.name.toLowerCase() === clean.toLowerCase())) {
        throw new Error(`同级目录下已存在「${clean}」`);
    }
    folder.name = clean;
    return folder;
}

export function moveFolderParentInState(fsState, folderId, nextParentId) {
    const folder = fsState.folders.find(f => f.id === folderId);
    if (!folder) throw new Error('未找到目标文件夹');
    const pid = String(nextParentId || '').trim();
    if (pid && !fsState.folders.some(f => f.id === pid)) throw new Error('目标父文件夹不存在');
    if (wouldCreateFolderCycle(fsState.folders, folderId, pid)) {
        throw new Error('不能将文件夹移动到自身或其子文件夹内');
    }
    folder.parentId = pid;
    return folder;
}

export function deleteFolderInState(fsState, folderId) {
    const folder = fsState.folders.find(f => f.id === folderId);
    if (!folder) return { removedFolders: 0, releasedCards: 0 };
    const fallbackParent = folder.parentId && fsState.folders.some(f => f.id === folder.parentId) ? folder.parentId : '';
    const doomed = getDescendantFolderIds(fsState, folderId);
    fsState.folders = fsState.folders.filter(f => !doomed.has(f.id));

    let releasedCards = 0;
    for (const [avatar, fid] of Object.entries(fsState.assignments)) {
        if (doomed.has(fid)) {
            if (fallbackParent) {
                fsState.assignments[avatar] = fallbackParent;
            } else {
                delete fsState.assignments[avatar];
                fsState.manualRoot[avatar] = true;
            }
            releasedCards += 1;
        }
    }
    if (doomed.has(fsState.activeFolderId)) {
        fsState.activeFolderId = fallbackParent || ROOT_FOLDER_VIEW;
    }
    return { removedFolders: doomed.size, releasedCards };
}

/* ==========================================================================
 * UI Controller: Sidebar Explorer + Fullscreen Character File Manager
 * ========================================================================== */

export function createCharacterFileSystem(host, {
    settings,
    persist,
    nativeCore = null,
    getActiveWindow = null,
    openVisualStudio = null,
    openWorldBook = null,
    notify = null,
} = {}) {
    const doc = host.document;
    const getWin = () => {
        try { return getActiveWindow?.() || host; } catch { return host; }
    };
    const getCtx = (w = host) => w?.SillyTavern?.getContext?.() || host.SillyTavern?.getContext?.() || null;
    const getFs = () => {
        settings.characterFs = ensureCharacterFs(settings.characterFs);
        return settings.characterFs;
    };
    const say = msg => {
        if (typeof notify === 'function') notify(msg);
        else host.__TAVERN_OPTIMIZER__?.notify?.(msg) || host.toastr?.info?.(msg);
    };
    const saveFs = () => {
        persist?.();
        host.dispatchEvent(new host.Event('tct-character-fs'));
    };

    const el = (tag, cls, text) => {
        const node = doc.createElement(tag);
        if (cls) node.className = cls;
        if (text !== undefined) node.textContent = text;
        return node;
    };

    function createFolderSvg(color = '#3b82f6') {
        const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('class', 'tct-cfs-folder-svg');
        svg.setAttribute('aria-hidden', 'true');
        const path = doc.createElementNS(svg.namespaceURI, 'path');
        path.setAttribute('d', 'M3 6.5A2.5 2.5 0 0 1 5.5 4h4.1c.66 0 1.3.26 1.77.73l1.4 1.4c.28.28.66.44 1.06.44h4.67A2.5 2.5 0 0 1 21 9.07v8.43A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5v-11z');
        path.setAttribute('fill', color || '#3b82f6');
        svg.append(path);
        return svg;
    }

    let disposed = false;
    let modalOpen = false;
    let nightMode = false;
    let returnFocus = null;
    let sidebarRoot = null;
    let quickMoveMenu = null;
    let charDomObserver = null;
    let decorateTimer = 0;
    let pendingImportFolderId = '';
    let knownAvatarsBeforeImport = null;

    // Modal state
    const explorer = {
        viewId: ROOT_FOLDER_VIEW,
        search: '',
        searchAll: false,
        sort: 'name_asc', // name_asc | newest | recent_chat | size_desc
        layout: 'grid', // grid | list
        selected: new Set(),
        lastClickedAvatar: '',
        inspectedAvatar: '',
        collapsedTree: new Set(),
        inlineDialog: null, // { mode: 'create'|'rename'|'bulk_move', folderId, parentId, value, color }
    };

    function getCharacters() {
        const list = getCtx(host)?.characters;
        return Array.isArray(list) ? list : [];
    }

    function avatarThumbUrl(avatar) {
        return `/thumbnail?type=avatar&file=${encodeURIComponent(String(avatar || ''))}`;
    }

    function ensureInitialClassification() {
        const fs = getFs();
        const chars = getCharacters().filter(c => c?.avatar);
        if (!chars.length) return false;
        if (!fs.autoSeeded) {
            const res = autoClassifyCharacters(fs, chars, { overwriteManual: false });
            saveFs();
            if (res.moved > 0) {
                refreshNativeCharacterList();
            }
            return true;
        }
        if (fs.autoClassifyNew) {
            const res = autoClassifyCharacters(fs, chars, { overwriteManual: false });
            if (res.moved > 0) {
                saveFs();
                refreshNativeCharacterList();
                return true;
            }
        }
        return false;
    }

    /* ---------- Native Luker EntitiesFilter Hook ---------- */
    function getEntitiesFilter() {
        return nativeCore?.entitiesFilter || host.__TCT_CORE__?.entitiesFilter || null;
    }

    function computeFilterToken() {
        const fs = getFs();
        if (!fs.sidebarEnabled || fs.activeFolderId === ALL_CHARACTERS_VIEW) return '';
        return `${fs.activeFolderId || '__root__'}|${fs.includeSubfolders ? '1' : '0'}|${Object.keys(fs.assignments).length}`;
    }

    function installNativeEntitiesFilterHook() {
        const ef = getEntitiesFilter();
        if (!ef || !ef.filterFunctions) return;

        ef.filterFunctions.tctCharacterFs = list => {
            if (disposed) return list;
            const fs = getFs();
            if (!fs.sidebarEnabled || fs.activeFolderId === ALL_CHARACTERS_VIEW) return list;

            // When user types in native #character_search_bar, search across ALL folders for instant discovery
            const activeSearch = String(ef.getFilterData?.('search') || doc.getElementById('character_search_bar')?.value || '').trim();
            if (activeSearch) return list;

            return list.filter(entity => {
                if (!entity || entity.type !== 'character') return true;
                const avatar = entity.item?.avatar;
                if (!avatar) return true;
                return matchesFolderView(fs, avatar, fs.activeFolderId, {
                    includeSubfolders: fs.includeSubfolders,
                });
            });
        };

        syncNativeFilterToken(false);
    }

    function syncNativeFilterToken(triggerPrint = true) {
        const ef = getEntitiesFilter();
        const token = computeFilterToken();
        if (ef && typeof ef.setFilterData === 'function') {
            ef.setFilterData(FILTER_KEY, token, !triggerPrint);
        }
        if (triggerPrint) {
            refreshNativeCharacterList();
        }
    }

    function refreshNativeCharacterList() {
        const printFn = nativeCore?.printCharactersDebounced
            || host.__TCT_CORE__?.printCharactersDebounced
            || getCtx(host)?.printCharactersDebounced;
        if (typeof printFn === 'function') {
            printFn();
        }
    }

    function setSidebarFolder(folderId) {
        const fs = getFs();
        fs.activeFolderId = folderId;
        saveFs();
        syncNativeFilterToken(true);
        renderSidebar();
        if (modalOpen) renderModal();
    }

    /* ---------- Character Open / Edit / Cover Actions ---------- */
    async function openCharacterChat(avatar, { fresh = false } = {}) {
        const chars = getCharacters();
        const chid = chars.findIndex(c => c?.avatar === avatar);
        if (chid < 0) {
            say('未找到该角色卡，请刷新列表后重试');
            return;
        }
        const ch = chars[chid];
        const ctrl = host.__TAVERN_OPTIMIZER__;

        if (modalOpen) closeModal();

        const ctx = getCtx(getWin());
        if (!fresh && ctrl && settings.parallelEnabled) {
            // Clicking via native character selector or direct selectCharacterById
            const cardEl = doc.querySelector(`#rm_print_characters_block .character_select[data-chid="${chid}"], #rm_print_characters_block .character_select[chid="${chid}"]`);
            if (cardEl) {
                cardEl.click();
                return;
            }
        }

        if (typeof ctx?.selectCharacterById === 'function') {
            await Promise.resolve(ctx.selectCharacterById(chid, { switchMenu: false }));
            if (fresh) {
                const startNewBtn = getWin().document.getElementById('option_start_new_chat');
                startNewBtn?.click();
            } else {
                say(`已切换到「${ch.name || avatar}」`);
            }
        }
    }

    async function openCharacterInNativeEditor(avatar) {
        const chars = getCharacters();
        const chid = chars.findIndex(c => c?.avatar === avatar);
        if (chid < 0) return;
        if (modalOpen) closeModal();
        const ctx = getCtx(host);
        if (typeof ctx?.selectCharacterById === 'function') {
            await Promise.resolve(ctx.selectCharacterById(chid, { switchMenu: true }));
        }
        const rightNav = doc.getElementById('right-nav-panel');
        if (rightNav && rightNav.classList.contains('closedDrawer')) {
            doc.getElementById('rightNavDrawerIcon')?.click();
        }
    }

    /* ---------- Quick Move Popover Menu ---------- */
    function closeQuickMoveMenu() {
        if (quickMoveMenu) {
            quickMoveMenu.remove();
            quickMoveMenu = null;
        }
    }

    function openQuickMoveMenu(anchorEl, avatars, { onMoved = null } = {}) {
        closeQuickMoveMenu();
        const targetAvatars = (Array.isArray(avatars) ? avatars : [avatars]).filter(Boolean);
        if (!targetAvatars.length) return;

        const fs = getFs();
        const counts = computeFolderCounts(fs, getCharacters());
        const curFid = targetAvatars.length === 1 ? getCharacterFolderId(fs, targetAvatars[0]) : null;

        const menu = el('div', 'tct-cfs-popmenu');
        menu.dataset.night = String(nightMode);

        const head = el('div', 'tct-cfs-popmenu-head');
        head.append(
            el('strong', '', targetAvatars.length > 1 ? `移动已选 ${targetAvatars.length} 张角色卡` : '移动到文件夹'),
        );
        const closeBtn = el('button', 'tct-cfs-mini-btn', '×');
        closeBtn.type = 'button';
        closeBtn.addEventListener('click', closeQuickMoveMenu);
        head.append(closeBtn);
        menu.append(head);

        const list = el('div', 'tct-cfs-popmenu-list');
        const applyMove = (fid, label) => {
            const changed = assignCharactersToFolder(fs, targetAvatars, fid);
            closeQuickMoveMenu();
            if (changed > 0) {
                saveFs();
                syncNativeFilterToken(true);
                renderSidebar();
                if (modalOpen) renderModal();
                say(`已将 ${changed} 张角色卡移至「${label}」`);
                onMoved?.(fid);
            }
        };

        const rootBtn = el('button', 'tct-cfs-popmenu-item', `根目录 / 未分类 (${counts.rootCount})`);
        rootBtn.type = 'button';
        if (curFid === '') rootBtn.dataset.active = 'true';
        rootBtn.addEventListener('click', () => applyMove('', '根目录'));
        list.append(rootBtn);

        for (const opt of flattenFolderTreeOptions(fs, counts)) {
            const itemBtn = el('button', 'tct-cfs-popmenu-item');
            itemBtn.type = 'button';
            if (curFid === opt.id) itemBtn.dataset.active = 'true';
            const dot = el('span', 'tct-cfs-color-dot');
            dot.style.backgroundColor = opt.folder.color || '#3b82f6';
            itemBtn.append(dot, el('span', 'tct-cfs-popmenu-label', opt.label));
            itemBtn.addEventListener('click', () => applyMove(opt.id, getFolderPathLabel(fs, opt.id)));
            list.append(itemBtn);
        }

        const newRow = el('div', 'tct-cfs-popmenu-new');
        const newInput = el('input', 'tct-cfs-input');
        newInput.type = 'text';
        newInput.placeholder = '新建文件夹并移入…';
        const newBtn = el('button', 'tct-cfs-btn tct-cfs-btn-primary', '新建');
        newBtn.type = 'button';
        const createAndMove = () => {
            try {
                const parentId = (modalOpen ? explorer.viewId : fs.activeFolderId);
                const validParent = parentId && parentId !== ALL_CHARACTERS_VIEW ? parentId : '';
                const created = createFolderInState(fs, { name: newInput.value, parentId: validParent });
                applyMove(created.id, getFolderPathLabel(fs, created.id));
            } catch (err) {
                say(String(err?.message || err));
            }
        };
        newBtn.addEventListener('click', createAndMove);
        newInput.addEventListener('keydown', e => {
            if (e.key === 'Enter') {
                e.preventDefault();
                createAndMove();
            }
        });
        newRow.append(newInput, newBtn);

        menu.append(list, newRow);
        doc.body.append(menu);

        const rect = anchorEl?.getBoundingClientRect?.() || { left: 100, bottom: 100 };
        const w = 268;
        const left = Math.max(8, Math.min(rect.left, (host.innerWidth || 1280) - w - 12));
        const top = Math.max(8, Math.min(rect.bottom + 4, (host.innerHeight || 800) - 340));
        menu.style.left = `${Math.round(left)}px`;
        menu.style.top = `${Math.round(top)}px`;

        quickMoveMenu = menu;
    }

    /* ---------- Native Sidebar Explorer Injection ---------- */
    function bindDropTarget(node, getTargetFolderId) {
        node.addEventListener('dragover', e => {
            if (!e.dataTransfer?.types?.includes?.('application/x-tct-char-avatars')) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            node.dataset.dropOver = 'true';
        });
        node.addEventListener('dragleave', () => {
            delete node.dataset.dropOver;
        });
        node.addEventListener('drop', e => {
            delete node.dataset.dropOver;
            const raw = e.dataTransfer?.getData('application/x-tct-char-avatars');
            if (!raw) return;
            e.preventDefault();
            e.stopPropagation();
            try {
                const avatars = JSON.parse(raw);
                const targetId = getTargetFolderId();
                if (targetId === ALL_CHARACTERS_VIEW) return;
                const fs = getFs();
                const changed = assignCharactersToFolder(fs, avatars, targetId);
                if (changed > 0) {
                    saveFs();
                    syncNativeFilterToken(true);
                    renderSidebar();
                    if (modalOpen) renderModal();
                    say(`已移动 ${changed} 张角色卡至「${getFolderPathLabel(fs, targetId)}」`);
                }
            } catch { /* ignore invalid payload */ }
        });
    }

    function decorateNativeCharacterCards() {
        if (disposed) return;
        const block = doc.getElementById('rm_print_characters_block');
        if (!block) return;
        const fs = getFs();
        const chars = getCharacters();
        const searchActive = Boolean(doc.getElementById('character_search_bar')?.value?.trim());
        const showPathBadge = !fs.sidebarEnabled || fs.activeFolderId === ALL_CHARACTERS_VIEW || fs.includeSubfolders || searchActive;

        for (const card of block.querySelectorAll('.character_select')) {
            const rawChid = card.getAttribute('data-chid') ?? card.getAttribute('chid');
            const chid = rawChid !== null && rawChid !== '' ? Number(rawChid) : NaN;
            const ch = Number.isInteger(chid) ? chars[chid] : null;
            const avatar = ch?.avatar || card.querySelector('.ch_avatar_url')?.textContent?.trim() || '';
            if (!avatar) continue;

            if (card.dataset.tctDragBound !== avatar) {
                card.dataset.tctDragBound = avatar;
                card.setAttribute('draggable', 'true');
                card.addEventListener('dragstart', e => {
                    e.dataTransfer?.setData('application/x-tct-char-avatars', JSON.stringify([avatar]));
                    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
                });
            }

            const nameBlock = card.querySelector('.character_name_block');
            if (!nameBlock) continue;

            let moveBtn = nameBlock.querySelector('.tct-cfs-card-move-btn');
            if (!moveBtn) {
                moveBtn = el('button', 'tct-cfs-card-move-btn');
                moveBtn.type = 'button';
                const stop = ev => { ev.preventDefault(); ev.stopPropagation(); };
                moveBtn.addEventListener('pointerdown', stop);
                moveBtn.addEventListener('mousedown', stop);
                moveBtn.addEventListener('click', ev => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    openQuickMoveMenu(moveBtn, [avatar]);
                });
                nameBlock.append(moveBtn);
            }

            const fid = getCharacterFolderId(fs, avatar);
            const pathText = fid ? getFolderPathLabel(fs, fid, '/') : '';
            moveBtn.textContent = showPathBadge && pathText ? pathText : '移至';
            moveBtn.title = pathText ? `所在目录：${pathText}（点击更换文件夹，也可直接拖拽卡片）` : '未分类（点击移入文件夹，也可直接拖拽卡片）';
            moveBtn.dataset.classified = String(Boolean(fid));
        }
    }

    function ensureSidebarMounted() {
        const charPanel = doc.getElementById('rm_characters_block');
        if (!charPanel) return null;

        const buttonBar = doc.getElementById('rm_button_bar');
        if (buttonBar && !doc.getElementById('tct-cfs-bar-btn')) {
            const btn = el('button', 'menu_button fa-solid fa-folder-tree tct-cfs-bar-btn');
            btn.type = 'button';
            btn.id = 'tct-cfs-bar-btn';
            btn.title = '打开全屏角色卡文件管理系统 (Alt+C)';
            btn.setAttribute('aria-label', '打开全屏角色卡文件管理系统');
            btn.addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                openModal();
            });
            buttonBar.append(btn);
        }

        if (!sidebarRoot || !sidebarRoot.isConnected) {
            sidebarRoot = el('div', 'tct-cfs-sidebar');
            sidebarRoot.id = 'tct-cfs-sidebar';
            const pagination = doc.getElementById('rm_print_characters_pagination');
            const printBlock = doc.getElementById('rm_print_characters_block');
            if (pagination && pagination.parentElement === charPanel) {
                charPanel.insertBefore(sidebarRoot, pagination);
            } else if (printBlock && printBlock.parentElement === charPanel) {
                charPanel.insertBefore(sidebarRoot, printBlock);
            } else {
                charPanel.prepend(sidebarRoot);
            }
        }

        const printBlock = doc.getElementById('rm_print_characters_block');
        if (printBlock && !charDomObserver && typeof host.MutationObserver === 'function') {
            charDomObserver = new host.MutationObserver(() => {
                if (decorateTimer || disposed) return;
                decorateTimer = host.setTimeout(() => {
                    decorateTimer = 0;
                    ensureInitialClassification();
                    decorateNativeCharacterCards();
                    renderSidebar();
                }, 70);
            });
            charDomObserver.observe(printBlock, { childList: true });
        }

        return sidebarRoot;
    }

    function renderSidebar() {
        if (disposed) return;
        const container = ensureSidebarMounted();
        if (!container) return;

        const fs = getFs();
        container.dataset.night = String(nightMode);
        const chars = getCharacters();
        const counts = computeFolderCounts(fs, chars);

        container.replaceChildren();

        // Top toolbar
        const topRow = el('div', 'tct-cfs-sb-top');
        const crumbs = el('div', 'tct-cfs-crumbs');

        if (!fs.sidebarEnabled) {
            crumbs.append(el('span', 'tct-cfs-muted', `已暂停侧栏文件夹过滤 · 共 ${counts.totalCount} 张`));
        } else {
            const rootCrumb = el('button', 'tct-cfs-crumb', `根目录 (${counts.rootCount})`);
            rootCrumb.type = 'button';
            if (fs.activeFolderId === ROOT_FOLDER_VIEW) rootCrumb.dataset.active = 'true';
            rootCrumb.addEventListener('click', () => setSidebarFolder(ROOT_FOLDER_VIEW));
            bindDropTarget(rootCrumb, () => ROOT_FOLDER_VIEW);
            crumbs.append(rootCrumb);

            if (fs.activeFolderId === ALL_CHARACTERS_VIEW) {
                crumbs.append(el('span', 'tct-cfs-crumb-sep', '/'));
                const allTag = el('span', 'tct-cfs-crumb', `全部平铺 (${counts.totalCount})`);
                allTag.dataset.active = 'true';
                crumbs.append(allTag);
            } else if (fs.activeFolderId) {
                const chain = getFolderPathChain(fs, fs.activeFolderId);
                for (const node of chain) {
                    crumbs.append(el('span', 'tct-cfs-crumb-sep', '/'));
                    const cBtn = el('button', 'tct-cfs-crumb', node.name);
                    cBtn.type = 'button';
                    if (node.id === fs.activeFolderId) cBtn.dataset.active = 'true';
                    cBtn.addEventListener('click', () => setSidebarFolder(node.id));
                    bindDropTarget(cBtn, () => node.id);
                    crumbs.append(cBtn);
                }
            }
        }

        const tools = el('div', 'tct-cfs-sb-tools');

        const allBtn = el('button', 'tct-cfs-mini-btn', fs.activeFolderId === ALL_CHARACTERS_VIEW ? '回目录' : `全部(${counts.totalCount})`);
        allBtn.type = 'button';
        allBtn.title = fs.activeFolderId === ALL_CHARACTERS_VIEW ? '返回文件夹分层浏览' : '平铺展示全部角色卡';
        allBtn.dataset.active = String(fs.activeFolderId === ALL_CHARACTERS_VIEW);
        allBtn.addEventListener('click', () => {
            if (!fs.sidebarEnabled) fs.sidebarEnabled = true;
            setSidebarFolder(fs.activeFolderId === ALL_CHARACTERS_VIEW ? ROOT_FOLDER_VIEW : ALL_CHARACTERS_VIEW);
        });

        const subBtn = el('button', 'tct-cfs-mini-btn', '含子级');
        subBtn.type = 'button';
        subBtn.title = '开启后点开父文件夹将同时列出其所有子文件夹内的角色卡';
        subBtn.dataset.active = String(fs.includeSubfolders);
        subBtn.addEventListener('click', () => {
            fs.includeSubfolders = !fs.includeSubfolders;
            saveFs();
            syncNativeFilterToken(true);
            renderSidebar();
        });

        const mgrBtn = el('button', 'tct-cfs-mini-btn tct-cfs-mini-accent', '文件管理器');
        mgrBtn.type = 'button';
        mgrBtn.title = '打开全屏角色卡文件管理系统 (Alt+C)：支持新建/重命名文件夹、批量移动、导入导出';
        mgrBtn.addEventListener('click', () => openModal(fs.activeFolderId));

        tools.append(allBtn, subBtn, mgrBtn);
        topRow.append(crumbs, tools);
        container.append(topRow);

        if (!fs.sidebarEnabled || fs.activeFolderId === ALL_CHARACTERS_VIEW) return;

        // Subfolders grid under current folder
        const childFolders = getChildFolders(fs, fs.activeFolderId);
        if (childFolders.length > 0) {
            const grid = el('div', 'tct-cfs-sb-folders');
            for (const folder of childFolders) {
                const tile = el('button', 'tct-cfs-folder-tile');
                tile.type = 'button';
                const totalInFolder = counts.recursive.get(folder.id) || 0;
                const subCount = getChildFolders(fs, folder.id).length;
                tile.title = `${folder.name} · 共 ${totalInFolder} 张角色卡${subCount ? ` · ${subCount} 个子文件夹` : ''}（点击进入，支持拖拽角色卡到此文件夹）`;
                tile.append(
                    createFolderSvg(folder.color),
                    el('span', 'tct-cfs-folder-tile-name', folder.name),
                    el('span', 'tct-cfs-folder-tile-count', String(totalInFolder)),
                );
                tile.addEventListener('click', () => setSidebarFolder(folder.id));
                bindDropTarget(tile, () => folder.id);
                grid.append(tile);
            }
            container.append(grid);
        }
    }

    /* ---------- Fullscreen Character File Explorer Modal ---------- */
    const modal = el('div', 'tct-cfs-modal');
    modal.id = 'tct-character-fs-modal';
    modal.hidden = true;
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', '角色卡文件管理系统');

    const shell = el('div', 'tct-cfs-shell');
    const header = el('header', 'tct-cfs-header');
    const body = el('div', 'tct-cfs-body');
    const treePane = el('aside', 'tct-cfs-tree-pane');
    const mainPane = el('main', 'tct-cfs-main-pane');
    const inspectPane = el('aside', 'tct-cfs-inspect-pane');
    body.append(treePane, mainPane, inspectPane);
    shell.append(header, body);
    modal.append(shell);
    doc.body.append(modal);

    const hiddenConfigImport = el('input');
    hiddenConfigImport.type = 'file';
    hiddenConfigImport.accept = 'application/json,.json';
    hiddenConfigImport.hidden = true;
    modal.append(hiddenConfigImport);

    hiddenConfigImport.addEventListener('change', async () => {
        const file = hiddenConfigImport.files?.[0];
        hiddenConfigImport.value = '';
        if (!file) return;
        try {
            const parsed = JSON.parse(await file.text());
            if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.folders)) {
                throw new Error('不是有效的角色目录配置文件');
            }
            settings.characterFs = ensureCharacterFs({ ...parsed, autoSeeded: true });
            saveFs();
            syncNativeFilterToken(true);
            renderSidebar();
            renderModal();
            say(`已导入目录结构（${settings.characterFs.folders.length} 个文件夹）`);
        } catch (err) {
            say(`导入目录配置失败：${err?.message || err}`);
        }
    });

    function exportFolderConfig() {
        const fs = getFs();
        const payload = {
            version: 1,
            exportedAt: new Date().toISOString(),
            folders: fs.folders,
            assignments: fs.assignments,
            manualRoot: fs.manualRoot,
        };
        const blob = new host.Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = host.URL.createObjectURL(blob);
        const a = el('a');
        a.href = url;
        a.download = `luker-character-folders-${new Date().toISOString().slice(0, 10)}.json`;
        doc.body.append(a);
        a.click();
        a.remove();
        host.setTimeout(() => host.URL.revokeObjectURL(url), 10000);
        say('已导出角色卡文件夹目录配置');
    }

    function triggerImportCharactersIntoCurrentFolder() {
        const nativeInput = doc.getElementById('character_import_file');
        if (!nativeInput) {
            say('未找到酒馆角色导入控件 (#character_import_file)');
            return;
        }
        const targetFid = explorer.viewId !== ALL_CHARACTERS_VIEW ? explorer.viewId : '';
        pendingImportFolderId = targetFid;
        knownAvatarsBeforeImport = new Set(getCharacters().map(c => c?.avatar).filter(Boolean));
        nativeInput.click();
    }

    function checkPendingImportedCharacters() {
        if (!knownAvatarsBeforeImport) return;
        const chars = getCharacters().filter(c => c?.avatar);
        const freshAvatars = chars.map(c => c.avatar).filter(a => !knownAvatarsBeforeImport.has(a));
        if (!freshAvatars.length) return;
        const fs = getFs();
        if (pendingImportFolderId && fs.folders.some(f => f.id === pendingImportFolderId)) {
            assignCharactersToFolder(fs, freshAvatars, pendingImportFolderId);
            saveFs();
            syncNativeFilterToken(true);
            say(`已导入 ${freshAvatars.length} 张新角色卡并自动归入「${getFolderPathLabel(fs, pendingImportFolderId)}」`);
        } else {
            ensureInitialClassification();
        }
        knownAvatarsBeforeImport = null;
        pendingImportFolderId = '';
        renderSidebar();
        if (modalOpen) renderModal();
    }

    function getFilteredSortedExplorerCharacters(fs, chars) {
        const q = explorer.search.trim().toLowerCase();
        const scopeAll = explorer.searchAll || explorer.viewId === ALL_CHARACTERS_VIEW;
        const includeSub = fs.includeSubfolders || (Boolean(q) && explorer.viewId !== ROOT_FOLDER_VIEW);

        const matched = chars.filter(ch => {
            if (!ch?.avatar) return false;
            if (!scopeAll) {
                const inFolder = matchesFolderView(fs, ch.avatar, explorer.viewId, { includeSubfolders: includeSub });
                if (!inFolder) return false;
            }
            if (!q) return true;
            const hay = `${ch.name || ''}\n${ch.avatar || ''}\n${getWorldNameOfChar(ch)}\n${getFolderPathLabel(fs, getCharacterFolderId(fs, ch.avatar))}`.toLowerCase();
            return hay.includes(q);
        });

        matched.sort((a, b) => {
            if (explorer.sort === 'newest') {
                return (Number(b.date_added || b.create_date || 0) - Number(a.date_added || a.create_date || 0))
                    || String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN');
            }
            if (explorer.sort === 'recent_chat') {
                return (Number(b.date_last_chat || 0) - Number(a.date_last_chat || 0))
                    || String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN');
            }
            if (explorer.sort === 'size_desc') {
                return (Number(b.data_size || 0) - Number(a.data_size || 0))
                    || String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN');
            }
            return String(a.name || a.avatar || '').localeCompare(String(b.name || b.avatar || ''), 'zh-Hans-CN');
        });
        return matched;
    }

    function openInlineFolderDialog(config) {
        explorer.inlineDialog = config;
        renderModal();
    }

    function renderModalHeader(fs, counts) {
        header.replaceChildren();
        const titleBox = el('div', 'tct-cfs-title-box');
        titleBox.append(
            el('h2', 'tct-cfs-title', '角色卡文件管理系统'),
            el('span', 'tct-cfs-badge', `${counts.totalCount} 张角色卡 · ${fs.folders.length} 个文件夹`),
        );

        const actions = el('div', 'tct-cfs-header-actions');

        const mkBtn = (label, cls, title, onClick) => {
            const b = el('button', `tct-cfs-btn ${cls || ''}`.trim(), label);
            b.type = 'button';
            if (title) b.title = title;
            b.addEventListener('click', onClick);
            return b;
        };

        const curParentForNew = explorer.viewId && explorer.viewId !== ALL_CHARACTERS_VIEW ? explorer.viewId : '';
        actions.append(
            mkBtn('+ 新建文件夹', 'tct-cfs-btn-primary', '在当前目录下创建新文件夹', () => {
                openInlineFolderDialog({
                    mode: 'create',
                    parentId: curParentForNew,
                    value: '',
                    color: FOLDER_COLORS[fs.folders.length % FOLDER_COLORS.length],
                });
            }),
            mkBtn('导入角色卡', '', '导入本地 .png / .json 角色卡并自动放入当前文件夹', triggerImportCharactersIntoCurrentFolder),
            mkBtn('智能归档未分类', '', '将尚未分配文件夹的 LOL 与欢愉城堡系列角色卡自动归入对应文件夹', () => {
                const res = autoClassifyCharacters(fs, getCharacters(), { overwriteManual: false });
                saveFs();
                syncNativeFilterToken(true);
                renderSidebar();
                renderModal();
                say(res.moved > 0 ? `已自动归档 ${res.moved} 张未分类角色卡` : '当前没有需要自动归档的未分类角色卡');
            }),
            mkBtn('按系列重置整理', '', '按英雄联盟 (原味/欢愉/城堡XP) 与欢愉城堡 (正剧/R18) 重新归整全部系列卡', () => {
                const res = autoClassifyCharacters(fs, getCharacters(), { overwriteManual: true });
                saveFs();
                syncNativeFilterToken(true);
                renderSidebar();
                renderModal();
                say(`已完成全库系列整理（更新 ${res.moved} 张角色卡位置）`);
            }),
            mkBtn('导出目录', '', '导出文件夹与归属配置备份 (.json)', exportFolderConfig),
            mkBtn('导入目录', '', '从 JSON 恢复文件夹与归属配置', () => hiddenConfigImport.click()),
            mkBtn('关闭 (Esc)', '', '关闭文件管理器', closeModal),
        );

        header.append(titleBox, actions);
    }

    function renderTreePane(fs, counts) {
        treePane.replaceChildren();

        const topToggle = el('label', 'tct-cfs-switch-row');
        const sbCheck = el('input');
        sbCheck.type = 'checkbox';
        sbCheck.checked = fs.sidebarEnabled;
        sbCheck.addEventListener('change', () => {
            fs.sidebarEnabled = sbCheck.checked;
            saveFs();
            syncNativeFilterToken(true);
            renderSidebar();
        });
        topToggle.append(sbCheck, el('span', '', '接管酒馆右侧角色栏文件夹'));
        treePane.append(topToggle);

        const treeList = el('div', 'tct-cfs-tree-list');

        const mkSpecialNode = (id, label, count, droppable) => {
            const row = el('div', 'tct-cfs-tree-row');
            if (explorer.viewId === id) row.dataset.active = 'true';
            const mainBtn = el('button', 'tct-cfs-tree-item');
            mainBtn.type = 'button';
            mainBtn.append(
                el('span', 'tct-cfs-tree-name', label),
                el('span', 'tct-cfs-tree-count', String(count)),
            );
            mainBtn.addEventListener('click', () => {
                explorer.viewId = id;
                explorer.selected.clear();
                if (id !== ALL_CHARACTERS_VIEW) setSidebarFolder(id);
                else renderModal();
            });
            row.append(mainBtn);
            if (droppable) bindDropTarget(row, () => id);
            return row;
        };

        treeList.append(
            mkSpecialNode(ALL_CHARACTERS_VIEW, '全部角色卡 (平铺)', counts.totalCount, false),
            mkSpecialNode(ROOT_FOLDER_VIEW, '根目录 / 未分类', counts.rootCount, true),
        );

        const divider = el('div', 'tct-cfs-tree-section-head');
        divider.append(
            el('span', '', '文件夹目录树'),
            (() => {
                const addRootBtn = el('button', 'tct-cfs-mini-btn', '+ 根文件夹');
                addRootBtn.type = 'button';
                addRootBtn.addEventListener('click', () => openInlineFolderDialog({
                    mode: 'create',
                    parentId: '',
                    value: '',
                    color: FOLDER_COLORS[fs.folders.length % FOLDER_COLORS.length],
                }));
                return addRootBtn;
            })(),
        );
        treeList.append(divider);

        const renderBranch = (parentId, depth) => {
            for (const folder of getChildFolders(fs, parentId)) {
                const children = getChildFolders(fs, folder.id);
                const collapsed = explorer.collapsedTree.has(folder.id);
                const row = el('div', 'tct-cfs-tree-row');
                row.style.paddingLeft = `${depth * 14}px`;
                if (explorer.viewId === folder.id) row.dataset.active = 'true';

                if (children.length > 0) {
                    const twisty = el('button', 'tct-cfs-tree-twisty', collapsed ? '▸' : '▾');
                    twisty.type = 'button';
                    twisty.addEventListener('click', e => {
                        e.stopPropagation();
                        if (collapsed) explorer.collapsedTree.delete(folder.id);
                        else explorer.collapsedTree.add(folder.id);
                        renderModal();
                    });
                    row.append(twisty);
                } else {
                    row.append(el('span', 'tct-cfs-tree-twisty-spacer', ''));
                }

                const itemBtn = el('button', 'tct-cfs-tree-item');
                itemBtn.type = 'button';
                itemBtn.append(
                    createFolderSvg(folder.color),
                    el('span', 'tct-cfs-tree-name', folder.name),
                    el('span', 'tct-cfs-tree-count', String(counts.recursive.get(folder.id) || 0)),
                );
                itemBtn.addEventListener('click', () => {
                    explorer.viewId = folder.id;
                    explorer.selected.clear();
                    setSidebarFolder(folder.id);
                });

                const ops = el('div', 'tct-cfs-tree-ops');
                const addSub = el('button', 'tct-cfs-icon-op', '+');
                addSub.type = 'button';
                addSub.title = '新建子文件夹';
                addSub.addEventListener('click', e => {
                    e.stopPropagation();
                    explorer.collapsedTree.delete(folder.id);
                    openInlineFolderDialog({
                        mode: 'create',
                        parentId: folder.id,
                        value: '',
                        color: folder.color || '#3b82f6',
                    });
                });

                const renBtn = el('button', 'tct-cfs-icon-op', '改');
                renBtn.type = 'button';
                renBtn.title = '重命名 / 修改父目录与颜色';
                renBtn.addEventListener('click', e => {
                    e.stopPropagation();
                    openInlineFolderDialog({
                        mode: 'edit',
                        folderId: folder.id,
                        parentId: folder.parentId || '',
                        value: folder.name,
                        color: folder.color || '#3b82f6',
                    });
                });

                const delBtn = el('button', 'tct-cfs-icon-op tct-cfs-icon-danger', '删');
                delBtn.type = 'button';
                delBtn.title = '删除文件夹（内部角色卡不会删除，自动退回上级目录或根目录）';
                delBtn.addEventListener('click', e => {
                    e.stopPropagation();
                    openInlineFolderDialog({
                        mode: 'delete',
                        folderId: folder.id,
                        value: folder.name,
                    });
                });

                ops.append(addSub, renBtn, delBtn);
                row.append(itemBtn, ops);
                bindDropTarget(row, () => folder.id);
                treeList.append(row);

                if (children.length > 0 && !collapsed) {
                    renderBranch(folder.id, depth + 1);
                }
            }
        };

        renderBranch('', 0);
        treePane.append(treeList);
    }

    function renderInlineDialogBar(fs, counts) {
        const dlg = explorer.inlineDialog;
        if (!dlg) return null;

        const bar = el('div', 'tct-cfs-dialog-bar');
        const closeDlg = () => {
            explorer.inlineDialog = null;
            renderModal();
        };

        if (dlg.mode === 'delete') {
            const c = counts.recursive.get(dlg.folderId) || 0;
            bar.append(
                el('span', 'tct-cfs-dialog-title', `确认删除文件夹「${dlg.value}」？（内部 ${c} 张角色卡完好保留，自动退回上级/根目录）`),
            );
            const confirmBtn = el('button', 'tct-cfs-btn tct-cfs-btn-danger', '确认移除文件夹');
            confirmBtn.type = 'button';
            confirmBtn.addEventListener('click', () => {
                const res = deleteFolderInState(fs, dlg.folderId);
                if (explorer.viewId === dlg.folderId || !fs.folders.some(f => f.id === explorer.viewId)) {
                    explorer.viewId = fs.activeFolderId;
                }
                explorer.inlineDialog = null;
                saveFs();
                syncNativeFilterToken(true);
                renderSidebar();
                renderModal();
                say(`已删除 ${res.removedFolders} 个文件夹，${res.releasedCards} 张角色卡已安全移回上级目录`);
            });
            const cancelBtn = el('button', 'tct-cfs-btn', '取消');
            cancelBtn.type = 'button';
            cancelBtn.addEventListener('click', closeDlg);
            bar.append(confirmBtn, cancelBtn);
            return bar;
        }

        const isCreate = dlg.mode === 'create';
        bar.append(el('strong', 'tct-cfs-dialog-title', isCreate ? '新建文件夹：' : '编辑文件夹：'));

        const nameInput = el('input', 'tct-cfs-input');
        nameInput.type = 'text';
        nameInput.placeholder = '输入文件夹名称…';
        nameInput.value = dlg.value || '';

        const parentSelect = el('select', 'tct-cfs-select');
        const rootOpt = el('option', '', '父目录：根目录 (顶层)');
        rootOpt.value = '';
        parentSelect.append(rootOpt);
        for (const opt of flattenFolderTreeOptions(fs, counts)) {
            if (!isCreate && (opt.id === dlg.folderId || wouldCreateFolderCycle(fs.folders, dlg.folderId, opt.id))) {
                continue;
            }
            const o = el('option', '', `父目录：${opt.label}`);
            o.value = opt.id;
            parentSelect.append(o);
        }
        parentSelect.value = dlg.parentId || '';

        const colorWrap = el('div', 'tct-cfs-color-picker');
        let chosenColor = dlg.color || FOLDER_COLORS[0];
        for (const hex of FOLDER_COLORS) {
            const swatch = el('button', 'tct-cfs-color-swatch');
            swatch.type = 'button';
            swatch.style.backgroundColor = hex;
            swatch.dataset.active = String(chosenColor.toLowerCase() === hex.toLowerCase());
            swatch.addEventListener('click', () => {
                chosenColor = hex;
                for (const sib of colorWrap.children) sib.dataset.active = String(sib === swatch);
            });
            colorWrap.append(swatch);
        }

        const submit = () => {
            try {
                if (isCreate) {
                    const created = createFolderInState(fs, {
                        name: nameInput.value,
                        parentId: parentSelect.value,
                        color: chosenColor,
                    });
                    explorer.inlineDialog = null;
                    explorer.viewId = created.id;
                    setSidebarFolder(created.id);
                    say(`已创建文件夹「${getFolderPathLabel(fs, created.id)}」`);
                } else {
                    const folder = renameFolderInState(fs, dlg.folderId, nameInput.value);
                    if (parentSelect.value !== (folder.parentId || '')) {
                        moveFolderParentInState(fs, dlg.folderId, parentSelect.value);
                    }
                    folder.color = chosenColor;
                    explorer.inlineDialog = null;
                    saveFs();
                    renderSidebar();
                    renderModal();
                    say(`已更新文件夹「${folder.name}」`);
                }
            } catch (err) {
                say(String(err?.message || err));
            }
        };

        const saveBtn = el('button', 'tct-cfs-btn tct-cfs-btn-primary', isCreate ? '创建' : '保存');
        saveBtn.type = 'button';
        saveBtn.addEventListener('click', submit);
        nameInput.addEventListener('keydown', e => {
            if (e.key === 'Enter') { e.preventDefault(); submit(); }
        });

        const cancelBtn = el('button', 'tct-cfs-btn', '取消');
        cancelBtn.type = 'button';
        cancelBtn.addEventListener('click', closeDlg);

        bar.append(nameInput, parentSelect, colorWrap, saveBtn, cancelBtn);
        host.setTimeout(() => nameInput.focus(), 0);
        return bar;
    }

    function renderMainPane(fs, chars, counts) {
        mainPane.replaceChildren();

        const dlgBar = renderInlineDialogBar(fs, counts);
        if (dlgBar) mainPane.append(dlgBar);

        // Toolbar: Up + Breadcrumbs + Search + Sort + Layout
        const navBar = el('div', 'tct-cfs-main-toolbar');
        const pathWrap = el('div', 'tct-cfs-crumbs');

        if (explorer.viewId && explorer.viewId !== ALL_CHARACTERS_VIEW) {
            const curNode = fs.folders.find(f => f.id === explorer.viewId);
            const upBtn = el('button', 'tct-cfs-mini-btn', '↑ 上级');
            upBtn.type = 'button';
            upBtn.addEventListener('click', () => {
                const nextId = curNode?.parentId || ROOT_FOLDER_VIEW;
                explorer.viewId = nextId;
                explorer.selected.clear();
                setSidebarFolder(nextId);
            });
            pathWrap.append(upBtn);
        }

        const rootCrumb = el('button', 'tct-cfs-crumb', '根目录');
        rootCrumb.type = 'button';
        if (explorer.viewId === ROOT_FOLDER_VIEW) rootCrumb.dataset.active = 'true';
        rootCrumb.addEventListener('click', () => {
            explorer.viewId = ROOT_FOLDER_VIEW;
            explorer.selected.clear();
            setSidebarFolder(ROOT_FOLDER_VIEW);
        });
        bindDropTarget(rootCrumb, () => ROOT_FOLDER_VIEW);
        pathWrap.append(rootCrumb);

        if (explorer.viewId === ALL_CHARACTERS_VIEW) {
            pathWrap.append(el('span', 'tct-cfs-crumb-sep', '/'));
            const allSpan = el('span', 'tct-cfs-crumb', '全部角色平铺');
            allSpan.dataset.active = 'true';
            pathWrap.append(allSpan);
        } else if (explorer.viewId) {
            for (const f of getFolderPathChain(fs, explorer.viewId)) {
                pathWrap.append(el('span', 'tct-cfs-crumb-sep', '/'));
                const c = el('button', 'tct-cfs-crumb', f.name);
                c.type = 'button';
                if (f.id === explorer.viewId) c.dataset.active = 'true';
                c.addEventListener('click', () => {
                    explorer.viewId = f.id;
                    explorer.selected.clear();
                    setSidebarFolder(f.id);
                });
                bindDropTarget(c, () => f.id);
                pathWrap.append(c);
            }
        }

        const filterControls = el('div', 'tct-cfs-filter-controls');
        const searchInput = el('input', 'tct-cfs-input tct-cfs-search-input');
        searchInput.type = 'search';
        searchInput.placeholder = '搜索角色名 / 文件名 / 世界书…';
        searchInput.value = explorer.search;
        searchInput.addEventListener('input', () => {
            explorer.search = searchInput.value;
            renderMainGridOnly(fs, getCharacters(), computeFolderCounts(fs, getCharacters()));
        });

        const scopeCheckLabel = el('label', 'tct-cfs-inline-check');
        const scopeCheck = el('input');
        scopeCheck.type = 'checkbox';
        scopeCheck.checked = explorer.searchAll;
        scopeCheck.addEventListener('change', () => {
            explorer.searchAll = scopeCheck.checked;
            renderModal();
        });
        scopeCheckLabel.append(scopeCheck, el('span', '', '搜全库'));

        const sortSelect = el('select', 'tct-cfs-select');
        for (const [val, label] of [
            ['name_asc', '按名称 A-Z'],
            ['newest', '按最新添加'],
            ['recent_chat', '按最近聊天'],
            ['size_desc', '按卡体积/数据量'],
        ]) {
            const o = el('option', '', label);
            o.value = val;
            sortSelect.append(o);
        }
        sortSelect.value = explorer.sort;
        sortSelect.addEventListener('change', () => {
            explorer.sort = sortSelect.value;
            renderModal();
        });

        const layoutBtn = el('button', 'tct-cfs-mini-btn', explorer.layout === 'grid' ? '列表视图' : '海报网格');
        layoutBtn.type = 'button';
        layoutBtn.addEventListener('click', () => {
            explorer.layout = explorer.layout === 'grid' ? 'list' : 'grid';
            renderModal();
        });

        filterControls.append(searchInput, scopeCheckLabel, sortSelect, layoutBtn);
        navBar.append(pathWrap, filterControls);
        mainPane.append(navBar);

        const contentHost = el('div', 'tct-cfs-content-host');
        contentHost.id = 'tct-cfs-content-host';
        mainPane.append(contentHost);
        fillMainContentHost(contentHost, fs, chars, counts);
    }

    function renderMainGridOnly(fs, chars, counts) {
        const hostEl = modal.querySelector('#tct-cfs-content-host');
        if (!hostEl) {
            renderModal();
            return;
        }
        fillMainContentHost(hostEl, fs, chars, counts);
    }

    function fillMainContentHost(contentHost, fs, chars, counts) {
        contentHost.replaceChildren();
        const visibleChars = getFilteredSortedExplorerCharacters(fs, chars);

        // Bulk selection bar
        const bulkBar = el('div', 'tct-cfs-bulk-bar');
        const selCount = explorer.selected.size;
        const leftBulk = el('div', 'tct-cfs-bulk-left');
        const selectAllBtn = el('button', 'tct-cfs-mini-btn',
            visibleChars.length > 0 && visibleChars.every(c => explorer.selected.has(c.avatar))
                ? '取消全选本页'
                : `全选当前 (${visibleChars.length})`);
        selectAllBtn.type = 'button';
        selectAllBtn.addEventListener('click', () => {
            const allChecked = visibleChars.length > 0 && visibleChars.every(c => explorer.selected.has(c.avatar));
            for (const c of visibleChars) {
                if (allChecked) explorer.selected.delete(c.avatar);
                else explorer.selected.add(c.avatar);
            }
            renderMainGridOnly(fs, chars, counts);
        });
        leftBulk.append(
            selectAllBtn,
            el('span', 'tct-cfs-muted', selCount > 0 ? `已勾选 ${selCount} 张角色卡（可拖拽到左侧目录树，或点右侧批量移动）` : '提示：点击卡片预览详情，双击直接开始对话，勾选或拖拽可批量分文件夹'),
        );

        const rightBulk = el('div', 'tct-cfs-bulk-right');
        if (selCount > 0) {
            const bulkMoveBtn = el('button', 'tct-cfs-btn tct-cfs-btn-primary', `批量移至文件夹 (${selCount})`);
            bulkMoveBtn.type = 'button';
            bulkMoveBtn.addEventListener('click', () => {
                openQuickMoveMenu(bulkMoveBtn, [...explorer.selected], {
                    onMoved: () => {
                        explorer.selected.clear();
                        renderModal();
                    },
                });
            });
            const toRootBtn = el('button', 'tct-cfs-mini-btn', '移回根目录');
            toRootBtn.type = 'button';
            toRootBtn.addEventListener('click', () => {
                const changed = assignCharactersToFolder(fs, [...explorer.selected], '');
                explorer.selected.clear();
                if (changed > 0) {
                    saveFs();
                    syncNativeFilterToken(true);
                    renderSidebar();
                    renderModal();
                    say(`已将 ${changed} 张角色卡移回根目录`);
                }
            });
            const clearSelBtn = el('button', 'tct-cfs-mini-btn', '清空选择');
            clearSelBtn.type = 'button';
            clearSelBtn.addEventListener('click', () => {
                explorer.selected.clear();
                renderMainGridOnly(fs, chars, counts);
            });
            rightBulk.append(bulkMoveBtn, toRootBtn, clearSelBtn);
        }
        bulkBar.append(leftBulk, rightBulk);
        contentHost.append(bulkBar);

        const scrollArea = el('div', 'tct-cfs-scroll-area');

        // Subfolders section when browsing a folder without global search
        const showSubfolders = explorer.viewId !== ALL_CHARACTERS_VIEW && !explorer.search.trim();
        const childFolders = showSubfolders ? getChildFolders(fs, explorer.viewId) : [];
        if (childFolders.length > 0) {
            const folderGrid = el('div', 'tct-cfs-explorer-folders');
            for (const folder of childFolders) {
                const card = el('div', 'tct-cfs-exp-folder');
                const recCount = counts.recursive.get(folder.id) || 0;
                const subDirs = getChildFolders(fs, folder.id).length;

                const mainArea = el('button', 'tct-cfs-exp-folder-main');
                mainArea.type = 'button';
                const info = el('div', 'tct-cfs-exp-folder-info');
                info.append(
                    el('div', 'tct-cfs-exp-folder-name', folder.name),
                    el('div', 'tct-cfs-exp-folder-meta', `${recCount} 张角色卡${subDirs ? ` · ${subDirs} 个子目录` : ''}`),
                );
                mainArea.append(createFolderSvg(folder.color), info);
                mainArea.addEventListener('click', () => {
                    explorer.viewId = folder.id;
                    explorer.selected.clear();
                    setSidebarFolder(folder.id);
                });

                const editBtn = el('button', 'tct-cfs-icon-op', '改');
                editBtn.type = 'button';
                editBtn.title = '编辑文件夹';
                editBtn.addEventListener('click', e => {
                    e.stopPropagation();
                    openInlineFolderDialog({
                        mode: 'edit',
                        folderId: folder.id,
                        parentId: folder.parentId || '',
                        value: folder.name,
                        color: folder.color || '#3b82f6',
                    });
                });

                card.append(mainArea, editBtn);
                bindDropTarget(card, () => folder.id);
                folderGrid.append(card);
            }
            scrollArea.append(folderGrid);
        }

        // Characters Grid / List
        if (visibleChars.length === 0) {
            const empty = el('div', 'tct-cfs-empty');
            empty.textContent = childFolders.length > 0
                ? '当前父目录下没有直属散卡，点击上方子文件夹进入查看（或开启“含子级”平铺预览）。'
                : '此目录下暂无匹配角色卡，可拖拽卡片移入或点右上角“导入角色卡”。';
            scrollArea.append(empty);
        } else {
            const cardsWrap = el('div', explorer.layout === 'list' ? 'tct-cfs-char-list' : 'tct-cfs-char-grid');
            for (const ch of visibleChars) {
                const avatar = ch.avatar;
                const isSelected = explorer.selected.has(avatar);
                const isInspected = explorer.inspectedAvatar === avatar;
                const fid = getCharacterFolderId(fs, avatar);
                const folderPath = fid ? getFolderPathLabel(fs, fid, ' / ') : '未分类';

                const card = el('div', 'tct-cfs-char-card');
                card.dataset.selected = String(isSelected);
                card.dataset.inspected = String(isInspected);
                card.setAttribute('draggable', 'true');

                card.addEventListener('dragstart', e => {
                    const batch = explorer.selected.has(avatar) ? [...explorer.selected] : [avatar];
                    e.dataTransfer?.setData('application/x-tct-char-avatars', JSON.stringify(batch));
                    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
                });

                const check = el('input', 'tct-cfs-card-check');
                check.type = 'checkbox';
                check.checked = isSelected;
                check.title = '勾选以批量移动（按住 Shift 可连选）';
                check.addEventListener('click', e => {
                    e.stopPropagation();
                    if (e.shiftKey && explorer.lastClickedAvatar) {
                        const aIdx = visibleChars.findIndex(x => x.avatar === explorer.lastClickedAvatar);
                        const bIdx = visibleChars.findIndex(x => x.avatar === avatar);
                        if (aIdx >= 0 && bIdx >= 0) {
                            const [lo, hi] = aIdx < bIdx ? [aIdx, bIdx] : [bIdx, aIdx];
                            for (let i = lo; i <= hi; i += 1) {
                                if (check.checked) explorer.selected.add(visibleChars[i].avatar);
                                else explorer.selected.delete(visibleChars[i].avatar);
                            }
                        }
                    } else if (check.checked) {
                        explorer.selected.add(avatar);
                    } else {
                        explorer.selected.delete(avatar);
                    }
                    explorer.lastClickedAvatar = avatar;
                    renderMainGridOnly(fs, chars, counts);
                });

                const thumbWrap = el('div', 'tct-cfs-card-thumb');
                const img = el('img');
                img.src = avatarThumbUrl(avatar);
                img.alt = ch.name || avatar;
                img.loading = 'lazy';
                img.decoding = 'async';
                thumbWrap.append(img);

                const bodyBox = el('div', 'tct-cfs-card-body');
                bodyBox.append(
                    el('div', 'tct-cfs-card-title', ch.name || avatar),
                    el('div', 'tct-cfs-card-file', avatar),
                    el('div', 'tct-cfs-card-folder', folderPath),
                );

                const actionRow = el('div', 'tct-cfs-card-actions');
                const chatBtn = el('button', 'tct-cfs-mini-btn tct-cfs-mini-accent', '对话');
                chatBtn.type = 'button';
                chatBtn.addEventListener('click', e => {
                    e.stopPropagation();
                    void openCharacterChat(avatar);
                });
                const mvBtn = el('button', 'tct-cfs-mini-btn', '移动');
                mvBtn.type = 'button';
                mvBtn.addEventListener('click', e => {
                    e.stopPropagation();
                    openQuickMoveMenu(mvBtn, [avatar]);
                });
                const coverBtn = el('button', 'tct-cfs-mini-btn', '封面');
                coverBtn.type = 'button';
                coverBtn.addEventListener('click', e => {
                    e.stopPropagation();
                    closeModal();
                    openVisualStudio?.({ tab: 'character', avatar });
                });
                actionRow.append(chatBtn, mvBtn, coverBtn);

                card.append(check, thumbWrap, bodyBox, actionRow);
                card.addEventListener('click', () => {
                    explorer.inspectedAvatar = avatar;
                    explorer.lastClickedAvatar = avatar;
                    for (const node of cardsWrap.querySelectorAll('.tct-cfs-char-card')) {
                        node.dataset.inspected = 'false';
                    }
                    card.dataset.inspected = 'true';
                    renderInspectorPane(fs, chars, counts);
                });
                card.addEventListener('dblclick', () => {
                    void openCharacterChat(avatar);
                });

                cardsWrap.append(card);
            }
            scrollArea.append(cardsWrap);
        }

        contentHost.append(scrollArea);
    }

    function renderInspectorPane(fs, chars, counts) {
        inspectPane.replaceChildren();
        const ch = chars.find(c => c?.avatar === explorer.inspectedAvatar)
            || getFilteredSortedExplorerCharacters(fs, chars)[0]
            || null;

        if (!ch) {
            inspectPane.append(el('div', 'tct-cfs-empty', '点击中间任意角色卡查看详情与快速操作'));
            return;
        }
        explorer.inspectedAvatar = ch.avatar;

        const preview = el('div', 'tct-cfs-inspect-cover');
        const img = el('img');
        img.src = `/characters/${encodeURIComponent(ch.avatar)}`;
        img.alt = ch.name || ch.avatar;
        img.addEventListener('error', () => { img.src = avatarThumbUrl(ch.avatar); }, { once: true });
        preview.append(img);

        const title = el('h3', 'tct-cfs-inspect-name', ch.name || ch.avatar);
        const fileSub = el('div', 'tct-cfs-inspect-file', ch.avatar);

        // Folder selector
        const folderField = el('div', 'tct-cfs-inspect-field');
        folderField.append(el('label', 'tct-cfs-label', '所属文件夹'));
        const folderSelect = el('select', 'tct-cfs-select');
        const rootOpt = el('option', '', '根目录 / 未分类');
        rootOpt.value = '';
        folderSelect.append(rootOpt);
        for (const opt of flattenFolderTreeOptions(fs, counts)) {
            const o = el('option', '', opt.label);
            o.value = opt.id;
            folderSelect.append(o);
        }
        folderSelect.value = getCharacterFolderId(fs, ch.avatar);
        folderSelect.addEventListener('change', () => {
            assignCharactersToFolder(fs, [ch.avatar], folderSelect.value);
            saveFs();
            syncNativeFilterToken(true);
            renderSidebar();
            renderModal();
            say(`已将「${ch.name}」移至「${getFolderPathLabel(fs, folderSelect.value)}」`);
        });
        folderField.append(folderSelect);

        // Metadata badges
        const metaBox = el('div', 'tct-cfs-inspect-meta');
        const altGreetings = Array.isArray(ch.data?.alternate_greetings) ? ch.data.alternate_greetings.length : 0;
        const totalGreetings = (ch.first_mes ? 1 : 0) + altGreetings;
        const worldName = getWorldNameOfChar(ch);

        metaBox.append(el('div', 'tct-cfs-meta-line', `开场白数量：${totalGreetings} 个`));
        if (ch.data?.creator || ch.creator) {
            metaBox.append(el('div', 'tct-cfs-meta-line', `作者：${ch.data?.creator || ch.creator}`));
        }
        if (worldName) {
            const wbLine = el('div', 'tct-cfs-meta-line');
            wbLine.append(el('span', '', '绑定世界书：'));
            const wbBtn = el('button', 'tct-cfs-link-btn', worldName);
            wbBtn.type = 'button';
            wbBtn.title = '在世界书阅读与编辑器中打开';
            wbBtn.addEventListener('click', () => {
                closeModal();
                openWorldBook?.(worldName);
            });
            wbLine.append(wbBtn);
            metaBox.append(wbLine);
        }

        const descText = String(ch.description || ch.data?.description || ch.creatorcomment || '').trim();
        const descBox = el('div', 'tct-cfs-inspect-desc', descText ? descText.slice(0, 380) + (descText.length > 380 ? '…' : '') : '（暂无角色简介描述）');

        const btnStack = el('div', 'tct-cfs-inspect-actions');
        const mkAct = (label, cls, fn) => {
            const b = el('button', `tct-cfs-btn ${cls || ''}`.trim(), label);
            b.type = 'button';
            b.addEventListener('click', fn);
            return b;
        };
        btnStack.append(
            mkAct('开始 / 切换对话', 'tct-cfs-btn-primary', () => void openCharacterChat(ch.avatar)),
            mkAct('在酒馆角色面板编辑', '', () => void openCharacterInNativeEditor(ch.avatar)),
            mkAct('AI 角色卡封面工坊', '', () => {
                closeModal();
                openVisualStudio?.({ tab: 'character', avatar: ch.avatar });
            }),
            mkAct('导出 PNG 角色卡', '', () => {
                void exportCharacterCardPng(host, { avatarUrl: ch.avatar, format: 'png' })
                    .then(() => say(`已导出 ${ch.avatar}`))
                    .catch(err => say(`导出失败：${err?.message || err}`));
            }),
            mkAct('导出 JSON 数据', '', () => {
                void exportCharacterCardPng(host, { avatarUrl: ch.avatar, format: 'json' })
                    .then(() => say(`已导出 JSON`))
                    .catch(err => say(`导出失败：${err?.message || err}`));
            }),
        );

        inspectPane.append(preview, title, fileSub, folderField, metaBox, descBox, btnStack);
    }

    function renderModal() {
        if (!modalOpen || disposed) return;
        ensureInitialClassification();
        const fs = getFs();
        modal.dataset.night = String(nightMode);
        const chars = getCharacters();
        const counts = computeFolderCounts(fs, chars);
        if (explorer.viewId !== ALL_CHARACTERS_VIEW && explorer.viewId !== ROOT_FOLDER_VIEW && !fs.folders.some(f => f.id === explorer.viewId)) {
            explorer.viewId = ROOT_FOLDER_VIEW;
        }
        renderModalHeader(fs, counts);
        renderTreePane(fs, counts);
        renderMainPane(fs, chars, counts);
        renderInspectorPane(fs, chars, counts);
    }

    function openModal(initialFolderId = undefined) {
        if (disposed) return;
        ensureInitialClassification();
        const fs = getFs();
        returnFocus = doc.activeElement;
        if (initialFolderId !== undefined) {
            explorer.viewId = initialFolderId;
        } else {
            explorer.viewId = fs.activeFolderId;
        }
        explorer.inlineDialog = null;
        modalOpen = true;
        modal.hidden = false;
        renderModal();
    }

    function closeModal() {
        if (!modalOpen) return;
        modalOpen = false;
        modal.hidden = true;
        explorer.inlineDialog = null;
        closeQuickMoveMenu();
        try { returnFocus?.focus?.({ preventScroll: true }); } catch { /* ignore */ }
    }

    /* ---------- Global Listeners & Lifecycle ---------- */
    const onGlobalPointerDown = e => {
        if (quickMoveMenu && !quickMoveMenu.contains(e.target) && !e.target?.closest?.('.tct-cfs-card-move-btn')) {
            closeQuickMoveMenu();
        }
    };

    const onGlobalKeyDown = e => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyC') {
            const tag = e.target?.tagName;
            if (tag !== 'INPUT' && tag !== 'TEXTAREA' && !e.target?.isContentEditable) {
                e.preventDefault();
                if (modalOpen) closeModal();
                else openModal();
                return;
            }
        }
        if (e.key === 'Escape') {
            if (quickMoveMenu) {
                e.preventDefault();
                e.stopPropagation();
                closeQuickMoveMenu();
                return;
            }
            if (modalOpen) {
                e.preventDefault();
                e.stopPropagation();
                if (explorer.inlineDialog) {
                    explorer.inlineDialog = null;
                    renderModal();
                } else {
                    closeModal();
                }
            }
        }
    };

    doc.addEventListener('pointerdown', onGlobalPointerDown, true);
    host.addEventListener('keydown', onGlobalKeyDown, true);

    const ctx = getCtx(host);
    const events = ctx?.eventTypes || ctx?.event_types || {};
    const emitter = ctx?.eventSource;
    const cleanups = [];
    const onEvt = (evtName, fn) => {
        if (!evtName || !emitter?.on) return;
        emitter.on(evtName, fn);
        cleanups.push(() => (emitter.removeListener ? emitter.removeListener(evtName, fn) : emitter.off?.(evtName, fn)));
    };

    const handleCharactersLoaded = () => {
        if (disposed) return;
        checkPendingImportedCharacters();
        ensureInitialClassification();
        installNativeEntitiesFilterHook();
        decorateNativeCharacterCards();
        renderSidebar();
        if (modalOpen) renderModal();
    };

    onEvt(events.APP_READY, handleCharactersLoaded);
    onEvt(events.CHARACTER_PAGE_LOADED, () => {
        if (disposed) return;
        checkPendingImportedCharacters();
        ensureInitialClassification();
        decorateNativeCharacterCards();
        renderSidebar();
    });

    const searchBar = doc.getElementById('character_search_bar');
    const onNativeSearchInput = () => {
        host.setTimeout(() => {
            decorateNativeCharacterCards();
        }, 120);
    };
    searchBar?.addEventListener('input', onNativeSearchInput);

    let lastPickerFolderId = ROOT_FOLDER_VIEW;

    function buildPickerExplorer(options = {}) {
        ensureInitialClassification();
        const {
            doc: targetDoc = doc,
            container,
            panel,
            characters: rawChars = getCharacters(),
            currentCharacter = null,
            initialState = null,
            sortModes = [],
            initialSort = 'recent',
            onSaveSort = null,
            sortCharactersFn = list => list,
            renderPortraitFn = null,
            showRowsFn = null,
            onOpenRecent,
            onStartNew,
            onOpenHistory,
            onClosePicker,
            onLayout = null,
        } = options;

        if (!container) return;
        const fs = getFs();
        const validFolder = id => id === ALL_CHARACTERS_VIEW || id === ROOT_FOLDER_VIEW || fs.folders.some(f => f.id === id);

        let intent = initialState?.intent === 'new' ? 'new' : 'open';
        let folderId = initialState?.folderId !== undefined && validFolder(initialState.folderId)
            ? initialState.folderId
            : (validFolder(lastPickerFolderId) ? lastPickerFolderId : ROOT_FOLDER_VIEW);

        const mk = (tag, cls, text) => {
            const node = targetDoc.createElement(tag);
            if (cls) node.className = cls;
            if (text !== undefined) node.textContent = text;
            return node;
        };
        const mkBtn = (text, cls, fn, ariaLabel = '') => {
            const b = mk('button', `tct-button ${cls || ''}`.trim(), text);
            b.type = 'button';
            if (ariaLabel) {
                b.title = ariaLabel;
                b.setAttribute('aria-label', ariaLabel);
            }
            b.addEventListener('click', fn);
            return b;
        };

        container.replaceChildren();

        // 1. Header with segmented mode tabs: [打开对话] | [＋ 新建对话] + [返回]
        const topRow = mk('div', 'tct-row tct-picker-head-row');
        const modeTabs = mk('div', 'tct-picker-intent-tabs');
        const openModeBtn = mkBtn('打开对话', 'tct-picker-intent-btn', () => {
            if (intent === 'open') return;
            intent = 'open';
            syncHeaderState();
            fillList();
        }, '切换到打开对话模式（优先打开最近聊天，也可点右侧新建）');
        const newModeBtn = mkBtn('＋ 新建对话', 'tct-picker-intent-btn', () => {
            if (intent === 'new') return;
            intent = 'new';
            syncHeaderState();
            fillList();
        }, '切换到新建对话模式（点击角色直接新开一局空白对话）');
        modeTabs.append(openModeBtn, newModeBtn);

        const backBtn = mkBtn('返回', '', () => onClosePicker?.(), '返回全部对话列表');
        topRow.append(modeTabs, backBtn);

        // 2. Quick action banner for starting a brand-new chat with the current active character
        const quickCurrentWrap = mk('div', 'tct-picker-current-new-wrap');
        if (currentCharacter?.avatar) {
            const quickCard = mk('div', 'tct-picker-current-card');
            const quickInfo = mk('div', 'tct-picker-current-info');
            if (typeof renderPortraitFn === 'function') {
                quickInfo.append(renderPortraitFn(currentCharacter));
            }
            const quickCopy = mk('div', 'tct-picker-current-copy');
            quickCopy.append(
                mk('strong', 'tct-picker-current-title', `当前角色：${currentCharacter.name || currentCharacter.avatar}`),
                mk('span', 'tct-muted', '保留当前聊天与草稿，另开一局全新开场白标签'),
            );
            quickInfo.append(quickCopy);
            const quickGo = mkBtn('＋ 直接新建对话', 'tct-add tct-picker-current-go', () => {
                onStartNew?.(currentCharacter);
            }, `为「${currentCharacter.name || currentCharacter.avatar}」新建一个空白对话标签`);
            quickCard.append(quickInfo, quickGo);
            quickCurrentWrap.append(quickCard);
        }

        // 3. Folder breadcrumb & view toolbar
        const navWrap = mk('div', 'tct-picker-fs-nav');

        // 4. Search & Sort bar
        const search = mk('input');
        search.id = 'tct-search';
        search.type = 'search';
        search.autocomplete = 'off';
        search.placeholder = '搜索角色或文件夹名称…';
        search.setAttribute('aria-label', '搜索角色或文件夹名称');
        if (initialState?.search) search.value = initialState.search;

        const sort = mk('select');
        sort.id = 'tct-sort';
        sort.setAttribute('aria-label', '角色排序方式');
        for (const [val, labelText] of sortModes) {
            const o = mk('option', '', labelText);
            o.value = val;
            sort.append(o);
        }
        const startSort = initialState?.sort && sortModes.some(([v]) => v === initialState.sort)
            ? initialState.sort
            : initialSort;
        if (sortModes.some(([v]) => v === startSort)) sort.value = startSort;

        const searchBar = mk('div', 'tct-search-bar');
        searchBar.append(search, sort);

        // 5. Folder + Character List container
        const list = mk('div');
        list.id = 'tct-character-list';

        container.append(topRow, quickCurrentWrap, navWrap, searchBar, list);

        function syncHeaderState() {
            openModeBtn.dataset.active = String(intent === 'open');
            newModeBtn.dataset.active = String(intent === 'new');
            openModeBtn.setAttribute('aria-pressed', String(intent === 'open'));
            newModeBtn.setAttribute('aria-pressed', String(intent === 'new'));
            if (panel) {
                panel.dataset.intent = intent;
                panel.setAttribute('aria-label', intent === 'new' ? '新建对话' : '打开对话');
            }
            quickCurrentWrap.dataset.prominent = String(intent === 'new');
        }

        function navigateFolder(nextFolderId) {
            folderId = validFolder(nextFolderId) ? nextFolderId : ROOT_FOLDER_VIEW;
            lastPickerFolderId = folderId;
            if (panel) panel.scrollTop = 0;
            fillList();
        }

        function renderFolderNav(counts) {
            navWrap.replaceChildren();
            const crumbs = mk('div', 'tct-picker-crumbs');

            if (folderId && folderId !== ALL_CHARACTERS_VIEW) {
                const curFolder = fs.folders.find(f => f.id === folderId);
                const upBtn = mkBtn('↑ 上级', 'tct-picker-nav-mini', () => {
                    navigateFolder(curFolder?.parentId || ROOT_FOLDER_VIEW);
                }, '返回上一级文件夹');
                crumbs.append(upBtn);
            }

            const rootBtn = mkBtn(`根目录 (${counts.rootCount})`, 'tct-picker-crumb', () => {
                navigateFolder(ROOT_FOLDER_VIEW);
            });
            rootBtn.dataset.active = String(folderId === ROOT_FOLDER_VIEW);
            crumbs.append(rootBtn);

            if (folderId === ALL_CHARACTERS_VIEW) {
                crumbs.append(mk('span', 'tct-picker-crumb-sep', '/'));
                const flatTag = mk('span', 'tct-picker-crumb', `全部平铺 (${counts.totalCount})`);
                flatTag.dataset.active = 'true';
                crumbs.append(flatTag);
            } else if (folderId) {
                for (const node of getFolderPathChain(fs, folderId)) {
                    crumbs.append(mk('span', 'tct-picker-crumb-sep', '/'));
                    const cBtn = mkBtn(node.name, 'tct-picker-crumb', () => navigateFolder(node.id));
                    cBtn.dataset.active = String(node.id === folderId);
                    crumbs.append(cBtn);
                }
            }

            const tools = mk('div', 'tct-picker-fs-tools');
            const flatToggle = mkBtn(
                folderId === ALL_CHARACTERS_VIEW ? '文件夹视图' : `全部 (${counts.totalCount})`,
                'tct-picker-nav-mini',
                () => navigateFolder(folderId === ALL_CHARACTERS_VIEW ? ROOT_FOLDER_VIEW : ALL_CHARACTERS_VIEW),
                folderId === ALL_CHARACTERS_VIEW ? '切换回文件夹分层浏览' : '平铺展示全部角色卡',
            );
            flatToggle.dataset.active = String(folderId === ALL_CHARACTERS_VIEW);

            const mgrBtn = mkBtn('管理', 'tct-picker-nav-mini', () => {
                onClosePicker?.();
                openModal(folderId);
            }, '打开全屏角色卡文件管理系统 (Alt+C)');

            tools.append(flatToggle, mgrBtn);
            navWrap.append(crumbs, tools);
        }

        function snapshotForHistory() {
            return {
                intent,
                folderId,
                search: search.value,
                sort: sort.value,
                scroll: panel ? panel.scrollTop : 0,
                count: list.querySelectorAll('.tct-character-choice').length,
            };
        }

        let initialBatchCount = initialState?.count;

        function fillList() {
            list.replaceChildren();
            const allChars = (Array.isArray(rawChars) ? rawChars : getCharacters()).filter(c => c?.avatar);
            const counts = computeFolderCounts(fs, allChars);
            renderFolderNav(counts);

            const q = search.value.trim().toLocaleLowerCase();
            const isFlatOrSearching = folderId === ALL_CHARACTERS_VIEW || Boolean(q);

            // Render clickable child folder cards when browsing hierarchically without search text
            let childFolders = [];
            if (!isFlatOrSearching) {
                childFolders = getChildFolders(fs, folderId);
                if (childFolders.length > 0) {
                    const folderList = mk('div', 'tct-picker-folder-list');
                    for (const folder of childFolders) {
                        const recCount = counts.recursive.get(folder.id) || 0;
                        const subCount = getChildFolders(fs, folder.id).length;
                        const fBtn = mk('button', 'tct-button tct-picker-folder-row');
                        fBtn.type = 'button';
                        const icon = createFolderSvg(folder.color);
                        const copy = mk('span', 'tct-picker-folder-copy');
                        copy.append(
                            mk('span', 'tct-picker-folder-title', folder.name),
                            mk('span', 'tct-muted', `${recCount} 个角色${subCount ? ` · ${subCount} 个子文件夹` : ''}`),
                        );
                        const badge = mk('span', 'tct-picker-folder-badge', `${recCount}`);
                        const arrow = mk('span', 'tct-picker-folder-arrow', '▸');
                        arrow.setAttribute('aria-hidden', 'true');
                        fBtn.append(icon, copy, badge, arrow);
                        fBtn.addEventListener('click', () => navigateFolder(folder.id));
                        folderList.append(fBtn);
                    }
                    list.append(folderList);
                }
            }

            // Filter characters:
            // - When searching: search across ALL folders (or within selected folder if user wants,穿透全库 is fastest & shows path)
            // - When browsing folder: show characters directly inside `folderId` (plus `fs.includeSubfolders` if enabled on non-root)
            const matchedChars = allChars.filter(c => {
                const fid = getCharacterFolderId(fs, c.avatar);
                const pathLabel = fid ? getFolderPathLabel(fs, fid, ' / ') : '';
                if (q) {
                    const hay = `${c.name || ''}\n${c.avatar || ''}\n${pathLabel}`.toLocaleLowerCase();
                    return hay.includes(q);
                }
                if (folderId === ALL_CHARACTERS_VIEW) return true;
                const includeSub = Boolean(folderId) && fs.includeSubfolders;
                return matchesFolderView(fs, c.avatar, folderId, { includeSubfolders: includeSub });
            });

            sortCharactersFn(matchedChars, sort.value);

            const buildRow = c => {
                const fid = getCharacterFolderId(fs, c.avatar);
                const pathLabel = fid ? getFolderPathLabel(fs, fid, ' / ') : '根目录未分类';
                const item = mk('div', 'tct-character-choice');
                item.dataset.intent = intent;

                const isNewIntent = intent === 'new';
                const primaryBtn = mkBtn(
                    '',
                    'tct-picker-char-main',
                    () => (isNewIntent ? onStartNew?.(c) : onOpenRecent?.(c)),
                    isNewIntent ? `与「${c.name}」新建空白对话` : `打开「${c.name}」的最近聊天`,
                );
                if (typeof renderPortraitFn === 'function') {
                    primaryBtn.append(renderPortraitFn(c));
                }
                const copy = mk('span', 'tct-character-copy', c.name || c.avatar);
                const subText = isFlatOrSearching || (folderId && fs.includeSubfolders)
                    ? `${pathLabel} · ${isNewIntent ? '点击新建对话' : '最近聊天'}`
                    : (isNewIntent ? '点击直接新建空白对话' : '打开最近聊天');
                copy.append(mk('span', 'tct-muted', subText));
                primaryBtn.append(copy);

                const sideActions = mk('div', 'tct-picker-char-actions');
                if (isNewIntent) {
                    const recentSmall = mkBtn('最近', 'tct-picker-sub-btn', () => onOpenRecent?.(c), `打开「${c.name}」的最近聊天`);
                    sideActions.append(recentSmall);
                } else {
                    const freshBtn = mkBtn('＋ 新建', 'tct-picker-fresh-btn', () => onStartNew?.(c), `与「${c.name}」直接新建一局空白对话`);
                    sideActions.append(freshBtn);
                }

                const historyBtn = mkBtn('历史', 'tct-picker-sub-btn', () => {
                    onOpenHistory?.(c, snapshotForHistory());
                }, `查看「${c.name}」的全部历史对话与分支`);
                const arrow = mk('span', 'tct-history-arrow', '→');
                arrow.setAttribute('aria-hidden', 'true');
                historyBtn.append(arrow);
                sideActions.append(historyBtn);

                item.append(primaryBtn, sideActions);
                return item;
            };

            if (matchedChars.length > 0) {
                if (!isFlatOrSearching && childFolders.length > 0) {
                    list.append(mk('div', 'tct-picker-section-caption', folderId ? '本目录直属角色' : '根目录未分类角色'));
                }
                if (typeof showRowsFn === 'function') {
                    showRowsFn(list, matchedChars, buildRow, initialBatchCount);
                } else {
                    for (const c of matchedChars) list.append(buildRow(c));
                }
            } else if (childFolders.length === 0) {
                list.append(mk('p', 'tct-muted', q ? '没有匹配的角色或文件夹' : '此文件夹下暂无角色卡'));
            }

            initialBatchCount = undefined;
            onLayout?.();
        }

        let searchTimer = 0;
        search.addEventListener('input', () => {
            host.clearTimeout(searchTimer);
            searchTimer = host.setTimeout(() => {
                if (search.isConnected) fillList();
            }, 130);
        });
        sort.addEventListener('change', () => {
            host.clearTimeout(searchTimer);
            onSaveSort?.(sort.value);
            fillList();
        });

        syncHeaderState();
        fillList();
    }
    // Bootstrap immediately if characters already exist
    installNativeEntitiesFilterHook();
    ensureInitialClassification();
    renderSidebar();
    decorateNativeCharacterCards();

    const bootTimer = host.setTimeout(() => {
        if (!disposed) handleCharactersLoaded();
    }, 800);

    return {
        open: openModal,
        close: closeModal,
        isOpen: () => modalOpen,
        theme(isNight) {
            nightMode = Boolean(isNight);
            modal.dataset.night = String(nightMode);
            if (sidebarRoot) sidebarRoot.dataset.night = String(nightMode);
            if (quickMoveMenu) quickMoveMenu.dataset.night = String(nightMode);
        },
        renderPickerView: buildPickerExplorer,
        // Helper API consumed by parallel tab character picker (+ button)
        listPickerOptions(characters = getCharacters()) {
            ensureInitialClassification();
            const fs = getFs();
            const counts = computeFolderCounts(fs, characters);
            return [
                { value: ALL_CHARACTERS_VIEW, label: `全部目录 (${counts.totalCount})` },
                { value: ROOT_FOLDER_VIEW, label: `根目录未分类 (${counts.rootCount})` },
                ...flattenFolderTreeOptions(fs, counts).map(o => ({
                    value: o.id,
                    label: o.label,
                })),
            ];
        },
        matchesPickerFolder(avatar, folderValue) {
            const fs = getFs();
            if (!folderValue || folderValue === ALL_CHARACTERS_VIEW) {
                if (folderValue === ROOT_FOLDER_VIEW) {
                    return matchesFolderView(fs, avatar, ROOT_FOLDER_VIEW, { includeSubfolders: false });
                }
                return true;
            }
            return matchesFolderView(fs, avatar, folderValue, { includeSubfolders: true });
        },
        dispose() {
            disposed = true;
            host.clearTimeout(bootTimer);
            host.clearTimeout(decorateTimer);
            closeQuickMoveMenu();
            charDomObserver?.disconnect();
            charDomObserver = null;
            doc.removeEventListener('pointerdown', onGlobalPointerDown, true);
            host.removeEventListener('keydown', onGlobalKeyDown, true);
            searchBar?.removeEventListener('input', onNativeSearchInput);
            for (const fn of cleanups) fn();
            const ef = getEntitiesFilter();
            if (ef?.filterFunctions?.tctCharacterFs) {
                delete ef.filterFunctions.tctCharacterFs;
                ef.setFilterData?.(FILTER_KEY, '', true);
            }
            doc.getElementById('tct-cfs-bar-btn')?.remove();
            sidebarRoot?.remove();
            modal.remove();
        },
    };
}
