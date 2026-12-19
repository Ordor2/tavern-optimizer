import assert from 'node:assert/strict';
import test from 'node:test';
import {
    ANIMA_DEFAULT_NEGATIVE,
    ANIMA_DEFAULT_PREFIX,
    DEFAULT_TAG_RULE,
    cleanStoryTextForVisualExtraction,
    detectCharacterCardClues,
    ensureVisualSettings,
    extractFocusTraitAnchor,
    extractSceneImgTags,
    formatStoryboardShotsText,
    lookupCharacterBooruTags,
    mergeVisualPrompt,
    parseStoryboardShots,
} from '../visual-engine.js';

const ASHE_ANCHOR = '1girl, solo, ashe_(league_of_legends), league_of_legends, long hair, white hair, silver hair, single braid, blue eyes, pale skin, tall female, slender';
const ASHE_OUTFIT = 'dark blue armor, fur-trimmed cape, fur-trimmed boots, bow_(weapon)';

test('parseStoryboardShots auto-detects anchor vs cutaway for window observer + kids fighting downstairs', () => {
    const msg = `她站在高窗边低头望着街巷。<scene_img>[窗边俯视 | portrait] 1girl, solo, upper_body, from_behind, looking_out_window, castle_room || [楼下街巷混战] 3boys, multiple_boys, children, fighting, wooden_swords, cobblestone_street, from_above, wide_shot</scene_img>`;
    const blocks = extractSceneImgTags(msg);
    assert.equal(blocks.length, 1);

    const shots = parseStoryboardShots(blocks, {
        defaultAspect: 'portrait',
        maxShots: 4,
        anchorTags: ASHE_ANCHOR,
        mainCharPromptTag: 'ashe_(league_of_legends)',
    });

    assert.equal(shots.length, 2);
    assert.equal(shots[0].title, '窗边俯视');
    assert.equal(shots[0].aspect, 'portrait');
    assert.equal(shots[0].role, 'anchor');

    assert.equal(shots[1].title, '楼下街巷混战');
    assert.equal(shots[1].aspect, 'landscape');
    assert.equal(shots[1].role, 'cutaway');

    // Verify cutaway routing completely isolates main heroine anchor & outfit
    const cutawayPrompt = mergeVisualPrompt({
        stylePrefix: ANIMA_DEFAULT_PREFIX,
        anchorTags: shots[1].role === 'cutaway' ? '' : ASHE_ANCHOR,
        outfitTags: shots[1].role === 'anchor' ? ASHE_OUTFIT : '',
        sceneTags: shots[1].tags,
        backend: 'comfy',
        pipeline: 'jiuguan_v1_anima',
        baseNegative: ANIMA_DEFAULT_NEGATIVE,
    });
    assert.ok(!/\bashe\b|\bwhite hair\b|\barmor\b|\b1girl\b/i.test(cutawayPrompt.cleanPrompt));
    assert.ok(/\b3boys\b/.test(cutawayPrompt.cleanPrompt) && /\bfighting\b/.test(cutawayPrompt.cleanPrompt));
});

