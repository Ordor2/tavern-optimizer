import assert from 'node:assert/strict';
import test from 'node:test';
import { generateImage, regenerationRequest } from '../visual-engine.js';

test('canceling during resource discovery prevents submission to the backend', async () => {
    const controller = new AbortController();
    const paths = [];
    const win = {
        async fetch(path) {
            paths.push(path);
            controller.abort();
            return Response.json([]);
        },
    };
    const request = regenerationRequest({ backend: 'comfy', prompt: 'clouds' });
    await assert.rejects(generateImage(win, {}, request, { signal: controller.signal }), { name: 'AbortError' });
    assert.ok(paths.length && !paths.some(path => path.endsWith('/generate')));
});

for (const pipeline of ['webui', 'jiuguan_v1_anima', 'illustrious_ckpt']) {
    test(`${pipeline} regenerates one image without duplicating styles or compounding upscaling`, async () => {
        const forge = pipeline === 'webui';
        const calls = [];
        const win = {
            async fetch(path, options) {
                calls.push({ path, body: JSON.parse(options.body) });
                return Response.json({ data: 'sample', info: { seed: 912 } });
            },
        };
        const visual = {
            backend: forge ? 'webui' : 'comfy',
            comfyPipeline: pipeline,
            model: 'sample.safetensors',
            animaUnet: 'sample-anima.safetensors',
            animaBaseLora: '',
            enableHires: true,
        };
        const options = { resources: {} };
        const first = await generateImage(win, visual, {
            sceneTags: 'sunset, ocean', extraNegative: 'fog', seed: 123,
            loras: [{ name: 'watercolor', weight: 0.7 }], aspect: 'landscape',
        }, options);
        const saved = JSON.parse(JSON.stringify(first));
        const request = regenerationRequest(saved);
        assert.equal(request.seed, -1);
        const next = await generateImage(win, {
            ...visual, backend: forge ? 'comfy' : 'webui', aspect: 'square',
            comfyPipeline: pipeline === 'illustrious_ckpt' ? 'jiuguan_v1_anima' : 'illustrious_ckpt',
            negativePrompt: 'changed', animaNegative: 'changed', model: 'changed', animaUnet: 'changed',
        }, request, options);

        assert.equal(calls.length, 2);
        assert.equal(calls[1].path, calls[0].path);
        assert.deepEqual(saved, JSON.parse(JSON.stringify(first)));
        for (const key of ['prompt', 'negativePrompt', 'model', 'aspect', 'width', 'height', 'qualityTier', 'backend', 'comfyPipeline', 'loras']) {
            assert.deepEqual(next[key], first[key], key);
        }
        if (forge) {
            assert.equal(calls[1].body.seed, -1);
            assert.equal(calls[1].body.prompt, first.prompt);
            assert.equal(calls[1].body.negative_prompt, first.negativePrompt);
            assert.equal(calls[1].body.batch_size, 1);
        } else {
            const graph = Object.values(JSON.parse(calls[1].body.prompt).prompt);
            const inputs = type => graph.filter(node => node.class_type === type).map(node => node.inputs);
            assert.deepEqual(inputs('CLIPTextEncode').map(node => node.text), [first.prompt, first.negativePrompt]);
            assert.equal(inputs('LoraLoader').filter(node => node.lora_name === 'watercolor').length, 1);
            assert.equal(inputs('EmptyLatentImage')[0].batch_size, 1);
        }
    });
}
