import assert from 'node:assert/strict';
import test from 'node:test';
import {
    ANIMA_DEFAULT_NEGATIVE,
    ANIMA_DEFAULT_PREFIX,
    buildComfyHighQualityGraph,
    buildComfyJiuguanV1Graph,
    isLoraCompatibleWithPipeline,
    mergeVisualPrompt,
    sanitizeSelfContradictoryTraits,
    searchLocalBooruCharacters,
} from '../visual-engine.js';

test('short English name query does not substring-match unrelated Booru character names', async () => {
    const hits = await searchLocalBooruCharacters(null, 'dora', { limit: 6 });
    assert.ok(!hits.some(item => item.rawTag.includes('pendora')));
});

test('sanitizeSelfContradictoryTraits resolves conflicting breast sizes, eye colors, hair shades, and static expressions', () => {
    const raw = [
        '1girl', 'solo', 'caitlyn_(league_of_legends)',
        'blue eyes', 'black hair', 'blue hair', 'large breasts', 'cleavage',
        'dark blue hair', 'purple eyes', 'medium breasts', 'serious',
    ];
    const cleaned = sanitizeSelfContradictoryTraits(raw, {
        hasDynamicExpression: true,
        hasCoveringClothes: true,
        sceneAllowsExposure: false,
    });
    const joined = cleaned.join(', ').toLowerCase();
    assert.ok(joined.includes('dark blue hair'));
    assert.ok(!/\bblack hair\b|\b, blue hair\b/.test(joined));
    assert.ok(joined.includes('purple eyes') && !joined.includes('blue eyes'));
    assert.ok(joined.includes('medium breasts') && !joined.includes('large breasts'));
    assert.ok(!joined.includes('serious'));
    assert.ok(!joined.includes('cleavage'));

    // Plain hair color pollution (Booru blue/white hair followed by card's brown hair) picks the card's trailing brown hair
    const doraCleaned = sanitizeSelfContradictoryTraits(['1girl', 'blue hair', 'white hair', 'brown hair', 'amber eyes']);
    assert.ok(doraCleaned.includes('brown hair') && !doraCleaned.includes('blue hair') && !doraCleaned.includes('white hair'));
});

test('mergeVisualPrompt stabilizes 110+ chaotic tags, strips conflicting armor/boots/solo, caps limb contacts, and synthesizes Anima spatial prose', () => {
    const asheAnchor = '1girl, solo, ashe \\(league of legends\\), league of legends, long hair, white hair, silver hair, single braid, hair over shoulder, blue eyes, pale skin, nose blush, tall female, slender';
    const asheOutfit = 'dark blue armor, leather armor, gold trim, cape, fur-trimmed cape, white fur, fur collar, winter clothes, single glove, bandaged fingers, fur-trimmed boots, bow \\(weapon\\), glowing weapon, ice';
    const overloadedScene = [
        '1boy', 'faceless_male', 'full_body', 'sitting_on_lap', 'embracing', 'hug', 'arm_around_waist',
        'messy_hair', 'half-closed_eyes', 'looking_up', 'blush', 'parted_lips', 'heavy_breathing',
        'blue_nightgown', 'silk', 'spaghetti_straps', 'strap_slip', 'bare_shoulders', 'cleavage', 'dress_lift',
        'bare_legs', 'bare_thighs', 'thighs', 'legs', 'barefoot', 'soles', 'toes', 'five_toes',
        'foot_massage', 'hand_on_foot', 'hand_on_thigh', "hand_on_another's_chest",
        'shared_blanket', 'plaid_blanket', 'red_blanket', 'blanket',
        'cushion', 'pillow', 'book', 'bookshelf', 'teacup', 'cup', 'candle', 'candlestick',
        'picture_frame', 'painting', 'curtain', 'rug', 'desk', 'vase', 'flowers', 'clock', 'lamp',
        'fireplace', 'fire', 'indoors', 'night', 'dim_lighting', 'warm_lighting', 'orange_lighting', 'soft_shadows', 'depth_of_field',
    ].join(', ');

    const res = mergeVisualPrompt({
        stylePrefix: ANIMA_DEFAULT_PREFIX,
        anchorTags: asheAnchor,
        outfitTags: asheOutfit,
        sceneTags: overloadedScene,
        backend: 'comfy',
        pipeline: 'jiuguan_v1_anima',
        baseNegative: ANIMA_DEFAULT_NEGATIVE,
    });

    const [tagSection, proseSection] = res.cleanPrompt.split(/\.\s+/);
    const outTags = tagSection.split(',').map(s => s.trim()).filter(Boolean);

    // Soft budget keeps total tags (including 9 prefix tags) well bounded despite 100+ input tags
    assert.ok(outTags.length <= 62, `Expected bounded tag count <= 62, got ${outTags.length}`);
    // Tier 1 subjects & framing promoted right after quality prefix
    assert.ok(outTags.slice(8, 15).some(t => t === '1girl') && outTags.slice(8, 15).some(t => t === '1boy'));
    assert.ok(!/\bsolo\b/i.test(tagSection));
    // Conflicting battle outfit & indoor misleading tags stripped
    assert.ok(!/\b(?:armor|cape|boots|bow|heavy_breathing|soles|toes)\b/i.test(tagSection));
    // Spatial reachability tags injected
    assert.ok(/\bknees_up\b/.test(tagSection) && /\blegs_folded\b/.test(tagSection) && /\bfrom_side\b/.test(tagSection));
    // Male hair isolation tags strictly carry _male suffix so they never enter female face bucket
    assert.ok(/\bblack-haired_male\b/.test(tagSection) && /\bshort-haired_male\b/.test(tagSection));
    // Auto-synthesized Anima spatial sentence present
    assert.ok(proseSection && /Ashe/.test(proseSection) && /short black-haired faceless man/.test(proseSection));
    // Multi-limb & outfit conflict guards present in negative prompt
    assert.ok(/three legs/.test(res.negativePrompt) && /white-haired male/.test(res.negativePrompt) && /armor/.test(res.negativePrompt));
});

