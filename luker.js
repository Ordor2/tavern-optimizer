// Support Luker's native WebSocket transport without modifying the host.
// An ordinary user stop still aborts the real request. Transferring the
// renderer only stops SillyTavern's current consumer of that response.
const allowedHeaders = ['x-luker-request-id', 'x-luker-generation-id', 'x-luker-server-persisted'];

// An HTTP 200 without a write acknowledgement (for example, truncated
// JSON) is not evidence of persistence. Leave the native response intact.
export async function readLukerWriteAck(response, expectedAppends = null) {
    try {
        const ack = await response.clone().json();
        if (ack?.ok !== true || typeof ack.integrity !== 'string' || !ack.integrity.trim()) return null;
        if (expectedAppends !== null) {
            const appended = Number.isInteger(ack.appended) && ack.appended >= 0 ? ack.appended : -1;
            const skipped = ack.skipped === undefined ? 0 : (Number.isInteger(ack.skipped) && ack.skipped >= 0 ? ack.skipped : -1);
            if (!expectedAppends || appended < 0 || skipped < 0 || appended + skipped !== expectedAppends) return null;
        }
        return ack;
    } catch { return null; }
}

// In Luker a streaming reply is usually saved BEFORE MESSAGE_RECEIVED.
// In SillyTavern, and for some Luker paths, the event happens first. Only
// consume a verified write for this exact reply, in this window and round.
export function createReplyReceipts(win) {
    let round = null;
    const stripJsonl = name => String(name || '').replace(/\.jsonl$/i, '');
    const sameChat = (context, body) => !context.groupId && body?.avatar_url &&
        context.characters[context.characterId]?.avatar === body.avatar_url &&
        stripJsonl(context.chatId || context.getCurrentChatId?.()) === stripJsonl(body.file_name);
    function capture(route, body) {
        try {
            const context = win.SillyTavern.getContext();
            if (!sameChat(context, body)) return null;
            const index = context.chat.length - 1, message = context.chat[index];
            if (!message || message.is_user !== false || message.is_system) return null;
            const wire = JSON.stringify(message);
            const wireMessage = JSON.parse(wire);
            if (route === 'patch') {
                const prefix = '/' + index + '/';
                const matches = body.operations?.some(op => ['add', 'replace'].includes(op.op) && (
                    ((op.path === '/' + index || op.path === '/-') && JSON.stringify(op.value) === wire) ||
                    (op.path === prefix + 'mes' && op.value === wireMessage.mes) ||
                    (op.path === prefix + 'gen_finished' && wireMessage.gen_finished != null && op.value === wireMessage.gen_finished) ||
                    (op.path === prefix + 'swipe_id' && wireMessage.swipe_id !== undefined && op.value === wireMessage.swipe_id) ||
                    (op.path === prefix + 'swipes/' + wireMessage.swipe_id && Array.isArray(wireMessage.swipes) && op.value === wireMessage.swipes[wireMessage.swipe_id]) ||
                    (op.path === prefix + 'extra/reasoning' && wireMessage.extra?.reasoning && op.value === wireMessage.extra.reasoning)
                ));
                if (!matches) return null;
            } else {
                const sent = route === 'append' ? (Array.isArray(body.messages) ? body.messages.at(-1) : body.message) : body.chat?.[index + 1];
                if (JSON.stringify(sent) !== wire) return null;
            }
            return {
                index,
                wire,
                mes: wireMessage.mes,
                swipeId: wireMessage.swipe_id,
                reasoning: wireMessage.extra?.reasoning ?? '',
                avatar_url: body.avatar_url,
                file_name: stripJsonl(body.file_name),
            };
        } catch { return null; }
    }
    function observe(path, body) {
        const route = /\/api\/chats\/(save|append|patch)$/.exec(path)?.[1];
        if (!route || typeof win.__TCT_CORE__?.getLastLukerGenerationIdForApi !== 'function') return null;
        const owner = round;
        const proof = owner && capture(route, body);
        const count = route === 'append'
            ? (Array.isArray(body?.messages) ? body.messages.length : (body?.message && typeof body.message === 'object' ? 1 : 0))
            : null;
        const sequence = owner && ++owner.sequence;
        if (owner) owner.proof = null;
        return async response => {
            const ack = await readLukerWriteAck(response, count);
            if (!ack) return false;
            if (proof && owner === round && owner.sequence === sequence) owner.proof = { ...proof, integrity: ack.integrity };
            return true;
        };
    }
    return {
        begin() { round = { sequence: 0 }; },
        end() { round = null; },
        finish() {
            const completed = round;
            if (completed) win.setTimeout(() => { if (round === completed) round = null; }, 5000);
        },
        observe,
        consumed(index, message) {
            const active = round;
            round = null;
            if (!active) return false;
            const proof = active.proof;
            try {
                const context = win.SillyTavern.getContext();
                if (proof && proof.index === index && sameChat(context, proof) && context.chatMetadata?.integrity === proof.integrity) {
                    return JSON.stringify(message) === proof.wire ||
                        (message?.mes === proof.mes && message?.swipe_id === proof.swipeId && (message?.extra?.reasoning ?? '') === proof.reasoning);
                }
                if (!proof && index === context.chat.length - 1 && typeof win.__TCT_LUKER_PERSISTED__ === 'function' && win.__TCT_LUKER_PERSISTED__() === true) {
                    return true;
                }
                return false;
            } catch { return false; }
        },
    };
}

