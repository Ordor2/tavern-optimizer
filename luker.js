// Support Luker's native WebSocket transport without modifying the host.
// An ordinary user stop still aborts the real request. Transferring the
// renderer only stops SillyTavern's current consumer of that response.
const allowedHeaders = ['x-luker-request-id', 'x-luker-generation-id', 'x-luker-server-persisted'];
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