test('parseStoryboardShots auto-detects multi-angle intimate shots and headless body-part focus close-up', () => {
    const raw = [
        '[壁炉相拥 | landscape] 1girl, 1boy, hetero, cowboy_shot, from_side, sitting_on_lap, blue_nightgown, barefoot, fireplace',
        '[微醺仰视 | portrait] 1girl, 1boy, hetero, close-up, from_above, looking_up, watery_eyes, blush, parted_lips, strap_slip',
        '[掌心暖足] close-up, foot_focus, bare_feet, barefoot, soles, five_toes, large_male_hand, holding_foot, foot_massage, red_plaid_blanket',
    ].join(' || ');

    const shots = parseStoryboardShots(raw, {
        defaultAspect: 'portrait',
        maxShots: 4,
        anchorTags: ASHE_ANCHOR,
        mainCharPromptTag: 'ashe_(league_of_legends)',
    });

    assert.equal(shots.length, 3);
    assert.equal(shots[0].role, 'anchor');
    assert.equal(shots[0].aspect, 'landscape');
    assert.equal(shots[1].role, 'anchor');
    assert.equal(shots[1].aspect, 'portrait');
    assert.equal(shots[2].role, 'focus');
    assert.equal(shots[2].aspect, 'landscape');

    // Focus trait anchor keeps pale skin & slender, strips head/hair/eyes/character name so close-up stays tight on feet
    const focusAnchor = extractFocusTraitAnchor(ASHE_ANCHOR, shots[2].tags);
    assert.ok(/\bpale skin\b/i.test(focusAnchor) && /\bslender\b/i.test(focusAnchor));
    assert.ok(!/\bashe\b|\bwhite hair\b|\bblue eyes\b|\bsingle braid\b/i.test(focusAnchor));

    // In foot_focus close-up, soles & five_toes are preserved instead of being folded away
    const focusMerged = mergeVisualPrompt({
        stylePrefix: ANIMA_DEFAULT_PREFIX,
        anchorTags: focusAnchor,
        outfitTags: '',
        sceneTags: shots[2].tags,
        backend: 'comfy',
        pipeline: 'jiuguan_v1_anima',
    });
    assert.ok(/\bsoles\b/.test(focusMerged.cleanPrompt) && /\bfive_toes\b/.test(focusMerged.cleanPrompt));
    assert.ok(!/\bashe\b|\bwhite hair\b/i.test(focusMerged.cleanPrompt));
});

test('parseStoryboardShots supports multiple <scene_img> tags, multiline Shot prefixes, and roundtrip formatting', () => {
    const multiTags = extractSceneImgTags(
        'text <scene_img>[镜头一 | 横图] 1girl, solo, sitting, fireplace</scene_img> mid <scene_img>[镜头二 | 切镜] no_humans, snowy_mountain, night</scene_img>',
    );
    const parsedA = parseStoryboardShots(multiTags, { anchorTags: ASHE_ANCHOR });
    assert.equal(parsedA.length, 2);
    assert.equal(parsedA[0].aspect, 'landscape');
    assert.equal(parsedA[1].role, 'cutaway');

    const multiline = `Shot 1 (portrait): 1girl, solo, standing, window\nShot 2 (landscape | cutaway): multiple_boys, street, running`;
    const parsedB = parseStoryboardShots(multiline, { anchorTags: ASHE_ANCHOR });
    assert.equal(parsedB.length, 2);
    assert.equal(parsedB[1].role, 'cutaway');
    assert.equal(parsedB[1].aspect, 'landscape');

    const formatted = formatStoryboardShotsText(parsedB);
    const reparsed = parseStoryboardShots(formatted, { anchorTags: ASHE_ANCHOR });
    assert.equal(reparsed.length, 2);
    assert.equal(reparsed[1].role, 'cutaway');
});

test('ensureVisualSettings initializes storyboard defaults and upgrades legacy single-shot tag rule', () => {
    const prevRule = `[Visual Scene Direction]
At the very end of EVERY reply depicting a character or scene (placed AFTER any </summary>, status bar, or meta block), append ONE concise hidden visual prompt tag:
<scene_img>subject count (1girl, solo OR 1girl, 1boy, hetero, dark-haired_male, faceless_male), framing (cowboy_shot/upper_body/from_side/full_body), ONE physically coherent pose & expression, current outfit & footwear/barefoot state, environment & lighting</scene_img>
Rules:
- Use concise English Danbooru/Rule34 visual tags (NO dialogue, NO abstract feelings).
- For known anime/game IP characters, include canonical character and series tags in underscore format without backslash escaping (e.g. ashe_(league_of_legends), league_of_legends).
- Pick ONE cohesive freeze-frame pose instead of stacking sequential hand actions; if sitting_on_lap while touching/warming feet, add knees_up, legs_folded, from_side so hands and feet stay within natural reach.
- State ONLY the character's CURRENT clothing/undressed/barefoot state in this scene (never include default armor, boots, or weapons when wearing sleepwear, casual clothes, swimwear, or undressed).
- Output exactly ONE <scene_img>...</scene_img> block per reply (only skip for pure OOC/system replies with no scene).`;

    const s = ensureVisualSettings({ tagRulePrompt: prevRule, storyboardMaxShots: 9 });
    assert.equal(s.storyboardMode, 'auto');
    assert.equal(s.storyboardMaxShots, 4);
    assert.equal(s.storyboardLayout, 'grid');
    assert.equal(s.tagRulePrompt, DEFAULT_TAG_RULE);
});

