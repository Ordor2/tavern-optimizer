/* 酒馆优化 1.2.0 · SillyTavern / Luker 单页面后台生成。
 * 保留原生请求、WebSocket 通道与服务端任务，分离前台读取和后台接收。
 * 写回使用宿主聊天接口，切回对话时补齐原生消息处理。 */
import { createSessionTabs, newChatName, showCharacterRows } from './session-tabs.js';
import { createChatLibrary, createSessionFilter, elapsedTime } from './chat-library.js';

import { createTabPanel } from './panel.js';
import { createLukerDelivery, readLukerWriteAck, rememberDeliveryHeaders } from './luker.js';
const VERSION = '1.2.0';
const KEY = '__TAVERN_OPTIMIZER__';

const STORE_LIMIT = 1500000;
const GEN_URL = /\/api\/(?:backends\/(?:chat-completions|text-completions|kobold)\/generate|novelai\/generate(?:-stream)?)(?:[?#]|$)/;
const TYPES = ['normal', 'regenerate', 'swipe', 'continue'];
const NULL_BODY = [101, 204, 205, 304];

// ---------------------------------------------------------------------------
// 响应解析：只用于面板预览、复制文本，以及接口类型改变后的兜底转码。
// 正常切回时直接回放原始字节，由酒馆自己解析。
// ---------------------------------------------------------------------------
const asText = value => typeof value === 'string' ? value
    : Array.isArray(value) ? value.map(part => typeof part === 'string' ? part : (part?.type === 'text' || part?.text) && !part.thought ? part.text || '' : '').join('') : '';
// 工具参数可能就是预设的完整回复。只辨认结构，不解析、执行或拼接参数。
const hasCalls = message => Array.isArray(message?.tool_calls) && message.tool_calls.length > 0;
const hasFunctionPart = parts => Array.isArray(parts) && parts.some(part => part?.functionCall);
function pick(data, out) {
    if (!data || typeof data !== 'object') return;
    if (data.error) out.apiError = true;
    if ((Array.isArray(data.choices) && data.choices.some(c => hasCalls(c?.delta) || hasCalls(c?.message)))
        || data.content_block?.type === 'tool_use' || (Array.isArray(data.content) && data.content.some(p => p?.type === 'tool_use'))
        || hasCalls(data.message) || (data.type === 'tool-call-start' && data.delta?.message)
        || hasFunctionPart(data.responseContent?.parts)
        || (Array.isArray(data.candidates) && data.candidates.some(c => hasFunctionPart(c?.content?.parts)))) {
        out.tools = true;
    }
    const choice = data.choices?.[0];
    const parts = data.candidates?.[0]?.content?.parts;
    out.text += asText(choice?.delta?.content ?? choice?.message?.content ?? choice?.text)
        || (typeof data.delta?.text === 'string' ? data.delta.text : '')
        || (Array.isArray(parts) ? parts.filter(p => !p.thought).map(p => p.text || '').join('') : '')
        || (Array.isArray(data.content) ? data.content.filter(p => p?.type === 'text').map(p => p.text || '').join('') : '')
        || asText(data.results?.[0]?.text ?? data.token ?? data.output ?? data.response ?? (typeof data.content === 'string' ? data.content : ''))
        || (typeof data.text === 'string' ? data.text : '');
    out.reasoning += asText(choice?.delta?.reasoning_content ?? choice?.delta?.reasoning ?? choice?.message?.reasoning_content ?? choice?.message?.reasoning)
        || (typeof data.delta?.thinking === 'string' ? data.delta.thinking : '')
        || (Array.isArray(parts) ? parts.filter(p => p.thought).map(p => p.text || '').join('') : '');
}
function parseBody(body) {
    const out = { text: '', reasoning: '' };
    if (/^\s*[[{"]/.test(body)) {
        try { const data = JSON.parse(body); if (typeof data === 'string') out.text = data; else pick(data, out); return out; } catch { /* 可能是被截断的流 */ }
    }
    for (const line of body.split(/\r?\n/)) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try { pick(JSON.parse(payload), out); } catch { /* 不完整的最后一行 */ }
    }
    return out;
}
// 同时带上各家接口的字段，酒馆按当前接口类型取其中一种。
function reencode({ text, reasoning }, stream) {
    if (!stream) {
        return JSON.stringify({
            choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: text, ...(reasoning ? { reasoning_content: reasoning } : {}) }, text }],
            content: [{ type: 'text', text }], results: [{ text }], output: text,
        });
    }
    const chunk = (t, r) => 'data: ' + JSON.stringify({
        type: 'content_block_delta', token: t,
        choices: [{ index: 0, text: t, delta: { content: t, ...(r ? { reasoning_content: r } : {}) } }],
        delta: r ? { type: 'thinking_delta', thinking: r } : { type: 'text_delta', text: t },
        candidates: [{ content: { parts: [r ? { text: r, thought: true } : { text: t }] } }],
    }) + '\n\n';
    return (reasoning ? chunk('', reasoning) : '') + chunk(text, '') + 'data: [DONE]\n\n';
}
function signature(input, init) {
    let path = '';
    try { path = new URL(typeof input === 'string' ? input : input.url, location.href).pathname; } catch { /* keep empty */ }
    const sig = { path, src: '', stream: false };
    try {
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
        if (body) {
            sig.src = String(body.chat_completion_source || body.api_type || '');
            sig.type = typeof body.type === 'string' ? body.type : '';
            sig.stream = body.stream === true || body.streaming === true;
            sig.model = typeof body.model === 'string' ? body.model : '';
            const id = body.luker_generation?.job_id;
            if (typeof id === 'string' && /^[a-z0-9._:-]{1,160}$/i.test(id)) sig.generationId = id;
        }
    } catch { /* 非 JSON 请求体按原样处理 */ }
    if (/generate-stream/.test(path)) sig.stream = true;
    return sig;
}
// ----- 纯函数：排序、时间解析、回车发送判断 -----
function chatTimestamp(value) {
    if (value == null || value === '') return 0;
    const number = Number(value);
    let time = Number.isFinite(number) ? number : Date.parse(value);
    // 酒馆旧格式“June 1, 2024 3:04pm”：上下午前补空格后才能解析。
    if (!Number.isFinite(time) && typeof value === 'string') time = Date.parse(value.replace(/(\d)\s*([ap]m)\s*$/i, '$1 $2'));
    return Number.isFinite(time) && time > 0 ? time : 0;
}
// 聊天记录的时间：先看最后一条消息的时间，解析不了再看文件名里的“2024-6-1@15h04m05s”。
function historyTime(chat) {
    const time = chatTimestamp(chat?.last_mes);
    if (time) return time;
    const m = /(\d{4})-(\d{1,2})-(\d{1,2})\s*@\s*(\d{1,2})h\s*(\d{1,2})m\s*(\d{1,2})s/.exec(String(chat?.file_name || ''));
    return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : 0;
}
const SORT_MODES = [['recent', '最近'], ['newest', '最新'], ['fav', '收藏'], ['most-chat', '最多聊天'], ['least-chat', '最少聊天']];
const isFav = c => c?.fav === true || c?.fav === 'true';
// 每次筛选只算一遍排序键；相同时按最近聊天排，保证结果稳定。
function sortCharacters(characters, mode) {
    const keys = new Map();
    for (const c of characters) {
        const recent = chatTimestamp(c.date_last_chat), size = Number(c.chat_size) || 0;
        const main = mode === 'newest' ? chatTimestamp(c.date_added) || chatTimestamp(c.create_date)
            : mode === 'fav' ? (isFav(c) ? 1 : 0) : mode === 'most-chat' ? size : mode === 'least-chat' ? -size : recent;
        keys.set(c, [main, recent]);
    }
    return characters.sort((a, b) => { const x = keys.get(a), y = keys.get(b); return (y[0] - x[0]) || (y[1] - x[1]); });
}
// 与酒馆 send_on_enter 一致：-1 关闭、0 自动（手机上回车换行）、1 总是发送。Ctrl/Alt+回车是酒馆别的快捷键，不算发送。
function enterSends(event, mode, mobile) {
    if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.altKey || event.isComposing) return false;
    if (mode == null || mode === '') return !mobile;
    const value = Number(mode);
    return value === 1 ? true : value === 0 ? !mobile : false;
}