export function rememberDeliveryHeaders(job, response) {
    const headers = {};
    for (const name of allowedHeaders) {
        const value = response.headers.get(name);
        if (value && /^[a-z0-9._:-]{1,160}$/i.test(value)) headers[name] = value;
    }
    job.deliveryHeaders = headers;
    if (headers['x-luker-generation-id']) job.sig.generationId = headers['x-luker-generation-id'];
}

export function createLukerDelivery(host, core, nativeFetch, sessions) {
    let handingOff = '';
    function releaseForeground(job, stop) {
        // stopGeneration() synchronously POSTs /jobs/cancel before aborting
        // the foreground signal. Limit suppression to that exact call and ID.
        const prior = handingOff;
        handingOff = String(core?.getLastLukerGenerationIdForApi?.() || job.replaySig?.generationId || job.sig?.generationId || '');
        try { return stop(); }
        finally { handingOff = prior; }
    }
    async function readOtherJobs(input, init, id) {
        const result = await nativeFetch.call(host, input, init);
        if (!result.ok) return result;
        const data = await result.clone().json().catch(() => null);
        if (!Array.isArray(data?.jobs) || !data.jobs.some(j => j.id === id)) return result;
        // The tab's own live response is still held locally. Do not attach
        // Luker's second recovery consumer to it. Other jobs and recovery
        // after a browser restart remain native.
        data.jobs = data.jobs.filter(j => j.id !== id);
        return host.Response.json(data, { status: result.status });
    }
    function handle(url, input, init) {
        if (url.origin !== host.location.origin || typeof init?.body !== 'string'
            || String(init.method || 'GET').toUpperCase() !== 'POST') return null;
        if (handingOff && url.pathname === '/api/backends/chat-completions/jobs/cancel') {
            const { id } = JSON.parse(init.body);
            if (id === handingOff) return Promise.resolve(host.Response.json({ ok: true, cancelled: false }));
        }
        if (url.pathname === '/api/backends/chat-completions/jobs/active') {
            const target = JSON.parse(init.body)?.persist_target;
            if (target?.kind !== 'character') return null;
            const key = target.avatar_url + '\n' + String(target.file_name || '').replace(/\.jsonl$/i, '');
            const job = sessions.get(key)?.job;
            if (job?.sig?.generationId && !job.failure && !job.truncated && !job.restored) {
                return readOtherJobs(input, init, job.sig.generationId);
            }
        }
        return null;
    }
    return { releaseForeground, handle };
}