test('cleanStoryTextForVisualExtraction strips think_nya, options, director XML blocks, and MVU system card names do not pollute anchor tags', async () => {
    const rawMes = `<think_nya>喵呼呼！先梳理上下文 1500字思考...</think_nya><game>你一脚油门冲出北门，平头城管拎着红色液压断线钳狠狠抽在后挡风玻璃上！</game><options><option>往北走</option></options><JMZQ_DIRECTOR>导演提示：[P0] 瞬时激活...</JMZQ_DIRECTOR><StatusPlaceHolderImpl/>`;
    const cleaned = cleanStoryTextForVisualExtraction(rawMes);
    assert.equal(cleaned, '你一脚油门冲出北门，平头城管拎着红色液压断线钳狠狠抽在后挡风玻璃上！');

    const cardName = '缄默之秋3.5_诺改1.0_MVU优化与末日战斗重做版';
    const clues = detectCharacterCardClues({ characterName: cardName, description: 'MVU status system' });
    assert.ok(!clues.queries.some(q => /^mvu$/i.test(q)));
    const booru = await lookupCharacterBooruTags(null, { characterName: cardName });
    assert.equal(booru.matched, false);
});

test('mergeVisualPrompt fixes car cabin driver-passenger inversion, strips mvu meta tag, and purges manga sigh puff symbols', () => {
    const buggyCabinScene = '1girl, 1boy, hetero, realistic, car_interior, driving, steering_wheel, hands_on_steering_wheel, seatbelt, chinese_woman, black_hair, medium_hair, messy_hair, sweat, dark_eyes, pale_skin, relieved, sigh, beige_t-shirt, loose_shirt, gray_sweatpants, hugging_backpack, gray_backpack, black-haired_male, faceless_male, sunlight_through_window, windshield, afternoon, medium_shot. The faceless black-haired male driver grips the steering wheel while Lin Xiaowen sits buckled in the passenger seat wearing a beige t-shirt and gray sweatpants, tightly hugging her light gray backpack.';

    const merged = mergeVisualPrompt({
        stylePrefix: ANIMA_DEFAULT_PREFIX,
        anchorTags: 'mvu',
        sceneTags: buggyCabinScene,
        backend: 'comfy',
        pipeline: 'jiuguan_v1_anima',
        baseNegative: ANIMA_DEFAULT_NEGATIVE,
    });

    assert.ok(!/\bmvu\b/i.test(merged.cleanPrompt));
    assert.ok(!/\bsigh\b/i.test(merged.cleanPrompt.split('.')[0]));
    assert.ok(/\bparted_lips\b/i.test(merged.cleanPrompt));
    assert.ok(/\bpassenger_seat\b/i.test(merged.cleanPrompt) && /\bmale_driver\b/i.test(merged.cleanPrompt));
    assert.ok(!/\bdriving\b|\bsteering_wheel\b/i.test(merged.cleanPrompt.split('.')[0]));
    assert.ok(/Left-hand drive car cabin/i.test(merged.cleanPrompt));
    assert.ok(/speech bubble/i.test(merged.negativePrompt) && /girl driving/i.test(merged.negativePrompt));
});

test('ensureVisualSettings defaults visual generation to enabled and respects explicit false', () => {
    assert.equal(ensureVisualSettings().enabled, true);
    assert.equal(ensureVisualSettings({}).enabled, true);
    assert.equal(ensureVisualSettings({ enabled: false }).enabled, false);
    assert.equal(ensureVisualSettings({ enabled: true }).enabled, true);
});