export function start({ settings, save, installProfiles, nativeBusy, nativeSaving, nativeCore, regexEngine, account }) {
    const STORE = 'tavern-optimizer.jobs.v1.' + account;
    const host = window, doc = document;
    if (host[KEY]) return host[KEY];
    const ctx = () => host.SillyTavern.getContext();
    const emitter = ctx().eventSource;
    const events = ctx().eventTypes || ctx().event_types || {};
    const teardown = [];
    const encoder = new TextEncoder();
    let disposed = false;
    const timers = new Set(), sleepResolvers = new Set();
    function later(fn, ms = 0) {
        if (disposed) return null;
        const id = host.setTimeout(() => { timers.delete(id); if (!disposed) fn(); }, ms);
        timers.add(id); return id;
    }
    function cancelLater(id) { host.clearTimeout(id); timers.delete(id); }
    const delay = ms => new Promise(resolve => {
        if (disposed) { resolve(); return; }
        sleepResolvers.add(resolve);
        later(() => { sleepResolvers.delete(resolve); resolve(); }, ms);
    });
    async function waitFor(test, timeout, step = 50) {
        const end = Date.now() + timeout;
        while (!disposed && Date.now() < end) { if (test()) return true; await delay(step); }
        return !disposed && test();
    }



    // ----- 状态 -----
    const sessions = new Map();   // key -> { key, avatar, name, chatId, job, unread, touched }
    const jobs = new Map();       // id  -> job
    let curKey = null;
    let gen = null;               // 最近一次原生生成的类型与所在对话
    let quietPending = 0;
    let armed = null;             // 下一条生成请求由本扩展接管
    let replayArm = null;         // 切回后等待原生流程发起的那次请求
    let switching = false, switchingTo = null, pendingSwitch = null, deferredSwitch = null, reattachBusy = false, reattachTimer = null;
    let profile = null;
    // 并行开关：关闭时本扩展不接管任何请求、不建会话、不动草稿和滚动，就是普通聊天。
    const isOn = () => settings.parallelEnabled === true;
    let switchingSince = 0;
    let building = null;          // 原生生成已开始、请求尚未发出
    let dryActiveUntil = 0, sendIntent = null;
    const sendWait = () => sendIntent && sendIntent.key === current().key ? Math.max(0, sendIntent.until - Date.now()) : 0;
    const finalizedMessages = new WeakSet();
    const nativeSaveFailures = new Map();
    const nativeSaveChains = new Map(), nativeSaveSequence = new Map();
    const drafts = new Map();                       // 每个会话各自的未发送草稿
    let storageStatus = { state: 'empty', omitted: 0 };
    // 后台写入聊天文件
    let bgBlocked = null;                      // 本次页面内判定“这台宿主不支持后台写入”的原因
    let bgChain = Promise.resolve(), bgActive = 0, bgFailures = 0, bgWriter = null;
    let hideTimer = null;
    let chatSeenAt = 0;                        // 最近一次发现“当前聊天变了”的时间
    let navIntentAt = 0;                       // 最近一次点了聊天区以外的地方（可能是在换聊天）
    const hideStyle = document.createElement('style');
    hideStyle.id = 'tct-pending-reply-style';
    document.head.append(hideStyle);

    // ----- 诊断记录：只记步骤、状态和报错位置，不记聊天内容、角色名或密钥 -----
    const startedAt = Date.now();
    const logs = [], errors = [];
    const ids = new Map();
    const sid = key => { if (!key) return '-'; if (!ids.has(key)) ids.set(key, 'S' + (ids.size + 1)); return ids.get(key); };
    function log(step, detail) {
        logs.push(detail === undefined ? [Date.now() - startedAt, step] : [Date.now() - startedAt, step, detail]);
        if (logs.length > 150) logs.shift();
    }
    function logError(where, error) {
        const stack = String(error?.stack || '').split('\n').slice(1, 4).map(line => line.trim().replace(/https?:\/\/[^/]+\//g, '').slice(0, 120));
        errors.push({ at: Date.now() - startedAt, where, name: String(error?.name || 'Error'), message: String(error?.message || error).slice(0, 200), stack });
        if (errors.length > 12) errors.shift();
        log('error', where);
    }
    const onWindowError = event => { if (/tavern-optimizer|single-page\.js|parallel|runtime(-low-memory)?\.js/i.test(String(event.filename || event.error?.stack || ''))) logError('window', event.error || event.message); };
    // ST's click handler rethrows the abort of the foreground reader. Consume
    // only our own handoff signal, never a real failure from the background job.
    const handoffAborts = new WeakSet();
    const onRejection = event => {
        if (handoffAborts.has(event.reason)) { event.preventDefault(); return; }
        if (/single-page\.js|runtime(-low-memory)?\.js|character-profiles\.js/.test(String(event.reason?.stack || ''))) logError('promise', event.reason);
    };
    host.addEventListener('error', onWindowError);
    host.addEventListener('unhandledrejection', onRejection);
    teardown.push(() => { host.removeEventListener('error', onWindowError); host.removeEventListener('unhandledrejection', onRejection); });
    const withTimeout = (promise, ms, label) => {
        let timer;
        return Promise.race([Promise.resolve(promise), new Promise((_, reject) => { timer = later(() => reject(new Error(label + '超时')), ms); })])
            .finally(() => cancelLater(timer));
    };

    function on(name, fn, first = false) {
        if (!name || !emitter?.on) return;
        if (first && emitter.makeFirst) emitter.makeFirst(name, fn);
        else emitter.on(name, fn);
        teardown.push(() => emitter.removeListener ? emitter.removeListener(name, fn) : emitter.off?.(name, fn));
    }
    function current() {
        try {
            const c = ctx();
            if (c.groupId) return { key: null, group: true };
            const character = c.characters?.[c.characterId];
            const rawChatId = c.chatId ?? c.getCurrentChatId?.();
            const chatId = rawChatId ? String(rawChatId).replace(/\.jsonl$/i, '') : '';
            if (!character?.avatar || !chatId) return { key: null };
            return { key: `${character.avatar}\n${chatId}`, avatar: character.avatar, name: character.name, chatId };
        } catch { return { key: null }; }
    }
    // 酒馆自己的“正在生成”标志。发出消息到请求真正发出之间（组装提示词，手机上可能好几秒）
    // 界面上还看不出在生成，但酒馆此时会拒绝切换聊天，所以必须读这个标志而不是只看停止按钮。
    function pressFlag() {
        try { const value = nativeBusy?.(); return typeof value === 'boolean' ? value : null; } catch { return null; }
    }
    function domGenerating() {
        if (doc.body.dataset.generating === 'true') return true;
        const stop = doc.getElementById('mes_stop');
        return !!stop && host.getComputedStyle(stop).display !== 'none';
    }
    // 生成已开始但酒馆的忙碌标志还没立起来（它要先跑事件、连通性检查），这一小段也算忙。
    const hasGenerationLease = () => !!ctx().activityGuard?.list?.().some(item => item.source === 'core:generation');
    function buildingNow() {
        if (!building) return false;
        const age = Date.now() - building.since, flag = pressFlag();
        const preparing = building.starting || building.checking;
        const valid = hasGenerationLease() || (flag === true || preparing ? age < 120000
            : flag === false ? Date.now() - (building.readyAt || building.since) < 3000 : age < 20000);
        if (!valid) building = null;
        return valid;
    }
    const isGenerating = () => pressFlag() === true || domGenerating() || buildingNow();
    function unstick(reason) {
        log('unstick', { reason, ...genState() });
        try { ctx().stopGeneration(); } catch { /* ignore */ }
        try { ctx().activateSendButtons?.(); } catch { /* ignore */ }
    }
    function genState() {
        const stop = doc.getElementById('mes_stop');
        return { press: pressFlag(), building: building ? Date.now() - building.since : null, gen: doc.body.dataset.generating ?? null, stop: stop ? host.getComputedStyle(stop).display : 'missing', swiping: doc.body.dataset.swiping ?? null };
    }
    // 滑动生成被中断后，酒馆还要把滑动状态收尾；这期间不能切换聊天。
    const isSwiping = () => doc.body.dataset.swiping === 'true';
    // Some hosts release the send button before streamed-message hooks and the
    // final save finish. The processor is cleared only after those steps return.
    // 流式中途出错时酒馆把处理器标为 isStopped，之后不再清空（直到下一次生成）：不能当作仍在收尾。
    const nativeStream = () => { try { const p = ctx().streamingProcessor; return p && !(p.isStopped && pressFlag() !== true) ? p : null; } catch { return null; } };
    function foregroundJob() {
        const job = sessions.get(current().key)?.job;
        return job?.attached ? job : null;
    }
    function ensureSession(info) {
        let session = sessions.get(info.key);
        if (!session) {
            session = { key: info.key, avatar: info.avatar, name: info.name, chatId: info.chatId, job: null, unread: false, touched: 0 };
            sessions.set(info.key, session);
            log('session:add', { s: sid(info.key), total: sessions.size });
        }
        session.name = info.name || session.name; session.touched = Date.now();
        return session;
    }
    // 通知中的序号与标签顺序一致。
    function cardLabel(key, name) {
        const index = [...sessions.keys()].indexOf(key);
        return `${index >= 0 ? `标签 ${index + 1} ` : ''}「${name || sessions.get(key)?.name || '角色'}」`;
    }
    // A new one-message history is still a distinct chat. Only a real rename
    // should replace an existing tab and carry over its draft/reading position.
    on(events.CHAT_RENAMED, ({ avatarId, groupId, oldFileName, newFileName } = {}) => {
        if (!isOn() || !avatarId || groupId || !oldFileName || !newFileName) return;
        const oldKey = avatarId + '\n' + oldFileName.replace(/\.jsonl$/i, '');
        const chatId = newFileName.replace(/\.jsonl$/i, '');
        const key = avatarId + '\n' + chatId;
        const old = sessions.get(oldKey);
        if (!old || oldKey === key || old.job || nativeSaveChains.has(oldKey) || nativeSaveFailures.has(oldKey)) return;
        const previous = [...sessions.entries()];
        sessions.clear();
        for (const [id, value] of previous) {
            if (id === oldKey) sessions.set(key, { ...old, key, chatId });
            else if (id !== key) sessions.set(id, value);
        }
        for (const map of [drafts, readings]) if (map.has(oldKey)) { map.set(key, map.get(oldKey)); map.delete(oldKey); }
        syncCurrent(); queueRender();
    });
    function syncCurrent() {
        const info = current();
        curKey = info.key;
        // 切换途中酒馆可能先短暂打开该角色的另一份聊天，那不是用户要的会话，不建卡。
        if (info.key && !switching && isOn()) {
            const here = ensureSession(info);
            if (!here.job) here.unread = false;
        }
    }

    // ----- 后台任务 -----
    // Decode only newly received chunks. Previously every preview copied the
    // entire byte buffer and reparsed the entire stream once per second.
    function bodyText(job) {
        job.bodyDecoder ||= new TextDecoder();
        job.bodyChunkIndex ||= 0;
        job.decoded ||= '';
        while (job.bodyChunkIndex < job.chunks.length) {
            job.decoded += job.bodyDecoder.decode(job.chunks[job.bodyChunkIndex++], { stream: true });
        }
        if (job.status !== 'running' && !job.bodyFlushed) {
            job.decoded += job.bodyDecoder.decode(); job.bodyFlushed = true;
        }
        return job.decoded;
    }
    const wholeBody = job => job.previewFormat === 'json' || (!job.sig?.stream && !/event-stream/i.test(job.head?.type || ''));
    function parsed(job) {
        if (job.head?.status >= 400) return { text: '', reasoning: '' };
        if (!job.previewFormat && job.chunks.length) {
            const first = new TextDecoder().decode(job.chunks[0]).trimStart();
            if (first) job.previewFormat = /^[[{"]/.test(first) ? 'json' : 'stream';
        }
        if (wholeBody(job)) {
            // 非流式回复在收完前是半截 JSON，解析不出内容；收完再整体解析一次，避免每秒全量重解码。
            if (job.status === 'running') return job.parsed || { text: '', reasoning: '' };
            if (job.parsedAt !== job.bytes || !job.parsed) { job.parsed = parseBody(bodyText(job)); job.parsedAt = job.bytes; }
            return job.parsed;
        }
        const state = job.previewState ||= { decoder: new TextDecoder(), index: 0, pending: '', out: { text: '', reasoning: '' } };
        const consume = line => {
            if (!line.startsWith('data:')) return;
            const payload = line.slice(5).trim();
            if (!payload || payload === '[DONE]') return;
            try { pick(JSON.parse(payload), state.out); } catch { /* incomplete/malformed event */ }
        };
        while (state.index < job.chunks.length) {
            state.pending += state.decoder.decode(job.chunks[state.index++], { stream: true });
            // 按偏移扫描，最后只切一次，避免大块数据时反复复制字符串造成卡顿。
            let start = 0, end;
            while ((end = state.pending.indexOf('\n', start)) >= 0) {
                consume(state.pending.slice(start, end).replace(/\r$/, ''));
                start = end + 1;
            }
            if (start) state.pending = state.pending.slice(start);
        }
        if (job.status !== 'running' && !state.flushed) {
            state.pending += state.decoder.decode(); consume(state.pending); state.pending = ''; state.flushed = true;
        }
        if (job.status !== 'running' && !state.out.text && !state.out.reasoning) {
            const body = bodyText(job);
            if (/^\s*[[{"]/.test(body)) return job.parsed ||= parseBody(body);
        }
        return state.out;
    }
    const needsNative = job => !!job.bytes && !!parsed(job).tools;
    // 这次后台请求是否以失败告终。酒馆的后端常把上游错误包成“HTTP 200 + error 字段”，所以不能只看状态码。
    function jobError(job) {
        if (!job || job.status === 'running') return null;
        if (job.failure) return String(job.failure.message || job.failure).slice(0, 160) || '请求失败';
        if (job.head?.status >= 400) return `HTTP ${job.head.status}`;
        if (job.errorChecked === job.bytes) return job.errorText;
        let text = null;
        try {
            const body = bodyText(job);
            // TauriTavern 把上游错误包装成一条正文为“[API 错误]…”的普通回复，用它特有的 id 识别。
            if (/"id"\s*:\s*"tauritavern-error/.test(body.slice(0, 600))) {
                text = String(parsed(job).text || '').replace(/^\s*\[[^\]]*\]\s*/, '').slice(0, 160) || '接口返回了错误';
            } else if (/^\s*\{/.test(body)) {
                const data = JSON.parse(body);
                if (data?.error) text = String(data.error?.message || data.message || data.response || (typeof data.error === 'string' ? data.error : '') || '接口返回了错误').slice(0, 160);
            }
            if (!text && job.bytes > 0) {
                const got = parsed(job);
                if (got.apiError) text = '接口返回了错误';
                else if (got.tools && job.truncated) text = '工具调用传输中断';
                else if (!got.text && !got.reasoning && !got.tools) text = '接口没有返回内容';
            }
        } catch { /* 解析不了就当作正常内容交给原生流程 */ }
        job.errorChecked = job.bytes; job.errorText = text;
        return text;
    }
    // 本机备份合并写入：短时间内多次变化只序列化一次；页面隐藏/关闭前立即写完。
    let persistTimer = null;
    function persist() {
        if (persistTimer !== null || disposed) { if (disposed) flushPersist(); return; }
        persistTimer = later(flushPersist, 100);
    }
    function flushPersist() {
        if (persistTimer !== null) { cancelLater(persistTimer); persistTimer = null; }
        const list = [];
        let size = 0, omitted = 0;
        try {
            for (const job of jobs.values()) {
                if ((job.attached && !job.saveFailed && !job.awaitingNativeSave) || job.status === 'running' || !job.head) continue;
                // 已经写进聊天文件的回复不必再在本机存一份全文，只留一条记录用来显示“待查看”。
                const body = job.bgWritten ? '' : bodyText(job);
                if (size + body.length > STORE_LIMIT) { omitted++; continue; }
                size += body.length;
                list.push({ id: job.id, key: job.key, avatar: job.avatar, name: job.name, chatId: job.chatId, type: job.type, sig: job.sig,
                    bgUnconfirmed: !!job.bgUnconfirmed,
                    head: job.head, created: job.created, saveFailed: !!job.saveFailed, awaitingNativeSave: !!job.awaitingNativeSave, baseLength: job.baseLength, cont: job.bgWritten ? null : job.cont, regenOld: job.regenOld, swipeIndex: job.swipeIndex, finishedAt: job.finishedAt, truncated: !!job.truncated, bgWritten: !!job.bgWritten, bgIndex: job.bgIndex, startedAt: job.startedAt, body });
            }
            if (list.length) host.localStorage.setItem(STORE, JSON.stringify(list));
            else host.localStorage.removeItem(STORE);
            storageStatus = { state: omitted ? 'limited' : list.length ? 'saved' : 'empty', omitted };
        } catch {
            // 写不下（配额满）：旧列表绝不能留着，否则刷新后会把已处理的回复再写一遍。
            // 先清掉，再从最新的开始逐条放回，放不下的不存。
            let kept = [];
            try { host.localStorage.removeItem(STORE); } catch { /* ignore */ }
            try {
                list.sort((a, b) => (b.finishedAt || 0) - (a.finishedAt || 0));
                for (const item of list) {
                    try { host.localStorage.setItem(STORE, JSON.stringify([...kept, item])); kept.push(item); } catch { /* 这条放不下 */ }
                }
                if (!kept.length) host.localStorage.removeItem(STORE);
            } catch { kept = []; }
            storageStatus = kept.length ? { state: 'limited', omitted: omitted + list.length - kept.length } : { state: 'failed', omitted: 0 };
        }
        // Keep this warning in the panel so a completion toast cannot hide it.
        if (storageStatus.state === 'limited' || storageStatus.state === 'failed') queueRender();
    }
    const flushHidden = () => { if (doc.hidden && persistTimer !== null) flushPersist(); };
    const flushNow = () => { if (persistTimer !== null) flushPersist(); };
    host.addEventListener('pagehide', flushNow);
    host.addEventListener('beforeunload', flushNow);
    doc.addEventListener('visibilitychange', flushHidden);
    teardown.push(() => { host.removeEventListener('pagehide', flushNow); host.removeEventListener('beforeunload', flushNow); doc.removeEventListener('visibilitychange', flushHidden); flushNow(); });
    function restore() {
        try {
            const list = JSON.parse(host.localStorage.getItem(STORE) || '[]');
            for (const item of Array.isArray(list) ? list : []) {
                if (!item?.id || !item.key || !item.head || typeof item.body !== 'string' || jobs.has(item.id) || sessions.has(item.key)) continue;
                const chunk = encoder.encode(item.body);
                const job = { ...item, status: 'done', chunks: [chunk], bytes: chunk.byteLength, attached: false, detaching: false, front: null, ac: new AbortController(), restored: true };
                delete job.body;
                jobs.set(job.id, job);
                sessions.set(job.key, { key: job.key, avatar: job.avatar, name: job.name, chatId: job.chatId, job, unread: true, touched: job.finishedAt || 0 });
            }
        } catch { /* 损坏的记录直接忽略 */ }
    }
    function drop(job, { abort = false } = {}) {
        if (abort && job.status === 'running') { job.status = 'stopped'; try { job.ac.abort(); } catch { /* already finished */ } }
        jobs.delete(job.id);
        const session = sessions.get(job.key);
        if (session?.job === job) { session.job = null; session.unread = false; }
        if (replayArm?.job === job) releaseReplay();
        // 删除必须立刻落盘：旧记录多留一刻，刷新后就可能把已处理的回复再写一遍。
        flushPersist(); queueRender();
    }
    // 前台已接回、已收完且确认保存过的任务才算处理完；保存失败或等待保存的必须留着。
    const handled = job => job.attached && !job.detaching && !job.pendingDetach && job.status !== 'running' && !job.saveFailed && !job.awaitingNativeSave;
    function settle() {
        if (isGenerating() || hasGenerationLease() || nativeStream() || nativeSaving?.() === true) return;
        for (const job of [...jobs.values()]) if (handled(job)) drop(job);
    }
    function finish(job, error) {
        if (job.status === 'running') job.status = 'done';
        job.finishedAt = Date.now();
        log('job:finish', { s: sid(job.key), status: job.status, http: job.head?.status ?? null, bytes: job.bytes, attached: job.attached, tools: !job.attached && needsNative(job), error: error ? String(error.name || 'Error') : null });
        const front = job.front; job.front = null;
        if (front) { try { error ? front.error(error) : front.close(); } catch { /* 原生端已取消读取 */ } }
        if (error && !job.head) { job.failure = error; job.onFail?.(error); }
        else if (error) job.truncated = true;
        if (disposed) return;
        if (job.saveFailed) persist();
        if (job.status === 'stopped' && !job.keepPartial) { drop(job); return; }
        if (!job.attached && !job.detaching) announce(job);
        queueRender(); later(settle, 300);
    }
    function announce(job) {
        const session = sessions.get(job.key);
        if (!session || session.job !== job) return;
        persist();
        if (job.key === curKey && !switching) { if (doc.hidden) completionAlert(job); scheduleReattach(50); return; }
        session.unread = true;
        pumpBgWrites();
        if (switching) return;
        completionSound();
        completionAlert(job);
        const label = cardLabel(job.key, job.name);
        notify(jobError(job) ? `${label} 的后台生成失败，切回可查看原因。`
            : needsNative(job) ? `${label} 已收到工具调用，请切回处理。` : `${label} 的回复已完成，可以切回查看。`);
    }
    function pump(job, request) {
        request.then(async response => {
            rememberDeliveryHeaders(job, response);
            job.head = { status: response.status, statusText: response.statusText, type: response.headers.get('content-type') || 'application/json' };
            job.onHead?.();
            const add = value => {
                if (!value?.byteLength || job.status !== 'running') return;
                job.chunks.push(value); job.bytes += value.byteLength;
                if (job.front) { try { job.front.enqueue(value.slice()); } catch { job.front = null; } }
            };
            if (NULL_BODY.includes(response.status)) { /* no body */ }
            else if (response.body?.getReader) {
                const reader = response.body.getReader();
                for (;;) { const { done, value } = await reader.read(); if (done) break; add(value); }
            } else add(new Uint8Array(await response.arrayBuffer()));
            finish(job);
        }).catch(error => finish(job, error));
    }
    function buildResponse(job, bytes = null) {
        const head = job.head;
        const init = { status: head.status >= 200 && head.status <= 599 ? head.status : 200, statusText: head.statusText || '', headers: { ...job.deliveryHeaders, 'Content-Type': bytes ? (job.replaySig?.stream ? 'text/event-stream' : 'application/json') : head.type } };
        if (NULL_BODY.includes(init.status)) return new host.Response(null, init);
        if (bytes) return new host.Response(bytes, { ...init, status: 200 });
        let controller;
        const body = new host.ReadableStream({
            start(c) {
                controller = c;
                for (const chunk of job.chunks) c.enqueue(chunk.slice());
                if (job.status !== 'running') c.close(); else job.front = c;
            },
            cancel() { if (job.front === controller) job.front = null; },
        });
        return new host.Response(body, init);
    }
    // 交给酒馆的那一端：它的中止信号只在“不是转入后台”时才真正取消网络请求。
    function serve(job, signal, makeResponse) {
        job.readerSignal = signal;
        return new Promise((resolve, reject) => {
            let settled = false;
            let transferred = false;
            function deliverResponse(response) {
                if (host.Luker && (job.replaySig || job.sig).stream) {
                    // Presets may buffer SSE with text() before returning the
                    // Response to Luker. End only that detached reader cleanly.
                    // A rejected wrapper would be remapped by withRetry to an
                    // unrelated AbortError. Direct streaming readers still
                    // receive our abort, and real failures must pass through.
                    const read = response.text.bind(response);
                    response.text = async () => {
                        try { return await read(); }
                        catch (error) {
                            if (transferred) return 'data: [DONE]\n\n';
                            throw error;
                        }
                    };
                }
                resolve(response);
            }
            const onAbort = () => {
                signal?.removeEventListener('abort', onAbort);
                if (job.releaseReader !== onAbort) return;
                job.releaseReader = null;
                transferred = job.detaching;
                const userStop = !job.detaching;
                if (userStop && job.status === 'running') {
                    job.keepPartial = job.bytes > 0; job.awaitingNativeSave = job.keepPartial;
                    job.status = 'stopped'; try { job.ac.abort(); } catch { /* ignore */ }
                }
                // 回放一份早已收完的回复时用户点了停止：完整原文不能丢，改为留在面板里待处理。
                const replayStop = userStop && !!job.replaySig && job.status !== 'running' && !job.keepPartial && jobs.has(job.id);
                const front = job.front; job.front = null;
                const error = new host.DOMException('The operation was aborted.', 'AbortError');
                if (job.detaching) handoffAborts.add(error);
                try { front?.error(error); } catch { /* already closed */ }
                if (!settled) {
                    settled = true;
                    if (job.detaching && host.Luker) {
                        // Luker's request retry layer replaces an aborted
                        // fetch rejection with a new, unowned AbortError.
                        // End the foreground reader in the same way as after
                        // the first chunk, leaving the live WS stream intact.
                        const body = new host.ReadableStream({ start(reader) { reader.error(error); } });
                        const stream = (job.replaySig || job.sig).stream;
                        const type = stream ? 'text/event-stream' : 'application/json';
                        const response = new host.Response(body, { headers: { 'Content-Type': type } });
                        // Chromium can turn an errored stream into a generic
                        // TypeError in Response.json(). Keep the original
                        // abort identity on this detached consumer only.
                        if (!stream) response.json = response.text = () => Promise.reject(error);
                        deliverResponse(response);
                    } else reject(error);
                }
                if (replayStop) keepStoppedReplay(job);
                else if (userStop) { later(() => { if (jobs.has(job.id) && job.status !== 'running' && !job.keepPartial) drop(job); }, 0); }
            };
            job.releaseReader = onAbort;
            if (signal?.aborted) { onAbort(); return; }
            signal?.addEventListener('abort', onAbort);
            const deliver = () => {
                if (settled) return;
                settled = true;
                try { deliverResponse(makeResponse()); } catch (error) { reject(error); }
            };
            job.onFail = error => { if (!settled) { settled = true; reject(error); } };
            if (job.failure && !job.head) { job.onFail(job.failure); return; }
            job.onHead = deliver;
            if (job.head) deliver();
        });
    }
    // 标成“未自动写入”：不再自动接回（不会循环），面板里可复制、写入或丢弃。
    function keepStoppedReplay(job) {
        job.attached = false; job.replaySig = null; job.mismatch = true;
        const session = sessions.get(job.key); if (session?.job === job) session.unread = true;
        log('replay:stopped-kept', { s: sid(job.key) });
        persist(); queueRender();
    }
    function intercept(arm, input, init, sig) {
        const signal = init?.signal || (typeof input === 'object' ? input.signal : null);
        log(arm.replay ? 'fetch:replay' : 'fetch:track', { src: sig.src, stream: sig.stream, builtMs: building ? Date.now() - building.since : null });
        building = null; gen = null; sendIntent = null;
        if (arm.replay) return replay(arm.replay, sig, signal);
        // The host has already built this request. Validate ownership/readiness
        // without changing the settings used to construct its body.
        try { profile?.prepareSend?.({ stage: 'request' }); } catch (error) { building = null; throw error; }
        for (const old of [...jobs.values()]) if (handled(old)) drop(old);
        const info = arm.gen.info;
        if (current().key !== info.key) throw new Error('生成请求所属聊天已改变，已阻止发送');
        const session = ensureSession(info);
        if (!session || session.job) return nativeFetch.call(host, input, init);
        const job = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, key: info.key, avatar: info.avatar, name: info.name, chatId: info.chatId,
            type: arm.gen.type, cont: arm.gen.cont, sig, status: 'running', chunks: [], bytes: 0, head: null, attached: true, detaching: false, front: null,
            ac: new AbortController(), baseLength: ctx().chat.length, created: false, startedAt: Date.now() };
        if (job.type === 'regenerate') job.regenOld = arm.gen.regenOld || null;
        // 滑动生成：此刻 swipe_id 指向即将生成的那一格。
        if (job.type === 'swipe') job.swipeIndex = Number(ctx().chat[job.baseLength - 1]?.swipe_id) || 0;
        jobs.set(job.id, job); session.job = job; session.unread = false;
        let request;
        try { request = nativeFetch.call(host, input, { ...(init || {}), signal: job.ac.signal }); }
        catch (error) { drop(job); throw error; }
        pump(job, request); queueRender();
        return serve(job, signal, () => buildResponse(job));
    }
    function replay(job, sig, signal) {
        if (current().key !== job.key) throw new Error('回复所属聊天已改变，已阻止回放');
        releaseReplay();
        job.attached = true; job.replaySig = sig;
        const session = sessions.get(job.key); if (session) session.unread = false;
        queueRender();
        const same = job.head?.status >= 400 || (job.sig.path === sig.path && job.sig.src === sig.src && job.sig.stream === sig.stream);
        if (same) return serve(job, signal, () => buildResponse(job));
        // 接口类型或流式开关与发起时不同：等完整结果后转成当前接口能读的格式。
        return waitFor(() => job.status !== 'running' || !!signal?.aborted, 3600000, 200)
            .then(() => serve(job, signal, () => {
                if (needsNative(job)) {
                    // 转成纯文本会丢掉参数。恢复原设置后可再次切回。
                    job.attached = false; job.replaySig = null; job.formatBlocked = true;
                    if (session) session.unread = true;
                    persist(); queueRender();
                    notify('工具调用已保留，请恢复原接口和流式设置后再切回。');
                    const error = new host.DOMException('Incompatible tool response format', 'AbortError');
                    handoffAborts.add(error);
                    throw error;
                }
                return buildResponse(job, encoder.encode(reencode(parsed(job), sig.stream)));
            }));
    }
    function releaseReplay() {
        const arm = replayArm; replayArm = null;
        if (!arm) return;
        if (armed?.replay === arm.job) armed = null;
        host.clearInterval(arm.watch);
        if (arm.draft) {
            const input = doc.getElementById('send_textarea');
            const merge = value => !value || value === arm.draft ? arm.draft : arm.draft + '\n' + value;
            if (current().key !== arm.job.key) { drafts.set(arm.job.key, merge(drafts.get(arm.job.key))); return; }
            if (input) { input.value = merge(input.value); input.dispatchEvent(new host.Event('input', { bubbles: true })); }
        }
    }

    // ----- 阅读位置：切走时记住读到哪一楼，切回后恢复 -----
    const readings = new Map();   // key -> { bottom } | { mesid, offset }
    let restoringUntil = 0, readingTimer = null, cancelRestore = () => {};
    const scroller = () => doc.getElementById('chat');
    function recordReading() {
        if (disposed || Date.now() < restoringUntil || !curKey) return;
        const el = scroller();
        // 聊天正在清空或加载另一份时不记录，避免把旧位置覆盖掉。
        if (!el || current().key !== curKey) return;
        const nodes = el.querySelectorAll('.mes[mesid]');
        if (!nodes.length) return;
        readings.delete(curKey);
        if (el.scrollHeight - el.clientHeight - el.scrollTop < 8) { readings.set(curKey, { bottom: true }); }
        else {
            const top = el.getBoundingClientRect().top + el.clientTop;
            for (const node of nodes) {
                const r = node.getBoundingClientRect();
                if (r.bottom > top && r.height > 0) { readings.set(curKey, { bottom: false, mesid: node.getAttribute('mesid'), offset: r.top - top }); break; }
            }
        }
        if (readings.size > 40) readings.delete(readings.keys().next().value);
    }
    let readingAt = 0, readingDirty = true, readingKey = null;
    const onChatScroll = () => { readingDirty = true; if (readingTimer === null) readingTimer = later(() => { readingTimer = null; recordReading(); }, 150); };
    scroller()?.addEventListener('scroll', onChatScroll, { passive: true });
    // 点聊天区以外的任何东西（角色列表、历史记录、关闭聊天…）之前先记一次，不依赖滚动事件。
    // 连续点击时没滚动过就不必重量一遍所有楼层；最多 500ms 一次。
    const onOutsideClick = event => {
        if (event.target?.closest?.('#chat')) return;
        navIntentAt = Date.now();
        if (!readingDirty && readingKey === curKey && Date.now() - readingAt < 500) return;
        readingDirty = false; readingKey = curKey; readingAt = Date.now(); recordReading();
    };
    doc.addEventListener('click', onOutsideClick, true);
    teardown.push(() => { scroller()?.removeEventListener('scroll', onChatScroll); doc.removeEventListener('click', onOutsideClick, true); cancelLater(readingTimer); cancelRestore(); });
    const pendingWrite = key => { const job = sessions.get(key)?.job; return !!job && !job.mismatch; };
    function restoreReading(key) {
        cancelRestore();
        const saved = key && readings.get(key);
        // 有后台回复要接回时也按楼层恢复：新回复追加在末尾，不影响正在读的位置。
        if (!saved || saved.bottom || saved.mesid == null) return;
        const span = pendingWrite(key) ? 4000 : 2600;
        restoringUntil = Date.now() + span;
        let cancelled = false;
        const timers = [], inputs = ['wheel', 'touchmove', 'keydown'];
        const cancel = () => {
            if (cancelled) return;
            cancelled = true; restoringUntil = 0;
            timers.forEach(id => cancelLater(id));
            for (const name of inputs) host.removeEventListener(name, cancel, true);
        };
        for (const name of inputs) host.addEventListener(name, cancel, { capture: true, passive: true });
        const apply = () => {
            if (cancelled || curKey !== key) return;
            const el = scroller();
            const anchor = el && [...el.querySelectorAll('.mes[mesid]')].find(node => node.getAttribute('mesid') === saved.mesid);
            if (!anchor) return;
            const top = el.getBoundingClientRect().top + el.clientTop;
            const delta = anchor.getBoundingClientRect().top - top - saved.offset;
            if (Math.abs(delta) > 1) el.scrollTop += delta;
        };
        // 酒馆加载完会滚到底，图片加载还会改变高度：短时间内多校正几次，用户一操作就停。
        // 手机上长聊天渲染更慢，接回回复时酒馆还会再滚一次，校正时间相应放宽。
        for (const ms of [0, 120, 350, 800, 1400, 2200, ...(span > 2600 ? [3000, 3800] : [])]) timers.push(later(apply, ms));
        timers.push(later(cancel, span));
        cancelRestore = cancel;
    }

    const nativeFetch = host.fetch;
    const delivery = createLukerDelivery(host, nativeCore, nativeFetch, sessions);
    function parallelFetch(input, init) {
        let saveKey = null, metaOnly = false, expectedAppends = null;
        try {
            const url = new URL(typeof input === 'string' ? input : input?.url || String(input), host.location.href);
            // A slow preflight runs before the native busy flag in SillyTavern.
            if (building && isOn() && !disposed && url.origin === host.location.origin && url.pathname === '/api/ping'
                && building.key === current().key && !building.starting && !building.checking && pressFlag() === false) {
                const request = building;
                request.checking = true;
                return nativeFetch.call(host, input, init).finally(() => {
                    request.checking = false; request.readyAt = Date.now();
                });
            }
            if (!disposed && isOn()) {
                const handledRequest = delivery.handle(url, input, init);
                if (handledRequest) return handledRequest;
            }
            if (!disposed && isOn() && url.origin === host.location.origin && /\/api\/chats\/(delete|rename)$/.test(url.pathname) && typeof init?.body === 'string') {
                const body = JSON.parse(init.body);
                const file = String(body.original_file || body.chatfile || '').replace(/\.jsonl$/i, '');
                const key = body.avatar_url + '\n' + file;
                const session = sessions.get(key);
                if (session && !body.is_group && (session.job || nativeSaveChains.has(key) || nativeSaveFailures.has(key) || (key !== current().key && url.pathname.endsWith('/delete')))) {
                    notify('这份聊天仍在并行标签中使用，请先处理回复或关闭对应标签。');
                    return Promise.resolve(new host.Response(JSON.stringify({ error: true }), { status: 409, headers: { 'Content-Type': 'application/json' } }));
                }
                const deleted = url.pathname.endsWith('/delete') && library.trackDeletion(body);
                if (deleted) return nativeFetch.call(host, input, init).then(async response => {
                    if (response.ok) await deleted(response);
                    return response;
                });
            }
            const route = url.origin === host.location.origin && /\/api\/chats\/(save|save-metadata|append|patch|meta(?:\/patch)?)$/.exec(url.pathname);
            if (route && String(init?.method || input?.method || 'GET').toUpperCase() === 'POST') {
                saveKey = current().key; metaOnly = route[1] === 'save-metadata' || route[1].startsWith('meta');
                if (typeof init?.body === 'string') {
                    try {
                        const body = JSON.parse(init.body);
                        if (!metaOnly && host.__TCT_BRANCH__?.matches(body)) return host.__TCT_BRANCH__.recordSave(init, options => nativeFetch.call(host, input, options));
                        if (route[1] === 'append') expectedAppends = Array.isArray(body.messages) ? body.messages.length : (body.message && typeof body.message === 'object' ? 1 : 0);
                        if (typeof body.avatar_url === 'string' && typeof body.file_name === 'string') saveKey = body.avatar_url + '\n' + body.file_name.replace(/\.jsonl$/i, '');
                    } catch { /* compressed body uses native current-chat snapshot */ }
                }
            }
        } catch { /* no route */ }
        if (saveKey && !disposed) {
            // 只保存元数据的请求不含消息：成功不算“回复已保存”，也不打断消息保存的先后判断；失败照样记下。
            const sequence = metaOnly ? null : (nativeSaveSequence.get(saveKey) || 0) + 1;
            if (!metaOnly) nativeSaveSequence.set(saveKey, sequence);
            const owner = sessions.get(saveKey)?.job;
            const note = error => {
                if (!metaOnly && nativeSaveSequence.get(saveKey) !== sequence) return;
                if (metaOnly && !error) return;
                const job = sessions.get(saveKey)?.job === owner ? owner : null;
                if (error) {
                    nativeSaveFailures.set(saveKey, error);
                    if (job) {
                        job.saveFailed = true;
                        if (current().key === saveKey) {
                            const chat = ctx().chat, last = chat[chat.length - 1];
                            if (last && !last.is_user && (job.type === 'continue' || job.type === 'swipe' || chat.length > job.baseLength)) { (last.extra ||= {}).tct_job = job.id; job.created = true; }
                        }
                        persist();
                    }
                } else { nativeSaveFailures.delete(saveKey); if (job) { job.saveFailed = false; job.awaitingNativeSave = false; } }
            };
            const previous = nativeSaveChains.get(saveKey) || Promise.resolve();
            const request = previous.catch(() => {}).then(() => nativeFetch.call(host, input, init)).then(async response => {
                if (!response.ok) note(new Error('聊天保存失败（HTTP ' + response.status + '）'));
                else if (!metaOnly && typeof nativeCore?.getLastLukerGenerationIdForApi === 'function' && !await readLukerWriteAck(response, expectedAppends)) {
                    note(new Error('未能确认酒馆保存了这次回复'));
                } else note(null);
                return response;
            }, error => { note(error); throw error; });
            nativeSaveChains.set(saveKey, request);
            return request.finally(() => { if (nativeSaveChains.get(saveKey) === request) nativeSaveChains.delete(saveKey); });
        }
        if (!disposed && typeof init?.body === 'string') {
            try {
                // 只有确实在换聊天时才提前隐藏；别的扩展读取聊天文件不应影响当前显示。
                const waiting = switching || Date.now() - navIntentAt < 5000 ? [...jobs.values()].filter(job => job.bgWritten && Number.isInteger(job.bgIndex)) : [];
                if (waiting.length && /\/api\/chats\/get$/.test(new URL(typeof input === 'string' ? input : input?.url || String(input), host.location.href).pathname)) {
                    const body = JSON.parse(init.body);
                    const job = waiting.find(item => item.avatar === body.avatar_url && item.chatId === String(body.file_name));
                    if (job) hidePending(job.bgIndex);
                }
            } catch { /* 只是为了提前隐藏原文，失败无妨 */ }
        }
        const arm = armed;
        if (arm && !disposed && isOn()) {
            let sig;
            try {
                const url = new URL(typeof input === 'string' ? input : input?.url || String(input), host.location.href);
                const method = String(init?.method || input?.method || 'GET').toUpperCase();
                if (method === 'POST' && url.origin === host.location.origin && GEN_URL.test(url.pathname)) sig = signature(input, init);
            } catch { /* 无法识别的请求原样放行 */ }
            if (sig && ownsRequest(arm, sig, init?.signal ?? input?.signal)) {
                armed = null;
                const response = intercept(arm, input, init, sig);
                // 先让酒馆挂好本次请求的读取器，再执行用户在准备期间选中的标签。
                const pending = deferredSwitch;
                if (pending && foregroundJob()?.key === pending.fromKey) later(() => resumeSwitch(pending));
                return response;
            }
        }
        return nativeFetch.apply(host, arguments);
    }
    function ownsRequest(arm, sig, signal) {
        if (arm.gen !== gen || current().key !== arm.gen.info.key || signal?.aborted) return false;
        if (arm.replay && replayArm?.job !== arm.replay) return false;
        const chat = sig.path.endsWith('/chat-completions/generate');
        // A tracked native Luker request has a unique ID even when a preset
        // delays fetch or wraps the signal. Ignore unrelated helper requests.
        if (sig.type === 'quiet') return false;
        if (sig.generationId && sig.generationId === nativeCore?.getLastLukerGenerationIdForApi?.()) return true;
        // ST 会在提示词就绪后继续执行预设和扩展。用本次流的信号识别原生请求，
        // 即使准备超过 8 秒也能接管，期间其他脚本的独立请求不消耗这次机会。
        const nativeSignal = nativeStream()?.abortController?.signal;
        if (nativeSignal && signal && nativeSignal === signal) return true;
        if (chat && ((sig.type && sig.type !== gen.type) || (nativeSignal && !sig.type))) return false;
        if (chat && sig.type === gen.type && pressFlag() === true) return true;
        return Date.now() < arm.until || !!arm.replay;
    }
    let fetchHooked = true;
    try {
        host.fetch = parallelFetch;
        if (host.fetch !== parallelFetch) Object.defineProperty(host, 'fetch', { value: parallelFetch, configurable: true, writable: true });
    } catch (error) { fetchHooked = false; console.warn('[酒馆优化] 无法接管 fetch，后台生成不可用', error); }
    teardown.push(() => { if (host.fetch === parallelFetch) host.fetch = nativeFetch; });

    on(events.GENERATION_STARTED, (type, _options, dryRun) => {
        if (dryRun) { dryActiveUntil = Date.now() + 5000; return; }
        if (type === 'quiet') { quietPending++; return; }
        quietPending = 0; armed = null; sendIntent = null;
        const info = current(), chat = ctx().chat, last = chat[chat.length - 1];
        gen = { type, info, replay: !!replayArm, cont: type === 'continue' && last ? { mes: String(last.mes ?? '') } : null,
            // 重新生成：酒馆只在页面里删掉旧回复、不存盘。记下它的特征，之后在文件里还能认出它。
            regenOld: type === 'regenerate' && last && !last.is_user ? { date: last.send_date ?? null, len: String(last.mes ?? '').length, head: String(last.mes ?? '').slice(0, 60) } : null };
        // Observe the start before other extensions await prompt processing.
        // Slash commands may exit without a GENERATION_AFTER_COMMANDS event.
        const starting = !!events.GENERATION_AFTER_COMMANDS && !/^\s*\//.test(doc.getElementById('send_textarea')?.value || '');
        building = info.key && TYPES.includes(type) ? { key: info.key, type, since: Date.now(), starting } : null;
        log('gen:start', { type, s: sid(info.key) });
        // 很旧的宿主没有“提示词已就绪”事件：只能从生成开始就等下一条生成请求。
        if (!events.GENERATE_AFTER_DATA) armNext(90000);
        queueRender();
    }, true);
    on(events.GENERATION_AFTER_COMMANDS, (type, _options, dryRun) => {
        if (!dryRun && building?.type === type && building.key === current().key) {
            building.starting = false; building.readyAt = Date.now();
        }
    });
    on(events.GENERATE_AFTER_DATA, (_data, dryRun) => {
        if (dryRun) { dryActiveUntil = 0; if (isOn()) scheduleReattach(50); return; }
        if (quietPending > 0) { quietPending--; return; }
        if (!gen) return;
        armNext(8000);
    });
    // An extension may start a quiet prompt while the main prompt is being
    // built. ST emits this later event with the actual request type.
    function armConfirmedRequest(data) {
        if (!armed && gen && data?.type === gen.type && TYPES.includes(gen.type)
            && gen.info.key === current().key && (nativeStream() || pressFlag() === true || hasGenerationLease())) {
            log('fetch:settings-ready', { s: sid(gen.info.key), type: gen.type });
            armNext(8000);
        }
    }
    on(events.CHAT_COMPLETION_SETTINGS_READY, armConfirmedRequest);
    on(events.GENERATION_BEFORE_API_REQUEST, armConfirmedRequest);
    function armNext(ms) {
        if (!isOn()) return;
        if (!gen) return;
        if (replayArm && replayArm.job.key === gen.info.key) armed = { gen, replay: replayArm.job, until: Date.now() + ms };
        else if (gen.info.key && TYPES.includes(gen.type)) armed = { gen, until: Date.now() + ms };
    }
    const generationOver = () => { armed = null; gen = null; later(() => { settle(); queueRender(); }, 150); };
    on(events.GENERATION_ENDED, () => {
        building = null; log('gen:ended'); generationOver(); runDeferredSwitch();
    });
    on(events.GENERATION_STOPPED, () => { building = null; log('gen:stopped'); generationOver(); runDeferredSwitch(); });
    function resumeSwitch(request) {
        if (deferredSwitch !== request || disposed) return;
        deferredSwitch = null;
        if (isOn() && current().key === request.fromKey) void openSession(request.target);
    }
    function deferSwitch(target, reason, message) {
        log('switch:deferred', { reason, ...genState() });
        deferredSwitch = { target, fromKey: current().key };
        panelOpen = false; pickerOpen = false; render();
        notify(message);
    }
    function readyToSwitch() {
        return !switching && !reattachBusy && !replayArm && !isGenerating() && !isSwiping()
            && !hasGenerationLease() && !nativeStream() && !nativeSaving?.() && !nativeSaveChains.has(current().key);
    }
    function runDeferredSwitch() {
        const request = deferredSwitch;
        if (!request || disposed) return;
        // Slow extensions can hold the save lock past this fast polling window.
        // refreshLive will pick up the same selection as soon as it is safe.
        void waitFor(() => deferredSwitch !== request || readyToSwitch(), 15000)
            .then(ok => {
                if (disposed || deferredSwitch !== request) return;
                if (ok) resumeSwitch(request);
            });
    }
    on(events.CHAT_CHANGED, () => { chatSeenAt = Date.now(); gen = null; armed = null; building = null; deferredSwitch = null; syncCurrent(); log('chat:changed', { s: sid(curKey) }); if (isOn()) restoreReading(curKey);
        const waiting = sessions.get(curKey)?.job;
        if (waiting?.bgWritten && Number.isInteger(waiting.bgIndex)) hidePending(waiting.bgIndex); else showPending();
        updateHandoff(); queueRender(); scheduleReattach(50); later(pumpBgWrites, 400);
    });
    // 酒馆对 APP_READY 的“晚到订阅者”会在 on() 里立刻同步回调；扩展加载得比酒馆就绪晚时，
    // 那一刻本函数后面的变量还没初始化，所以这里一律推迟到下一个任务再处理。
    on(events.APP_READY, () => later(() => { if (disposed) return; syncCurrent(); queueRender(); scheduleReattach(600); }, 0));

    // ----- 转入后台 / 切回 -----
    async function saveCurrentChat(key) {
        if (disposed || current().key !== key) throw new Error('聊天在保存前已改变');
        await ctx().saveChat();
        while (nativeSaveChains.has(key)) await nativeSaveChains.get(key);
        if (nativeSaveFailures.has(key)) throw nativeSaveFailures.get(key);
        if (current().key !== key) throw new Error('聊天在保存途中已改变');
        const job = sessions.get(key)?.job; if (job) { job.saveFailed = false; job.awaitingNativeSave = false; }
    }
    async function retrySave(session) {
        const key = session.key;
        if (switching || reattachBusy || replayArm || current().key !== key || isGenerating() || nativeSaving?.() || nativeSaveChains.has(key)) {
            notify('请等当前对话处理完成后重试。'); return;
        }
        try {
            await saveCurrentChat(key);
            settle();
            notify('聊天已重新保存。');
        } catch { notify('保存仍未成功，请先保留此页面并检查连接。'); }
        queueRender();
    }
    function collectingTools(job, processor) {
        const signal = processor?.abortController?.signal;
        return job?.status === 'running' && job.front && job.readerSignal && signal === job.readerSignal
            && !signal.aborted && processor.isFinished === false && !processor.isStopped
            && current().key === job.key && needsNative(job);
    }
    async function detach(job) {
        if (!job.attached || job.detaching) return false;
        job.detaching = true;
        const processor = nativeStream();
        let completed = false;
        log('detach:start', { s: sid(job.key), type: job.type, bytes: job.bytes });
        let ended = false;
        const onEnded = () => { ended = true; };
        emitter.on(events.GENERATION_ENDED, onEnded);
        try {
            if (!job.pendingDetach) {
                // In ST, stopping the foreground reader sets isFinished. Its next
                // step would execute even an incomplete tool call. Release only
                // this reader's view, preserving every chunk for native replay.
                const partial = processor?.toolCalls?.length ? processor.toolCalls : null;
                if (partial) {
                    if (!collectingTools(job, processor)) throw new Error('工具正在处理，暂不能转入后台');
                    processor.toolCalls = [];
                    log('detach:tool-stream', { s: sid(job.key) });
                }
                try {
                    delivery.releaseForeground(job, () => ctx().stopGeneration());
                    // A preset can replace fetch's signal. Explicitly release the
                    // pending foreground promise even before headers arrive.
                    // job.detaching keeps the real request alive.
                    job.releaseReader?.();
                }
                finally { if (partial && !job.readerSignal.aborted) processor.toolCalls = partial; }
                await waitFor(() => ended || (pressFlag() === false && !domGenerating()), 1200);
            }
            if (disposed) return false;
            // The stop button resets before Luker releases its native
            // generation lease. Wait for this lease, leaving unrelated
            // extension activities and edit confirmations to the host.
            const idle = await waitFor(() => !isGenerating() && !isSwiping() && (!processor || nativeStream() !== processor)
                && nativeSaving?.() !== true && !hasGenerationLease(), 8000);
            if (!idle) {
                log('detach:still-busy', genState());
                log('detach:pending', { s: sid(job.key) });
                return false;
            }
            if (job.type === 'swipe') { await delay(150); await waitFor(() => !isSwiping(), 5000); }
            const c = ctx(), chat = c.chat, last = chat[chat.length - 1];
            if (current().key === job.key && last && !last.is_user) {
                let own = job.type === 'continue' || chat.length > job.baseLength;
                if (job.type === 'swipe' && Array.isArray(last.swipes) && last.swipes.length) {
                    // 首个字到达前中断时，酒馆把 swipe_id 留在尚不存在的那一格；存盘前先拨回。
                    if ((Number(last.swipe_id) || 0) >= last.swipes.length) { last.swipe_id = last.swipes.length - 1; last.mes = last.swipes[last.swipe_id]; }
                    own = job.swipeIndex >= 1 && last.swipes.length >= job.swipeIndex;
                }
                if (own) {
                    job.created = true;
                    (last.extra ||= {}).tct_job = job.id;
                    await saveCurrentChat(job.key);
                }
            }
            if (nativeSaveFailures.has(job.key)) throw nativeSaveFailures.get(job.key);
            completed = true;
            job.detachedAt = Date.now();
        } catch (error) {
            job.saveFailed = true;
            logError('detach-save', error); persist();
            notify('这份回复尚未保存，已保留后台数据。请恢复保存后再切换。');
            return false;
        } finally {
            emitter.removeListener ? emitter.removeListener(events.GENERATION_ENDED, onEnded) : emitter.off?.(events.GENERATION_ENDED, onEnded);
            // If native finalization timed out, retain ownership of this chat.
            // A later attempt must mark the partial reply before replaying it.
            job.pendingDetach = !completed;
            job.attached = !completed; job.detaching = false; job.front = null; job.onHead = null; job.onFail = null;
        }
        if (job.status !== 'running') { const session = sessions.get(job.key); if (session?.job === job) session.unread = true; persist(); }
        log('detach:done', { s: sid(job.key), created: job.created, status: job.status });
        queueRender();
        return true;
    }
    function scheduleReattach(ms) {
        cancelLater(reattachTimer);
        reattachTimer = later(() => void tryReattach(), ms);
    }
    function setEnabled(value) {
        if (host.__TCT_BRANCH__) { notify('请等待分支保存完成。'); return false; }
        value = value === true;
        if (value === isOn()) return true;
        if (value) {
            settings.parallelEnabled = true; save();
            log('parallel:on');
            restore(); syncCurrent();
            notify('已开启并行。发出消息后可以切到别的角色，回复会在后台继续。');
        } else {
            if (switching || reattachBusy || replayArm || bgActive || nativeSaving?.() || nativeSaveChains.size || isGenerating() || nativeStream()) {
                notify('正在生成、切换或保存，请等完成后再退出。'); return false;
            }
            if (nativeSaveFailures.size) {
                notify('有对话尚未保存，请先在会话操作中重试保存。'); return false;
            }
            // 已经存进聊天文件的回复不算“没处理”：退出后打开那份聊天时仍会补做收尾。
            const pending = [...sessions.values()].filter(session => session.job && !session.job.bgWritten);
            if (pending.length || foregroundJob()) {
                panelOpen = true; pickerOpen = false; render();
                notify(`还有 ${pending.length || 1} 个会话的回复在生成或还没写回。请等它们完成并切回查看，或在面板里丢弃后再退出。`);
                return false;
            }
            if (drafts.size) { notify('其他会话还有未发送草稿，请先切回处理后再退出并行。'); return false; }
            settings.parallelEnabled = false; save();
            log('parallel:off');
            for (const job of [...jobs.values()]) if (job.bgWritten) jobs.delete(job.id);
            persist();
            sessions.clear(); drafts.clear(); readings.clear(); armed = null; deferredSwitch = null;
            panelOpen = false; pickerOpen = false; menuOpen = false;
            notify('已关闭标签栏，可在「扩展设置 → 酒馆优化」重新开启。');
        }
        host.dispatchEvent(new host.CustomEvent('tct-parallel-enabled', { detail: isOn() }));
        render();
        return true;
    }
    async function tryReattach() {
        if (disposed || reattachBusy || switching) return;
        if (deferredSwitch) {
            if (readyToSwitch()) resumeSwitch(deferredSwitch);
            return;
        }
        const info = current();
        if (!info.key) return;
        const session = sessions.get(info.key), job = session?.job;
        if (!job) {
            // 任务已不存在（刷新、丢弃）：清掉旧标记即可，文本保持原样。
            const chat = ctx().chat, last = chat[chat.length - 1];
            if (last?.extra?.tct_job && !jobs.has(last.extra.tct_job)) delete last.extra.tct_job;
            const orphan = orphanIndex();
            if (orphan < 0) { showPending(); return; }
            if (!chat.length || isGenerating() || isSwiping() || nativeStream() || nativeSaving?.() === true || bgWriter?.key === info.key || doc.getElementById('curEditTextarea')?.offsetParent) { scheduleReattach(250); return; }
            reattachBusy = true; updateHandoff();
            try { await finalizeInPlace(null, null, orphan); }
            finally { reattachBusy = false; showPending(); updateHandoff(); render(); }
            return;
        }
        if (job.pendingDetach) {
            if (job.detaching || isGenerating() || isSwiping() || nativeStream() || nativeSaving?.() === true) { scheduleReattach(doc.hidden ? 800 : 150); return; }
            reattachBusy = true;
            try { if (!(await detach(job))) { scheduleReattach(800); return; } }
            finally { reattachBusy = false; }
            if (disposed || switching || current().key !== job.key || session.job !== job) return;
        }
        if (job.mismatch) return;
        if (job.attached || job.detaching || replayArm) return;
        // 聊天还在加载（消息数组暂时是空的）时先不判断，免得把“还没加载完”当成“聊天被改过”。
        if (!ctx().chat.length && job.baseLength > 0 && Date.now() - chatSeenAt < 15000) { scheduleReattach(300); return; }
        if (isGenerating() || isSwiping() || nativeStream() || nativeSaving?.() === true || sendWait()) { scheduleReattach(doc.hidden ? 800 : 150); return; }
        if (doc.getElementById('curEditTextarea')?.offsetParent) { scheduleReattach(1500); return; }
        // 后台写入还没落盘时先等它，再按“页面里实际加载到的版本”决定怎么收尾。
        if (bgWriter === job) { scheduleReattach(120); return; }
        const written = markedIndex(job, 'tct_bg');
        if (written >= 0) {
            reattachBusy = true; updateHandoff();
            try { await finalizeInPlace(job, session, written); }
            finally { reattachBusy = false; showPending(); updateHandoff(); render(); }
            return;
        }
        if (job.bgWritten) {
            // 页面加载到的不是写入后的版本。本机还留着回复全文就按原来的方式写回；
            // 没留（记录是刷新后恢复的）说明回复早已进过聊天文件，这条记录没有可写的内容了。
            job.bgWritten = false; showPending();
            if (!job.bytes) { log('reattach:stale-record', { s: sid(job.key) }); drop(job); render(); return; }
        }
        if (job.bgUnconfirmed) { job.bgUnconfirmed = false; persist(); }
        // 聊天刚加载完酒馆会做一两次“试算提示词”，避开它正在进行的时刻。
        if (Date.now() < dryActiveUntil && !canFastWrite(job)) { scheduleReattach(250); return; }
        reattachBusy = true;
        try {
            const quick = canFastWrite(job);
            // 快速写回不发请求，不必等预设恢复；需要重放请求时才等，保证接口一致。
            if (!quick) { try { await profile?.activate?.(); } catch { /* 配置恢复失败不阻止写回 */ } }
            if (current().key !== job.key || isGenerating() || session.job !== job || job.attached) return;
            const c = ctx(), chat = c.chat, last = chat[chat.length - 1];
            if (needsNative(job)) {
                if (jobError(job)) {
                    job.mismatch = true; session.unread = true;
                    notify('工具调用没有正常完成，原始响应已保留，请在对话列表中检查。');
                    render(); return;
                }
                const source = c.chatCompletionSettings?.chat_completion_source;
                if (job.sig.path.endsWith('/chat-completions/generate') && (c.mainApi !== 'openai'
                    || (job.sig.src && source && job.sig.src !== source)
                    || (typeof nativeCore?.isStreamingEnabled === 'function' && nativeCore.isStreamingEnabled() !== job.sig.stream))) {
                    session.unread = true; job.formatBlocked = true;
                    notify('工具调用已保留，请恢复原接口和流式设置后再切回。');
                    showPending(); render(); return;
                }
                job.formatBlocked = false;
            }
            const marked = !!last && !last.is_user && last.extra?.tct_job === job.id;
            let mode = null;
            if (job.type === 'swipe') {
                const index = job.swipeIndex;
                if (marked && index >= 1 && Array.isArray(last.swipes) && (last.swipes.length === index || last.swipes.length === index + 1)) {
                    // 去掉中断时留下的半截滑动，再让原生流程生成同一格。
                    last.swipes.length = index;
                    if (Array.isArray(last.swipe_info) && last.swipe_info.length > index) last.swipe_info.length = index;
                    last.swipe_id = index - 1; last.mes = last.swipes[index - 1];
                    delete last.extra.tct_job; mode = 'swipe';
                }
            } else if (job.type === 'continue') {
                if (marked && job.cont) {
                    last.mes = job.cont.mes;
                    if (Array.isArray(last.swipes) && last.swipes.length) last.swipes[Number(last.swipe_id) || 0] = job.cont.mes;
                    delete last.extra.tct_job; mode = 'continue';
                }
            } else if (marked && chat.length === job.baseLength + 1) {
                // 半截回复由这里直接删掉：酒馆“重新生成”自带的删除有渐隐动画，页面不渲染时
                // （切到后台、窗口被遮住）动画不走完，生成会一直卡在那一步。
                if (typeof c.deleteLastMessage === 'function') {
                    await c.deleteLastMessage();
                    if (disposed || current().key !== job.key || session.job !== job) return;
                    job.created = false;
                    const now = ctx().chat;
                    if (now.length === job.baseLength) mode = now[now.length - 1]?.is_user ? 'regenerate' : 'normal';
                } else mode = 'regenerate';
            } else if (!marked && chat.length === job.baseLength + 1 && isOldReply(job, last)) {
                // 文件里还是被重新生成的那条旧回复（切走时还没有新内容，酒馆也没存盘）。
                const failed = jobError(job);
                if (failed) {
                    log('reattach:regen-failed-keep-old', { s: sid(job.key) });
                    notify(`${cardLabel(job.key, job.name)}的重新生成失败了（${failed}），原来的回复保留着。`);
                    drop(job); render(); return;
                }
                if (typeof c.deleteLastMessage === 'function') {
                    await c.deleteLastMessage();
                    if (disposed || current().key !== job.key || session.job !== job) return;
                    const now = ctx().chat;
                    if (now.length === job.baseLength) mode = now[now.length - 1]?.is_user ? 'regenerate' : 'normal';
                } else mode = 'regenerate';
            } else if (chat.length === job.baseLength && !last?.extra?.tct_job) mode = last?.is_user ? 'regenerate' : 'normal';
            log('reattach', { s: sid(job.key), type: job.type, mode, created: job.created, marked, len: chat.length, base: job.baseLength, status: job.status });
            if (!mode) {
                job.mismatch = true; session.unread = true;
                notify(`${cardLabel(job.key, job.name)}的聊天内容已有变化，后台回复没有自动写入。可在并行面板里点“…”直接写入原消息、复制或丢弃。`);
                render(); return;
            }
            session.unread = false;
            if (quick && (mode === 'regenerate' || mode === 'normal') && await fastWrite(job)) { render(); return; }
            if (disposed || current().key !== job.key || session.job !== job || job.mismatch) return;
            const arm = replayArm = { job, draft: '', watch: null };
            const armedAt = Date.now();
            // 盯住这次原生生成：请求发出即成功；酒馆中途放弃或卡死则收拾现场，不让切换一直被挡住。
            arm.watch = host.setInterval(() => {
                if (replayArm !== arm || job.attached) { host.clearInterval(arm.watch); return; }
                const elapsed = Date.now() - armedAt, flag = pressFlag();
                const busy = (flag === null ? domGenerating() : flag) || buildingNow() || hasGenerationLease() || !!nativeStream();
                if (elapsed < (flag === null ? 8000 : 1500) || (busy && elapsed < 45000)) return;
                host.clearInterval(arm.watch);
                replayFailed(job, session, busy ? 'hung' : 'bailed');
            }, 500);
            trigger(mode);
            queueRender();
        } finally { reattachBusy = false; }
    }
    // ===== 已收完的回复：直接走酒馆“收到回复”的原生流程，不重新组装提示词 =====
    function nativeClean(text, isContinue) {
        const clean = nativeCore?.cleanUpMessage;
        if (typeof clean !== 'function') return text;
        return clean.length >= 2 ? clean(text, false, isContinue, false)
            : clean({ getMessage: text, isImpersonate: false, isContinue, displayIncompleteSentences: false });
    }
    function nativeReasoning(text) {
        if (!text) return '';
        try { if (regexEngine?.getRegexedString) text = regexEngine.getRegexedString(text, regexEngine.regex_placement.REASONING); } catch { /* 正则不可用时保留原文 */ }
        return String(text).trim();
    }
    function canFastWrite(job) {
        return settings.fastWriteBack !== false && (job.type === 'normal' || job.type === 'regenerate')
            && job.status !== 'running' && !jobError(job) && !needsNative(job)
            && typeof nativeCore?.saveReply === 'function' && typeof nativeCore?.cleanUpMessage === 'function';
    }
    async function fastWrite(job) {
        const got = parsed(job);
        if (!got.text && !got.reasoning) return false;
        const c = ctx(), before = c.chat.length;
        try {
            const clean = nativeClean(got.text, false), reasoning = nativeReasoning(got.reasoning);
            if (nativeCore.saveReply.length >= 2) await nativeCore.saveReply('normal', clean, false, '', [], reasoning);
            else await nativeCore.saveReply({ type: 'normal', getMessage: clean, reasoning });
            await saveCurrentChat(job.key);
            log('reattach:fast', { s: sid(job.key), len: ctx().chat.length });
            job.saveFailed = false; drop(job);
            try {
                const chatArr = ctx().chat;
                const msgIndex = Math.max(0, chatArr.length - 1);
                const lastMsg = chatArr[msgIndex];
                host.dispatchEvent(new host.CustomEvent('tct-bg-reply-complete', {
                    detail: {
                        avatar: job.avatar,
                        name: job.name,
                        chatId: job.chatId,
                        messageId: msgIndex,
                        swipeId: Number.isInteger(lastMsg?.swipe_id) ? lastMsg.swipe_id : 0,
                        text: clean,
                        key: job.key,
                        inForeground: true,
                    },
                }));
            } catch { /* 监听者异常不影响写回 */ }
            // 原生流程在回复结束时会发出“生成结束”，依赖它的脚本（变量更新等）照常触发。
            try { await emitter.emit(events.GENERATION_ENDED, ctx().chat.length); } catch { /* 监听者自己的错误不影响写回 */ }
            return true;
        } catch (error) {
            logError('fast-write', error);
            // 没写进去就退回重放；写了一半则交给“直接写入/复制”处理。
            if (current().key === job.key && ctx().chat.length !== before) {
                const last = ctx().chat[ctx().chat.length - 1];
                if (last && !last.is_user) {
                    (last.extra ||= {}).tct_bg = job.id; last.extra.tct_bg_type = job.type;
                    job.created = true; job.saveFailed = true; job.finalizedMessage = last; job.finalizationKey = job.key;
                } else job.mismatch = true;
                const session = sessions.get(job.key); if (session) session.unread = true; persist(); render();
            }
            return false;
        }
    }

    // ===== 后台写入：回复收完（以及生成途中定时）直接存进那份没打开的聊天文件 =====
    const bgEnabled = () => isOn() && settings.backgroundWrite !== false && !bgBlocked;
    function bgEligible(job, final) {
        if (disposed || !bgEnabled() || !jobs.has(job.id) || job.bgSkip || job.bgUnconfirmed) return false;
        if (job.attached || job.detaching || job.pendingDetach || job.mismatch) return false;
        if (job.key === curKey || switching) return false;            // 打开着的聊天由酒馆自己写
        if (!job.head || job.failure || job.head.status >= 400 || (final && jobError(job))) return false;
        if ((final || settings.backgroundProgress === true) && needsNative(job)) return false;
        // 生成途中的进度保存默认关闭，需要在扩展设置里单独开启。
        return final ? job.status !== 'running' && !job.bgWritten : settings.backgroundProgress === true && job.status === 'running' && !job.bgNoProgress;
    }
    function chatFile(job, url, extra) {
        return withTimeout(nativeFetch.call(host, url, { method: 'POST', cache: 'no-cache', headers: ctx().getRequestHeaders(),
            body: JSON.stringify({ ch_name: job.name, file_name: job.chatId, avatar_url: job.avatar, ...extra }) }), 25000, '读写聊天文件');
    }
    // data = [文件头, ...消息]。只改属于这次回复的那一条；找不到位置就抛出 changed，不乱写。
    function applyToFile(job, data, final) {
        const changed = message => Object.assign(new Error(message), { changed: true });
        if (!data.length || typeof data[0] !== 'object' || data[0] === null) throw changed('聊天文件缺少文件头');
        const got = parsed(job), now = new Date().toISOString();
        let at = -1;
        for (let i = data.length - 1; i >= 1; i--) if (data[i]?.extra?.tct_job === job.id || data[i]?.extra?.tct_bg === job.id) { at = i; break; }
        let message;
        if (job.type === 'swipe') {
            message = data[at];
            if (!message || !Array.isArray(message.swipes) || !(job.swipeIndex >= 1) || message.swipes.length < job.swipeIndex) throw changed('找不到这次滑动的位置');
            message.swipes[job.swipeIndex] = got.text;
            message.swipe_id = job.swipeIndex; message.mes = got.text;
            if (Array.isArray(message.swipe_info)) message.swipe_info[job.swipeIndex] ||= { send_date: now, gen_started: new Date(job.startedAt || Date.now()).toISOString(), gen_finished: now, extra: {} };
        } else if (job.type === 'continue') {
            message = data[at];
            if (!message || !job.cont) throw changed('找不到要继续的那条消息');
            message.mes = job.cont.mes + got.text;
            if (Array.isArray(message.swipes) && message.swipes.length) message.swipes[Number(message.swipe_id) || 0] = message.mes;
        } else if (at >= 1) {
            message = data[at];
            message.mes = got.text;
            if (Array.isArray(message.swipes) && message.swipes.length) message.swipes[Number(message.swipe_id) || 0] = got.text;
        } else {
            // 切走时还没有任何输出，聊天里没有占位消息。
            // 重新生成的情况下文件末尾还是那条旧回复：用新回复顶替它，和酒馆原生的结果一致。
            if (data.length - 1 === job.baseLength + 1 && isOldReply(job, data[data.length - 1])) data.pop();
            // 其余情况只有消息数没变才在末尾新建。
            if (data.length - 1 !== job.baseLength) throw changed('聊天内容已变化');
            const started = new Date(job.startedAt || Date.now()).toISOString();
            message = { name: job.name, is_user: false, send_date: now, mes: got.text, title: '', gen_started: started, gen_finished: now,
                extra: { api: job.sig?.src || undefined, model: job.sig?.model || undefined }, swipe_id: 0, swipes: [got.text],
                swipe_info: [{ send_date: now, gen_started: started, gen_finished: now, extra: {} }] };
            data.push(message); at = data.length - 1;
        }
        if (message.is_user) throw changed('标记落在了用户消息上');
        message.extra = message.extra && typeof message.extra === 'object' ? message.extra : {};
        if (got.reasoning) { message.extra.reasoning = got.reasoning; message.extra.tct_bg_r = 1; }
        if (final) {
            delete message.extra.tct_job; message.extra.tct_bg = job.id; message.gen_finished = now;
            message.extra.tct_bg_type = job.type;
            if (job.type === 'swipe') message.extra.tct_bg_swipe = job.swipeIndex;
        } else message.extra.tct_job = job.id;
        return at - 1;
    }
    async function bgWrite(job, final) {
        if (!bgEligible(job, final)) return false;
        const got = parsed(job), length = got.text.length + got.reasoning.length;
        if (!length) { if (final) job.bgSkip = true; return false; }
        if (!final && length - (job.bgLength || 0) < 40) return false;
        bgActive++; bgWriter = job;
        let writeSent = false, writeRejected = false;
        try {
            const read = await chatFile(job, '/api/chats/get');
            if (!read.ok) throw Object.assign(new Error(`读取聊天失败（HTTP ${read.status}）`), { unsupported: [404, 405, 501].includes(read.status) });
            const raw = await read.text();
            let data;
            try { data = JSON.parse(raw); } catch { throw Object.assign(new Error('读取到的聊天不是有效数据'), { unsupported: true }); }
            if (!Array.isArray(data)) throw Object.assign(new Error('聊天文件不存在或为空'), { changed: true });
            if (raw.length > 6000000) job.bgNoProgress = true;      // 聊天很大时不做途中保存，只在收完时写一次
            const index = applyToFile(job, data, final);
            if (!bgEligible(job, final)) return false;             // 读取期间这份聊天被打开了，或任务状态变了
            writeSent = true;
            const write = await chatFile(job, '/api/chats/save', { chat: data, force: false });
            if (!write.ok) {
                if (write.status >= 400 && write.status < 500) writeRejected = true;
                let reason = '';
                try { reason = (await write.json())?.error || ''; } catch { /* no body */ }
                if (reason === 'integrity') throw Object.assign(new Error('聊天文件在别处被改动'), { changed: true });
                throw Object.assign(new Error(`保存聊天失败（HTTP ${write.status}）`), { unsupported: [404, 405, 501].includes(write.status) });
            }
            if (typeof nativeCore?.getLastLukerGenerationIdForApi === 'function' && !await readLukerWriteAck(write)) {
                // A write with a missing receipt may have reached disk. Keep
                // the response and reconcile by job marker when opened.
                job.bgUnconfirmed = true; persist(); queueRender();
                log('bg:unconfirmed', { s: sid(job.key) });
                return false;
            }
            job.bgLength = length; job.bgIndex = index; job.created = true; job.bgFails = 0; bgFailures = 0;
            if (final) {
                job.bgWritten = true; persist();
                const savedText = job.type === 'continue' && job.cont ? (job.cont.mes + got.text) : got.text;
                try {
                    host.dispatchEvent(new host.CustomEvent('tct-bg-reply-complete', {
                        detail: {
                            avatar: job.avatar,
                            name: job.name,
                            chatId: job.chatId,
                            messageId: index,
                            swipeId: job.type === 'swipe' ? job.swipeIndex : 0,
                            text: savedText,
                            key: job.key,
                            inForeground: false,
                        },
                    }));
                } catch { /* 监听者异常不影响后台写盘 */ }
            }
            log(final ? 'bg:written' : 'bg:progress', { s: sid(job.key), index, chars: length, type: job.type });
            queueRender();
            return true;
        } catch (error) {
            if (error.changed) { job.bgSkip = true; log('bg:skip', { s: sid(job.key), why: String(error.message).slice(0, 60) }); }
            else {
                logError('bg-write', error);
                job.bgFails = (job.bgFails || 0) + 1;
                if (job.bgFails >= 2) job.bgSkip = true;
                if (error.unsupported || ++bgFailures >= 3) { bgBlocked = String(error.message).slice(0, 120); log('bg:blocked', { why: bgBlocked }); }
            }
            if (final && writeSent && !writeRejected && (job.bgSkip || bgBlocked)) {
                job.bgUnconfirmed = true; persist(); queueRender();
            }
            return false;
        } finally { bgActive--; bgWriter = null; }
    }
    function pumpBgWrites() {
        if (disposed || !bgEnabled() || (doc.hidden && settings.backgroundProgress === true && ![...jobs.values()].some(job => job.status !== 'running'))) return;
        for (const job of jobs.values()) {
            const final = job.status !== 'running';
            if (job.bgQueued || !bgEligible(job, final)) continue;
            if (!final && Date.now() - (job.bgAt || job.detachedAt || Date.now()) < 20000) { job.bgAt ||= job.detachedAt || Date.now(); continue; }
            job.bgQueued = true; job.bgAt = Date.now();
            bgChain = bgChain.then(() => bgWrite(job, final)).catch(() => false).then(() => {
                job.bgQueued = false;
                if (!final && job.status !== 'running') later(pumpBgWrites, 30);   // 途中保存期间正好收完：马上补最终那次
            });
        }
    }
    const bgTimer = host.setInterval(pumpBgWrites, 5000);
    teardown.push(() => { host.clearInterval(bgTimer); cancelLater(hideTimer); hideStyle.remove(); });

    // 打开聊天时回复已经在里面了：用当前角色的规则做清理和正则，再补发原生事件，最后保存。
    function hidePending(index, ms = 2500) {
        hideStyle.textContent = `#chat .mes[mesid="${Number(index)}"] :is(.mes_text,.mes_reasoning_details){visibility:hidden!important}`;
        cancelLater(hideTimer); hideTimer = later(showPending, ms);
    }
    function showPending() { cancelLater(hideTimer); if (hideStyle.textContent) hideStyle.textContent = ''; }
    // job 可以为空：插件里的记录已经没有了（清过浏览器数据、超出本机存储、换了设备、已退出并行），
    // 这时只凭消息上的标记和消息里现有的文字完成收尾。
    async function finalizeInPlace(job, session, index) {
        const c = ctx(), message = c.chat[index], isLast = index === c.chat.length - 1, key = current().key;
        const meta = { ...(message?.extra || {}) };
        const type = job?.type || meta.tct_bg_type || 'normal';
        const swipeIndex = Number.isInteger(job?.swipeIndex) ? job.swipeIndex : Number(meta.tct_bg_swipe);
        const kind = type === 'swipe' ? 'swipe' : type === 'continue' ? 'continue' : 'normal';
        const who = job ? sid(job.key) : sid(key);
        const emit = async (name, ...args) => { if (!name) return; try { await emitter.emit(name, ...args); } catch (error) { logError('finalize:' + name, error); } };
        let touched = false;
        try {
            if (!message || message.is_user) throw new Error('找不到要收尾的消息');
            if ((job?.finalizedMessage === message && job.finalizationKey === key) || finalizedMessages.has(message)) {
                const retryMeta = { ...message.extra };
                for (const field of ['tct_bg', 'tct_job', 'tct_bg_type', 'tct_bg_swipe', 'tct_bg_r']) delete message.extra[field];
                try { await saveCurrentChat(key); }
                catch (error) { Object.assign(message.extra, retryMeta); throw error; }
                if (job) { job.saveFailed = false; if (session) session.unread = false; drop(job); } showPending();
                if (isLast) await emit(events.GENERATION_ENDED, ctx().chat.length);
                return;
            }
            hidePending(index, 10000);
            const got = job ? parsed(job) : { text: '', reasoning: '' };
            const inSwipe = kind === 'swipe' && Array.isArray(message.swipes) && Number.isInteger(swipeIndex) && message.swipes.length > swipeIndex;
            // 原文优先用插件里保存的那份；没有（记录已不在）就用聊天里这条消息现有的文字。
            const stored = String((inSwipe ? message.swipes[swipeIndex] : message.mes) ?? '');
            const raw = got.text ? (kind === 'continue' && job?.cont ? job.cont.mes + got.text : got.text) : stored;
            let text = nativeClean(raw, kind === 'continue');
            if (c.powerUserSettings?.trim_spaces !== false) text = String(text).trim();
            message.extra = message.extra && typeof message.extra === 'object' ? message.extra : {};
            const wroteReasoning = !!message.extra.tct_bg_r;
            for (const field of ['tct_bg', 'tct_job', 'tct_bg_type', 'tct_bg_swipe', 'tct_bg_r']) delete message.extra[field];
            touched = true;
            if (inSwipe) { message.swipes[swipeIndex] = text; if (Number(message.swipe_id) === swipeIndex) message.mes = text; }
            else message.mes = text;
            if (got.reasoning) message.extra.reasoning = nativeReasoning(got.reasoning);
            else if (wroteReasoning && message.extra.reasoning) message.extra.reasoning = nativeReasoning(message.extra.reasoning);
            try { message.extra.api ||= nativeCore?.getGeneratingApi?.(); message.extra.model ||= nativeCore?.getGeneratingModel?.(message); } catch { /* optional */ }
            try {
                if (c.powerUserSettings?.message_token_count_enabled && typeof c.getTokenCountAsync === 'function') {
                    message.extra.token_count = await c.getTokenCountAsync((message.extra.reasoning || '') + message.mes, 0);
                }
            } catch { /* 计数失败不影响收尾 */ }
            // 顺序与酒馆收到一条回复时相同：先“收到消息”（脚本可在此改内容），再渲染，再“已渲染”。
            if (isLast) await emit(events.MESSAGE_RECEIVED, index, kind);
            if (disposed || current().key !== key || c.chat[index] !== message) throw new Error('聊天在处理途中被切换');
            try { c.updateMessageBlock?.(index, message); } catch (error) { logError('finalize:render', error); }
            await emit(isLast ? events.CHARACTER_MESSAGE_RENDERED : events.MESSAGE_UPDATED, ...(isLast ? [index, kind] : [index]));
            // 脚本可能在上面的事件里改了正文：把当前这一格滑动和它的附加信息同步成最终内容。
            if (Array.isArray(message.swipes) && message.swipes.length) {
                const at = Number(message.swipe_id) || 0;
                if (at < message.swipes.length) message.swipes[at] = message.mes;
                if (Array.isArray(message.swipe_info)) message.swipe_info[at] = { send_date: message.send_date, gen_started: message.gen_started, gen_finished: message.gen_finished, extra: structuredClone(message.extra) };
            }
            showPending();
            finalizedMessages.add(message);
            if (job) { job.finalizedMessage = message; job.finalizationKey = key; }
            await saveCurrentChat(key);
            log('bg:finalized', { s: who, index, last: isLast, type, orphan: !job });
            if (job) { if (session) session.unread = false; drop(job); }
            if (isLast) await emit(events.GENERATION_ENDED, ctx().chat.length);
        } catch (error) {
            logError('bg-finalize', error);
            showPending();
            // Keep the response until its final save is confirmed. Native saveChat
            // may resolve after swallowing a failed HTTP request.
            if (job && jobs.has(job.id)) {
                job.bgUnconfirmed = false;
                job.saveFailed = true; if (session) session.unread = true;
                if (touched && current().key === key && c.chat[index] === message) {
                    (message.extra ||= {}).tct_bg = job.id;
                    message.extra.tct_bg_type = type;
                    if (type === 'swipe') message.extra.tct_bg_swipe = swipeIndex;
                }
                persist();
            } else if (touched && current().key === key && c.chat[index] === message) {
                Object.assign(message.extra ||= {}, meta);
            }
            notify(`${job ? cardLabel(job.key, job.name) + '的' : '这条'}回复数据已保留，但收尾或保存尚未完成，可重试：${shortError(error)}`);
        }
    }
    function replayFailed(job, session, reason) {
        log('reattach:failed', { reason, s: sid(job.key), ...genState() });
        releaseReplay();
        if (reason === 'hung') unstick('replay-hung');
        try {
            // 重新生成可能已经把半截回复删掉了：按现在的聊天状态重新判断写回方式。
            if (current().key === job.key && job.type !== 'swipe' && job.type !== 'continue' && ctx().chat.length === job.baseLength) job.created = false;
        } catch { /* keep as is */ }
        job.retries = (job.retries || 0) + 1;
        if (job.retries >= 2 || job.type === 'swipe' || job.type === 'continue') {
            job.mismatch = true; session.unread = true;
            notify(`${cardLabel(job.key, job.name)}的后台回复没能自动写入。可在并行面板里点“…”直接写入原消息、复制或丢弃。`);
        } else scheduleReattach(1500);
        render();
    }
    function trigger(mode) {
        const c = ctx();
        const click = id => { const node = doc.getElementById(id); if (node) { node.click(); return true; } return false; };
        const run = type => Promise.resolve().then(() => c.generate(type)).catch(error => console.warn('[酒馆优化] 回放失败', error));
        if (mode === 'regenerate') { if (!click('option_regenerate')) void run('regenerate'); }
        else if (mode === 'continue') { if (!click('option_continue')) void run('continue'); }
        else if (mode === 'swipe') {
            if (typeof c.swipe?.right === 'function') Promise.resolve().then(() => c.swipe.right()).catch(() => {});
            else doc.querySelector('#chat .last_mes .swipe_right')?.click();
        } else {
            // 末尾不是用户消息的普通生成：先收起输入框草稿，避免被当成新消息发出。
            const input = doc.getElementById('send_textarea');
            if (input?.value) { replayArm.draft = input.value; input.value = ''; }
            void run('normal');
        }
    }
    const editingMessage = () => !!doc.querySelector('#chat .edit_textarea, #chat .reasoning_edit_textarea');
    async function openSession(target) {
        if (disposed) return;
        if (target?.chatId) target = { ...target, chatId: String(target.chatId).replace(/\.jsonl$/i, '') };
        if (host.__TCT_BRANCH__) return notify('请等待分支保存完成。');
        if (editingMessage()) return notify('请先保存或取消正在编辑的消息，避免丢失修改。');
        if (switching) {
            // One native chat switch at a time, including slow save/replay.
            pendingSwitch = target; log('switch:queued'); refreshTabs(); return;
        }
        deferredSwitch = null;
        let originKey = null, draftNode = null, priorReadOnly = false;
        switching = true; switchingTo = target; switchingSince = Date.now(); updateHandoff(); refreshTabs();
        const known = target.chatId ? target.avatar + '\n' + target.chatId : [...sessions.keys()].find(key => key.startsWith(target.avatar + '\n'));
        log('switch:start', { to: known ? sid(known) : 'new', chat: !!target.chatId, ...genState() });
        try {
            recordReading();
            const now = current();
            if (now.avatar === target.avatar && (!target.chatId || now.chatId === target.chatId)) { log('switch:already-here'); panelOpen = false; pickerOpen = false; render(); scheduleReattach(50); return; }
            const character = ctx().characters.find(item => item?.avatar === target.avatar);
            // Saves are serialized. Only wait for a file that navigation may
            // load, including an intermediate chat when selecting a character.
            const touchesWrite = () => bgWriter && (bgWriter.key === now.key || (bgWriter.avatar === target.avatar
                && (now.avatar !== target.avatar || !target.chatId || bgWriter.chatId === target.chatId)));
            if (touchesWrite()) {
                log('switch:wait-bg');
                const ready = await waitFor(() => pendingSwitch || !touchesWrite(), 26000);
                if (disposed || pendingSwitch) return;
                if (!ready) { notify('后台回复仍在保存，请稍后再切换。'); return; }
            }
            if (reattachBusy || replayArm) {
                // Keep this selection while the previous chat is preparing its
                // native replay. Once attached, detach that same live response
                // normally; never start a second request or change chat mid-save.
                log('switch:wait-replay');
                const ready = await waitFor(() => pendingSwitch || (!reattachBusy && !replayArm), 47000);
                if (disposed || pendingSwitch) return;
                if (!ready) { log('switch:replay-timeout'); notify('酒馆仍在接回后台回复，请稍后再切换。后台生成会继续。'); return; }
            }
            if (sendWait() && !isGenerating()) {
                // 刚按下发送：等酒馆把这次生成立起来，否则消息会被发到切换后的聊天里。
                log('switch:wait-send');
                await waitFor(() => pendingSwitch || isGenerating() || !sendWait(), sendWait(), 30);
                if (disposed || pendingSwitch) return;
            }
            if (isGenerating() || foregroundJob()?.pendingDetach || hasGenerationLease()) {
                const job = foregroundJob();
                const processor = nativeStream();
                if (!ctx().groupId && !job?.pendingDetach) {
                    if (building?.key === curKey) return deferSwitch(target, 'preparing', '正在准备请求，发出后会转入后台并自动切换对话。');
                    if (!job) return deferSwitch(target, 'untracked', '暂时无法接管当前生成，回复结束后会自动切换对话。');
                    if (processor?.toolCalls?.length && !collectingTools(job, processor)) {
                        return deferSwitch(target, 'tool', '酒馆正在执行工具，处理完会自动切换对话。');
                    }
                    if (job.status !== 'running' || processor?.isFinished) {
                        return deferSwitch(target, 'finishing', '正在处理回复，完成后会自动切换对话。');
                    }
                }
                if (!job) { log('switch:blocked-untracked', genState()); notify('当前这次生成无法转入后台（群聊、扩展自己的请求或不支持的接口）。请等待完成或先停止。'); return; }
                if (!(await detach(job))) {
                    if (!disposed && job.pendingDetach && !job.saveFailed && !pendingSwitch) {
                        deferSwitch(target, 'detach', '正在保存原对话，保存后会自动切换。');
                    }
                    return;
                }
                if (disposed || pendingSwitch) return;
            }
            if (nativeStream() || nativeSaving?.() === true || hasGenerationLease()) {
                log('switch:wait-save');
                const idle = await waitFor(() => pendingSwitch || (!isGenerating() && !hasGenerationLease() && !isSwiping() && !nativeStream() && nativeSaving?.() !== true), 8000);
                if (disposed || pendingSwitch) return;
                if (!idle) return deferSwitch(target, 'saving', '正在保存原对话，保存后会自动切换。');
            }
            if (disposed) return;
            if (profile?.blocked) {
                const ready = await waitFor(() => !profile?.blocked, 8000);
                if (disposed) return;
                if (!ready) { notify('角色配置正在恢复或尚未恢复，请先确认预设和代理后再切换。'); return; }
            }
            profile?.flush?.();
            const leavingKey = current().key;
            if (nativeSaveChains.has(leavingKey)) {
                try { while (nativeSaveChains.has(leavingKey)) await nativeSaveChains.get(leavingKey); }
                catch { notify('当前聊天保存失败，请恢复连接后再切换。'); return; }
                if (disposed) return;
            }
            if (nativeSaveFailures.has(current().key) || sessions.get(current().key)?.job?.awaitingNativeSave) {
                try { await saveCurrentChat(current().key); settle(); }
                catch { notify('当前聊天保存重试失败，回复已保留，请恢复连接后再切换。'); return; }
            }
            if (disposed || pendingSwitch) return;
            const c = ctx();
            const index = c.characters.findIndex(character => character?.avatar === target.avatar);
            if (index < 0) { log('switch:no-character'); notify('没有找到这个角色，请先刷新角色列表。'); return; }
            if (target.chatId) {
                const exists = await chatExists(character, target.chatId);
                if (disposed || pendingSwitch) return;
                if (target.fresh ? exists !== false : !exists) {
                    log('switch:chat-missing');
                    notify(target.fresh ? '无法确认新聊天名称可用，请重试。' : '无法确认这份聊天仍在历史中，未打开或新建。请检查角色记录。');
                    return;
                }
            }
            panelOpen = false; pickerOpen = false; render();
            originKey = current().key;
            draftNode = doc.getElementById('send_textarea');
            if (draftNode && originKey) {
                if (draftNode.value) drafts.set(originKey, String(draftNode.value)); else drafts.delete(originKey);
                priorReadOnly = draftNode.readOnly;
                // Avoid keystrokes landing in an intermediate native chat while loading.
                draftNode.readOnly = true;
            }
            const select = () => Promise.resolve(ctx().selectCharacterById(index, { switchMenu: false }));
            if (c.groupId || String(c.characterId) !== String(index)) {
                log('switch:select');
                if (await select() === false) return;
                if (current().avatar !== target.avatar && !isGenerating()) {
                    // 酒馆正在保存聊天时会拒绝切换，稍等再试一次。
                    log('switch:retry', genState());
                    await delay(900);
                    await select();
                }
            }
            if (current().avatar !== target.avatar) { log('switch:not-switched', genState()); notify('酒馆没有完成切换（可能还在保存或生成），请稍后再试。'); return; }
            if (target.chatId && current().chatId !== target.chatId) {
                log('switch:open-chat');
                if (await c.openCharacterChat(target.chatId) === false) return;
                if (current().key !== target.avatar + '\n' + target.chatId) throw new Error('指定聊天未成功打开。');
            }
            log('switch:done', { ms: Date.now() - switchingSince });
        } catch (error) {
            logError('switch', error);
            notify(`切换失败：${shortError(error)}`);
        } finally {
            if (draftNode) {
                const arrived = current().key;
                const input = doc.getElementById('send_textarea') || draftNode;
                if (arrived && (originKey || drafts.has(arrived))) {
                    const next = drafts.get(arrived) || '';
                    drafts.delete(arrived);
                    if (input.value !== next) { input.value = next; input.dispatchEvent(new host.Event('input', { bubbles: true })); }
                }
                draftNode.readOnly = priorReadOnly; input.readOnly = priorReadOnly;
            }
            switching = false; switchingTo = null;
            if (disposed) return;
            syncCurrent(); render();
            const next = pendingSwitch; pendingSwitch = null;
            if (next && !disposed) void openSession(next);
            else { scheduleReattach(50); later(pumpBgWrites, 400); }
        }
    }
    async function chatExists(character, chatId) {
        try {
            const response = await withTimeout(host.fetch('/api/characters/chats', {
                method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ avatar_url: character.avatar, ch_name: character.name, simple: true }),
            }), 10000, '读取聊天列表');
            if (!response.ok) return null;
            const data = await response.json();
            if (data?.error && Number(character.chat_size) === 0 && !chatTimestamp(character.date_last_chat)) return false;
            if (!data || data.error || typeof data !== 'object' || Object.values(data).some(item => typeof item?.file_name !== 'string')) return null;
            return Object.values(data).some(item => item && typeof item.file_name === 'string' && item.file_name.replace(/\.jsonl$/i, '') === chatId);
        } catch (error) { logError('chat-list', error); return null; }
    }
    // Closing a foreground branch returns to its source, when still open.
    // Keep the original tab until navigation really completed. Never remove
    // a draft that changed while the destination was loading.
    async function closeTab(key) {
        const session = sessions.get(key);
        if (!session || switching || host.__TCT_BRANCH__) return;
        if (session.job && (!session.job.bgWritten || session.job.status === 'running')) {
            notify('回复还在生成或等待写入，请先切回处理。'); return;
        }
        if (key !== curKey) return closeSession(session);
        if (sessions.size < 2 || session.job || editingMessage() || isGenerating() || nativeStream() || nativeSaving?.()
            || nativeSaveFailures.has(key) || nativeSaveChains.has(key)) return;
        const items = [...sessions.values()], index = items.indexOf(session);
        const source = String(ctx().chatMetadata?.main_chat || '').replace(/\.jsonl$/i, '');
        const parent = source && items.find(s => s !== session && s.avatar === session.avatar && s.chatId === source);
        const target = parent || items[index - 1] || items[index + 1];
        const draft = doc.getElementById('send_textarea')?.value || '';
        if (draft && !host.confirm('这个标签里还有未发送的草稿。确定丢弃草稿并关闭标签？')) return;
        await openSession(target);
        if (current().key === target.key && !switching && (drafts.get(key) || '') === draft) closeSession(session, draft);
    }
    function closeSession(session, confirmedDraft = '') {
        if (session.key === curKey || switching || sessions.get(session.key) !== session) return;
        if (nativeSaveFailures.has(session.key) || nativeSaveChains.has(session.key) || session.job?.saveFailed || session.job?.awaitingNativeSave) {
            notify('这个对话还有内容未保存，请先切回处理。'); return;
        }
        if (drafts.has(session.key) && drafts.get(session.key) !== confirmedDraft && !host.confirm('这个会话还有未发送的草稿。仍然关闭？')) return;
        if (session.job) {
            if (session.job.attached && isGenerating()) { notify('这个对话正在前台生成，请先停止或等待完成。'); return; }
            drop(session.job, { abort: true });
        }
        drafts.delete(session.key);
        sessions.delete(session.key); readings.delete(session.key); nativeSaveSequence.delete(session.key);
        log('session:close', { s: sid(session.key) });
        syncCurrent();
        controlsKey = null; render();
    }
    // 自动写回做不了时的补救：把完整文本直接填进当初那条半截回复（不经过酒馆的生成流程）。
    // 这条消息是不是“正在被重新生成、但文件里还没删掉”的那条旧回复
    function isOldReply(job, message) {
        const old = job?.regenOld;
        if (!old || !message || message.is_user) return false;
        const text = String(message.mes ?? '');
        return (message.send_date ?? null) === old.date && text.length === old.len && text.startsWith(old.head);
    }
    // 带着“后台已写入、等待收尾”标记、但插件里已经没有对应记录的消息（只看最近几条）
    function orphanIndex() {
        try { const chat = ctx().chat; for (let i = chat.length - 1; i >= Math.max(0, chat.length - 5); i--) { const id = chat[i]?.extra?.tct_bg; if (id && !jobs.has(id)) return i; } } catch { /* not ready */ }
        return -1;
    }
    function markedIndex(job, field = 'tct_job') {
        try { const chat = ctx().chat; for (let i = chat.length - 1; i >= 0; i--) if (chat[i]?.extra?.[field] === job.id) return i; } catch { /* not ready */ }
        return -1;
    }
    async function writeDirect(job) {
        let writtenIndex = -1;
        try {
            if (current().key !== job.key) { notify('请先切到这份聊天再写入。'); return; }
            if (isGenerating() || nativeStream() || nativeSaving?.() === true || job.pendingDetach) { notify('酒馆正在生成或处理回复，请等它结束再写入。'); return; }
            const c = ctx(), index = markedIndex(job), got = parsed(job), text = String(got.text || '').trim();
            if (index < 0 || !text) { notify('没有找到可写入的位置或文本，可以改用“复制回复”。'); return; }
            writtenIndex = index;
            const message = c.chat[index];
            const full = job.type === 'continue' && job.cont ? job.cont.mes + got.text : text;
            if (job.type === 'swipe' && Array.isArray(message.swipes)) {
                const slot = message.swipes.length > job.swipeIndex ? job.swipeIndex : message.swipes.push(full) - 1;
                message.swipes[slot] = full;
                if (Number(message.swipe_id) === slot) message.mes = full;
            } else {
                message.mes = full;
                if (Array.isArray(message.swipes) && message.swipes.length) message.swipes[Number(message.swipe_id) || 0] = full;
            }
            message.extra ||= {};
            if (got.reasoning && !message.extra.reasoning) message.extra.reasoning = got.reasoning;
            delete message.extra.tct_job;
            try { c.updateMessageBlock?.(index, message); } catch (error) { logError('write-direct:render', error); }
            try { if (events.MESSAGE_UPDATED) await emitter.emit(events.MESSAGE_UPDATED, index); } catch (error) { logError('write-direct:event', error); }
            await saveCurrentChat(job.key);
            log('write-direct', { s: sid(job.key), index, type: job.type });
            drop(job);
            notify('已把完整回复写入原来那条消息。');
        } catch (error) {
            job.saveFailed = true;
            if (current().key === job.key) {
                const message = writtenIndex >= 0 ? ctx().chat[writtenIndex] : null;
                if (message && !message.is_user) (message.extra ||= {}).tct_job = job.id;
            }
            persist(); logError('write-direct', error); notify(`写入失败，回复已保留，可重试：${shortError(error)}`);
        }
    }
    function stopSession(session) {
        const job = session.job;
        if (session.key === current().key && (!job || (job.attached && !job.pendingDetach))) { try { ctx().stopGeneration(); } catch (error) { notify(`停止失败：${shortError(error)}`); } return; }
        if (job?.status === 'running') {
            if (!job.head) { drop(job, { abort: true }); notify('已停止，这次回复还没有收到内容。'); return; }
            // 保留已收到的部分，切回后照常写入。
            job.keepPartial = true; job.status = 'done';
            try { job.ac.abort(); } catch { /* ignore */ }
        }
        queueRender();
    }
    async function copyText(value, done) {
        try { await host.navigator.clipboard.writeText(value); notify(done); }
        catch {
            const area = element('textarea'); area.id = 'tct-diagnostic-text'; area.value = value; area.readOnly = true; area.style.cssText = 'width:calc(100% - 40px);height:180px';
            picker.replaceChildren(element('p', 'tct-muted', '浏览器不允许自动复制，请长按下面的文字全选后复制。'), area, button('返回', () => { pickerOpen = false; render(); }));
            pickerOpen = true; panelOpen = true; render(); area.focus(); area.select();
        }
    }
    function copyJob(job) {
        if (needsNative(job)) return copyText(bodyText(job), '已复制工具调用的原始响应。');
        const { text, reasoning } = parsed(job);
        return copyText(text || reasoning || bodyText(job), '已复制回复文本。');
    }
    function diagnosticReport() {
        let appVersion = null;
        try { appVersion = doc.querySelector('#version_display, #version_display_welcome')?.textContent?.trim().slice(0, 80) || null; } catch { /* optional */ }
        return {
            plugin: VERSION, time: new Date().toISOString(), uptimeMs: Date.now() - startedAt,
            userAgent: host.navigator.userAgent, tauri: !!(host.__TAURI__ || host.__TAURI_INTERNALS__), app: appVersion,
            viewport: [host.innerWidth, host.innerHeight], visible: doc.visibilityState,
            mainApi: (() => { try { return ctx().mainApi; } catch { return null; } })(),
            group: !!current().group, current: sid(curKey),
            state: { ...genState(), switching, switchingForMs: switching ? Date.now() - switchingSince : 0, reattachBusy, replayArmed: !!replayArm, fetchArmed: !!armed, parallelOn: isOn(), fetchHooked: host.fetch === parallelFetch, hasPromptEvent: !!events.GENERATE_AFTER_DATA, panelOpen, drafts: drafts.size },
            replyStorage: { ...storageStatus },
            backgroundWrite: { enabled: settings.backgroundWrite !== false, progress: settings.backgroundProgress === true, blocked: bgBlocked, active: bgActive, fast: canFastWrite({ type: 'normal', status: 'done' }) },
            sessions: [...sessions.values()].map(s => ({ s: sid(s.key), here: s.key === curKey, unread: s.unread,
                job: s.job ? { type: s.job.type, status: s.job.status, attached: s.job.attached, detaching: s.job.detaching, http: s.job.head?.status ?? null, bytes: s.job.bytes, created: s.job.created, mismatch: !!s.job.mismatch } : null })),
            errors, log: logs.map(entry => entry.length > 2 ? `${entry[0]} ${entry[1]} ${JSON.stringify(entry[2])}` : `${entry[0]} ${entry[1]}`),
        };
    }
    const exportDiagnostics = () => copyText(JSON.stringify(diagnosticReport(), null, 1), '诊断记录已复制，可以直接粘贴发送。');

    // ----- 提示音 -----
    const soundKey = 'tavern-optimizer.completion-sound';
    let nightMode = false, soundEnabled = true, audioContext = null;
    try { nightMode = host.localStorage.getItem('tavern-optimizer.night-mode') === 'on'; } catch { /* default */ }
    try { soundEnabled = host.localStorage.getItem(soundKey) !== 'off'; } catch { /* default */ }
    function unlockSound() {
        if (!soundEnabled || disposed) return;
        try {
            const Audio = host.AudioContext || host.webkitAudioContext;
            if (!Audio) return;
            audioContext ||= new Audio();
            if (audioContext.state === 'suspended') void audioContext.resume().catch(() => {});
        } catch { /* 音频限制不能影响聊天 */ }
    }
    function completionSound() {
        if (!soundEnabled || disposed || audioContext?.state !== 'running') return;
        try {
            const at = audioContext.currentTime;
            const gain = audioContext.createGain(); gain.connect(audioContext.destination);
            gain.gain.setValueAtTime(0, at);
            gain.gain.linearRampToValueAtTime(0.10, at + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.001, at + 0.6);
            const tone = audioContext.createOscillator(); tone.type = 'sine';
            tone.frequency.setValueAtTime(660, at); tone.frequency.setValueAtTime(880, at + 0.16);
            tone.connect(gain);
            tone.onended = () => { tone.disconnect(); gain.disconnect(); };
            tone.start(at); tone.stop(at + 0.65);
        } catch { /* 没有输出设备 */ }
    }
    host.addEventListener('pointerdown', unlockSound, true);
    host.addEventListener('keydown', unlockSound, true);
    teardown.push(() => {
        host.removeEventListener('pointerdown', unlockSound, true); host.removeEventListener('keydown', unlockSound, true);
        if (audioContext) void audioContext.close().catch(() => {});
    });
    // ----- 完成提醒：振动、系统通知、标题未读数。只针对后台会话（静默生成不会建任务）。 -----
    const alertOn = () => settings.completionAlert !== false;
    const notices = new Map();
    function completionAlert(job) {
        if (!alertOn() || disposed) return;
        const away = doc.hidden || job.key !== curKey;
        if (!away) return;
        try { host.navigator.vibrate?.([120, 60, 120]); } catch { /* 不支持振动 */ }
        if (settings.completionNotify !== true || !doc.hidden) return;
        try {
            if (host.Notification?.permission !== 'granted') return;
            const key = job.key;
            const note = new host.Notification('酒馆优化', { body: `${job.name || '角色'} ${jobError(job) ? '的后台生成失败' : needsNative(job) ? '已收到工具调用，请切回处理' : '的回复已完成'}`, tag: 'tct-' + key });
            notices.get(key)?.close?.(); notices.set(key, note);
            note.onclick = () => {
                try { host.focus(); } catch { /* ignore */ }
                try { note.close(); } catch { /* ignore */ }
                notices.delete(key);
                const session = sessions.get(key);
                if (session && !disposed) void openSession(session);
            };
            note.onclose = () => { if (notices.get(key) === note) notices.delete(key); };
        } catch { /* 通知不可用 */ }
    }
    const TITLE_MARK = /^\(\d+\) /;
    function updateTitle(count) {
        try {
            const base = doc.title.replace(TITLE_MARK, '');
            const next = !disposed && alertOn() && isOn() && count > 0 ? `(${count}) ${base}` : base;
            if (doc.title !== next) doc.title = next;
        } catch { /* ignore */ }
    }
    teardown.push(() => {
        try { doc.title = doc.title.replace(TITLE_MARK, ''); } catch { /* ignore */ }
        for (const note of notices.values()) { try { note.close(); } catch { /* ignore */ } }
        notices.clear();
    });

    // ----- 界面 -----
    let panelOpen = false, pickerOpen = false, menuOpen = false, controlsKey = null;
    let titleSignature = '';
    let renderPending = false, pointerActive = false;
    const element = (tag, className, text) => {
        const node = doc.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    };
    const button = (text, fn, label = text) => {
        const node = element('button', 'tct-button', text);
        node.type = 'button'; node.title = label; node.setAttribute('aria-label', label);
        node.addEventListener('click', fn);
        return node;
    };
    const shortError = error => String(error?.message || error || '未知错误').slice(0, 240);
    function iconButton(label, name, action) {
        const node = button('', action, label); node.classList.add('tct-icon-button');
        const paths = { minus: 'M5 12h14', more: 'M5 12h.01M12 12h.01M19 12h.01' };
        const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'tct-icon'); svg.setAttribute('aria-hidden', 'true');
        const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', paths[name] || paths.more);
        svg.append(path); node.append(svg); return node;
    }
    const portraitCache = new Map();
    function stablePortrait(slot, item) {
        const id = slot + '|' + item.avatar + '|' + item.name;
        let face = portraitCache.get(id);
        if (!face) {
            face = portrait(item, false);
            portraitCache.set(id, face);
            if (portraitCache.size > 60) portraitCache.delete(portraitCache.keys().next().value);
        }
        return face;
    }
    function portrait(item, lazy = true) {
        const face = element('span', 'tct-portrait', [...(item.name || '聊')][0]);
        face.setAttribute('aria-hidden', 'true');
        try {
            const url = item.avatar && ctx().getThumbnailUrl?.('avatar', item.avatar);
            if (url) {
                const img = doc.createElement('img'); img.alt = ''; if (lazy) { img.loading = 'lazy'; img.decoding = 'async'; } img.src = url;
                img.addEventListener('error', () => img.remove(), { once: true }); face.append(img);
            }
        } catch { /* 缩略图不可用时保留首字 */ }
        return face;
    }
    const ui = createTabPanel(host, 'low-memory', () => {
        panelOpen = false; pickerOpen = false; menuOpen = false; render();
    });
    const { panel, picker, notify } = ui;
    teardown.push(ui.dispose);
    const handoffIndicator = element('div'); handoffIndicator.id = 'tct-handoff'; handoffIndicator.hidden = true;
    handoffIndicator.setAttribute('role', 'status'); handoffIndicator.setAttribute('aria-live', 'polite');
    const handoffLabel = element('span'); handoffIndicator.append(handoffLabel);
    doc.body.append(handoffIndicator);
    const library = createChatLibrary(host, { account, panel, notify, render });
    teardown.push(library.dispose);
    on(events.CHAT_RENAMED, data => { library.rename(data); queueRender(); });
    const tabs = createSessionTabs(host, {
        mode: 'low-memory',
        chooseMode: () => {
            panelOpen = false; pickerOpen = false; render(); ui.toggleMode();
        },
        openWorldBook: () => {
            panelOpen = false; pickerOpen = false; render();
            host.__TCT_OPEN_WORLDBOOK__?.();
        },
        openVisualStudio: () => {
            panelOpen = false; pickerOpen = false; render();
            host.__TCT_OPEN_VISUAL__?.();
        },
        getVisualEnabled: () => settings?.visual?.enabled !== false,
        toggleVisualEnabled: () => {
            host.__TCT_TOGGLE_VISUAL_ENABLED__?.();
        },
        select: key => { const session = sessions.get(key); if (session) return openSession(session); },
        close: closeTab,
        add: () => { pickerMemo = { intent: 'open' }; showPicker(); },
        addFresh: () => { pickerMemo = { intent: 'new' }; showPicker(); },
        menu: () => {
            panelOpen = !panelOpen || pickerOpen; pickerOpen = false;
            controlsKey = null; render();
        },
    });
    teardown.push(tabs.dispose);
    const filter = createSessionFilter(panel, tabs);
    function jobProgress(job) {
        if (!job?.bytes) return '等首字';
        if (wholeBody(job)) return '接收中';
        // Once text arrives we need no more preview parsing for the strip.
        if (job.previewState?.out?.text) return '';
        const got = parsed(job);
        return got.tools ? '工具中' : got.text ? '' : got.reasoning ? '思考中' : '等首字';
    }
    function refreshTabs() {
        const visible = isOn();
        const items = [];
        const target = pendingSwitch || deferredSwitch?.target || switchingTo;
        if (visible) for (const session of sessions.values()) {
            const here = curKey === session.key, job = session.job;
            const queued = !here && target?.avatar === session.avatar && target.chatId === session.chatId;
            const busy = job?.status === 'running' || (here && isGenerating());
            const saving = nativeSaveChains.has(session.key) || (here && nativeSaving?.() === true);
            const pending = nativeSaveFailures.has(session.key) || job?.saveFailed || job?.awaitingNativeSave || job?.bgUnconfirmed;
            const failed = job && !job.attached && (job.mismatch || job.formatBlocked || jobError(job));
            const state = busy ? 'running' : saving ? 'saving' : pending ? 'pending' : failed ? 'error' : '';
            const progress = !queued && busy && (job?.status === 'running' ? jobProgress(job) : building?.key === session.key ? '准备中' : '');
            items.push({
                id: session.key, name: session.name, chat: session.chatId, avatar: session.avatar,
                alias: library.alias(session.avatar, session.chatId), busy, progress: progress || '',
                issue: !!(nativeSaveFailures.has(session.key) || job?.saveFailed || job?.bgUnconfirmed || failed || job?.truncated),
                state: queued ? 'switching' : state, unread: session.unread, draft: here ? !!doc.getElementById('send_textarea')?.value : drafts.has(session.key),
                canClose: !queued && !switching && !busy && !saving && !pending && (!job || job.bgWritten)
                    && (!here || (sessions.size > 1 && !job && !editingMessage() && !nativeStream())),
            });
        }
        tabs.update({ visible, win: host, selected: curKey, items, transitioning: switching });
    }
    teardown.push(() => { doc.body.removeAttribute('data-tct-handoff'); handoffIndicator.remove(); });

    // Native stop/send controls describe the one foreground consumer, not the
    // retained network requests. Show an explicit handoff state over that spot
    // while it is released/reconnected; keep all native flags/events intact.
    function updateHandoff() {
        const job = sessions.get(current().key)?.job;
        const pending = job && !job.mismatch && !job.formatBlocked && (!job.attached || job.pendingDetach);
        const visible = !disposed && isOn() && !!((switching && jobs.size) || reattachBusy || replayArm || pending);
        handoffIndicator.hidden = !visible;
        if (!visible) { doc.body.removeAttribute('data-tct-handoff'); return; }
        const running = [...jobs.values()].some(item => item.status === 'running');
        const label = switching ? (running ? '切换中 · 后台继续生成' : '正在切换对话') : (running ? '接回中 · 后台继续生成' : '正在接回回复');
        if (handoffLabel.textContent !== label) handoffLabel.textContent = label;
        let rect;
        for (const id of ['rightSendForm', 'mes_stop', 'send_but', 'send_textarea']) {
            const candidate = doc.getElementById(id)?.getBoundingClientRect();
            if (candidate?.width && candidate.height) { rect = candidate; break; }
        }
        if (!rect) { handoffIndicator.hidden = true; doc.body.removeAttribute('data-tct-handoff'); return; }
        const size = 26, viewport = host.visualViewport;
        const leftBound = viewport?.offsetLeft || 0, topBound = viewport?.offsetTop || 0;
        const width = viewport?.width || host.innerWidth, height = viewport?.height || host.innerHeight;
        handoffIndicator.style.left = `${Math.max(leftBound + 8, Math.min(leftBound + width - size - 8, rect.right - size))}px`;
        handoffIndicator.style.top = `${Math.max(topBound + 8, Math.min(topBound + height - size - 8, rect.top + (rect.height - size) / 2))}px`;
        handoffIndicator.dataset.night = String(nightMode);
        doc.body.setAttribute('data-tct-handoff', 'true');
    }
    let handoffTimer = null;
    const scheduleHandoff = () => { if (handoffTimer === null && !disposed) handoffTimer = later(() => { handoffTimer = null; updateHandoff(); }, 60); };
    const handoffObserver = typeof host.MutationObserver === 'function' ? new host.MutationObserver(scheduleHandoff) : null;
    for (const id of ['send_but', 'mes_stop']) {
        const node = doc.getElementById(id); if (node) handoffObserver?.observe(node, { attributes: true, attributeFilter: ['style', 'class'] });
    }
    teardown.push(() => handoffObserver?.disconnect());

    const draftInput = doc.getElementById('send_textarea');
    let hasDraft = !!draftInput?.value;
    const updateDraft = () => {
        if (hasDraft !== !!draftInput.value) { hasDraft = !!draftInput.value; refreshTabs(); if (panelOpen && !pickerOpen) filter.refresh(); }
    };
    draftInput?.addEventListener('input', updateDraft);
    teardown.push(() => draftInput?.removeEventListener('input', updateDraft));
    host.addEventListener('resize', scheduleHandoff);
    host.visualViewport?.addEventListener('resize', scheduleHandoff);
    teardown.push(() => { host.removeEventListener('resize', scheduleHandoff); host.visualViewport?.removeEventListener('resize', scheduleHandoff); });

    panel.addEventListener('pointerdown', () => { pointerActive = true; }, true);
    const releasePointer = () => { pointerActive = false; };
    host.addEventListener('pointerup', releasePointer, true);
    host.addEventListener('pointercancel', releasePointer, true);
    teardown.push(() => { host.removeEventListener('pointerup', releasePointer, true); host.removeEventListener('pointercancel', releasePointer, true); });
    function queueRender() {
        if (renderPending || disposed) return;
        renderPending = true;
        later(() => { renderPending = false; if (!disposed) { if (pointerActive) queueRender(); else render(); } }, 160);
    }

    // 两步确认：第一次点击变成确认文字，4 秒内再点才执行。不依赖 window.confirm。
    let confirmId = null, confirmTimer = null;
    function confirmButton(label, sureLabel, id, action) {
        const sure = confirmId === id;
        const node = button(sure ? sureLabel : label, () => {
            cancelLater(confirmTimer);
            if (confirmId === id) { confirmId = null; action(); render(); return; }
            confirmId = id; confirmTimer = later(() => { confirmId = null; queueRender(); }, 4000);
            render();
        }, label);
        if (sure) node.classList.add('tct-danger');
        return node;
    }
    function stateOf(session) {
        const job = session.job, here = session.key === curKey;
        if (nativeSaveFailures.has(session.key) && job?.status !== 'running') {
            return { state: 'error', label: here ? '保存失败 · 点右侧“…”重试' : '保存失败 · 请切回处理' };
        }
        if (job?.status === 'running') {
            const foreground = here && job.attached && !job.detaching && !job.pendingDetach;
            const got = parsed(job);
            const prefix = foreground ? '正在回复' : '后台生成中';
            const detail = got.tools ? '接收工具调用' : got.text ? '已收到 ' + got.text.length + ' 字'
                : got.reasoning ? '思考中（' + got.reasoning.length + ' 字）'
                : job.bytes && wholeBody(job) ? '非流式 · 已接收 ' + Math.max(1, Math.round(job.bytes / 1024)) + ' KB'
                : '等待首个字';
            return { state: 'busy', busy: true, label: [prefix, detail, elapsedTime(job.startedAt)].filter(Boolean).join(' · ') };
        }
        if (job && (!job.attached || job.detaching || job.pendingDetach)) {
            if (job.bgUnconfirmed) return { state: 'error', label: here ? '核对后台保存结果…' : '后台保存未确认 · 请切回检查' };
            if (job.formatBlocked) return { state: 'done', label: '请恢复原接口和流式设置后再切回' };
            if (job.mismatch) return { state: 'error', label: '未自动写入 · 点右侧“…”处理' };
            if (jobError(job)) return { state: 'error', label: '生成失败 · 切回查看原因' };
            if (needsNative(job)) return { state: 'done', label: here ? '正在处理工具调用…' : '已收到工具调用 · 切回处理' };
            if (job.bgWritten) return { state: 'done', label: here ? '正在收尾…' : job.truncated ? '已中断 · 已收到的部分已存入聊天' : '已完成 · 已存入聊天，切回即可看' };
            return { state: 'done', label: here ? '正在写回…' : job.truncated ? '已中断 · 切回写入已收到的部分' : '已完成 · 点击切回查看' };
        }
        if (here && isGenerating()) return { state: 'busy', busy: true, label: '正在回复…' };
        return { state: 'idle', label: here ? '当前对话' : '待命' };
    }
    function preview(session) {
        try {
            if (session.job && (!session.job.attached || session.job.pendingDetach)) {
                const { text, reasoning } = parsed(session.job);
                if (text || reasoning) return (text || reasoning).slice(-200);
            }
            if (session.key === curKey) {
                const chat = ctx().chat;
                for (let i = chat.length - 1; i >= 0; i--) if (chat[i] && !chat[i].is_user && !chat[i].is_system) return String(chat[i].mes || '').slice(-200);
            }
        } catch { /* 尚未就绪 */ }
        return '';
    }
    function updateTabs() {
        refreshTabs();
        const completed = [...sessions.values()].filter(s => s.unread);
        const titleSig = `${alertOn() && isOn() ? completed.length : 0}|${doc.title}`;
        if (titleSig !== titleSignature) { updateTitle(completed.length); titleSignature = `${alertOn() && isOn() ? completed.length : 0}|${doc.title}`; }
    }
    function applyTheme() { ui.theme(nightMode); host.__TCT_WORLDBOOK_THEME__?.(nightMode); host.__TCT_VISUAL_THEME__?.(nightMode); }
    function setNightMode(value) {
        nightMode = !!value;
        try { host.localStorage.setItem('tavern-optimizer.night-mode', nightMode ? 'on' : 'off'); } catch { /* ignore */ }
        applyTheme(); render();
        host.dispatchEvent(new host.CustomEvent('tct-night-mode', { detail: nightMode }));
    }
    function render() {
        if (disposed) return;
        applyTheme(); updateTabs();
        ui.update(panelOpen, pickerOpen);
        // 重建面板会丢掉焦点（键盘、读屏用户）：记下焦点在哪张卡的哪个按钮上，重建后放回同一位置。
        const focused = doc.activeElement && doc.activeElement !== panel && panel.contains(doc.activeElement) ? focusMark(doc.activeElement) : null;
        // 先填内容再定位：面板高度随内容变化，按旧高度定位会把下半截推到屏幕外。
        if (!panelOpen || pickerOpen || !isOn()) filter.reset();
        if (!library.editing(panelOpen && !pickerOpen && isOn()) && panelOpen) buildPanel();
        if (focused && !panel.contains(doc.activeElement)) restoreFocus(focused);
        updateHandoff();
    }
    const FOCUSABLE = 'button, input, select, textarea, summary';
    function focusMark(node) {
        return { session: node.closest('[data-session]')?.dataset.session ?? null, label: node.getAttribute('aria-label') || node.textContent || '', cls: node.className, id: node.id };
    }
    function restoreFocus(mark) {
        if (!panelOpen || panel.hidden) return;
        const nodes = [...panel.querySelectorAll(FOCUSABLE)].filter(node => (node.closest('[data-session]')?.dataset.session ?? null) === mark.session);
        const target = (mark.id && nodes.find(node => node.id === mark.id)) || nodes.find(node => (node.getAttribute('aria-label') || node.textContent || '') === mark.label)
            || nodes.find(node => node.className === mark.cls) || null;
        try { target?.focus({ preventScroll: true }); } catch { /* ignore */ }
    }
    function buildPanel() {
        if (pickerOpen) { if (picker.parentNode !== panel) panel.replaceChildren(picker); return; }
        const content = doc.createDocumentFragment();
        const row = element('div', 'tct-row');
        const heading = element('span', 'tct-heading', '全部对话');
        const fresh = button('＋ 新建对话', () => { pickerMemo = { intent: 'new' }; showPicker(); }, '新建对话');
        fresh.classList.add('tct-add');
        const add = button('打开对话', () => { pickerMemo = { intent: 'open' }; showPicker(); }, '按文件夹浏览并打开对话');
        row.append(heading, fresh, add, iconButton('收起', 'minus', () => { panelOpen = false; render(); }));
        content.append(row);
        const all = [...sessions.values()];
        if (storageStatus.state === 'failed' || storageStatus.state === 'limited') {
            content.append(element('p', 'tct-error tct-storage-warning', storageStatus.state === 'failed'
                ? '后台回复未能保存到本设备，刷新后可能丢失。请先切回写入或复制回复。'
                : `有 ${storageStatus.omitted} 条后台回复超过本地保存容量，刷新后可能丢失。请先切回写入或复制回复。`));
        }
        const list = element('div', 'tct-session-list'); content.append(list);
        if (!all.length) list.append(element('p', 'tct-muted', current().group ? '群聊暂不支持并行。打开一个单角色聊天后即可使用。' : '打开一个角色聊天后，这里会出现会话。'));
        for (const session of all) {
            const here = session.key === curKey, status = stateOf(session), job = session.job;
            const card = element('div', `tct-card${here ? ' tct-active' : ''}`);
            // Keep the orbit phase when the panel rebuilds around cached faces.
            card.style.setProperty('--tct-orbit-delay', `${-((Date.now() - startedAt) % 12000)}ms`);
            card.dataset.session = session.key; card.dataset.busy = String(!!status.busy); card.dataset.unread = String(!!session.unread); card.dataset.state = status.state;
            const sessionRow = element('div', 'tct-session-row');
            const open = button('', () => void openSession(session), '切换到此会话'); open.classList.add('tct-session-open');
            const copy = element('span', 'tct-session-copy'), title = element('span', 'tct-title');
            title.append(element('span', 'tct-name', session.name));
            if (here) title.append(element('span', 'tct-current', '当前'));
            else if (session.unread) title.append(element('span', 'tct-completed', '新回复'));
            copy.append(title, element('span', 'tct-chat-name', session.chatId), element('span', 'tct-preview', preview(session).replace(/\s+/g, ' ') || '点击进入对话'), element('span', 'tct-status', status.label));
            open.append(stablePortrait('card:' + session.key, session), copy); sessionRow.append(open);
            const more = iconButton('会话操作', 'more', () => { controlsKey = controlsKey === session.key ? null : session.key; render(); });
            more.setAttribute('aria-expanded', String(controlsKey === session.key)); sessionRow.append(more); card.append(sessionRow);
                if (controlsKey === session.key) {
                const controls = element('div', 'tct-actions');
                const sessionChar = session.avatar ? ctx().characters.find(c => c?.avatar === session.avatar) : null;
                if (sessionChar) {
                    controls.append(button('＋ 新开对话', () => void startFresh(sessionChar), `与「${sessionChar.name}」新建空白对话`));
                }
                if (status.busy) controls.append(button('停止生成', () => stopSession(session)));
                if (here && !status.busy && nativeSaveFailures.has(session.key)) {
                    controls.append(button('重试原生保存', () => void retrySave(session)));
                }
                if (job && !job.attached && job.status !== 'running' && job.head && job.mismatch && !needsNative(job) && here && markedIndex(job) >= 0) controls.append(button('直接写入原消息', () => void writeDirect(job)));
                if (job && !job.attached && job.status !== 'running' && job.head && job.bytes > 0) controls.append(button('复制回复', () => void copyJob(job)));
                if (job && !job.attached && !job.bgWritten) { const discard = confirmButton('丢弃回复', '再点一次确认丢弃', 'discard:' + session.key, () => drop(job, { abort: true })); discard.classList.add('tct-danger'); controls.append(discard); }
                if (job?.bgWritten && !here) controls.append(element('span', 'tct-muted', '回复已存入聊天，切回即可看'));
                if (!here) controls.append(job && !job.bgWritten ? confirmButton('关闭会话', job.status === 'running' ? '后台回复会被丢弃，再点确认' : '未写回的回复会被丢弃，再点确认', 'close:' + session.key, () => closeSession(session)) : button('关闭会话', () => closeSession(session)));
                if (here && sessions.size > 1 && !job && !status.busy && !controls.childElementCount) controls.append(button('关闭当前标签', () => void closeTab(session.key)));
                const parent = here && !switching && ctx().chatMetadata?.main_chat;
                library.addActions(controls, tabs.item(session.key), parent, (avatar, chatId) => void openSession({ avatar, chatId }));
                if (!controls.childElementCount) controls.append(element('span', 'tct-muted', '这是当前对话'));
                card.append(controls);
            }
            list.append(card);
        }
        const footer = element('div', 'tct-footer');
        footer.append(button('关闭并行', () => setEnabled(false)), element('span', '', '单页面'), button('更多', () => { menuOpen = !menuOpen; render(); })); content.append(footer);
        if (menuOpen) {
            const menu = element('div', 'tct-menu');
            const theme = button('夜间模式：' + (nightMode ? '开启' : '关闭'), () => setNightMode(!nightMode), '夜间模式');
            theme.setAttribute('role', 'switch'); theme.setAttribute('aria-checked', String(nightMode));
            const sound = button(`完成提示音：${soundEnabled ? '开启' : '关闭'}`, () => {
                soundEnabled = !soundEnabled;
                try { host.localStorage.setItem(soundKey, soundEnabled ? 'on' : 'off'); } catch { /* ignore */ }
                if (soundEnabled) unlockSound();
                render();
            }, '完成提示音');
            sound.setAttribute('role', 'switch'); sound.setAttribute('aria-checked', String(soundEnabled));
            menu.append(theme, sound, button('复制诊断', () => void exportDiagnostics())); content.insertBefore(menu, footer);
        }
        filter.show(content, list);
    }
    function refreshLive() {
        if (disposed || !isOn() || pointerActive || doc.hidden) return;
        // 有的宿主在聊天加载失败、或换了聊天却没发出“聊天已切换”事件时，这里补一次同步，
        // 否则插件会一直以为还停在上一份聊天。
        if (isOn() && !switching && !reattachBusy && current().key !== curKey) {
            log('chat:drift', { from: sid(curKey) });
            gen = null; armed = null; building = null;
            chatSeenAt = Date.now();
            syncCurrent(); showPending(); updateHandoff(); queueRender(); scheduleReattach(50);
        }
        settle(); updateTabs();
        if (deferredSwitch && readyToSwitch()) resumeSwitch(deferredSwitch);
        if (!panelOpen || pickerOpen) return;
        filter.refresh();
        for (const card of panel.querySelectorAll('.tct-card[data-session]:not([hidden])')) {
            const session = sessions.get(card.dataset.session);
            if (!session) continue;
            const status = stateOf(session);
            if (card.dataset.state !== status.state) { render(); return; }
            const label = card.querySelector('.tct-status'); if (label && label.textContent !== status.label) label.textContent = status.label;
            const snippet = card.querySelector('.tct-preview'), mark = (session.job?.bytes ?? -1) + ':' + (session.key === curKey ? ctx().chat?.length : '');
            // 没有新数据就不重算预览，减少生成中每秒的解析和字符串处理。
            if (snippet && snippet.dataset.mark !== mark) { snippet.dataset.mark = mark; const text = preview(session).replace(/\s+/g, ' ') || '点击进入对话'; if (snippet.textContent !== text) snippet.textContent = text; }
        }
    }
    const liveTimer = host.setInterval(refreshLive, 1000);
    teardown.push(() => host.clearInterval(liveTimer));

    // 角色搜索的排序方式，和名称搜索叠加使用；选择记在本机。
    const SORT_KEY = 'tavern-optimizer.picker-sort';
    let pickerMemo = null;        // 进“其他对话”前的搜索词、排序和滚动位置，返回时还原
    function sortSelect() {
        const select = element('select'); select.id = 'tct-sort'; select.setAttribute('aria-label', '角色排序方式');
        for (const [value, label] of SORT_MODES) { const option = element('option', '', label); option.value = value; select.append(option); }
        let saved = 'recent';
        try { saved = host.localStorage.getItem(SORT_KEY) || saved; } catch { /* default */ }
        select.value = SORT_MODES.some(([value]) => value === saved) ? saved : 'recent';
        return select;
    }
    function saveSortMode(value) { try { host.localStorage.setItem(SORT_KEY, value); } catch { /* optional */ } }
    function showPicker() {
        const memo = pickerMemo; pickerMemo = null;
        pickerOpen = true; panelOpen = true;
        const charFs = host.__TCT_CHAR_FS__;
        const curAvatar = current().avatar;
        const curChar = curAvatar ? ctx().characters.find(c => c?.avatar === curAvatar) || null : null;

        if (charFs && typeof charFs.renderPickerView === 'function') {
            let savedSort = 'recent';
            try { savedSort = host.localStorage.getItem(SORT_KEY) || savedSort; } catch { /* optional */ }
            if (!SORT_MODES.some(([v]) => v === savedSort)) savedSort = 'recent';

            charFs.renderPickerView({
                doc,
                container: picker,
                panel,
                characters: ctx().characters,
                currentCharacter: curChar,
                initialState: memo,
                sortModes: SORT_MODES,
                initialSort: savedSort,
                onSaveSort: saveSortMode,
                sortCharactersFn: sortCharacters,
                renderPortraitFn: portrait,
                showRowsFn: showCharacterRows,
                onOpenRecent: c => void openSession({ avatar: c.avatar }),
                onStartNew: c => void startFresh(c),
                onOpenHistory: (c, snapState) => {
                    pickerMemo = snapState;
                    void showHistory(c);
                },
                onClosePicker: () => {
                    pickerOpen = false;
                    render();
                },
                onLayout: () => ui.position(),
            });
            render();
            if (memo?.scroll) panel.scrollTop = memo.scroll;
            return;
        }

        picker.replaceChildren();
        const row = element('div', 'tct-row');
        row.append(element('span', 'tct-heading', '打开对话'), button('返回', () => { pickerOpen = false; render(); }));
        const search = element('input'); search.id = 'tct-search'; search.placeholder = '搜索角色名称'; search.setAttribute('aria-label', '搜索角色名称');
        const sort = sortSelect();
        if (memo?.search) search.value = memo.search;
        if (memo?.sort && SORT_MODES.some(([value]) => value === memo.sort)) sort.value = memo.sort;
        const bar = element('div', 'tct-search-bar'); bar.append(search, sort);
        const list = element('div'); list.id = 'tct-character-list';
        const fill = () => {
            list.replaceChildren();
            const filter = search.value.toLocaleLowerCase();
            const characters = ctx().characters.filter(c => c?.avatar && String(c.name || '').toLocaleLowerCase().includes(filter));
            sortCharacters(characters, sort.value);
            showCharacterRows(list, characters, c => {
                const item = element('div', 'tct-character-choice');
                const recent = button('', () => void openSession({ avatar: c.avatar }), c.name);
                const copy = element('span', 'tct-character-copy', c.name);
                copy.append(element('span', 'tct-muted', '最近聊天'));
                recent.append(portrait(c), copy);
                const freshBtn = button('＋ 新建', () => void startFresh(c), `与「${c.name}」新建对话`);
                const history = button('历史', () => {
                    pickerMemo = { search: search.value, sort: sort.value, scroll: panel.scrollTop, count: list.querySelectorAll('.tct-character-choice').length };
                    void showHistory(c);
                }, `${c.name}的其他对话`);
                const arrow = element('span', 'tct-history-arrow', '→'); arrow.setAttribute('aria-hidden', 'true'); history.append(arrow);
                item.append(recent, freshBtn, history); return item;
            }, memo?.count);
            if (!characters.length) list.append(element('p', 'tct-muted', '没有匹配角色'));
            ui.position();
        };
        let searchTimer = null;
        search.addEventListener('input', () => { cancelLater(searchTimer); searchTimer = later(() => { searchTimer = null; if (search.isConnected) fill(); }, 150); });
        sort.addEventListener('change', () => { cancelLater(searchTimer); saveSortMode(sort.value); fill(); });
        picker.append(row, bar, list); fill(); render();
        if (memo?.scroll) panel.scrollTop = memo.scroll;
    }
    async function showHistory(character) {
        pickerOpen = true; panelOpen = true; picker.replaceChildren();
        const row = element('div', 'tct-row');
        row.append(element('span', 'tct-heading', character.name), button('＋ 新对话', () => void startFresh(character)), button('返回', showPicker));
        const list = element('div'); list.id = 'tct-history-list';
        list.append(element('p', 'tct-muted', '正在读取聊天记录…')); picker.append(row, list); render();
        try {
            const response = await host.fetch('/api/characters/chats', {
                method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ avatar_url: character.avatar, ch_name: character.name }),
            });
            if (!response.ok) throw new Error(`读取聊天记录失败（HTTP ${response.status}）`);
            const data = await response.json();
            // 角色还没有聊天文件时酒馆返回 { error: true }；聊天大小明确为 0 时按空列表显示。
            const noChats = !!data?.error && Number(character.chat_size) === 0 && !chatTimestamp(character.date_last_chat);
            if (!noChats && (!data || data.error)) throw new Error('酒馆没有返回聊天记录');
            if (!list.isConnected || !pickerOpen) return;
            const chats = noChats ? [] : Object.values(data).filter(x => x && typeof x.file_name === 'string');
            const times = new Map(chats.map(chat => [chat, historyTime(chat)]));
            chats.sort((a, b) => (times.get(b) - times.get(a)) || b.file_name.localeCompare(a.file_name));
            list.replaceChildren();
            if (chats.length) library.history(list, character, chats, name => void openSession({ avatar: character.avatar, chatId: name }));
            else list.append(element('p', 'tct-muted', '暂无其他聊天记录，可返回打开最近聊天。'));
            ui.position();
        } catch (error) {
            if (!list.isConnected || !pickerOpen) return;
            list.replaceChildren(element('p', 'tct-error', shortError(error)), button('重试', () => void showHistory(character)));
        }
    }

    // 生成中直接点原生角色列表，酒馆会拒绝切换；这里接管成“转入后台再切换”。
    function startFresh(character) {
        return openSession({ avatar: character.avatar, chatId: newChatName(ctx(), character), fresh: true });
    }
    const captureCharacterClick = event => {
        if (!isOn()) return;
        if (event.target?.closest?.('.renameChatButton, .exportChatButton, .exportRawChatButton, .PastChat_cross, .chatActions')) return;
        const history = event.target?.closest?.('.select_chat_block[file_name]');
        if (history && current().avatar) {
            const chatId = history.getAttribute('file_name')?.replace(/\.jsonl$/i, '');
            if (!chatId) return;
            event.preventDefault(); event.stopImmediatePropagation();
            doc.getElementById('select_chat_cross')?.click();
            void openSession({ avatar: current().avatar, chatId });
            return;
        }
        const recent = event.target?.closest?.('.recentChat[data-avatar][data-file]');
        if (recent?.dataset.avatar && recent.dataset.file) {
            event.preventDefault(); event.stopImmediatePropagation();
            void openSession({ avatar: recent.dataset.avatar, chatId: recent.dataset.file });
            return;
        }
        if (event.target?.closest?.('#newChatFromManageScreenButton, #option_start_new_chat') && current().avatar) {
            event.preventDefault(); event.stopImmediatePropagation();
            const character = ctx().characters[ctx().characterId];
            if (!host.confirm('为「' + character.name + '」新开一个对话标签？当前聊天和草稿会保留。')) return;
            const options = doc.getElementById('options');
            if (options) options.style.display = 'none';
            doc.getElementById('select_chat_cross')?.click();
            void startFresh(character);
            return;
        }
        const target = event.target?.closest?.('.character_select[data-chid], .character_select[chid]');
        if (!target) return;
        // 批量编辑（多选角色）时的点击交给酒馆自己处理。
        if (event.target.closest('.bulk_select_checkbox, .group_overlay_mode_select') || doc.getElementById('rm_print_characters_block')?.classList.contains('group_overlay_mode_select')) return;
        const character = ctx().characters[Number(target.dataset.chid ?? target.getAttribute('chid'))];
        if (!character?.avatar || (character.avatar === current().avatar && !switching)) return;
        event.preventDefault(); event.stopImmediatePropagation();
        void openSession({ avatar: character.avatar });
    };
    doc.addEventListener('click', captureCharacterClick, true);
    teardown.push(() => doc.removeEventListener('click', captureCharacterClick, true));

    const sendOnEnterMode = () => { try { return ctx().powerUserSettings?.send_on_enter; } catch { return null; } };
    // 酒馆按 UA 判断手机/平板；拿不到时用粗指针兜底。
    const mobileHost = () => {
        try { if (/Mobi|Android|iPhone|iPad|iPod|HarmonyOS/i.test(host.navigator.userAgent || '')) return true; } catch { /* ignore */ }
        try { return !!host.matchMedia?.('(pointer:coarse)')?.matches; } catch { return false; }
    };
    const noteSendIntent = event => {
        // A returned chat can still have a detached response waiting for the
        // scheduled native replay. Starting another manual generation here would
        // fall through intercept() as an untracked request and block switching.
        // Allow the replay trigger itself, but keep user actions waiting until
        // that original response is attached or explicitly handled.
        // Ctrl/Alt+回车由酒馆转成点击“重新生成/继续”，走下面的点击判断。
        const enterSend = event.type === 'keydown' && event.key === 'Enter' && event.target?.id === 'send_textarea' && enterSends(event, sendOnEnterMode(), mobileHost());
        const sendClick = event.type === 'click' && !!event.target?.closest?.('#send_but');
        const wantsGeneration = event.type === 'click'
            ? event.target?.closest?.('#send_but, #option_regenerate, #option_continue, #mes_continue, #chat .swipe_right')
            : enterSend;
        const job = isOn() ? sessions.get(current().key)?.job : null;
        const nativeReplayClick = event.type === 'click' && !event.isTrusted && !!replayArm && replayArm.job === job;
        if (wantsGeneration && !nativeReplayClick) {
            try { profile?.prepareSend?.(); }
            catch (error) { event.preventDefault(); event.stopImmediatePropagation(); notify(shortError(error)); return; }
        }
        if (wantsGeneration && !nativeReplayClick && (nativeSaveFailures.has(current().key) || job?.saveFailed || job?.awaitingNativeSave)) {
            event.preventDefault(); event.stopImmediatePropagation();
            const key = current().key;
            notify('这份回复尚未保存，正在重试保存；成功后可再次发送。');
            void saveCurrentChat(key).then(() => { settle(); queueRender(); }, error => notify('保存重试失败，回复已保留：' + shortError(error)));
            return;
        }
        if (wantsGeneration && isOn() && !nativeReplayClick && (switching || reattachBusy || job?.pendingDetach || (!isGenerating() && nativeStream()))) {
            event.preventDefault(); event.stopImmediatePropagation();
            log('send:blocked-handoff');
            notify('正在切换或处理回复，请稍后再发送；输入内容会保留。');
            return;
        }
        if (wantsGeneration && job && !job.attached && !nativeReplayClick) {
            event.preventDefault(); event.stopImmediatePropagation();
            log('send:blocked-pending-reply', { s: sid(job.key), replay: !!replayArm, mismatch: !!job.mismatch });
            if (!job.mismatch) {
                scheduleReattach(50);
                notify('这份聊天的后台回复正在接回，请稍后再发送；仍可切换其他会话。');
            } else notify('这份聊天的后台回复尚未处理，请先写入或丢弃；也可先复制备份，仍可切换其他会话。');
            return;
        }
        if (sendClick || enterSend) sendIntent = { key: current().key, until: Date.now() + 1500 };
    };
    doc.addEventListener('click', noteSendIntent, true);
    doc.addEventListener('keydown', noteSendIntent, true);
    teardown.push(() => { doc.removeEventListener('click', noteSendIntent, true); doc.removeEventListener('keydown', noteSendIntent, true); });

    const onVisible = () => { if (doc.hidden || disposed) return; log('page:visible'); settle(); render(); scheduleReattach(300); };
    doc.addEventListener('visibilitychange', onVisible);
    teardown.push(() => doc.removeEventListener('visibilitychange', onVisible));

    const warnUnload = event => {
        if (isOn() && !canReload()) { event.preventDefault(); event.returnValue = ''; }
    };
    host.addEventListener('beforeunload', warnUnload);
    teardown.push(() => host.removeEventListener('beforeunload', warnUnload));

    function dispose() {
        if (disposed) return;
        disposed = true;
        for (const resolve of sleepResolvers) resolve(); sleepResolvers.clear();
        for (const id of timers) host.clearTimeout(id); timers.clear();
        cancelLater(reattachTimer); releaseReplay();
        for (const job of jobs.values()) if (job.status === 'running' && (!job.attached || job.pendingDetach)) { try { job.ac.abort(); } catch { /* ignore */ } }
        profile?.dispose?.();
        for (const clean of teardown.splice(0)) { try { clean(); } catch { /* 逐项隔离 */ } }
        if (host[KEY] === controller) delete host[KEY];
    }
    function canReload() {
        return !disposed && !host.__TCT_BRANCH__ && !editingMessage()
            && !switching && !pendingSwitch && !reattachBusy && !replayArm && !(armed && Date.now() <= armed.until) && !buildingNow()
            && !isGenerating() && !isSwiping() && !nativeStream() && nativeSaving?.() !== true && !profile?.blocked && !bgActive
            && ![...jobs.values()].some(job => job.status === 'running' || !job.bgWritten)
            && !nativeSaveChains.size && !nativeSaveFailures.size && !drafts.size && !doc.getElementById('send_textarea')?.value;
    }
    const controller = {
        version: VERSION, mode: 'low-memory', canReload, openSession, refreshTabs, notify,
        canBranch(win) {
            const key = current().key;
            return win === host && !!key && !disposed && isOn() && !switching && !reattachBusy && !replayArm
                && !isGenerating() && !isSwiping() && !nativeStream() && !nativeSaving?.() && !sessions.get(key)?.job
                && !nativeSaveChains.has(key) && !nativeSaveFailures.has(key) && !profile?.blocked;
        },
        openBranch: (avatar, chatId) => openSession({ avatar, chatId }),
        switchBlocker() {
            if (editingMessage()) return '请先保存或取消正在编辑的消息。';
            if (host.__TCT_BRANCH__) return '请等待分支保存完成。';
            return jobs.size ? '请先切回对话，处理所有生成中和待写回的回复。' : '';
        },
        openTabs: () => [...sessions.values()].map(s => ({ avatar: s.avatar, chatId: s.chatId, selected: s.key === curKey, unread: !!s.unread })),
        async restoreTabs(items) {
            if (disposed || !isOn() || current().group || isGenerating()) return;
            const characters = new Map(ctx().characters.filter(Boolean).map(c => [c.avatar, c]));
            for (const item of items) {
                const character = characters.get(item.avatar);
                if (!character) continue;
                const key = item.avatar + '\n' + item.chatId;
                const session = ensureSession({ ...item, key, name: character.name });
                if (item.unread) session.unread = true;
            }
            render();
            const selected = items.find(s => s.selected);
            if (selected && characters.has(selected.avatar) && !doc.getElementById('send_textarea')?.value) await openSession(selected);
        },
        setNightMode,
        setEnabled,
        isEnabled: isOn,
        dispose,
        exportDiagnostics, diagnosticReport,
        getActiveWindow: () => host,
        diagnostics: () => ({ version: VERSION, current: curKey, readings: [...readings].map(([k, v]) => [k.slice(0, 24), v]), restoring: restoringUntil > Date.now(), generating: isGenerating(), armed: !!armed, replay: !!replayArm,
            sessions: [...sessions.values()].map(s => ({ name: s.name, chatId: s.chatId, unread: s.unread, job: s.job ? { type: s.job.type, status: s.job.status, attached: s.job.attached, bytes: s.job.bytes, created: s.job.created, mismatch: !!s.job.mismatch } : null })) }),
    };
    host[KEY] = controller;

    if (isOn()) restore();
    syncCurrent();
    try { profile = installProfiles?.(host, { busy: () => isGenerating() || !!replayArm || !!nativeStream() || nativeSaving?.() === true, notify, trace: log }) || null; } catch (error) { console.warn('[酒馆优化] 角色配置记忆未启用', error); }
    render();
    scheduleReattach(800);
    return controller;
}