test('mergeVisualPrompt strips held props/weapons/pantyhose/hats in non-combat indoor scenes while keeping uniform', () => {
    const caitAnchor = '1girl, solo, caitlyn_(league_of_legends), league_of_legends, dark blue hair, purple eyes, medium breasts';
    const caitOutfit = 'top hat, police uniform, blue jacket, gold trim, white gloves, skirt, black pantyhose, black knee boots, sniper rifle, brass spyglass';
    const res = mergeVisualPrompt({
        stylePrefix: ANIMA_DEFAULT_PREFIX,
        anchorTags: caitAnchor,
        outfitTags: caitOutfit,
        sceneTags: '1girl, 1boy, faceless_male, cowboy_shot, sitting_on_lap, kissing, bare_legs, barefoot, leather_couch, office, warm_lighting',
        backend: 'comfy',
        pipeline: 'jiuguan_v1_anima',
    });
    assert.ok(/\bpolice uniform\b/.test(res.cleanPrompt) && /\bblue jacket\b/.test(res.cleanPrompt));
    assert.ok(!/\b(?:top hat|black pantyhose|black knee boots|sniper rifle|brass spyglass)\b/i.test(res.cleanPrompt));
});

test('mergeVisualPrompt preserves full weapons and VFX when scene actively depicts combat', () => {
    const ireliaAnchor = '1girl, solo, irelia_(league_of_legends), league_of_legends, long black hair, brown eyes';
    const ireliaOutfit = 'gold tiara, sleeveless tunic, silver shoulder armor, pauldrons, boots, floating weapon, multiple blades, silver blades';
    const res = mergeVisualPrompt({
        stylePrefix: ANIMA_DEFAULT_PREFIX,
        anchorTags: ireliaAnchor,
        outfitTags: ireliaOutfit,
        sceneTags: '1girl, solo, full_body, dynamic_pose, fighting, battle, jumping, cherry_blossoms, mountain_cliff, sunset',
        backend: 'comfy',
        pipeline: 'jiuguan_v1_anima',
    });
    assert.ok(/\bfloating weapon\b/.test(res.cleanPrompt) && /\bsilver shoulder armor\b/.test(res.cleanPrompt) && /\bboots\b/.test(res.cleanPrompt));
});

test('pipeline LoRA compatibility filter blocks cross-architecture LoRAs and USDU clamps high-complexity denoise', () => {
    assert.equal(isLoraCompatibleWithPipeline('chart\\AsheIL-21.safetensors', 'jiuguan_v1_anima'), false);
    assert.equal(isLoraCompatibleWithPipeline('Anima\\konyaKarasue_Anima1_lora_V42.safetensors', 'illustrious_ckpt'), false);

    const animaBuilt = buildComfyJiuguanV1Graph({
        visual: { animaUpscaleMode: 'tiled_usdu', animaUpscaleDenoise: 0.22 },
        prompt: '1girl, 1boy, hetero, sitting_on_lap, fireplace',
        negativePrompt: 'lowres',
        loras: [{ name: 'chart\\AsheIL-21.safetensors', weight: 0.8 }],
        availableComfyLoras: ['Anima\\ANIFR_V1.2_Pb.safetensors', 'chart\\AsheIL-21.safetensors'],
    });
    assert.ok(!animaBuilt.graph['20']);
    assert.equal(animaBuilt.graph['36'].inputs.denoise, 0.14);

    const sdxlBuilt = buildComfyHighQualityGraph({
        visual: {},
        prompt: '1girl, solo',
        negativePrompt: 'lowres',
        width: 832,
        height: 1216,
        loras: [{ name: 'Anima\\konyaKarasue_Anima1_lora_V42.safetensors', weight: 0.8 }],
        availableComfyLoras: ['Anima\\konyaKarasue_Anima1_lora_V42.safetensors'],
    });
    assert.ok(!sdxlBuilt.graph['10']);
});
