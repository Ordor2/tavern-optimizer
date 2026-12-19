/* AI Studio Visual Engine for Tavern Optimizer
 * Supports SD WebUI Forge Neo (:7860) and ComfyUI (:8188) via Luker endpoints. */

export const DEFAULT_QUALITY_PREFIX = 'masterpiece, best quality, amazing quality, absurdres, very aesthetic, newest, intricate details, cinematic lighting';

export const DEFAULT_NEGATIVE_PROMPT = 'bad quality, worst quality, low quality, worst detail, lowres, bad anatomy, bad hands, extra digits, fewer digits, missing fingers, deformed, disfigured, blurry, sketch, censored, watermark, signature, artist name, text, patreon username, patreon logo, jpeg artifacts, ugly face';

const LEGACY_TAG_RULES = new Set([
    `[Visual Scene Direction]
When a reply depicts a strong visual moment, character appearance reveal, outfit change, or key scene transition, append ONE concise hidden visual prompt tag at the very end of your reply:
<scene_img>1girl/1boy/..., framing (upper body/full body/cowboy shot/close-up), character pose & facial expression, clothing details, environment & lighting, mood</scene_img>
Rules:
- Use concise English Danbooru/Illustrious visual tags only (NO dialogue, NO character names unless well-known IP, NO non-visual feelings).
- Describe only what is visible in that exact moment.
- Output at most ONE <scene_img>...</scene_img> block per reply, and skip it for trivial small talk.`,
    `[Visual Scene Direction]
When a reply depicts a strong visual moment, character appearance reveal, outfit change, or key scene transition, append ONE concise hidden visual prompt tag at the very end of your reply:
<scene_img>1girl/1boy/..., framing (upper body/full body/cowboy shot/close-up), character pose & facial expression, clothing details, environment & lighting, mood</scene_img>
Rules:
- Use concise English Danbooru/Illustrious visual tags only (NO dialogue, NO non-visual feelings).
- For known anime/game IP characters, include their canonical Danbooru character and franchise tags (e.g. ahri \\(league of legends\\), league of legends).
- Describe only what is visible in that exact moment.
- Output at most ONE <scene_img>...</scene_img> block per reply, and skip it for trivial small talk.`,
    `[Visual Scene Direction]
At the very end of EVERY reply depicting a character or scene (placed AFTER any </summary>, status bar, or meta block), append ONE concise hidden visual prompt tag:
<scene_img>1girl/1boy/..., framing (upper body/full body/cowboy shot/close-up), character pose & facial expression, clothing details, environment & lighting, mood</scene_img>
Rules:
- Use concise English Danbooru/Illustrious visual tags only (NO dialogue, NO non-visual feelings).
- For known anime/game IP characters, include their canonical Danbooru character and franchise tags (e.g. ahri \\(league of legends\\), league of legends).
- Describe only what is visible in that exact moment.
- Output exactly ONE <scene_img>...</scene_img> block per reply (only skip for pure OOC/system replies with no scene).`,
    `[Visual Scene Direction]
At the very end of EVERY reply depicting a character or scene (placed AFTER any </summary>, status bar, or meta block), append ONE concise hidden visual prompt tag:
<scene_img>1girl/1boy/..., framing (upper body/full body/cowboy shot/close-up), character pose & facial expression, clothing details, environment & lighting, mood</scene_img>
Rules:
- Use concise English Danbooru/Illustrious visual tags only (NO dialogue, NO non-visual feelings).
- For known anime/game IP characters, include their canonical Danbooru/Rule34 character and franchise tags in exact underscore format without backslash escaping (e.g. ahri_(league_of_legends), caitlyn_(league_of_legends), league_of_legends).
- Describe only what is visible in that exact moment.
- Output exactly ONE <scene_img>...</scene_img> block per reply (only skip for pure OOC/system replies with no scene).`,
    `[Visual Scene Direction]
At the very end of EVERY reply depicting a character or scene (placed AFTER any </summary>, status bar, or meta block), append ONE concise hidden visual prompt tag:
<scene_img>subject count (1girl, solo OR 1girl, 1boy, hetero, dark-haired_male, faceless_male), framing (cowboy_shot/upper_body/from_side/full_body), ONE physically coherent pose & expression, current outfit & footwear/barefoot state, environment & lighting</scene_img>
Rules:
- Use concise English Danbooru/Rule34 visual tags (NO dialogue, NO abstract feelings).
- For known anime/game IP characters, include canonical character and series tags in underscore format without backslash escaping (e.g. ashe_(league_of_legends), league_of_legends).
- Pick ONE cohesive freeze-frame pose instead of stacking sequential hand actions; if sitting_on_lap while touching/warming feet, add knees_up, legs_folded, from_side so hands and feet stay within natural reach.
- State ONLY the character's CURRENT clothing/undressed/barefoot state in this scene (never include default armor, boots, or weapons when wearing sleepwear, casual clothes, swimwear, or undressed).
- Output exactly ONE <scene_img>...</scene_img> block per reply (only skip for pure OOC/system replies with no scene).`,
]);

export const DEFAULT_TAG_RULE = `[Visual Scene Direction]
At the very end of EVERY reply depicting a character or scene (placed AFTER any </summary>, status bar, or meta block), append ONE hidden visual storyboard block:
- For a simple single-moment scene:
<scene_img>subject count (1girl, solo OR 1girl, 1boy, hetero, black-haired_male, faceless_male), framing, coherent pose & expression, CURRENT outfit/barefoot state, environment & lighting</scene_img>
- For a complex multi-action / intimate scene OR a cross-space POV cutaway (e.g. watching from a window + kids fighting downstairs; or intimate full-shot + blushing expression close-up + hand/foot touch detail), split into 2-3 complementary shots separated by " || " inside ONE <scene_img> tag:
<scene_img>[镜头1标题 | landscape | anchor] main shot tags || [镜头2标题 | portrait | anchor] different angle / expression close-up tags || [镜头3标题 | landscape | focus 或 cutaway] body-part detail focus tags OR off-character cutaway tags</scene_img>
Rules:
- Use concise English Danbooru/Rule34 visual tags (keep shot titles in short Chinese, e.g. 窗边俯视 / 街巷混战 / 壁炉相拥 / 微醺仰视 / 掌心暖足).
- Role flag per shot: use "anchor" when the main heroine is visible; use "focus" for extreme body-part/touch close-ups (e.g. close-up, foot_focus, holding_foot, no head in frame); use "cutaway" whenever the main heroine is NOT in that shot (e.g. kids fighting in the street below, distant scenery, male solo shot) and write complete standalone subject/scene tags for that cutaway.
- State ONLY CURRENT clothing/undressed/barefoot state (never mix default battle armor, boots, or weapons into sleepwear/casual/bath scenes).`;

export const STORYBOARD_MODES = Object.freeze({
    auto: {
        id: 'auto',
        label: '智能导演分镜 (推荐 · 简单剧情单图 / 亲密多动作与切镜自动 2~3 镜)',
    },
    multi: {
        id: 'multi',
        label: '电影多分镜演出 (每次固定拆解多角度 / 动作 / 切镜组图)',
    },
    single: {
        id: 'single',
        label: '经典单张插画 (每楼仅生成 1 张主画面)',
    },
});

export const PREFERRED_MODELS = [
    'prefectIllustriousXL_v8',
    'waiIllustriousSDXL_v170',
    'ntrMIXIllustriousXL_v40',
    'hassakuIllustriousV1_3_Style_A',
    'oneObsession_v24',
    'milkyDreams_v50',
    'retrordinary_v10',
];

export const PREFERRED_UPSCALERS = [
    '4x_NMKD-YandereNeo-Lite_320k',
    '4x-UltraSharp',
    '4x-AnimeSharp',
    '4x-ClearRealityV1',
];

export const ASPECT_PRESETS = Object.freeze({
    portrait: { id: 'portrait', label: '竖图立绘 (832×1216)', width: 832, height: 1216 },
    landscape: { id: 'landscape', label: '横图CG (1216×832)', width: 1216, height: 832 },
    cinema: { id: 'cinema', label: '电影宽屏 (1344×768)', width: 1344, height: 768 },
    square: { id: 'square', label: '方图头像 (1024×1024)', width: 1024, height: 1024 },
});

export const ANIMA_ASPECT_PRESETS = Object.freeze({
    portrait: { id: 'portrait', label: '竖图立绘 (1024×1536 · 酒馆v1)', width: 1024, height: 1536 },
    landscape: { id: 'landscape', label: '横图CG (1344×960 · 酒馆v1)', width: 1344, height: 960 },
    cinema: { id: 'cinema', label: '电影宽屏 (1408×832 · 酒馆v1)', width: 1408, height: 832 },
    square: { id: 'square', label: '方图头像 (1280×1280 · 酒馆v1)', width: 1280, height: 1280 },
});

export const ANIMA_DEFAULT_PREFIX = '@anifr, masterpiece, best quality, very aesthetic, absurdres, newest, score_9, score_8, score_7';

export const ANIMA_DEFAULT_NEGATIVE = 'mosaic censoring, worst quality, low quality, score_1, score_2, score_3, artist name, simple background, lowres, (bad), text, extra toes, six toes, bad feet, bad hands, extra fingers, error, fewer, extra, missing, jpeg artifacts, watermark, unfinished, displeasing, oldest, early, signature, artistic error, username, scan, [abstract], english text, shiny hair';

export const COMFY_PIPELINES = Object.freeze({
    jiuguan_v1_anima: { id: 'jiuguan_v1_anima', label: '🔥 酒馆v1 · Anima 精绘工作流 (默认)' },
    illustrious_ckpt: { id: 'illustrious_ckpt', label: '🎨 IllustriousXL 二段高清放大' },
});

export const ANIMA_UPSCALE_MODES = Object.freeze({
    refine_2stage: {
        id: 'refine_2stage',
        label: '✨ AI Studio 二段超分精修 (YandereNeo + VAETiled 1024 + Euler 轻精修 · 推荐)',
    },
    tiled_usdu: {
        id: 'tiled_usdu',
        label: '🧩 UltimateSDUpscale 分块精修 (2K+ 防爆显存 · Euler 轻精修)',
    },
    model_only: {
        id: 'model_only',
        label: '⚡ 纯神经超分 (YandereNeo-Lite · +2s 零色块漂移)',
    },
    off: {
        id: 'off',
        label: '关闭 (酒馆v1 原生 1024×1536 直出)',
    },
});

export const QUALITY_TIERS = Object.freeze({
    fast: {
        id: 'fast',
        label: '极速直出 (Fast)',
        desc: '原生分辨率 + 面部精修，约 2~5s',
        steps: 24,
        enableHires: false,
        hrScale: 1.0,
        hrSteps: 12,
        hrDenoise: 0.38,
        enableAdetailerFace: true,
        enableAdetailerHand: false,
        animaSteps: 20,
        animaUpscaleMode: 'off',
        animaUpscaleScale: 1.0,
        animaUpscaleSteps: 10,
        animaUpscaleDenoise: 0.16,
    },
    high: {
        id: 'high',
        label: '高清精绘 (High)',
        desc: '1.4x 高清修复 / 纯神经超分，适合日常对话配图',
        steps: 28,
        enableHires: true,
        hrScale: 1.4,
        hrSteps: 14,
        hrDenoise: 0.40,
        enableAdetailerFace: true,
        enableAdetailerHand: false,
        animaSteps: 26,
        animaUpscaleMode: 'model_only',
        animaUpscaleScale: 1.5,
        animaUpscaleSteps: 12,
        animaUpscaleDenoise: 0.16,
    },
    ultra: {
        id: 'ultra',
        label: '极致画质 (Ultra)',
        desc: '1.5x 二段超分精修 (VAETiled 1024 / 1024px 面部精修)',
        steps: 28,
        enableHires: true,
        hrScale: 1.5,
        hrSteps: 18,
        hrDenoise: 0.42,
        enableAdetailerFace: true,
        enableAdetailerHand: false,
        animaSteps: 30,
        animaUpscaleMode: 'refine_2stage',
        animaUpscaleScale: 1.5,
        animaUpscaleSteps: 12,
        animaUpscaleDenoise: 0.18,
    },
});

export const STYLE_PRESETS = Object.freeze({
    anime_illustration: {
        id: 'anime_illustration',
        label: '日系精致插画 (默认)',
        prefix: 'masterpiece, best quality, amazing quality, absurdres, very aesthetic, newest, intricate details, cinematic lighting, rich color, sharp focus',
        negative: '',
    },
    semi_realistic: {
        id: 'semi_realistic',
        label: '厚涂半写实 / 幻想光影',
        prefix: 'masterpiece, best quality, amazing quality, absurdres, very aesthetic, semi-realistic, painterly, volumetric lighting, rich skin texture, subsurface scattering, dramatic shadows',
        negative: 'flat color, simple background',
    },
    cel_shaded: {
        id: 'cel_shaded',
        label: '赛璐璐新番动画风',
        prefix: 'masterpiece, best quality, absurdres, very aesthetic, newest, anime style, cel shading, clean lineart, vibrant colors, crisp edges',
        negative: '3d, realistic, oil painting',
    },
    painterly_fantasy: {
        id: 'painterly_fantasy',
        label: '史诗奇幻原画风 (CG)',
        prefix: 'masterpiece, best quality, amazing quality, absurdres, epic composition, fantasy art, detailed background, atmospheric perspective, rim light, depth of field',
        negative: 'modern clothes, simple background',
    },
    ink_wash: {
        id: 'ink_wash',
        label: '水墨国风意境',
        prefix: 'masterpiece, best quality, absurdres, very aesthetic, chinese ink wash painting, watercolor texture, flowing brushwork, elegant atmosphere, delicate lines',
        negative: '3d, photorealistic, neon',
    },
    none: {
        id: 'none',
        label: '纯自定义 (仅使用基础画质词)',
        prefix: '',
        negative: '',
    },
});

export const ALLOWED_ADETAILER_KEYS = new Set([
    'ad_model', 'ad_model_classes', 'ad_tab_enable', 'ad_prompt', 'ad_negative_prompt',
    'ad_confidence', 'ad_mask_filter_method', 'ad_mask_k', 'ad_mask_min_ratio',
    'ad_mask_max_ratio', 'ad_dilate_erode', 'ad_x_offset', 'ad_y_offset',
    'ad_mask_merge_invert', 'ad_mask_blur', 'ad_denoising_strength',
    'ad_inpaint_only_masked', 'ad_inpaint_only_masked_padding',
    'ad_use_inpaint_width_height', 'ad_inpaint_width', 'ad_inpaint_height',
    'ad_use_steps', 'ad_steps', 'ad_use_cfg_scale', 'ad_cfg_scale',
    'ad_use_checkpoint', 'ad_checkpoint', 'ad_use_vae', 'ad_vae',
    'ad_use_modules', 'ad_modules', 'ad_use_sampler', 'ad_sampler', 'ad_scheduler',
    'ad_use_noise_multiplier',
]);

const COMFY_SAMPLER_MAP = Object.freeze({
    'dpm++ 2m': 'dpmpp_2m',
    'dpm++ 2m karras': 'dpmpp_2m',
    'dpm++ 2m sde': 'dpmpp_2m_sde',
    'dpm++ 2m sde gpu': 'dpmpp_2m_sde_gpu',
    'dpm++ sde': 'dpmpp_sde',
    'dpm++ 3m sde': 'dpmpp_3m_sde',
    'euler': 'euler',
    'euler a': 'euler_ancestral',
    'euler_ancestral': 'euler_ancestral',
    'ddim': 'ddim',
    'uni_pc': 'uni_pc',
    'unipc': 'uni_pc',
    'lcm': 'lcm',
});

const COMFY_SCHEDULER_MAP = Object.freeze({
    'automatic': 'normal',
    'normal': 'normal',
    'karras': 'karras',
    'exponential': 'exponential',
    'sgm uniform': 'sgm_uniform',
    'sgm_uniform': 'sgm_uniform',
    'simple': 'simple',
    'ddim_uniform': 'ddim_uniform',
    'beta': 'beta',
});

const GPU_HARD_TIMEOUT_MS = 180_000;

function clampNum(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
}

function defaultVisualSettings() {
    return {
        enabled: true,
        backend: 'webui',
        webuiUrl: 'http://127.0.0.1:7860',
        webuiAuth: '',
        comfyUrl: 'http://127.0.0.1:8188',
        comfyPipeline: 'jiuguan_v1_anima',
        animaUnet: 'Anima\\anima-base-v1.0.safetensors',
        animaClip: 'Anima\\qwen_3_06b_base.safetensors',
        animaVae: 'Qwen\\qwen_image_vae.safetensors',
        animaBaseLora: 'Anima\\ANIFR_V1.2_Pb.safetensors',
        animaBaseLoraStrength: 1.0,
        animaPrefix: ANIMA_DEFAULT_PREFIX,
        animaNegative: ANIMA_DEFAULT_NEGATIVE,
        animaSteps: 30,
        animaCfg: 4.5,
        animaSampler: 'er_sde',
        animaBetaAlpha: 0.5,
        animaBetaBeta: 0.7,
        animaUpscaleRev: 2,
        animaUpscaleMode: 'refine_2stage',
        animaUpscaler: '4x_NMKD-YandereNeo-Lite_320k.pth',
        animaUpscaleScale: 1.5,
        animaUpscaleSteps: 12,
        animaUpscaleDenoise: 0.18,
        animaUpscaleCfg: 3.6,
        animaUpscaleSampler: 'euler',
        animaUpscaleScheduler: 'beta',
        animaUsduTileSize: 1024,
        model: '',
        vae: '',
        sampler: 'DPM++ 2M',
        scheduler: 'karras',
        steps: 28,
        cfg: 5.0,
        clipSkip: 2,
        aspect: 'portrait',
        qualityTier: 'ultra',
        enableHires: true,
        upscaler: '4x_NMKD-YandereNeo-Lite_320k',
        hrScale: 1.5,
        hrSteps: 18,
        hrDenoise: 0.42,
        enableAdetailerFace: true,
        adFaceModel: 'face_yolov8m.pt',
        adFaceRes: 1024,
        adFaceDenoise: 0.38,
        enableAdetailerHand: false,
        adHandModel: 'hand_yolov8s.pt',
        adHandDenoise: 0.35,
        stylePreset: 'anime_illustration',
        qualityPrefix: DEFAULT_QUALITY_PREFIX,
        negativePrompt: DEFAULT_NEGATIVE_PROMPT,
        autoTagGenerate: true,
        autoFallbackExtract: true,
        storyboardMode: 'auto',
        storyboardMaxShots: 3,
        storyboardLayout: 'grid',
        injectTagRule: true,
        tagRulePrompt: DEFAULT_TAG_RULE,
        stripTagDisplay: true,
        stripTagPrompt: true,
        showMessageButton: true,
        immersiveStage: false,
        autoSetBg: false,
        imageDisplayWidth: 72,
        stageWidth: 380,
        stageHeight: 540,
        stageX: null,
        stageY: null,
        characterVisuals: {},
    };
}

export function sanitizeCharacterVisualProfile(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const loras = Array.isArray(raw.loras)
        ? raw.loras
            .filter(item => item && typeof item.name === 'string' && item.name.trim())
            .slice(0, 12)
            .map(item => ({
                name: item.name.trim().slice(0, 260),
                weight: clampNum(item.weight, -3, 3, 0.8),
            }))
        : [];
    return {
        name: String(raw.name || '').trim().slice(0, 160),
        appearanceTags: String(raw.appearanceTags || '').trim().slice(0, 4000),
        outfitTags: String(raw.outfitTags || '').trim().slice(0, 2000),
        extraNegative: String(raw.extraNegative || '').trim().slice(0, 2000),
        stylePreset: STYLE_PRESETS[raw.stylePreset] ? raw.stylePreset : '',
        preferredAspect: ASPECT_PRESETS[raw.preferredAspect] ? raw.preferredAspect : 'portrait',
        modelOverride: String(raw.modelOverride || '').trim().slice(0, 260),
        loras,
        referenceCoverPath: String(raw.referenceCoverPath || '').trim().slice(0, 500),
        updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : Date.now(),
    };
}

export function ensureVisualSettings(raw) {
    const base = defaultVisualSettings();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
    const out = { ...base };
    out.enabled = raw.enabled !== false;
    out.backend = raw.backend === 'comfy' ? 'comfy' : 'webui';
    out.webuiUrl = String(raw.webuiUrl || base.webuiUrl).trim() || base.webuiUrl;
    out.webuiAuth = String(raw.webuiAuth || '').trim();
    out.comfyUrl = String(raw.comfyUrl || base.comfyUrl).trim() || base.comfyUrl;
    out.comfyPipeline = COMFY_PIPELINES[raw.comfyPipeline] ? raw.comfyPipeline : base.comfyPipeline;
    out.animaUnet = String(raw.animaUnet || base.animaUnet).trim() || base.animaUnet;
    out.animaClip = String(raw.animaClip || base.animaClip).trim() || base.animaClip;
    out.animaVae = String(raw.animaVae || base.animaVae).trim() || base.animaVae;
    out.animaBaseLora = raw.animaBaseLora !== undefined ? String(raw.animaBaseLora).trim() : base.animaBaseLora;
    out.animaBaseLoraStrength = Number(clampNum(raw.animaBaseLoraStrength, -3, 3, base.animaBaseLoraStrength).toFixed(2));
    out.animaPrefix = typeof raw.animaPrefix === 'string' && raw.animaPrefix.trim() ? raw.animaPrefix : base.animaPrefix;
    out.animaNegative = typeof raw.animaNegative === 'string' && raw.animaNegative.trim() ? raw.animaNegative : base.animaNegative;
    out.animaSteps = Math.round(clampNum(raw.animaSteps, 8, 80, base.animaSteps));
    out.animaCfg = Number(clampNum(raw.animaCfg, 1, 15, base.animaCfg).toFixed(2));
    out.animaSampler = String(raw.animaSampler || base.animaSampler).trim() || base.animaSampler;
    out.animaBetaAlpha = Number(clampNum(raw.animaBetaAlpha, 0.05, 5, base.animaBetaAlpha).toFixed(2));
    out.animaBetaBeta = Number(clampNum(raw.animaBetaBeta, 0.05, 5, base.animaBetaBeta).toFixed(2));
    const needsUpscaleMigration = Number(raw.animaUpscaleRev || 0) < 2;
    out.animaUpscaleRev = 2;
    out.animaUpscaleMode = ANIMA_UPSCALE_MODES[raw.animaUpscaleMode] ? raw.animaUpscaleMode : base.animaUpscaleMode;
    out.animaUpscaler = String(raw.animaUpscaler || base.animaUpscaler).trim() || base.animaUpscaler;
    out.animaUpscaleScale = Number(clampNum(raw.animaUpscaleScale, 1.0, 2.5, base.animaUpscaleScale).toFixed(2));
    out.animaUpscaleSteps = needsUpscaleMigration
        ? base.animaUpscaleSteps
        : Math.round(clampNum(raw.animaUpscaleSteps, 6, 24, base.animaUpscaleSteps));
    out.animaUpscaleDenoise = needsUpscaleMigration
        ? base.animaUpscaleDenoise
        : Number(clampNum(raw.animaUpscaleDenoise, 0.08, 0.35, base.animaUpscaleDenoise).toFixed(2));
    out.animaUpscaleCfg = needsUpscaleMigration
        ? base.animaUpscaleCfg
        : Number(clampNum(raw.animaUpscaleCfg, 1.0, 6.0, base.animaUpscaleCfg).toFixed(2));
    out.animaUpscaleSampler = needsUpscaleMigration
        ? base.animaUpscaleSampler
        : (String(raw.animaUpscaleSampler || base.animaUpscaleSampler).trim() || base.animaUpscaleSampler);
    out.animaUpscaleScheduler = needsUpscaleMigration
        ? base.animaUpscaleScheduler
        : (String(raw.animaUpscaleScheduler || base.animaUpscaleScheduler).trim() || base.animaUpscaleScheduler);
    out.animaUsduTileSize = Math.round(clampNum(raw.animaUsduTileSize, 512, 1536, base.animaUsduTileSize) / 64) * 64;
    out.model = String(raw.model || '').trim();
    out.vae = String(raw.vae ?? base.vae).trim();
    out.sampler = String(raw.sampler || base.sampler).trim() || base.sampler;
    out.scheduler = String(raw.scheduler || base.scheduler).trim() || base.scheduler;
    out.steps = Math.round(clampNum(raw.steps, 8, 80, base.steps));
    out.cfg = Number(clampNum(raw.cfg, 1, 20, base.cfg).toFixed(2));
    out.clipSkip = Math.round(clampNum(raw.clipSkip, 1, 4, base.clipSkip));
    out.aspect = ASPECT_PRESETS[raw.aspect] ? raw.aspect : base.aspect;
    out.qualityTier = QUALITY_TIERS[raw.qualityTier] ? raw.qualityTier : base.qualityTier;
    out.enableHires = raw.enableHires !== false;
    out.upscaler = String(raw.upscaler || base.upscaler).trim() || base.upscaler;
    out.hrScale = Number(clampNum(raw.hrScale, 1.0, 2.5, base.hrScale).toFixed(2));
    out.hrSteps = Math.round(clampNum(raw.hrSteps, 4, 50, base.hrSteps));
    out.hrDenoise = Number(clampNum(raw.hrDenoise, 0.1, 0.85, base.hrDenoise).toFixed(2));
    out.enableAdetailerFace = raw.enableAdetailerFace !== false;
    out.adFaceModel = String(raw.adFaceModel || base.adFaceModel).trim() || base.adFaceModel;
    out.adFaceRes = Math.round(clampNum(raw.adFaceRes, 512, 1536, base.adFaceRes));
    out.adFaceDenoise = Number(clampNum(raw.adFaceDenoise, 0.1, 0.75, base.adFaceDenoise).toFixed(2));
    out.enableAdetailerHand = raw.enableAdetailerHand === true;
    out.adHandModel = String(raw.adHandModel || base.adHandModel).trim() || base.adHandModel;
    out.adHandDenoise = Number(clampNum(raw.adHandDenoise, 0.1, 0.75, base.adHandDenoise).toFixed(2));
    out.stylePreset = STYLE_PRESETS[raw.stylePreset] ? raw.stylePreset : base.stylePreset;
    out.qualityPrefix = typeof raw.qualityPrefix === 'string' ? raw.qualityPrefix : base.qualityPrefix;
    out.negativePrompt = typeof raw.negativePrompt === 'string' ? raw.negativePrompt : base.negativePrompt;
    out.autoTagGenerate = raw.autoTagGenerate !== false;
    out.autoFallbackExtract = raw.autoFallbackExtract !== false;
    out.storyboardMode = STORYBOARD_MODES[raw.storyboardMode] ? raw.storyboardMode : base.storyboardMode;
    out.storyboardMaxShots = Math.round(clampNum(raw.storyboardMaxShots, 1, 4, base.storyboardMaxShots));
    out.storyboardLayout = raw.storyboardLayout === 'single' ? 'single' : 'grid';
    out.injectTagRule = raw.injectTagRule !== false;
    const rawRule = typeof raw.tagRulePrompt === 'string' ? raw.tagRulePrompt.trim() : '';
    out.tagRulePrompt = rawRule && !LEGACY_TAG_RULES.has(rawRule) ? raw.tagRulePrompt : base.tagRulePrompt;
    out.stripTagDisplay = raw.stripTagDisplay !== false;
    out.stripTagPrompt = raw.stripTagPrompt !== false;
    out.showMessageButton = raw.showMessageButton !== false;
    out.immersiveStage = raw.immersiveStage === true;
    out.autoSetBg = raw.autoSetBg === true;
    out.imageDisplayWidth = Math.round(clampNum(raw.imageDisplayWidth, 25, 100, base.imageDisplayWidth));
    const parseNullableCoord = val => (
        val !== null && val !== undefined && val !== '' && Number.isFinite(Number(val))
            ? Math.round(clampNum(val, -200, 10000, 0))
            : null
    );
    out.stageWidth = Math.round(clampNum(raw.stageWidth, 220, 1080, base.stageWidth));
    out.stageHeight = Math.round(clampNum(raw.stageHeight, 220, 1000, base.stageHeight));
    out.stageX = parseNullableCoord(raw.stageX);
    out.stageY = parseNullableCoord(raw.stageY);
    out.characterVisuals = {};
    if (raw.characterVisuals && typeof raw.characterVisuals === 'object' && !Array.isArray(raw.characterVisuals)) {
        for (const [key, val] of Object.entries(raw.characterVisuals)) {
            if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype' || key.length > 500) continue;
            const clean = sanitizeCharacterVisualProfile(val);
            if (clean) {
                Object.defineProperty(out.characterVisuals, key, {
                    value: clean, enumerable: true, configurable: true, writable: true,
                });
            }
        }
    }
    return out;
}

export function applyQualityTierToSettings(visual, tierId) {
    const tier = QUALITY_TIERS[tierId];
    if (!tier || !visual) return visual;
    visual.qualityTier = tier.id;
    visual.steps = tier.steps;
    visual.enableHires = tier.enableHires;
    visual.hrScale = tier.hrScale;
    visual.hrSteps = tier.hrSteps;
    visual.hrDenoise = tier.hrDenoise;
    visual.enableAdetailerFace = tier.enableAdetailerFace;
    visual.enableAdetailerHand = tier.enableAdetailerHand;
    visual.animaSteps = tier.animaSteps;
    visual.animaUpscaleMode = tier.animaUpscaleMode;
    visual.animaUpscaleScale = tier.animaUpscaleScale;
    visual.animaUpscaleSteps = tier.animaUpscaleSteps;
    visual.animaUpscaleDenoise = tier.animaUpscaleDenoise;
    return visual;
}

export function pickPreferredModel(availableModels, currentModel = '') {
    const list = (Array.isArray(availableModels) ? availableModels : [])
        .map(m => (typeof m === 'string' ? { value: m, text: m } : m))
        .filter(m => m && m.value);
    if (!list.length) return currentModel || '';
    if (currentModel) {
        const exact = list.find(m => m.value === currentModel || m.text === currentModel);
        if (exact) return exact.value;
        const normCur = currentModel.toLowerCase().replace(/\s*\[.*\]$/, '');
        const partial = list.find(m => m.value.toLowerCase().includes(normCur));
        if (partial) return partial.value;
    }
    for (const pref of PREFERRED_MODELS) {
        const hit = list.find(m => m.value.toLowerCase().includes(pref.toLowerCase()));
        if (hit) return hit.value;
    }
    return list[0].value;
}

function stemName(raw) {
    return String(raw || '')
        .replace(/\\/g, '/')
        .split('/').pop()
        .replace(/\.(safetensors|ckpt|pt|pth|bin)$/i, '')
        .toLowerCase()
        .trim();
}

export function resolveComfyLoraName(shortName, availableComfyLoras = []) {
    const raw = String(shortName || '').trim();
    if (!raw) return null;
    const list = Array.isArray(availableComfyLoras) ? availableComfyLoras.filter(Boolean) : [];
    if (!list.length) return raw;
    const exact = list.find(item => item === raw);
    if (exact) return exact;
    const normSlash = raw.replace(/\//g, '\\').toLowerCase();
    const slashHit = list.find(item => item.replace(/\//g, '\\').toLowerCase() === normSlash);
    if (slashHit) return slashHit;
    const targetStem = stemName(raw);
    const stemExact = list.find(item => stemName(item) === targetStem);
    if (stemExact) return stemExact;
    const stemFuzzy = list.find(item => {
        const s = stemName(item);
        return s.includes(targetStem) || targetStem.includes(s);
    });
    return stemFuzzy || null;
}

export function resolveUpscalerName(preferred, availableList = [], backend = 'webui') {
    const list = (Array.isArray(availableList) ? availableList : []).map(x => String(x || '').trim()).filter(Boolean);
    const matchByStem = target => {
        const tStem = stemName(target);
        if (!tStem) return null;
        return list.find(item => stemName(item) === tStem)
            || list.find(item => stemName(item).includes(tStem) || tStem.includes(stemName(item)))
            || null;
    };
    if (list.length) {
        const hit = matchByStem(preferred);
        if (hit) return hit;
        for (const pref of PREFERRED_UPSCALERS) {
            const pHit = matchByStem(pref);
            if (pHit) return pHit;
        }
        const nonLatent = list.find(item => !/^none$|^latent/i.test(item));
        if (nonLatent) return nonLatent;
    }
    const clean = String(preferred || '4x_NMKD-YandereNeo-Lite_320k').trim();
    if (backend === 'comfy') {
        return /\.(pth|safetensors|pt)$/i.test(clean) ? clean : `${clean}.pth`;
    }
    return clean.replace(/\.pth$/i, '');
}

export function resolveVaeName(preferred, availableList = []) {
    const pref = String(preferred || '').trim();
    if (!pref || /^automatic$|^baked$|^none$/i.test(pref)) return '';
    const list = (Array.isArray(availableList) ? availableList : []).map(x => String(x || '').trim()).filter(Boolean);
    if (!list.length) return pref;
    const exact = list.find(item => item.toLowerCase() === pref.toLowerCase());
    if (exact) return exact;
    const target = stemName(pref);
    return list.find(item => stemName(item) === target) || '';
}

export function parseLorasFromPrompt(text) {
    const source = String(text || '');
    const loras = [];
    const seen = new Map();
    const re = /<lora:([^:>]+):(-?\d+(?:\.\d+)?)(?::(-?\d+(?:\.\d+)?))?>/gi;
    const cleanText = source.replace(re, (_m, rawName, w1, w2) => {
        const name = String(rawName || '').trim();
        if (!name) return '';
        const modelWeight = clampNum(w1, -3, 3, 1);
        const clipWeight = w2 !== undefined ? clampNum(w2, -3, 3, modelWeight) : modelWeight;
        const key = name.toLowerCase();
        if (seen.has(key)) {
            const idx = seen.get(key);
            loras[idx] = { name, modelWeight, clipWeight };
        } else {
            seen.set(key, loras.length);
            loras.push({ name, modelWeight, clipWeight });
        }
        return '';
    });
    return {
        cleanText: cleanText.replace(/\s*,\s*,+/g, ', ').replace(/^[,\s]+|[,\s]+$/g, ''),
        loras,
    };
}

function splitAndDedupeTags(segments) {
    const out = [];
    const seen = new Set();
    for (const seg of segments) {
        if (!seg) continue;
        const parts = String(seg).split(/[\n,]+/);
        for (let raw of parts) {
            const tag = raw.trim();
            if (!tag) continue;
            const norm = tag.toLowerCase().replace(/\\+([()])/g, '$1').replace(/[_]+/g, ' ').replace(/\s+/g, ' ');
            if (seen.has(norm)) continue;
            seen.add(norm);
            out.push(tag);
        }
    }
    return out.join(', ');
}

function splitSceneTagsAndProse(rawScene) {
    const src = String(rawScene || '').trim();
    if (!src) return { tagPart: '', prosePart: '' };
    const dotMatch = /^(.*?\S)\.\s+([A-Z][\s\S]{18,})$/.exec(src);
    if (dotMatch && dotMatch[1].includes(',')) {
        return {
            tagPart: dotMatch[1].trim(),
            prosePart: dotMatch[2].trim(),
        };
    }
    return { tagPart: src, prosePart: '' };
}

function normUnderscoreSpace(str) {
    return String(str || '').replace(/_/g, ' ');
}

const MULTI_SUBJECT_SCENE_RE = /\b(?:1boy|2boys|multiple boys|2girls|3girls|multiple girls|1other|couple|hetero|heterosexual|yuri|yaoi|threesome|group sex|mmf|ffm)\b/i;
const SCENE_FULL_OUTFIT_OVERRIDE_RE = /\b(?:nude|naked|completely nude|topless|bottomless|undressing|undressed|no bra|no panties|lingerie|underwear|bra|panties|bikini|swimsuit|nightgown|sleepwear|pajamas|negligee|slip dress|babydoll|chemise|bathrobe|towel|wedding dress|maid dress|maid apron|bunny suit|playboy bunny|cheerleader|nurse|yukata|kimono|cheongsam|china dress|school uniform|serafuku|gym uniform|buruma|tracksuit|virgin killer sweater|sweater dress|evening gown|office lady|business suit|casual clothes|hoodie|jeans)\b/i;
const SCENE_BATH_NUDE_COMBO_RE = /\b(?:onsen|hot spring|bathtub|bath|shower)\b[\s\S]*\b(?:wet skin|bare shoulders|bare breasts|nipples|steam)\b|\b(?:wet skin|bare shoulders|bare breasts|nipples)\b[\s\S]*\b(?:onsen|hot spring|bathtub|bath|shower)\b/i;
const SCENE_BAREFOOT_RE = /\b(?:barefoot|bare feet|no shoes|no socks|soles|toes|five toes|foot massage|holding foot|warming feet|footjob|foot worship)\b/i;
const SCENE_INDOOR_INTIMATE_RE = /\b(?:bed|bedroom|on bed|sleeping|couch|sofa|fireplace|bath|bathtub|onsen|hot spring|shower|cuddling|embracing|hug|kiss|kissing|sitting on lap|straddling|shared blanket|wrapped in blanket|plaid blanket|foot massage|holding foot|sex|vaginal|oral|fellatio|paizuri|handjob|cowgirl position|missionary)\b/i;
const OUTFIT_FOOTWEAR_ITEM_RE = /\b(?:boots?|shoes?|heels?|sandals?|slippers?|footwear|socks?|kneehighs?|thighhighs?|pantyhose|stockings?|legwear|greaves|shin guards?)\b/i;
const OUTFIT_WEAPON_ARMOR_ITEM_RE = /\b(?:bow|arrows?|quiver|swords?|katana|rapier|blades?|daggers?|spears?|lances?|halberds?|axes?|scythes?|hammers?|maces?|staff|wand|guns?|rifles?|sniper rifle|pistols?|weapons?|floating weapon|silver blades|multiple blades|shields?|scabbards?|sheaths?|hilt|armor|breastplate|pauldrons?|vambraces?|gauntlets?|helmets?)\b/i;
const OUTFIT_HELD_PROP_VFX_RE = /\b(?:orb|energy ball|magic circle|floating weapon|multiple blades|silver blades|basket|bread|pastry|spyglass|brass spyglass|sniper rifle|rifle|rapier|scabbard|hilt|bow|quiver|staff|wand|umbrella|parasol)\b/i;
const OUTFIT_HEAVY_OUTER_HEADWEAR_RE = /\b(?:top hat|headwear|helmet|crown|tiara|cloak|hooded cloak|dark green cloak|open cloak|hood down|cape|capelet|fur-trimmed cape|fur collar)\b/i;
const SCENE_COMBAT_OR_PROP_ACTIVE_RE = /\b(?:fighting|battle|combat|attacking|aiming|shooting|firing|casting|spell|magic|duel|fencing|hunting|archery|bakery|baking|selling|patrol|steampunk)\b/i;
const NON_DARK_HAIR_RE = /\b(?:white|silver|grey|gray|blonde|golden|yellow|pink|red|blue|aqua|cyan|green|purple|lavender|orange|platinum|multicolored) hair\b/i;
const EXPLICIT_MALE_HAIR_RE = /\b(?:(?:dark|black|brown|blonde|white|silver|grey|red|blue|short)[ -]haired male|male with \w+ hair|dark short hair|short black hair)\b/i;

const BREAST_SIZE_TAG_RE = /^(?:flat chest|small breasts|medium breasts|large breasts|huge breasts|gigantic breasts)$/i;
const STATIC_ANCHOR_EXPR_RE = /^(?:serious|smile|light smile|slight smile|grin|frown|angry|sad|expressionless|closed mouth|open mouth|parted lips)$/i;
const DYNAMIC_SCENE_EXPR_RE = /\b(?:blush|embarrassed|flustered|smile|smiling|grin|smirk|laughing|crying|tears|watery eyes|half-closed eyes|closed eyes|sleeping|winking|angry|frown|sad|surprised|parted lips|open mouth|heavy breathing|panting|moaning|ahegao|tongue|kiss|kissing|relieved|anxious|scared|panicked)\b/i;
const COVERING_UPPER_CLOTHES_RE = /\b(?:winter clothes|coat|jacket|turtleneck|sweater|hoodie|armor|breastplate|cloak|cape|collared shirt|long sleeves|kimono|robe|police uniform|military jacket|suit)\b/i;
const NON_VISUAL_META_TAG_RE = /^(?:mvu|st|sillytavern|tavern|rpg|stat|status|hud|ooc)$/i;
const COMIC_SYMBOL_TAG_MAP = new Map([
    ['sigh', 'parted_lips'],
    ['exhale', 'parted_lips'],
    ['exhaling', 'parted_lips'],
    ['sweatdrop', 'sweat'],
    ['flying sweatdrops', 'sweat'],
    ['anger vein', 'angry'],
    ['spoken exclamation mark', 'surprised'],
    ['spoken question mark', 'confused'],
]);

const SUBJECT_COUNT_TAG_RE = /^(?:1girl|1boy|2girls|2boys|3girls|multiple girls|multiple boys|1other|solo|couple|hetero|heterosexual|yuri|yaoi|male focus|female focus)$/i;
const FRAMING_CAMERA_TAG_RE = /^(?:cowboy shot|upper body|full body|lower body|portrait|close-up|face focus|foot focus|feet focus|ass focus|breast focus|wide shot|establishing shot|from side|profile|from behind|from above|high angle|from below|low angle|pov|pov hands|dutch angle|straight-on)$/i;
const PARTNER_MALE_TAG_RE = /\b(?:male|1boy|2boys|his |boyfriend|husband|open collar|pectorals|muscular chest)\b/i;
const POSE_INTERACTION_TAG_RE = /\b(?:sitting|standing|lying|kneeling|squatting|leaning|crouching|walking|running|jumping|floating|sleeping|hugging|embracing|cuddling|kiss|kissing|straddling|passenger seat|knees up|legs folded|legs up|spread legs|crossed legs|sideways|on back|on stomach|on side|all fours|hand on|hands on|holding|grabbing|touching|massage|warming|rubbing|caressing|carrying|princess carry|arm around|head on|facing|turned|reaching|stretching|arch|bent over|sex|vaginal|oral|fellatio|paizuri|handjob|footjob|cowgirl|missionary|spooning|doggy)\b/i;
const MINOR_BG_PROP_TAG_RE = /^(?:book|books|open book|bookshelf|papers|documents|cushion|pillow|teacup|cup|mug|glass|wine glass|bottle|plate|vase|flower|flowers|petals|candle|candlestick|clock|lamp|lantern|picture frame|painting|curtain|curtains|desk|table|chair|shelf|rug|carpet|rocks|bamboo|branches)$/i;
const ENV_LIGHTING_TAG_RE = /\b(?:indoors|outdoors|inside|outside|night|day|morning|afternoon|evening|sunset|sunrise|twilight|dusk|dawn|dark|fireplace|fire|burning|flame|embers|bed|bedroom|couch|sofa|leather couch|room|living room|office|classroom|tavern|bar|castle|throne|kitchen|bathroom|bath|bathtub|onsen|hot spring|outdoor bath|water|water reflections|ripples|pool|shower|street|city|skyscraper|building|alley|forest|woods|garden|park|mountain|cliff|snow|snowing|winter|rain|raining|ocean|sea|beach|shore|sky|starry sky|clouds|stars|moon|moonlight|sunlight|sunbeams|dappled|lighting|light|backlight|rim light|glow|glowing|shadows|soft shadows|depth of field|bokeh|blurry background|atmosphere|cozy|romantic|steam|fog|mist|blanket|plaid|sheet|bedsheet|window)\b/i;
const HAND_CONTACT_ACTION_RE = /^(?:embracing|hug|hugging|hand on another's chest|hand on chest|hand on another's back|hand on back|arm around waist|arm around shoulder|hand on thigh|grabbing thigh|thigh grab|hand on ass|ass grab|breast grab|grabbing breasts|holding hands|hand on face|hand on cheek|hair stroke|hand on head|hand on foot|holding foot|foot massage|warming feet|grabbing foot)$/i;

function splitRawTagList(text) {
    if (!text) return [];
    return String(text).split(/[\n,]+/).map(s => s.trim()).filter(Boolean);
}

const EYE_COLOR_TAG_RE = /^(?:blue|red|golden|yellow|green|emerald|amber|purple|violet|pink|brown|black|grey|gray|orange|aqua|cyan|crimson|hazel|silver|white) eyes$/i;
const PLAIN_HAIR_COLOR_TAG_RE = /^(?:(?:dark |light |pale |platinum |strawberry )?(?:blonde|golden|yellow|silver|white|black|brown|red|pink|blue|purple|green|orange|grey|gray|ginger|auburn|lavender|aqua|cyan)) hair$/i;

export function sanitizeSelfContradictoryTraits(tags, {
    hasDynamicExpression = false,
    hasCoveringClothes = false,
    sceneAllowsExposure = false,
} = {}) {
    const list = Array.isArray(tags) ? tags : splitRawTagList(tags);
    const norms = list.map(t => normUnderscoreSpace(t).toLowerCase());
    const hasHeterochromia = norms.some(n => /\bheterochromia\b/.test(n));
    const allowsMultiHair = norms.some(n => /\b(?:multicolored|two-tone|streaked|gradient|split-color) hair\b/.test(n));

    let lastBreastIdx = -1;
    let lastEyeColorIdx = -1;
    let preferredHairIdx = -1;
    let foundCompoundHair = false;
    for (let i = 0; i < norms.length; i += 1) {
        const norm = norms[i];
        if (BREAST_SIZE_TAG_RE.test(norm)) lastBreastIdx = i;
        if (EYE_COLOR_TAG_RE.test(norm)) lastEyeColorIdx = i;
        if (PLAIN_HAIR_COLOR_TAG_RE.test(norm)) {
            const isCompoundShade = /^(?:dark |light |pale |platinum |strawberry )/.test(norm);
            if (isCompoundShade) {
                preferredHairIdx = i;
                foundCompoundHair = true;
            } else if (!foundCompoundHair) {
                preferredHairIdx = i;
            }
        }
    }

    const chosenHairNorm = preferredHairIdx >= 0 ? norms[preferredHairIdx] : '';
    const isSilverWhitePair = (a, b) => /^(?:white|silver) hair$/.test(a) && /^(?:white|silver) hair$/.test(b);

    const out = [];
    for (let i = 0; i < list.length; i += 1) {
        const raw = list[i];
        const norm = norms[i];
        if (BREAST_SIZE_TAG_RE.test(norm) && i !== lastBreastIdx) continue;
        if (!hasHeterochromia && EYE_COLOR_TAG_RE.test(norm) && i !== lastEyeColorIdx) continue;
        if (!allowsMultiHair && PLAIN_HAIR_COLOR_TAG_RE.test(norm) && i !== preferredHairIdx && !isSilverWhitePair(norm, chosenHairNorm)) {
            continue;
        }
        if (hasDynamicExpression && STATIC_ANCHOR_EXPR_RE.test(norm)) continue;
        if (hasCoveringClothes && !sceneAllowsExposure && /^(?:cleavage|bare shoulders|midriff|navel)$/i.test(norm)) continue;
        out.push(raw);
    }
    return out;
}

function foldAndStabilizeSceneTags(rawSceneList, { proseHint = '' } = {}) {
    const list = [...rawSceneList];
    const normList = list.map(t => normUnderscoreSpace(t).toLowerCase());
    const fullJoined = normList.join(', ');
    const proseLower = String(proseHint || '').toLowerCase();

    const isComicStyleRequested = /\b(?:comic|4koma|manga panel|speech bubble)\b/i.test(fullJoined);
    const isColdOutdoor = /\b(?:snow|snowing|blizzard|winter outdoors|ice|freezing|breath)\b/i.test(fullJoined)
        && !/\b(?:indoors|fireplace|room|bedroom|bath|onsen|car interior|inside car)\b/i.test(fullJoined);
    const isFootCloseUp = /\b(?:foot focus|feet focus|sole focus|toes focus|close-up)\b/i.test(fullJoined)
        && !/\b(?:sitting on lap|cowboy shot|upper body|embracing|cuddling)\b/i.test(fullJoined);
    const hasRedBlanket = normList.includes('red blanket');
    const hasPlaidBlanket = normList.includes('plaid blanket') || normList.includes('plaid');
    const hasSpecificBlanket = normList.some(t => /\b\w+ blanket\b/.test(t)) || (hasRedBlanket && hasPlaidBlanket);
    const hasBareThighs = normList.includes('bare thighs');
    const hasBareLegs = normList.includes('bare legs');
    const hasBareShoulders = normList.includes('bare shoulders');
    const hasFootTouch = /\b(?:foot massage|holding foot|hand on foot|warming feet)\b/i.test(fullJoined);
    const hasLapOrCuddle = /\b(?:sitting on lap|straddling|cuddling|embracing|hug|shared blanket)\b/i.test(fullJoined);
    const hasFoldedKnees = /\b(?:knees up|legs folded|hugging knees|fetal position|curled up)\b/i.test(fullJoined);

    const hasDualMaleFemale = /\b1girl\b/.test(fullJoined) && /\b(?:1boy|faceless male|black-haired male|dark-haired male|male driver)\b/.test(fullJoined);
    const isCarCabin = /\b(?:car interior|inside car|passenger seat|driver's seat|driver seat|steering wheel|windshield|seatbelt)\b/.test(fullJoined);
    const proseSaysMaleDrives = /\b(?:male driver|man drives|man grips the steering wheel|man holds the steering wheel|boy drives|he drives|his hands? on (?:the )?steering wheel)\b/.test(proseLower)
        || (/\bpassenger seat\b/.test(proseLower) && !/\b(?:man|male|boy|he)\s+(?:sits|is)\s+(?:buckled\s+)?in\s+(?:the\s+)?passenger seat\b/.test(proseLower));
    const girlHandsOccupiedInCar = /\b(?:passenger seat|hugging backpack|holding backpack|hugging bag|holding bag|sleeping)\b/.test(fullJoined);
    const isMaleDrivingFemalePassenger = hasDualMaleFemale && isCarCabin && (proseSaysMaleDrives || girlHandsOccupiedInCar)
        && !/\b(?:girl driving|female driver|she drives|woman drives)\b/.test(`${fullJoined} ${proseLower}`);

    const folded = [];
    let mergedRedPlaid = false;
    for (let i = 0; i < list.length; i += 1) {
        const raw = list[i];
        const norm = normList[i];

        if (NON_VISUAL_META_TAG_RE.test(norm)) continue;

        if (!isComicStyleRequested && COMIC_SYMBOL_TAG_MAP.has(norm)) {
            const replacement = COMIC_SYMBOL_TAG_MAP.get(norm);
            const repNorm = normUnderscoreSpace(replacement).toLowerCase();
            if (replacement && !normList.includes(repNorm) && !folded.some(x => normUnderscoreSpace(x).toLowerCase() === repNorm)) {
                folded.push(replacement);
            }
            continue;
        }

        if (isMaleDrivingFemalePassenger) {
            // Strip ambiguous vehicle-control tags that otherwise bind to primary 1girl subject and put her behind the wheel
            if (/^(?:driving|steering wheel|hands? on steering wheel|holding steering wheel|driver's seat|driver seat)$/i.test(norm)) {
                continue;
            }
        }

        if (!isColdOutdoor && norm === 'heavy breathing') {
            if (!normList.includes('parted lips') && !normList.includes('open mouth')) {
                folded.push('parted_lips');
            }
            continue;
        }
        if (hasRedBlanket && hasPlaidBlanket && (norm === 'red blanket' || norm === 'plaid blanket' || norm === 'plaid')) {
            if (!mergedRedPlaid) {
                folded.push('red_plaid_blanket');
                mergedRedPlaid = true;
            }
            continue;
        }
        if (hasSpecificBlanket && norm === 'blanket') continue;
        if (hasBareThighs && norm === 'thighs') continue;
        if (hasBareLegs && norm === 'legs') continue;
        if (hasBareShoulders && norm === 'shoulders') continue;

        if (!isFootCloseUp && (norm === 'soles' || norm === 'toes' || norm === 'five toes')) {
            if (!normList.includes('barefoot') && !folded.some(x => normUnderscoreSpace(x).toLowerCase() === 'barefoot')) {
                folded.push('barefoot');
            }
            continue;
        }
        if (hasFootTouch && hasLapOrCuddle && norm === 'full body') {
            if (!normList.includes('from side')) folded.push('from_side');
            continue;
        }
        // When sitting_on_lap already pairs with upper-body contact, distant bottom-edge foot-grab tags spawn disembodied 3rd hands in portrait aspect; fold into tucked-up barefoot on lap
        if (hasLapOrCuddle && !isFootCloseUp && /^(?:foot massage|hand on foot|holding foot|warming feet|grabbing foot)$/i.test(norm)) {
            if (!normList.includes('barefoot') && !folded.some(x => normUnderscoreSpace(x).toLowerCase() === 'barefoot')) {
                folded.push('barefoot');
            }
            continue;
        }
        folded.push(raw);
    }

    if (hasFootTouch && hasLapOrCuddle && !hasFoldedKnees) {
        folded.push('knees_up', 'legs_folded');
    }
    if (isMaleDrivingFemalePassenger) {
        const hasNorm = target => folded.some(x => normUnderscoreSpace(x).toLowerCase() === target);
        if (!hasNorm('passenger seat')) folded.push('passenger_seat');
        if (!hasNorm('male driver')) folded.push('male_driver');
    }

    const contactIndices = [];
    for (let i = 0; i < folded.length; i += 1) {
        const norm = normUnderscoreSpace(folded[i]).toLowerCase();
        if (HAND_CONTACT_ACTION_RE.test(norm)) {
            let priority = 2;
            if (/^(?:embracing|hug|hugging)$/i.test(norm)) priority = 0;
            else if (/^(?:hand on thigh|arm around waist|arm around shoulder|hand on back|hand on another's back)$/i.test(norm)) priority = 1;
            else priority = 3;
            contactIndices.push({ idx: i, norm, priority });
        }
    }
    if (contactIndices.length > 2) {
        const keep = new Set(
            [...contactIndices]
                .sort((a, b) => b.priority - a.priority || a.idx - b.idx)
                .slice(0, 2)
                .map(x => x.idx),
        );
        return folded.filter((_item, idx) => !contactIndices.some(c => c.idx === idx) || keep.has(idx));
    }

    return folded;
}

function orderAndBudgetCoreTags(coreTags, { softBudget = 48, isMultiSubject = false } = {}) {
    if (coreTags.length < 14) return coreTags;

    const b1SubjectsFraming = [];
    const b2IdentityFace = [];
    const b3OutfitBody = [];
    const b4PartnerPose = [];
    const b5EnvLighting = [];
    const b6MinorProps = [];

    for (const tag of coreTags) {
        const norm = normUnderscoreSpace(tag).toLowerCase().replace(/\\+([()])/g, '$1');
        if (SUBJECT_COUNT_TAG_RE.test(norm) || FRAMING_CAMERA_TAG_RE.test(norm)) {
            b1SubjectsFraming.push(tag);
        } else if (MINOR_BG_PROP_TAG_RE.test(norm)) {
            b6MinorProps.push(tag);
        } else if (isMultiSubject && PARTNER_MALE_TAG_RE.test(norm) && !/\bgirl|female\b/i.test(norm)) {
            b4PartnerPose.push(tag);
        } else if (POSE_INTERACTION_TAG_RE.test(norm) && !/\bhair\b|\beyes\b/i.test(norm)) {
            b4PartnerPose.push(tag);
        } else if (ENV_LIGHTING_TAG_RE.test(norm) && !/\bhair\b|\beyes\b|\bdress\b|\bshirt\b|\bskirt\b|\barmor\b/i.test(norm)) {
            b5EnvLighting.push(tag);
        } else if (
            /\b(?:dress|nightgown|sleepwear|pajamas|lingerie|bikini|swimsuit|bra|panties|shirt|blouse|skirt|pants|shorts|jeans|jacket|coat|sweater|hoodie|uniform|suit|apron|tunic|bodysuit|corset|armor|cape|cloak|gloves|boots|shoes|heels|socks|thighhighs|pantyhose|stockings|barefoot|strap|straps|strap slip|dress lift|shirt lift|cleavage|bare shoulders|bare legs|bare thighs|bare back|collarbone|gold trim|white trim|lace|silk|satin|ribbon|belt|sash|tiara|crown|hat|headwear|bow|sword|rifle|weapon)\b/i.test(norm)
        ) {
            b3OutfitBody.push(tag);
        } else {
            b2IdentityFace.push(tag);
        }
    }

    const total = b1SubjectsFraming.length + b2IdentityFace.length + b3OutfitBody.length
        + b4PartnerPose.length + b5EnvLighting.length + b6MinorProps.length;

    if (total > softBudget) {
        let excess = total - softBudget;
        const trimTail = (arr, minKeep) => {
            if (excess <= 0 || arr.length <= minKeep) return;
            const cut = Math.min(excess, arr.length - minKeep);
            arr.splice(arr.length - cut, cut);
            excess -= cut;
        };
        trimTail(b6MinorProps, 1);
        trimTail(b5EnvLighting, 6);
        trimTail(b3OutfitBody, 9);
        trimTail(b2IdentityFace, 13);
        trimTail(b4PartnerPose, 6);
    }

    return [
        ...b1SubjectsFraming,
        ...b2IdentityFace,
        ...b3OutfitBody,
        ...b4PartnerPose,
        ...b5EnvLighting,
        ...b6MinorProps,
    ];
}

function synthesizeAnimaSpatialClause(coreTags, { isMultiSubject = false } = {}) {
    const norms = coreTags.map(t => normUnderscoreSpace(t).replace(/\\+([()])/g, '$1').trim());
    const lowerSet = norms.map(t => t.toLowerCase());
    const hasTag = re => lowerSet.some(t => re.test(t));
    const findTag = re => lowerSet.find(t => re.test(t)) || '';

    const hasGirl = hasTag(/\b(?:1girl|2girls|multiple girls|fox girl|tall female|mature female)\b/);
    const hasBoy = hasTag(/\b(?:1boy|2boys|3boys|multiple boys|faceless male|black-haired male|dark-haired male|muscular male)\b/);
    if (hasTag(/\b(?:foot focus|feet focus|sole focus|hand focus|hands focus|breast focus|ass focus|pussy focus|mouth focus|lips focus|object focus)\b/) && !hasTag(/\b(?:face focus|upper body|cowboy shot|full body)\b/)) {
        return '';
    }
    if (!hasGirl && !hasBoy) return '';
    if (!isMultiSubject && coreTags.length < 28) return '';

    let charName = '';
    for (const t of norms) {
        const m = /^([a-z][a-z0-9'-]{2,20})\s*\([a-z0-9\s:'-]+\)$/i.exec(t);
        if (m && !/^(?:bow|weapon|clothes|costume)$/i.test(m[1])) {
            charName = m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase();
            break;
        }
    }

    const girlHairCompound = lowerSet
        .filter(t => !/\bmale\b/.test(t))
        .map(t => /^((?:dark |light |platinum )(?:silver|white|black|blonde|golden|blue|pink|red|brown|purple|green|grey|gray)) hair$/.exec(t))
        .find(Boolean);
    const girlHairSimple = lowerSet
        .filter(t => !/\bmale\b/.test(t))
        .map(t => /^((?:silver|white|black|blonde|golden|blue|pink|red|brown|purple|green|grey|gray)) hair$/.exec(t))
        .find(Boolean);
    const girlHairMatch = girlHairCompound || girlHairSimple;
    const girlHairAdj = girlHairMatch ? `${girlHairMatch[1]}-haired` : '';
    const isFoxGirl = hasTag(/\bfox (?:girl|ears)\b/);
    const girlNoun = charName
        ? `${girlHairAdj ? `${girlHairAdj} ` : ''}${isFoxGirl ? 'fox-eared ' : ''}${charName}`
        : `a ${girlHairAdj ? `${girlHairAdj} ` : ''}${isFoxGirl ? 'fox-eared girl' : 'young woman'}`;

    let outfitPhrase = '';
    const mainGarment = lowerSet.find(t => (
        !/\btowel on head\b/.test(t)
        && /\b(?:[a-z]+ )?(?:nightgown|slip dress|pajamas|lingerie|bikini|swimsuit|bathrobe|naked towel|towel|wedding dress|maid dress|police uniform|duelist outfit|dress|shirt|sweater|hoodie|armor|kimono|yukata)\b/.test(t)
    )) || '';
    if (hasTag(/\b(?:completely nude|nude|naked)\b/) && !mainGarment) {
        outfitPhrase = 'completely nude';
    } else if (mainGarment) {
        const strapSlip = hasTag(/\bstrap slip\b/) ? ' with a slipped shoulder strap' : '';
        outfitPhrase = `in a ${mainGarment}${strapSlip}`;
    } else if (hasTag(/\btowel on head\b/) && hasTag(/\b(?:onsen|hot spring|bath)\b/)) {
        outfitPhrase = 'with bare shoulders and a small towel on her head';
    }

    let maleHairDesc = 'short black-haired';
    const explicitMaleHair = findTag(/\b(?:blonde|white|silver|brown|red|blue)-haired male\b/);
    if (explicitMaleHair) {
        maleHairDesc = explicitMaleHair.replace(/\s+male$/, '');
    }
    const isBareMaleScene = hasTag(/\b(?:nude|naked|onsen|hot spring|bath|bathtub|shower|pool|beach|sex|vaginal|cowgirl position|missionary)\b/);
    const maleShirtHint = !isBareMaleScene && hasTag(/\bopen collar\b/)
        ? ' in an open-collared dark shirt'
        : (!isBareMaleScene && hasTag(/\b(?:uniform|military jacket|maid|dress|nightgown|slip dress)\b/) ? ' in casual dark clothes' : '');
    const maleBase = hasTag(/\bfaceless male\b/)
        ? `${maleHairDesc} faceless man${maleShirtHint}`
        : `${maleHairDesc} man${maleShirtHint}`;
    const malePhrase = `a ${maleBase}`;

    let actionPhrase = 'is posed naturally';
    if (hasGirl && hasBoy) {
        const foldedLegs = hasTag(/\b(?:knees up|legs folded)\b/);
        const onLap = hasTag(/\bsitting on lap\b/);
        const kissing = hasTag(/\b(?:kiss|kissing)\b/);
        const footHold = hasTag(/\b(?:foot massage|holding foot|warming feet)\b/);
        const handChest = hasTag(/\bhand on another's chest\b/);
        const inPassengerSeat = hasTag(/\bpassenger seat\b/) && hasTag(/\b(?:car interior|male driver|seatbelt|windshield)\b/);

        if (inPassengerSeat) {
            const huggingBag = hasTag(/\b(?:hugging backpack|gray backpack|grey backpack|backpack)\b/);
            actionPhrase = `sits buckled on the right front passenger seat${huggingBag ? ' hugging her backpack against her chest' : ''} with no steering wheel in front of her, while ${malePhrase} sits separately on the left driver's seat driving the car`;
        } else if (onLap) {
            const seatedMale = `a seated ${maleBase}`;
            actionPhrase = foldedLegs
                ? `sits sideways with her bare legs and feet curled up warmly across the lap of ${seatedMale} sitting upright`
                : `${kissing ? 'kisses and ' : ''}sits on the lap of ${seatedMale} sitting upright`;
        } else if (hasTag(/\b(?:cuddling|embracing|hug)\b/)) {
            actionPhrase = `leans closely against ${malePhrase}`;
        } else {
            actionPhrase = `is together with ${malePhrase}`;
        }

        const subActions = [];
        if (handChest) subActions.push('her hand resting on his chest');
        if (footHold) subActions.push('his hand gently holding her bare foot');
        if (subActions.length > 0) {
            actionPhrase += ` with ${subActions.join(' and ')}`;
        }
    } else if (hasGirl) {
        if (hasTag(/\bsitting\b/)) actionPhrase = 'sits gracefully';
        else if (hasTag(/\blying\b/)) actionPhrase = 'lies comfortably';
        else if (hasTag(/\bstanding\b/)) actionPhrase = 'stands poised';
    } else if (hasBoy) {
        return '';
    }

    const envParts = [];
    const blanket = findTag(/\b(?:red plaid|plaid|shared) blanket\b/);
    if (blanket) envParts.push(`under a ${blanket}`);
    if (hasTag(/\bfireplace\b/)) envParts.push('beside a warm glowing fireplace');
    else if (hasTag(/\b(?:onsen|hot spring)\b/)) envParts.push('in a steaming hot spring');
    else if (hasTag(/\b(?:bed|bedroom)\b/)) envParts.push('on a soft bed');
    else if (hasTag(/\b(?:couch|sofa)\b/)) envParts.push('on a couch');
    else if (hasTag(/\b(?:street|city)\b/)) envParts.push('on a city street');
    else if (hasTag(/\bindoors\b/)) envParts.push('indoors');

    const sentence = `${girlNoun.charAt(0).toUpperCase() + girlNoun.slice(1)}${outfitPhrase ? ` ${outfitPhrase}` : ''} ${actionPhrase}${envParts.length ? ` ${envParts.join(' ')}` : ''}.`;
    return sentence.replace(/\s+/g, ' ').trim();
}

export function isLoraCompatibleWithPipeline(loraName, pipeline = 'illustrious_ckpt') {
    const raw = String(loraName || '').replace(/\//g, '\\').trim();
    if (!raw) return false;
    const stem = stemName(raw);
    const isExplicitAnima = /(?:^|[\\/])anima[\\/]/i.test(raw) || /(?:^|[-_.\s])anima(?:1|b|\d)?(?:[-_.\s]|$)/i.test(stem) || stem === 'anifr_v1.2_pb';
    const isExplicitOtherDit = /(?:^|[\\/])(?:krea(?:-?2)?|flux|wan\d*(?:\.\d+)?|ltx(?:-?\d*(?:\.\d+)?)?|qwen-?image(?:-?edit)?|scail(?:-?\d+)?)[\\/]/i.test(raw)
        || /\b(?:krea2?|flux|wan2|ltx2|qwen[-_]image|scail)\b/i.test(stem);
    const isExplicitSdxl = !isExplicitAnima && (
        /(?:^|[\\/])(?:illustrious|sdxl|pony|noob|chart)[\\/]/i.test(raw)
        || /(?:[-_.]il(?:-?\d+)?$|illustrious|illust|sdxl|pony|\bnoob(?:ai|_vp)?\b)/i.test(stem)
    );

    if (pipeline === 'jiuguan_v1_anima') {
        if (isExplicitOtherDit || isExplicitSdxl) return false;
        return true;
    }
    if (isExplicitAnima || isExplicitOtherDit) return false;
    return true;
}

export function mergeVisualPrompt({
    stylePrefix = '',
    qualityPrefix = '',
    anchorTags = '',
    outfitTags = '',
    sceneTags = '',
    loras = [],
    backend = 'webui',
    pipeline = '',
    baseNegative = DEFAULT_NEGATIVE_PROMPT,
    extraNegative = '',
} = {}) {
    const parsedPrefix = parseLorasFromPrompt(stylePrefix);
    const parsedQuality = parseLorasFromPrompt(qualityPrefix);
    const parsedAnchor = parseLorasFromPrompt(anchorTags);
    const parsedOutfit = parseLorasFromPrompt(outfitTags);
    const parsedScene = parseLorasFromPrompt(sceneTags);

    const loraMap = new Map();
    const registerLora = entry => {
        if (!entry || !String(entry.name || '').trim()) return;
        const name = String(entry.name).trim();
        const modelWeight = clampNum(entry.modelWeight ?? entry.weight, -3, 3, 0.8);
        const clipWeight = clampNum(entry.clipWeight ?? entry.weight ?? modelWeight, -3, 3, modelWeight);
        loraMap.set(name.toLowerCase(), { name, modelWeight, clipWeight });
    };
    for (const item of loras || []) registerLora(item);
    for (const parsed of [parsedPrefix, parsedQuality, parsedAnchor, parsedOutfit, parsedScene]) {
        for (const item of parsed.loras) registerLora(item);
    }

    const combinedLoras = [...loraMap.values()];
    const { tagPart: rawSceneTagsPart, prosePart: explicitProsePart } = splitSceneTagsAndProse(parsedScene.cleanText);
    let anchorText = parsedAnchor.cleanText;
    let outfitText = parsedOutfit.cleanText;
    let sceneText = rawSceneTagsPart;
    let promotedSubjects = '';
    const autoConflictNegatives = [];

    const sceneNormEarly = normUnderscoreSpace(`${sceneText} ${explicitProsePart}`);
    const hasMultiSubjectScene = Boolean(sceneText) && MULTI_SUBJECT_SCENE_RE.test(sceneNormEarly);
    const hadComicBreathOrSymbolTag = /\b(?:sigh|exhaling|sweatdrop|anger vein|heavy breathing|panting)\b/i.test(sceneNormEarly)
        && !/\b(?:comic|4koma|manga panel|speech bubble)\b/i.test(sceneNormEarly);
    if (hadComicBreathOrSymbolTag) {
        autoConflictNegatives.push('speech bubble, sigh, comic symbol, manga symbol, sweatdrop');
    }

    if (anchorText) {
        anchorText = splitRawTagList(anchorText)
            .filter(t => !NON_VISUAL_META_TAG_RE.test(normUnderscoreSpace(t).trim()))
            .join(', ');
    }

    if (anchorText) {
        const hasDynamicExpression = Boolean(sceneText) && DYNAMIC_SCENE_EXPR_RE.test(sceneNormEarly);
        const hasCoveringClothes = Boolean(sceneText) && COVERING_UPPER_CLOTHES_RE.test(sceneNormEarly);
        const sceneAllowsExposure = /\b(?:cleavage|bare shoulders|strap slip|off shoulder|sleeveless|bikini|swimsuit|nightgown|slip dress|lingerie|nude|naked|topless)\b/i.test(sceneNormEarly);
        anchorText = sanitizeSelfContradictoryTraits(anchorText, {
            hasDynamicExpression,
            hasCoveringClothes,
            sceneAllowsExposure,
        }).join(', ');
    }

    if (sceneText) {
        sceneText = foldAndStabilizeSceneTags(splitRawTagList(sceneText), { proseHint: explicitProsePart }).join(', ');
        if (/\bmale[_ ]driver\b/i.test(sceneText) && /\bpassenger[_ ]seat\b/i.test(sceneText)) {
            autoConflictNegatives.push('girl driving, female driver');
        }
    }

    if (anchorText && sceneText) {
        if (hasMultiSubjectScene) {
            const anchorSubjects = [];
            const anchorRest = [];
            for (const p of splitRawTagList(anchorText)) {
                const pNorm = normUnderscoreSpace(p);
                if (/^solo$/i.test(pNorm)) continue;
                if (/^(?:1girl|1boy|2girls|2boys|multiple girls|multiple boys)$/i.test(pNorm)) {
                    anchorSubjects.push(p);
                } else {
                    anchorRest.push(p);
                }
            }
            anchorText = anchorRest.join(', ');

            const sceneSubjects = [];
            const sceneRest = [];
            for (const p of splitRawTagList(sceneText)) {
                const pNorm = normUnderscoreSpace(p);
                if (/^solo$/i.test(pNorm)) continue;
                if (/^(?:1girl|1boy|2girls|2boys|multiple girls|multiple boys|couple|hetero|heterosexual|yuri|yaoi)$/i.test(pNorm)) {
                    sceneSubjects.push(p);
                } else {
                    sceneRest.push(p);
                }
            }
            const hasBoyInScene = /\b(?:1boy|2boys|multiple boys)\b/i.test(normUnderscoreSpace(sceneSubjects.join(', ')))
                || /\b(?:1boy|faceless male|muscular male)\b/i.test(normUnderscoreSpace(sceneRest.join(', ')));
            if (hasBoyInScene && !sceneSubjects.some(s => /boy/i.test(s))) {
                sceneSubjects.push('1boy');
            }
            if (hasBoyInScene && (anchorSubjects.some(s => /girl/i.test(s)) || sceneSubjects.some(s => /girl/i.test(s))) && !sceneSubjects.some(s => /^hetero/i.test(s))) {
                sceneSubjects.push('hetero');
            }
            promotedSubjects = splitAndDedupeTags([anchorSubjects.join(', '), sceneSubjects.join(', ')]);
            sceneText = sceneRest.join(', ');

            const anchorNormCheck = normUnderscoreSpace(anchorText);
            if (hasBoyInScene && !EXPLICIT_MALE_HAIR_RE.test(normUnderscoreSpace(parsedScene.cleanText))) {
                if (NON_DARK_HAIR_RE.test(anchorNormCheck)) {
                    if (/\bfaceless[_ ]male\b/i.test(sceneText)) {
                        sceneText = sceneText.replace(/\bfaceless[_ ]male\b/i, 'black-haired_male, short-haired_male, faceless_male');
                    } else {
                        sceneText = `black-haired_male, short-haired_male, ${sceneText}`;
                    }
                    autoConflictNegatives.push('white-haired male, silver-haired male');
                }
            }
            if (hasBoyInScene && /\b(?:fox|cat|wolf|bunny|animal) ears\b/i.test(anchorNormCheck)) {
                autoConflictNegatives.push('animal ears on male');
            }
        } else if (!/\b(?:1girl|1boy|2girls|2boys|multiple girls|multiple boys|solo)\b/i.test(normUnderscoreSpace(anchorText))) {
            const sceneParts = splitRawTagList(sceneText);
            const leading = [];
            const rest = [];
            let collecting = true;
            for (const p of sceneParts) {
                if (collecting && /^(?:1girl|1boy|2girls|2boys|multiple girls|multiple boys|solo|hetero|heterosexual)$/i.test(normUnderscoreSpace(p))) {
                    leading.push(p);
                } else {
                    collecting = false;
                    rest.push(p);
                }
            }
            if (leading.length > 0) {
                promotedSubjects = leading.join(', ');
                sceneText = rest.join(', ');
            }
        }
    }

    if (outfitText && sceneText) {
        const sceneFullCheck = normUnderscoreSpace(`${sceneText} ${explicitProsePart}`);
        const outfitNormCheck = normUnderscoreSpace(outfitText);
        const hasFullOutfitOverride = SCENE_FULL_OUTFIT_OVERRIDE_RE.test(sceneFullCheck)
            || SCENE_BATH_NUDE_COMBO_RE.test(sceneFullCheck);
        const hasBarefootScene = SCENE_BAREFOOT_RE.test(sceneFullCheck);
        const hasBareLegsScene = /\b(?:bare legs|bare thighs|bottomless)\b/i.test(sceneFullCheck);
        const hasIndoorIntimate = SCENE_INDOOR_INTIMATE_RE.test(sceneFullCheck);
        const sceneMentionsArmorOrWeapon = OUTFIT_WEAPON_ARMOR_ITEM_RE.test(sceneFullCheck);
        const sceneMentionsCapeOrHat = OUTFIT_HEAVY_OUTER_HEADWEAR_RE.test(sceneFullCheck);
        const sceneMentionsFootwear = OUTFIT_FOOTWEAR_ITEM_RE.test(sceneFullCheck);
        const sceneCombatOrPropActive = SCENE_COMBAT_OR_PROP_ACTIVE_RE.test(sceneFullCheck) || sceneMentionsArmorOrWeapon;

        if (hasFullOutfitOverride) {
            if (/\barmor\b/i.test(outfitNormCheck) && !sceneMentionsArmorOrWeapon) autoConflictNegatives.push('armor');
            if (/\b(?:cape|cloak|fur collar)\b/i.test(outfitNormCheck) && !sceneMentionsCapeOrHat) autoConflictNegatives.push('cape, cloak, fur collar');
            if (/\b(?:top hat|headwear|crown|tiara)\b/i.test(outfitNormCheck) && !sceneMentionsCapeOrHat) autoConflictNegatives.push('hat, headwear');
            if (OUTFIT_WEAPON_ARMOR_ITEM_RE.test(outfitNormCheck) && !sceneMentionsArmorOrWeapon) autoConflictNegatives.push('weapon, bow, sword, rifle');
            if (OUTFIT_FOOTWEAR_ITEM_RE.test(outfitNormCheck) && (hasBarefootScene || !sceneMentionsFootwear)) autoConflictNegatives.push('boots, shoes');
            outfitText = '';
        } else {
            const keptOutfit = [];
            for (const item of splitRawTagList(outfitText)) {
                const itemNorm = normUnderscoreSpace(item);
                if (hasBarefootScene && (OUTFIT_FOOTWEAR_ITEM_RE.test(itemNorm) || /\bbandaged|leg wraps\b/i.test(itemNorm))) {
                    continue;
                }
                if (hasBareLegsScene && /\b(?:pantyhose|tights|leggings|pants|tight pants|trousers|jeans)\b/i.test(itemNorm) && !sceneFullCheck.toLowerCase().includes(itemNorm.toLowerCase())) {
                    continue;
                }
                if (hasIndoorIntimate && !sceneMentionsArmorOrWeapon && OUTFIT_WEAPON_ARMOR_ITEM_RE.test(itemNorm)) {
                    continue;
                }
                if (hasIndoorIntimate && !sceneMentionsCapeOrHat && OUTFIT_HEAVY_OUTER_HEADWEAR_RE.test(itemNorm)) {
                    continue;
                }
                if (!sceneCombatOrPropActive && OUTFIT_HELD_PROP_VFX_RE.test(itemNorm) && !sceneFullCheck.toLowerCase().includes(itemNorm.toLowerCase())) {
                    continue;
                }
                keptOutfit.push(item);
            }
            if (hasBarefootScene && OUTFIT_FOOTWEAR_ITEM_RE.test(outfitNormCheck) && !sceneMentionsFootwear) {
                autoConflictNegatives.push('boots, shoes, socks');
            }
            if ((hasIndoorIntimate || !sceneCombatOrPropActive) && !sceneMentionsArmorOrWeapon && /\b(?:bow|sword|rapier|rifle|weapon|floating weapon)\b/i.test(outfitNormCheck)) {
                autoConflictNegatives.push('weapon');
            }
            outfitText = keptOutfit.join(', ');
        }
    }

    const prefixDeduped = splitAndDedupeTags([parsedPrefix.cleanText, parsedQuality.cleanText]);
    const rawCoreMerged = splitAndDedupeTags([
        promotedSubjects,
        anchorText,
        outfitText,
        sceneText,
    ]);
    const orderedCoreList = orderAndBudgetCoreTags(splitRawTagList(rawCoreMerged), {
        softBudget: pipeline === 'jiuguan_v1_anima' ? 50 : 46,
        isMultiSubject: hasMultiSubjectScene,
    });
    const dedupedTagPrompt = splitAndDedupeTags([prefixDeduped, orderedCoreList.join(', ')]);

    const isMaleDriverPassengerCabin = /\bmale[_ ]driver\b/i.test(dedupedTagPrompt) && /\bpassenger[_ ]seat\b/i.test(dedupedTagPrompt);
    let effectiveProse = explicitProsePart
        || (pipeline === 'jiuguan_v1_anima'
            ? synthesizeAnimaSpatialClause(orderedCoreList, { isMultiSubject: hasMultiSubjectScene })
            : '');
    if (isMaleDriverPassengerCabin && effectiveProse && !/\bleft[- ]hand drive\b|\bno steering wheel in front of her\b/i.test(effectiveProse)) {
        effectiveProse = `Left-hand drive car cabin viewed toward the right front passenger seat (no steering wheel on the girl's side): ${effectiveProse}`;
    }

    const cleanPrompt = effectiveProse
        ? `${dedupedTagPrompt}${dedupedTagPrompt ? '. ' : ''}${effectiveProse}`
        : dedupedTagPrompt;

    const loraTags = combinedLoras.map(l => {
        const mw = Number(l.modelWeight.toFixed(2));
        const cw = Number(l.clipWeight.toFixed(2));
        return mw === cw ? `<lora:${l.name}:${mw}>` : `<lora:${l.name}:${mw}:${cw}>`;
    });

    const prompt = backend === 'webui' && loraTags.length
        ? `${cleanPrompt}${cleanPrompt ? ', ' : ''}${loraTags.join(', ')}`
        : cleanPrompt;

    const isStrictPairScene = hasMultiSubjectScene
        && /\b1girl\b/i.test(dedupedTagPrompt)
        && /\b1boy\b/i.test(dedupedTagPrompt)
        && !/\b(?:2boys|3boys|multiple[_ ]boys|2girls|3girls|multiple[_ ]girls|threesome|group|mmf|ffm)\b/i.test(dedupedTagPrompt);

    const negativePrompt = splitAndDedupeTags([
        baseNegative,
        extraNegative,
        hasMultiSubjectScene ? 'extra legs, three legs, extra arms, three hands, fused limbs' : '',
        isStrictPairScene ? '2boys, multiple boys, 2girls, multiple girls, clone' : '',
        autoConflictNegatives.join(', '),
    ]);

    return {
        prompt,
        cleanPrompt,
        negativePrompt,
        loras: combinedLoras,
    };
}

export function extractSceneImgTags(text) {
    const src = String(text || '');
    if (!src) return [];
    const results = [];
    const re = /<(?:scene_img|img_prompt)>([\s\S]*?)<\/(?:scene_img|img_prompt)>/gi;
    let match;
    while ((match = re.exec(src)) !== null) {
        const inner = String(match[1] || '').trim();
        if (inner) results.push(inner);
    }
    return results;
}

const FOCUS_SKIN_BODY_TRAIT_RE = /^(?:(?:pale|fair|dark|tan|tanned|olive|white|porcelain) skin|dark-skinned female|slender|curvy|plump|muscular female|(?:flat|small|medium|large|huge|gigantic) (?:chest|breasts)|wide hips|narrow waist|thick thighs|(?:fox|cat|wolf|demon|dragon) tails?|multiple tails|fluffy tail)$/i;
const EXTREME_BODY_FOCUS_RE = /\b(?:foot focus|feet focus|sole focus|toes focus|hand focus|hands focus|breast focus|nipple focus|ass focus|hip focus|thigh focus|pussy focus|penis focus|groin focus|mouth focus|lips focus|neck focus|collarbone focus|object focus|weapon focus)\b/i;

export function extractFocusTraitAnchor(anchorTags, shotTags = '') {
    const list = splitRawTagList(anchorTags);
    if (!list.length) return '';
    const shotNorm = normUnderscoreSpace(shotTags).toLowerCase();
    const isUpperSkinFocus = /\b(?:breast focus|neck focus|collarbone focus|mouth focus|lips focus)\b/.test(shotNorm);
    const kept = [];
    for (const raw of list) {
        const norm = normUnderscoreSpace(raw).toLowerCase().replace(/\\+([()])/g, '$1').trim();
        if (FOCUS_SKIN_BODY_TRAIT_RE.test(norm)) {
            if (/\b(?:breasts|chest)\b/.test(norm) && !isUpperSkinFocus) continue;
            if (/\btails?\b/.test(norm) && /\b(?:foot focus|feet focus|hand focus|hands focus|mouth focus)\b/.test(shotNorm)) continue;
            kept.push(raw);
        }
    }
    return splitAndDedupeTags([kept.join(', ')]);
}

function parseShotHeaderToken(token) {
    const t = String(token || '').trim();
    if (!t) return null;
    if (/^(?:portrait|竖图|竖屏|竖版|立绘)$/i.test(t)) return { kind: 'aspect', value: 'portrait' };
    if (/^(?:landscape|横图|横屏|横版|cg)$/i.test(t)) return { kind: 'aspect', value: 'landscape' };
    if (/^(?:cinema|wide|widescreen|电影|宽屏)$/i.test(t)) return { kind: 'aspect', value: 'cinema' };
    if (/^(?:square|方图|方形)$/i.test(t)) return { kind: 'aspect', value: 'square' };
    if (/^(?:cutaway|offscreen|other|env|scenery|切镜|他处|环境|远景他处|配角)$/i.test(t)) return { kind: 'role', value: 'cutaway' };
    if (/^(?:focus|detail|macro|closeup|特写|局部|细节)$/i.test(t)) return { kind: 'role', value: 'focus' };
    if (/^(?:anchor|main|heroine|主镜|角色|在场)$/i.test(t)) return { kind: 'role', value: 'anchor' };
    return { kind: 'title', value: t };
}

function inferShotRoleAndAspect(tagsText, {
    explicitRole = '',
    explicitAspect = '',
    defaultAspect = 'portrait',
    anchorIsFemale = true,
    mainCharPromptTag = '',
    isMultiShot = false,
} = {}) {
    const { tagPart } = splitSceneTagsAndProse(tagsText);
    const norm = normUnderscoreSpace(tagPart).toLowerCase().replace(/\\+([()])/g, '$1');

    let role = explicitRole;
    if (!role) {
        const hasNoHumans = /\b(?:no humans|scenery only|landscape only|empty room|empty street|architecture focus)\b/.test(norm);
        const hasFemalePresence = /\b(?:1girl|2girls|3girls|multiple girls|girl|woman|female|breasts|nightgown|slip dress|skirt|pantyhose|bra|panties|bikini)\b/.test(norm);
        const hasOtherIndependentSubjects = /\b(?:1boy|2boys|3boys|4boys|multiple boys|boys|children|kids|crowd|soldiers|guards|monsters|men|male focus)\b/.test(norm);
        const explicitBooruChars = [...tagPart.matchAll(/\b([a-z0-9_.'\-]+_\([a-z0-9_.'\-]+\))/gi)].map(m => m[1].toLowerCase());
        const hasDifferentNamedCharOnly = Boolean(mainCharPromptTag)
            && explicitBooruChars.length > 0
            && !explicitBooruChars.includes(mainCharPromptTag.toLowerCase())
            && !norm.includes(normUnderscoreSpace(mainCharPromptTag).toLowerCase().replace(/[()]/g, '').trim());

        const isExtremeBodyCloseUp = (
            EXTREME_BODY_FOCUS_RE.test(norm)
            || (/\bclose-up\b/.test(norm) && /\b(?:foot massage|holding foot|bare feet|soles|holding hands|interlocked fingers)\b/.test(norm))
        ) && !/\b(?:face focus|looking at viewer|looking up|upper body|cowboy shot|full body)\b/.test(norm);

        if (hasNoHumans || hasDifferentNamedCharOnly || (anchorIsFemale && !hasFemalePresence && hasOtherIndependentSubjects && !isExtremeBodyCloseUp)) {
            role = 'cutaway';
        } else if (isExtremeBodyCloseUp) {
            role = 'focus';
        } else {
            role = 'anchor';
        }
    }

    let aspect = ASPECT_PRESETS[explicitAspect] ? explicitAspect : '';
    if (!aspect) {
        if (isMultiShot) {
            if (/\b(?:wide shot|establishing shot|panorama|street|alley|battlefield|multiple boys|children|crowd|sitting on lap|from side|lying|on bed|onsen|hot spring|foot focus|feet focus)\b/.test(norm)
                && !/\b(?:portrait|face focus|upper body|standing)\b/.test(norm)) {
                aspect = 'landscape';
            } else if (/\b(?:face focus|upper body|portrait|looking out window)\b/.test(norm)) {
                aspect = 'portrait';
            }
        }
        if (!aspect) {
            aspect = ASPECT_PRESETS[defaultAspect] ? defaultAspect : 'portrait';
        }
    }

    return { role, aspect };
}

export function parseStoryboardShots(rawInput, {
    defaultAspect = 'portrait',
    maxShots = 4,
    anchorTags = '',
    mainCharPromptTag = '',
} = {}) {
    const blocks = (Array.isArray(rawInput) ? rawInput : [rawInput])
        .map(x => String(x ?? '').trim())
        .filter(Boolean);
    if (!blocks.length) return [];

    const limit = Math.max(1, Math.min(6, Math.round(Number(maxShots) || 4)));
    const rawSegments = [];

    for (const block of blocks) {
        if (block.startsWith('[') && block.endsWith(']') && /"tags"|"prompt"/i.test(block)) {
            try {
                const arr = JSON.parse(block);
                if (Array.isArray(arr)) {
                    for (const item of arr) {
                        if (typeof item === 'string' && item.trim()) rawSegments.push(item.trim());
                        else if (item && typeof item === 'object') {
                            const t = String(item.tags || item.prompt || '').trim();
                            if (!t) continue;
                            const h = [item.title, item.aspect, item.role].filter(Boolean).join(' | ');
                            rawSegments.push(h ? `[${h}] ${t}` : t);
                        }
                    }
                    continue;
                }
            } catch { /* fall through to text parsing */ }
        }

        if (block.includes('||')) {
            for (const part of block.split(/\s*\|\|\s*/)) {
                const clean = part.replace(/\s+/g, ' ').trim();
                if (clean) rawSegments.push(clean);
            }
            continue;
        }

        const lines = block.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        const numberedOrBracketedLines = lines.filter(l => /^(?:\[[^\]\n]{1,64}\]|(?:shot|panel|frame|镜头|分镜)\s*\d+\s*(?:\([^)]*\))?\s*[:：\-])/i.test(l));
        if (lines.length >= 2 && numberedOrBracketedLines.length >= 2) {
            for (const l of lines) {
                if (l) rawSegments.push(l);
            }
        } else {
            rawSegments.push(block.replace(/\s+/g, ' ').trim());
        }
    }

    const anchorNorm = normUnderscoreSpace(anchorTags).toLowerCase();
    const anchorIsFemale = !anchorNorm || !/\b(?:1boy|male focus)\b/.test(anchorNorm) || /\b(?:1girl|female|girl|breasts)\b/.test(anchorNorm);
    const isMultiShot = rawSegments.length > 1;
    const shots = [];

    for (let i = 0; i < rawSegments.length && shots.length < limit; i += 1) {
        let seg = rawSegments[i].trim();
        if (!seg) continue;

        let explicitTitle = '';
        let explicitAspect = '';
        let explicitRole = '';

        const bracketMatch = /^\[([^\]\n]{1,72})\]\s*[:：\-]?\s*([\s\S]+)$/.exec(seg);
        const prefixMatch = !bracketMatch
            ? /^(?:shot|panel|frame|镜头|分镜)\s*(\d+)\s*(?:[（(]([^)\n]{1,48})[)）])?\s*[:：\-]\s*([\s\S]+)$/i.exec(seg)
            : null;

        if (bracketMatch) {
            const headerParts = bracketMatch[1].split(/\s*[|｜/]\s*/).map(s => s.trim()).filter(Boolean);
            seg = bracketMatch[2].trim();
            const titleParts = [];
            for (const hp of headerParts) {
                const parsed = parseShotHeaderToken(hp);
                if (!parsed) continue;
                if (parsed.kind === 'aspect') explicitAspect = parsed.value;
                else if (parsed.kind === 'role') explicitRole = parsed.value;
                else titleParts.push(parsed.value.replace(/^(?:shot|panel|frame|镜头|分镜)\s*\d+\s*[·:：\-]?\s*/i, '').trim() || parsed.value);
            }
            explicitTitle = titleParts.join(' · ').trim();
        } else if (prefixMatch) {
            seg = prefixMatch[3].trim();
            if (prefixMatch[2]) {
                for (const hp of prefixMatch[2].split(/\s*[|｜/]\s*/)) {
                    const parsed = parseShotHeaderToken(hp);
                    if (!parsed) continue;
                    if (parsed.kind === 'aspect') explicitAspect = parsed.value;
                    else if (parsed.kind === 'role') explicitRole = parsed.value;
                    else if (!explicitTitle) explicitTitle = parsed.value;
                }
            }
        }

        const cleanTags = seg.replace(/^[,;\s]+|[,;\s]+$/g, '').trim();
        if (!cleanTags) continue;

        const { role, aspect } = inferShotRoleAndAspect(cleanTags, {
            explicitRole,
            explicitAspect,
            defaultAspect,
            anchorIsFemale,
            mainCharPromptTag,
            isMultiShot,
        });

        let fallbackTitle = '';
        if (isMultiShot && !explicitTitle) {
            if (role === 'cutaway') fallbackTitle = '切镜画面';
            else if (role === 'focus') fallbackTitle = '细节特写';
            else if (/\b(?:close-up|face focus)\b/i.test(cleanTags)) fallbackTitle = '神态近景';
            else if (i === 0) fallbackTitle = '主镜全景';
            else fallbackTitle = `分镜 ${shots.length + 1}`;
        }

        shots.push({
            index: shots.length + 1,
            title: explicitTitle || fallbackTitle,
            aspect,
            role,
            tags: cleanTags,
        });
    }

    const total = shots.length;
    return shots.map((s, idx) => ({
        ...s,
        index: idx + 1,
        total,
    }));
}

export function formatStoryboardShotsText(shots) {
    const list = Array.isArray(shots) ? shots.filter(s => s?.tags) : [];
    if (list.length === 0) return '';
    if (list.length === 1 && !list[0].title && (!list[0].role || list[0].role === 'anchor')) {
        return list[0].tags;
    }
    return list
        .map((s, i) => {
            const head = [
                s.title || `分镜${i + 1}`,
                s.aspect || 'portrait',
                s.role || 'anchor',
            ].join(' | ');
            return `[${head}] ${s.tags}`;
        })
        .join('\n||\n');
}

export function stripThinkingBlocks(text) {
    let out = String(text || '');
    out = out.replace(/<(?:think(?:ing|_[a-z0-9_]+)?|thought|reasoning)>[\s\S]*?<\/(?:think(?:ing|_[a-z0-9_]+)?|thought|reasoning)>/gi, '').trim();
    out = out.replace(/^```(?:json|text|markdown)?\s*/i, '').replace(/\s*```$/i, '');
    return out.trim().replace(/^["'`]+|["'`]+$/g, '').trim();
}

export function cleanStoryTextForVisualExtraction(text) {
    let out = String(text || '');
    if (!out) return '';
    out = out
        .replace(/<(?:think(?:ing|_[a-z0-9_]+)?|thought|reasoning)>[\s\S]*?<\/(?:think(?:ing|_[a-z0-9_]+)?|thought|reasoning)>/gi, '')
        .replace(/<(?:scene_img|img_prompt)>[\s\S]*?<\/(?:scene_img|img_prompt)>/gi, '')
        .replace(/<(?:options|choices)>[\s\S]*?<\/(?:options|choices)>/gi, '')
        .replace(/<[a-z0-9_]*director>[\s\S]*?<\/[a-z0-9_]*director>/gi, '')
        .replace(/<(?:dy_contest|action_info|status_bar|statusbar|summary|updatevariable|mvu_update)>[\s\S]*?<\/(?:dy_contest|action_info|status_bar|statusbar|summary|updatevariable|mvu_update)>/gi, '')
        .replace(/<StatusPlaceHolderImpl\s*\/?>/gi, '')
        .replace(/<\/?game>/gi, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    return out;
}

export function mapSamplerToComfy(samplerName) {
    const key = String(samplerName || '').trim().toLowerCase();
    if (!key) return 'dpmpp_2m';
    if (COMFY_SAMPLER_MAP[key]) return COMFY_SAMPLER_MAP[key];
    if (key.includes('dpm++ 2m sde')) return 'dpmpp_2m_sde';
    if (key.includes('dpm++ 2m')) return 'dpmpp_2m';
    if (key.includes('dpm++ sde')) return 'dpmpp_sde';
    if (key.includes('euler a')) return 'euler_ancestral';
    if (key.includes('euler')) return 'euler';
    return key.replace(/\s+/g, '_');
}

export function mapSchedulerToComfy(schedulerName) {
    const key = String(schedulerName || '').trim().toLowerCase();
    if (!key) return 'karras';
    return COMFY_SCHEDULER_MAP[key] || key.replace(/\s+/g, '_');
}

export function resolveDimensions(aspectId, customWidth, customHeight, presetsMap = ASPECT_PRESETS) {
    const preset = presetsMap[aspectId] || presetsMap.portrait || ASPECT_PRESETS.portrait;
    const width = Math.round(clampNum(customWidth, 512, 2048, preset.width) / 8) * 8;
    const height = Math.round(clampNum(customHeight, 512, 2048, preset.height) / 8) * 8;
    return { width, height };
}

function buildAdetailerUnit(base) {
    const clean = {};
    for (const [k, v] of Object.entries(base)) {
        if (ALLOWED_ADETAILER_KEYS.has(k) && v !== undefined) {
            clean[k] = v;
        }
    }
    return clean;
}

export function isSdxlLikeCheckpoint(modelName) {
    const m = String(modelName || '').trim();
    if (!m) return false;
    return !/krea|flux|anima|qwen|sd3|chroma|lumina|wan|ltx/i.test(m);
}

export function resolveSchedulerForBackend(schedulerName, availableSchedulers = [], backend = 'webui') {
    const raw = String(schedulerName || '').trim();
    const list = (Array.isArray(availableSchedulers) ? availableSchedulers : []).map(x => String(x || '').trim()).filter(Boolean);
    if (list.length > 0 && raw) {
        const lower = raw.toLowerCase();
        const hit = list.find(item => item.toLowerCase() === lower);
        if (hit) return hit;
    }
    if (backend === 'comfy') return mapSchedulerToComfy(raw);
    return raw ? raw.toLowerCase() : 'karras';
}

export function buildWebuiPayload({
    visual,
    prompt,
    negativePrompt,
    width,
    height,
    seed = -1,
    model = '',
    upscaler = '',
    vae = '',
    availableSchedulers = [],
} = {}) {
    const v = ensureVisualSettings(visual);
    const chosenModel = String(model || v.model || '').trim();
    const rawVae = String(vae !== undefined ? vae : v.vae || '').trim();
    const isAbsoluteVaePath = /[\\/]/.test(rawVae) && /\.(safetensors|ckpt|pt)$/i.test(rawVae);
    const chosenUpscaler = resolveUpscalerName(upscaler || v.upscaler, [], 'webui');
    const chosenScheduler = resolveSchedulerForBackend(v.scheduler, availableSchedulers, 'webui');
    const finalSeed = Number.isInteger(Number(seed)) && Number(seed) >= 0 ? Number(seed) : -1;

    const override_settings = {
        CLIP_stop_at_last_layers: v.clipSkip,
    };
    if (isAbsoluteVaePath) {
        override_settings.sd_vae = rawVae;
    }
    if (chosenModel) {
        override_settings.sd_model_checkpoint = chosenModel;
        if (isSdxlLikeCheckpoint(chosenModel)) {
            override_settings.forge_preset = 'xl';
            override_settings.forge_additional_modules = [];
        }
    }

    const adUnits = [];
    if (v.enableAdetailerFace && v.adFaceModel) {
        adUnits.push(buildAdetailerUnit({
            ad_model: v.adFaceModel,
            ad_tab_enable: true,
            ad_prompt: 'detailed face, expressive eyes, clean skin',
            ad_negative_prompt: 'ugly face, distorted eyes, asymmetric eyes',
            ad_confidence: 0.35,
            ad_dilate_erode: 4,
            ad_mask_blur: 6,
            ad_denoising_strength: v.adFaceDenoise,
            ad_inpaint_only_masked: true,
            ad_inpaint_only_masked_padding: 48,
            ad_use_inpaint_width_height: true,
            ad_inpaint_width: v.adFaceRes,
            ad_inpaint_height: v.adFaceRes,
            ad_use_steps: true,
            ad_steps: 20,
            ad_use_cfg_scale: true,
            ad_cfg_scale: Math.min(5.5, v.cfg),
        }));
    }
    if (v.enableAdetailerHand && v.adHandModel) {
        adUnits.push(buildAdetailerUnit({
            ad_model: v.adHandModel,
            ad_tab_enable: true,
            ad_prompt: 'detailed hands, five fingers, natural anatomy',
            ad_negative_prompt: 'extra fingers, fused fingers, missing fingers, bad hands',
            ad_confidence: 0.3,
            ad_dilate_erode: 4,
            ad_mask_blur: 4,
            ad_denoising_strength: v.adHandDenoise,
            ad_inpaint_only_masked: true,
            ad_inpaint_only_masked_padding: 32,
            ad_use_inpaint_width_height: true,
            ad_inpaint_width: 768,
            ad_inpaint_height: 768,
            ad_use_steps: true,
            ad_steps: 18,
            ad_use_cfg_scale: true,
            ad_cfg_scale: Math.min(5.5, v.cfg),
        }));
    }

    const payload = {
        url: v.webuiUrl,
        ...(v.webuiAuth ? { auth: v.webuiAuth } : {}),
        prompt: String(prompt || ''),
        negative_prompt: String(negativePrompt || ''),
        width,
        height,
        steps: v.steps,
        cfg_scale: v.cfg,
        sampler_name: v.sampler,
        scheduler: chosenScheduler,
        seed: finalSeed,
        batch_size: 1,
        n_iter: 1,
        restore_faces: false,
        enable_hr: Boolean(v.enableHires),
        override_settings,
        override_settings_restore_afterwards: false,
    };

    if (v.enableHires) {
        payload.hr_scale = v.hrScale;
        payload.hr_upscaler = chosenUpscaler;
        payload.hr_second_pass_steps = v.hrSteps;
        payload.denoising_strength = v.hrDenoise;
        payload.hr_cfg = v.cfg;
        payload.hr_sampler_name = v.sampler;
        payload.hr_scheduler = chosenScheduler;
        payload.hr_additional_modules = ['Use same choices'];
    }

    if (adUnits.length > 0) {
        payload.alwayson_scripts = {
            ADetailer: {
                args: [true, false, ...adUnits],
            },
        };
    }

    return payload;
}

export function extractComfyComboOptions(fieldDef) {
    if (!fieldDef) return [];
    if (Array.isArray(fieldDef[0])) {
        return fieldDef[0].map(x => String(x || '').trim()).filter(Boolean);
    }
    if (fieldDef[0] === 'COMBO' && Array.isArray(fieldDef[1]?.options)) {
        return fieldDef[1].options.map(x => String(x || '').trim()).filter(Boolean);
    }
    return [];
}

function getNodeRequiredInput(inspectResp, classType, inputName) {
    return inspectResp?.nodes?.[classType]?.requiredInputs?.[inputName]
        ?? inspectResp?.[classType]?.input?.required?.[inputName]
        ?? null;
}

export function buildComfyJiuguanV1Graph({
    visual,
    prompt,
    negativePrompt,
    width = 1024,
    height = 1536,
    seed = -1,
    unet = '',
    steps = null,
    upscaler = '',
    upscaleMode = '',
    loras = [],
    availableComfyUnets = [],
    availableComfyLoras = [],
    availableComfyUpscalers = [],
} = {}) {
    const v = ensureVisualSettings(visual);
    const warnings = [];
    const requestedUnet = String(unet || v.animaUnet || '').trim();
    const unetList = Array.isArray(availableComfyUnets) ? availableComfyUnets.filter(Boolean) : [];
    let chosenUnet = requestedUnet || 'Anima\\anima-base-v1.0.safetensors';
    if (unetList.length > 0) {
        const hit = unetList.find(u => u.toLowerCase() === chosenUnet.toLowerCase())
            || unetList.find(u => stemName(u) === stemName(chosenUnet))
            || unetList.find(u => /^anima[\\/]/i.test(u) && /base/i.test(u))
            || unetList.find(u => /^anima[\\/]/i.test(u))
            || unetList[0];
        if (hit) chosenUnet = hit;
    }

    const finalSeed = Number.isInteger(Number(seed)) && Number(seed) >= 0
        ? Number(seed)
        : Math.floor(Math.random() * 4294967294);
    const chosenSteps = Math.round(clampNum(steps ?? v.animaSteps, 8, 80, v.animaSteps));

    const requestedMode = ANIMA_UPSCALE_MODES[upscaleMode] ? upscaleMode : v.animaUpscaleMode;
    const scale = Number(clampNum(v.animaUpscaleScale, 1.0, 2.5, 1.5).toFixed(2));
    const effectiveMode = scale <= 1.01 ? 'off' : requestedMode;
    const chosenUpscaler = resolveUpscalerName(upscaler || v.animaUpscaler, availableComfyUpscalers, 'comfy');
    const targetWidth = effectiveMode === 'off' ? width : Math.max(width, Math.round((width * scale) / 16) * 16);
    const targetHeight = effectiveMode === 'off' ? height : Math.max(height, Math.round((height * scale) / 16) * 16);
    const refineSteps = Math.round(clampNum(v.animaUpscaleSteps, 6, 24, 12));
    const refineDenoise = Number(clampNum(v.animaUpscaleDenoise, 0.08, 0.35, 0.18).toFixed(2));
    const refineCfg = Number(clampNum(v.animaUpscaleCfg, 1.0, 6.0, 3.6).toFixed(2));
    const refineSampler = String(v.animaUpscaleSampler || 'euler').trim() || 'euler';
    const refineScheduler = String(v.animaUpscaleScheduler || 'beta').trim() || 'beta';

    const graph = {
        '1': {
            class_type: 'UNETLoader',
            inputs: {
                unet_name: chosenUnet,
                weight_dtype: 'default',
            },
        },
        '2': {
            class_type: 'CLIPLoader',
            inputs: {
                clip_name: v.animaClip,
                type: 'qwen_image',
                device: 'default',
            },
        },
        '3': {
            class_type: 'VAELoader',
            inputs: {
                vae_name: v.animaVae,
            },
        },
    };

    let modelRef = ['1', 0];
    let clipRef = ['2', 0];
    let baseLoraResolved = '';

    if (v.animaBaseLora) {
        baseLoraResolved = resolveComfyLoraName(v.animaBaseLora, availableComfyLoras) || (availableComfyLoras.length === 0 ? v.animaBaseLora : '');
        if (baseLoraResolved) {
            graph['4'] = {
                class_type: 'LoraLoader',
                inputs: {
                    model: modelRef,
                    clip: clipRef,
                    lora_name: baseLoraResolved,
                    strength_model: v.animaBaseLoraStrength,
                    strength_clip: v.animaBaseLoraStrength,
                },
            };
            modelRef = ['4', 0];
            clipRef = ['4', 1];
        } else {
            warnings.push(`ComfyUI 未找到酒馆v1底包 LoRA: ${v.animaBaseLora}`);
        }
    }

    const baseStem = stemName(baseLoraResolved || v.animaBaseLora);
    let loraIdx = 0;
    for (const item of Array.isArray(loras) ? loras : []) {
        if (!item?.name) continue;
        if (baseLoraResolved && stemName(item.name) === baseStem) continue;
        const resolved = resolveComfyLoraName(item.name, availableComfyLoras);
        if (!resolved) {
            warnings.push(`ComfyUI 未找到 LoRA: ${item.name}`);
            continue;
        }
        if (!isLoraCompatibleWithPipeline(resolved, 'jiuguan_v1_anima')) {
            warnings.push(`已自动跳过非 Anima 架构 LoRA: ${resolved}`);
            continue;
        }
        const nodeId = String(20 + loraIdx);
        loraIdx += 1;
        graph[nodeId] = {
            class_type: 'LoraLoader',
            inputs: {
                model: modelRef,
                clip: clipRef,
                lora_name: resolved,
                strength_model: clampNum(item.modelWeight ?? item.weight, -3, 3, 0.8),
                strength_clip: clampNum(item.clipWeight ?? item.weight ?? item.modelWeight, -3, 3, 0.8),
            },
        };
        modelRef = [nodeId, 0];
        clipRef = [nodeId, 1];
    }

    graph['5'] = {
        class_type: 'CLIPTextEncode',
        inputs: {
            text: String(prompt || ''),
            clip: clipRef,
        },
    };
    graph['6'] = {
        class_type: 'CLIPTextEncode',
        inputs: {
            text: String(negativePrompt || ''),
            clip: clipRef,
        },
    };
    graph['7'] = {
        class_type: 'EmptyLatentImage',
        inputs: {
            width,
            height,
            batch_size: 1,
        },
    };
    graph['8'] = {
        class_type: 'KSamplerSelect',
        inputs: {
            sampler_name: v.animaSampler || 'er_sde',
        },
    };
    graph['9'] = {
        class_type: 'BetaSamplingScheduler',
        inputs: {
            model: modelRef,
            steps: chosenSteps,
            alpha: v.animaBetaAlpha,
            beta: v.animaBetaBeta,
        },
    };
    graph['10'] = {
        class_type: 'SamplerCustom',
        inputs: {
            model: modelRef,
            add_noise: true,
            noise_seed: finalSeed,
            cfg: v.animaCfg,
            positive: ['5', 0],
            negative: ['6', 0],
            sampler: ['8', 0],
            sigmas: ['9', 0],
            latent_image: ['7', 0],
        },
    };
    graph['11'] = {
        class_type: 'VAEDecode',
        inputs: {
            samples: ['10', 0],
            vae: ['3', 0],
        },
    };

    let finalImageRef = ['11', 0];
    let filenamePrefix = 'Luker_JiuguanV1';
    let outWidth = width;
    let outHeight = height;

    if (effectiveMode === 'model_only') {
        graph['30'] = {
            class_type: 'UpscaleModelLoader',
            inputs: { model_name: chosenUpscaler },
        };
        graph['31'] = {
            class_type: 'ImageUpscaleWithModel',
            inputs: {
                upscale_model: ['30', 0],
                image: ['11', 0],
            },
        };
        graph['32'] = {
            class_type: 'ImageScale',
            inputs: {
                image: ['31', 0],
                upscale_method: 'lanczos',
                width: targetWidth,
                height: targetHeight,
                crop: 'disabled',
            },
        };
        finalImageRef = ['32', 0];
        filenamePrefix = 'Luker_JiuguanV1_SR';
        outWidth = targetWidth;
        outHeight = targetHeight;
    } else if (effectiveMode === 'refine_2stage') {
        graph['30'] = {
            class_type: 'UpscaleModelLoader',
            inputs: { model_name: chosenUpscaler },
        };
        graph['31'] = {
            class_type: 'ImageUpscaleWithModel',
            inputs: {
                upscale_model: ['30', 0],
                image: ['11', 0],
            },
        };
        graph['32'] = {
            class_type: 'ImageScale',
            inputs: {
                image: ['31', 0],
                upscale_method: 'lanczos',
                width: targetWidth,
                height: targetHeight,
                crop: 'disabled',
            },
        };
        graph['33'] = {
            class_type: 'VAEEncodeTiled',
            inputs: {
                pixels: ['32', 0],
                vae: ['3', 0],
                tile_size: 1024,
                overlap: 128,
                temporal_size: 64,
                temporal_overlap: 8,
            },
        };
        graph['36'] = {
            class_type: 'KSampler',
            inputs: {
                model: modelRef,
                positive: ['5', 0],
                negative: ['6', 0],
                latent_image: ['33', 0],
                seed: finalSeed,
                steps: refineSteps,
                cfg: refineCfg,
                sampler_name: refineSampler,
                scheduler: refineScheduler,
                denoise: refineDenoise,
            },
        };
        graph['37'] = {
            class_type: 'VAEDecodeTiled',
            inputs: {
                samples: ['36', 0],
                vae: ['3', 0],
                tile_size: 1024,
                overlap: 128,
                temporal_size: 64,
                temporal_overlap: 8,
            },
        };
        finalImageRef = ['37', 0];
        filenamePrefix = 'Luker_JiuguanV1_HQ';
        outWidth = targetWidth;
        outHeight = targetHeight;
    } else if (effectiveMode === 'tiled_usdu') {
        const usduSafeDenoise = MULTI_SUBJECT_SCENE_RE.test(normUnderscoreSpace(prompt))
            || String(prompt || '').split(',').length >= 38
            ? Math.min(refineDenoise, 0.14)
            : refineDenoise;
        graph['30'] = {
            class_type: 'UpscaleModelLoader',
            inputs: { model_name: chosenUpscaler },
        };
        graph['36'] = {
            class_type: 'UltimateSDUpscale',
            inputs: {
                image: ['11', 0],
                model: modelRef,
                positive: ['5', 0],
                negative: ['6', 0],
                vae: ['3', 0],
                upscale_by: scale,
                seed: finalSeed,
                steps: refineSteps,
                cfg: refineCfg,
                sampler_name: refineSampler,
                scheduler: refineScheduler,
                denoise: usduSafeDenoise,
                upscale_model: ['30', 0],
                mode_type: 'Linear',
                tile_width: v.animaUsduTileSize,
                tile_height: v.animaUsduTileSize,
                mask_blur: 16,
                tile_padding: 64,
                seam_fix_mode: 'None',
                seam_fix_denoise: 0.35,
                seam_fix_width: 64,
                seam_fix_mask_blur: 8,
                seam_fix_padding: 16,
                force_uniform_tiles: true,
                tiled_decode: false,
                batch_size: 1,
            },
        };
        finalImageRef = ['36', 0];
        filenamePrefix = 'Luker_JiuguanV1_USDU';
        outWidth = Math.round(width * scale);
        outHeight = Math.round(height * scale);
    }

    graph['40'] = {
        class_type: 'SaveImage',
        inputs: {
            filename_prefix: filenamePrefix,
            images: finalImageRef,
        },
    };

    return {
        graph,
        seed: finalSeed,
        model: chosenUnet,
        upscaler: chosenUpscaler,
        upscaleMode: effectiveMode,
        width: outWidth,
        height: outHeight,
        warnings,
    };
}

export function buildComfyJiuguanV1TemplateWorkflow(visual = {}) {
    const v = ensureVisualSettings(visual);
    const hasBaseLora = Boolean(v.animaBaseLora);
    const baseModelRef = hasBaseLora ? ['4', 0] : ['1', 0];
    const baseClipRef = hasBaseLora ? ['4', 1] : ['2', 0];

    const scale = Number(clampNum(v.animaUpscaleScale, 1.0, 2.5, 1.5).toFixed(2));
    const effectiveMode = scale <= 1.01 ? 'off' : v.animaUpscaleMode;
    const chosenUpscaler = resolveUpscalerName(v.animaUpscaler, [], 'comfy');
    const refineSteps = Math.round(clampNum(v.animaUpscaleSteps, 6, 24, 12));
    const refineDenoise = Number(clampNum(v.animaUpscaleDenoise, 0.08, 0.35, 0.18).toFixed(2));
    const refineCfg = Number(clampNum(v.animaUpscaleCfg, 1.0, 6.0, 3.6).toFixed(2));
    const refineSampler = String(v.animaUpscaleSampler || 'euler').trim() || 'euler';
    const refineScheduler = String(v.animaUpscaleScheduler || 'beta').trim() || 'beta';
    const scaleBy = Number(clampNum(scale / 4, 0.25, 0.75, 0.375).toFixed(4));

    const workflow = {
        '1': {
            class_type: 'UNETLoader',
            inputs: {
                unet_name: v.animaUnet,
                weight_dtype: 'default',
            },
        },
        '2': {
            class_type: 'CLIPLoader',
            inputs: {
                clip_name: v.animaClip,
                type: 'qwen_image',
                device: 'default',
            },
        },
        '3': {
            class_type: 'VAELoader',
            inputs: {
                vae_name: v.animaVae,
            },
        },
        ...(hasBaseLora ? {
            '4': {
                class_type: 'LoraLoader',
                inputs: {
                    model: ['1', 0],
                    clip: ['2', 0],
                    lora_name: v.animaBaseLora,
                    strength_model: v.animaBaseLoraStrength,
                    strength_clip: v.animaBaseLoraStrength,
                },
            },
        } : {}),
        '20': {
            class_type: 'LoraLoader',
            inputs: {
                model: baseModelRef,
                clip: baseClipRef,
                lora_name: '%lora_name%',
                strength_model: '%lora_strength_model%',
                strength_clip: '%lora_strength_clip%',
            },
        },
        '5': {
            class_type: 'CLIPTextEncode',
            inputs: {
                text: '%prompt%',
                clip: ['20', 1],
            },
        },
        '6': {
            class_type: 'CLIPTextEncode',
            inputs: {
                text: '%negative_prompt%',
                clip: ['20', 1],
            },
        },
        '7': {
            class_type: 'EmptyLatentImage',
            inputs: {
                width: '%width%',
                height: '%height%',
                batch_size: 1,
            },
        },
        '8': {
            class_type: 'KSamplerSelect',
            inputs: {
                sampler_name: v.animaSampler || 'er_sde',
            },
        },
        '9': {
            class_type: 'BetaSamplingScheduler',
            inputs: {
                model: ['20', 0],
                steps: '%steps%',
                alpha: v.animaBetaAlpha,
                beta: v.animaBetaBeta,
            },
        },
        '10': {
            class_type: 'SamplerCustom',
            inputs: {
                model: ['20', 0],
                add_noise: true,
                noise_seed: '%seed%',
                cfg: '%scale%',
                positive: ['5', 0],
                negative: ['6', 0],
                sampler: ['8', 0],
                sigmas: ['9', 0],
                latent_image: ['7', 0],
            },
        },
        '11': {
            class_type: 'VAEDecode',
            inputs: {
                samples: ['10', 0],
                vae: ['3', 0],
            },
        },
    };

    let finalImageRef = ['11', 0];
    let filenamePrefix = 'Luker_JiuguanV1';

    if (effectiveMode === 'model_only') {
        workflow['30'] = {
            class_type: 'UpscaleModelLoader',
            inputs: { model_name: chosenUpscaler },
        };
        workflow['31'] = {
            class_type: 'ImageUpscaleWithModel',
            inputs: {
                upscale_model: ['30', 0],
                image: ['11', 0],
            },
        };
        workflow['32'] = {
            class_type: 'ImageScaleBy',
            inputs: {
                image: ['31', 0],
                upscale_method: 'lanczos',
                scale_by: scaleBy,
            },
        };
        finalImageRef = ['32', 0];
        filenamePrefix = 'Luker_JiuguanV1_SR';
    } else if (effectiveMode === 'refine_2stage') {
        workflow['30'] = {
            class_type: 'UpscaleModelLoader',
            inputs: { model_name: chosenUpscaler },
        };
        workflow['31'] = {
            class_type: 'ImageUpscaleWithModel',
            inputs: {
                upscale_model: ['30', 0],
                image: ['11', 0],
            },
        };
        workflow['32'] = {
            class_type: 'ImageScaleBy',
            inputs: {
                image: ['31', 0],
                upscale_method: 'lanczos',
                scale_by: scaleBy,
            },
        };
        workflow['33'] = {
            class_type: 'VAEEncodeTiled',
            inputs: {
                pixels: ['32', 0],
                vae: ['3', 0],
                tile_size: 1024,
                overlap: 128,
                temporal_size: 64,
                temporal_overlap: 8,
            },
        };
        workflow['36'] = {
            class_type: 'KSampler',
            inputs: {
                model: ['20', 0],
                positive: ['5', 0],
                negative: ['6', 0],
                latent_image: ['33', 0],
                seed: '%seed%',
                steps: refineSteps,
                cfg: refineCfg,
                sampler_name: refineSampler,
                scheduler: refineScheduler,
                denoise: refineDenoise,
            },
        };
        workflow['37'] = {
            class_type: 'VAEDecodeTiled',
            inputs: {
                samples: ['36', 0],
                vae: ['3', 0],
                tile_size: 1024,
                overlap: 128,
                temporal_size: 64,
                temporal_overlap: 8,
            },
        };
        finalImageRef = ['37', 0];
        filenamePrefix = 'Luker_JiuguanV1_HQ';
    } else if (effectiveMode === 'tiled_usdu') {
        workflow['30'] = {
            class_type: 'UpscaleModelLoader',
            inputs: { model_name: chosenUpscaler },
        };
        workflow['36'] = {
            class_type: 'UltimateSDUpscale',
            inputs: {
                image: ['11', 0],
                model: ['20', 0],
                positive: ['5', 0],
                negative: ['6', 0],
                vae: ['3', 0],
                upscale_by: scale,
                seed: '%seed%',
                steps: refineSteps,
                cfg: refineCfg,
                sampler_name: refineSampler,
                scheduler: refineScheduler,
                denoise: refineDenoise,
                upscale_model: ['30', 0],
                mode_type: 'Linear',
                tile_width: v.animaUsduTileSize,
                tile_height: v.animaUsduTileSize,
                mask_blur: 16,
                tile_padding: 64,
                seam_fix_mode: 'None',
                seam_fix_denoise: 0.35,
                seam_fix_width: 64,
                seam_fix_mask_blur: 8,
                seam_fix_padding: 16,
                force_uniform_tiles: true,
                tiled_decode: false,
                batch_size: 1,
            },
        };
        finalImageRef = ['36', 0];
        filenamePrefix = 'Luker_JiuguanV1_USDU';
    }

    workflow['40'] = {
        class_type: 'SaveImage',
        inputs: {
            filename_prefix: filenamePrefix,
            images: finalImageRef,
        },
    };
    return workflow;
}

export function buildComfyHighQualityGraph({
    visual,
    prompt,
    negativePrompt,
    width,
    height,
    seed = -1,
    model = '',
    vae = '',
    upscaler = '',
    loras = [],
    availableComfyModels = [],
    availableComfyLoras = [],
    availableComfyUpscalers = [],
} = {}) {
    const v = ensureVisualSettings(visual);
    const warnings = [];
    const requestedModel = String(model || v.model || '').trim();
    const chosenModel = Array.isArray(availableComfyModels) && availableComfyModels.length > 0
        ? pickPreferredModel(availableComfyModels, requestedModel)
        : (requestedModel || 'prefectIllustriousXL_v8 (2).safetensors');
    const chosenVae = String(vae !== undefined ? vae : v.vae || '').trim();
    const useExternalVae = Boolean(chosenVae) && !/^automatic$|^baked$|^none$/i.test(chosenVae);
    const chosenUpscaler = resolveUpscalerName(upscaler || v.upscaler, availableComfyUpscalers, 'comfy');
    const finalSeed = Number.isInteger(Number(seed)) && Number(seed) >= 0
        ? Number(seed)
        : Math.floor(Math.random() * 4294967294);
    const sampler = mapSamplerToComfy(v.sampler);
    const scheduler = mapSchedulerToComfy(v.scheduler);

    const graph = {
        '1': {
            class_type: 'CheckpointLoaderSimple',
            inputs: { ckpt_name: chosenModel },
        },
    };

    let modelRef = ['1', 0];
    let clipRef = ['1', 1];
    let vaeRef = ['1', 2];

    if (useExternalVae) {
        graph['2'] = {
            class_type: 'VAELoader',
            inputs: { vae_name: chosenVae },
        };
        vaeRef = ['2', 0];
    }

    let loraIndex = 0;
    for (const item of Array.isArray(loras) ? loras : []) {
        const resolved = resolveComfyLoraName(item.name, availableComfyLoras);
        if (!resolved) {
            warnings.push(`ComfyUI 未找到 LoRA: ${item.name}`);
            continue;
        }
        if (!isLoraCompatibleWithPipeline(resolved, 'illustrious_ckpt')) {
            warnings.push(`已自动跳过非 SDXL/Illustrious 架构 LoRA: ${resolved}`);
            continue;
        }
        const nodeId = String(10 + loraIndex);
        loraIndex += 1;
        graph[nodeId] = {
            class_type: 'LoraLoader',
            inputs: {
                model: modelRef,
                clip: clipRef,
                lora_name: resolved,
                strength_model: clampNum(item.modelWeight ?? item.weight, -3, 3, 0.8),
                strength_clip: clampNum(item.clipWeight ?? item.weight ?? item.modelWeight, -3, 3, 0.8),
            },
        };
        modelRef = [nodeId, 0];
        clipRef = [nodeId, 1];
    }

    graph['3'] = {
        class_type: 'CLIPSetLastLayer',
        inputs: {
            clip: clipRef,
            stop_at_clip_layer: -Math.abs(v.clipSkip || 2),
        },
    };

    graph['4'] = {
        class_type: 'CLIPTextEncode',
        inputs: {
            text: String(prompt || ''),
            clip: ['3', 0],
        },
    };

    graph['5'] = {
        class_type: 'CLIPTextEncode',
        inputs: {
            text: String(negativePrompt || ''),
            clip: ['3', 0],
        },
    };

    graph['6'] = {
        class_type: 'EmptyLatentImage',
        inputs: {
            width,
            height,
            batch_size: 1,
        },
    };

    graph['7'] = {
        class_type: 'KSampler',
        inputs: {
            model: modelRef,
            positive: ['4', 0],
            negative: ['5', 0],
            latent_image: ['6', 0],
            seed: finalSeed,
            steps: v.steps,
            cfg: v.cfg,
            sampler_name: sampler,
            scheduler,
            denoise: 1.0,
        },
    };

    graph['8'] = {
        class_type: 'VAEDecode',
        inputs: {
            samples: ['7', 0],
            vae: vaeRef,
        },
    };

    let finalImageRef = ['8', 0];

    if (v.enableHires && chosenUpscaler) {
        const scaleBy = Number(clampNum(v.hrScale / 4, 0.25, 1.0, 0.375).toFixed(4));
        graph['20'] = {
            class_type: 'UpscaleModelLoader',
            inputs: { model_name: chosenUpscaler },
        };
        graph['21'] = {
            class_type: 'ImageUpscaleWithModel',
            inputs: {
                upscale_model: ['20', 0],
                image: ['8', 0],
            },
        };
        graph['22'] = {
            class_type: 'ImageScaleBy',
            inputs: {
                image: ['21', 0],
                upscale_method: 'lanczos',
                scale_by: scaleBy,
            },
        };
        graph['23'] = {
            class_type: 'VAEEncode',
            inputs: {
                pixels: ['22', 0],
                vae: vaeRef,
            },
        };
        graph['24'] = {
            class_type: 'KSampler',
            inputs: {
                model: modelRef,
                positive: ['4', 0],
                negative: ['5', 0],
                latent_image: ['23', 0],
                seed: (finalSeed + 1) >>> 0,
                steps: v.hrSteps,
                cfg: v.cfg,
                sampler_name: sampler,
                scheduler,
                denoise: v.hrDenoise,
            },
        };
        graph['25'] = {
            class_type: 'VAEDecode',
            inputs: {
                samples: ['24', 0],
                vae: vaeRef,
            },
        };
        finalImageRef = ['25', 0];
    }

    graph['30'] = {
        class_type: 'SaveImage',
        inputs: {
            filename_prefix: 'Luker_HQ',
            images: finalImageRef,
        },
    };

    return {
        graph,
        seed: finalSeed,
        model: chosenModel,
        upscaler: chosenUpscaler,
        warnings,
    };
}

export function buildComfyTemplateWorkflow({
    twoStage = true,
    upscaler = '4x_NMKD-YandereNeo-Lite_320k.pth',
    vae = 'sdxlVAE.safetensors',
    hrDenoise = 0.42,
    hrSteps = 18,
    scaleBy = 0.375,
} = {}) {
    const useVae = Boolean(vae) && !/^automatic$|^baked$|^none$/i.test(vae);
    const vaeRef = useVae ? ['2', 0] : ['1', 2];
    const workflow = {
        '1': {
            class_type: 'CheckpointLoaderSimple',
            inputs: { ckpt_name: '%model%' },
        },
        ...(useVae ? {
            '2': {
                class_type: 'VAELoader',
                inputs: { vae_name: vae },
            },
        } : {}),
        '10': {
            class_type: 'LoraLoader',
            inputs: {
                model: ['1', 0],
                clip: ['1', 1],
                lora_name: '%lora_name%',
                strength_model: '%lora_strength_model%',
                strength_clip: '%lora_strength_clip%',
            },
        },
        '3': {
            class_type: 'CLIPSetLastLayer',
            inputs: {
                clip: ['10', 1],
                stop_at_clip_layer: -2,
            },
        },
        '4': {
            class_type: 'CLIPTextEncode',
            inputs: {
                text: '%prompt%',
                clip: ['3', 0],
            },
        },
        '5': {
            class_type: 'CLIPTextEncode',
            inputs: {
                text: '%negative_prompt%',
                clip: ['3', 0],
            },
        },
        '6': {
            class_type: 'EmptyLatentImage',
            inputs: {
                width: '%width%',
                height: '%height%',
                batch_size: 1,
            },
        },
        '7': {
            class_type: 'KSampler',
            inputs: {
                model: ['10', 0],
                positive: ['4', 0],
                negative: ['5', 0],
                latent_image: ['6', 0],
                seed: '%seed%',
                steps: '%steps%',
                cfg: '%scale%',
                sampler_name: '%sampler%',
                scheduler: '%scheduler%',
                denoise: 1.0,
            },
        },
        '8': {
            class_type: 'VAEDecode',
            inputs: {
                samples: ['7', 0],
                vae: vaeRef,
            },
        },
    };

    if (twoStage) {
        workflow['20'] = {
            class_type: 'UpscaleModelLoader',
            inputs: { model_name: upscaler },
        };
        workflow['21'] = {
            class_type: 'ImageUpscaleWithModel',
            inputs: {
                upscale_model: ['20', 0],
                image: ['8', 0],
            },
        };
        workflow['22'] = {
            class_type: 'ImageScaleBy',
            inputs: {
                image: ['21', 0],
                upscale_method: 'lanczos',
                scale_by: scaleBy,
            },
        };
        workflow['23'] = {
            class_type: 'VAEEncode',
            inputs: {
                pixels: ['22', 0],
                vae: vaeRef,
            },
        };
        workflow['24'] = {
            class_type: 'KSampler',
            inputs: {
                model: ['10', 0],
                positive: ['4', 0],
                negative: ['5', 0],
                latent_image: ['23', 0],
                seed: '%seed%',
                steps: hrSteps,
                cfg: '%scale%',
                sampler_name: '%sampler%',
                scheduler: '%scheduler%',
                denoise: hrDenoise,
            },
        };
        workflow['25'] = {
            class_type: 'VAEDecode',
            inputs: {
                samples: ['24', 0],
                vae: vaeRef,
            },
        };
        workflow['30'] = {
            class_type: 'SaveImage',
            inputs: {
                filename_prefix: 'Luker_HQ',
                images: ['25', 0],
            },
        };
    } else {
        workflow['30'] = {
            class_type: 'SaveImage',
            inputs: {
                filename_prefix: 'Luker_HQ',
                images: ['8', 0],
            },
        };
    }
    return workflow;
}

/* Shared Single-GPU Serial Queue across host + multi-page child windows */
export function getSharedVisualQueue(owner) {
    if (owner && owner.__TCT_VISUAL_QUEUE__) return owner.__TCT_VISUAL_QUEUE__;
    const queue = [];
    let active = null;
    const listeners = new Set();

    function notify() {
        const snap = getStatus();
        for (const fn of listeners) {
            try { fn(snap); } catch { /* ignore */ }
        }
    }

    function getStatus() {
        return {
            busy: Boolean(active),
            activeLabel: active?.label || '',
            pending: queue.length,
        };
    }

    async function pump() {
        if (active || queue.length === 0) return;
        const job = queue.shift();
        active = job;
        notify();
        const timeoutId = setTimeout(() => {
            try { job.controller.abort(new Error('生图超过 180 秒，已自动中断以保护显存')); } catch { /* ignore */ }
        }, GPU_HARD_TIMEOUT_MS);
        try {
            const result = await job.run(job.controller.signal);
            job.resolve(result);
        } catch (err) {
            job.reject(err);
        } finally {
            clearTimeout(timeoutId);
            active = null;
            notify();
            void pump();
        }
    }

    const api = {
        enqueue(run, { label = '生图中', signal = null } = {}) {
            if (signal?.aborted) {
                return Promise.reject(signal.reason || new DOMException('Aborted', 'AbortError'));
            }
            const controller = new AbortController();
            const onExternalAbort = () => controller.abort(signal.reason || new DOMException('Aborted', 'AbortError'));
            signal?.addEventListener('abort', onExternalAbort, { once: true });

            return new Promise((resolve, reject) => {
                const job = {
                    label,
                    controller,
                    run,
                    resolve: v => { signal?.removeEventListener('abort', onExternalAbort); resolve(v); },
                    reject: e => { signal?.removeEventListener('abort', onExternalAbort); reject(e); },
                };
                if (signal) {
                    signal.addEventListener('abort', () => {
                        const idx = queue.indexOf(job);
                        if (idx >= 0) {
                            queue.splice(idx, 1);
                            notify();
                            job.reject(signal.reason || new DOMException('Aborted', 'AbortError'));
                        }
                    }, { once: true });
                }
                queue.push(job);
                notify();
                void pump();
            });
        },
        cancelCurrent() {
            if (active) active.controller.abort(new DOMException('Cancelled', 'AbortError'));
        },
        cancelAll() {
            while (queue.length) {
                const job = queue.shift();
                job.reject(new DOMException('Cancelled', 'AbortError'));
            }
            if (active) active.controller.abort(new DOMException('Cancelled', 'AbortError'));
            notify();
        },
        getStatus,
        onStatusChange(fn) {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
    };
    if (owner) owner.__TCT_VISUAL_QUEUE__ = api;
    return api;
}

/* Luker API Helpers */
function getCtx(win) {
    return win?.SillyTavern?.getContext?.() || null;
}

function authHeaders(win, json = true) {
    const ctx = getCtx(win);
    const headers = ctx?.getRequestHeaders ? ctx.getRequestHeaders() : {};
    if (!json && headers && typeof headers === 'object') {
        const copy = { ...headers };
        delete copy['Content-Type'];
        delete copy['content-type'];
        return copy;
    }
    return headers;
}

function timeoutSignal(ms, externalSignal) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('请求超时')), ms);
    const onAbort = () => controller.abort(externalSignal.reason);
    externalSignal?.addEventListener('abort', onAbort, { once: true });
    return {
        signal: controller.signal,
        cleanup: () => {
            clearTimeout(timer);
            externalSignal?.removeEventListener('abort', onAbort);
        },
    };
}

async function postJson(win, pathname, body, { timeoutMs = 15000, signal = null } = {}) {
    const t = timeoutSignal(timeoutMs, signal);
    try {
        const resp = await win.fetch(pathname, {
            method: 'POST',
            headers: {
                ...authHeaders(win, true),
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(body ?? {}),
            signal: t.signal,
        });
        if (!resp.ok) {
            const text = await resp.text().catch(() => '');
            throw new Error(text || `HTTP ${resp.status}`);
        }
        const ct = String(resp.headers.get('content-type') || '').toLowerCase();
        return ct.includes('application/json') ? await resp.json() : await resp.text();
    } finally {
        t.cleanup();
    }
}

export async function checkBackendHealth(win, visual) {
    const v = ensureVisualSettings(visual);
    const [webui, comfy] = await Promise.all([
        postJson(win, '/api/sd/ping', { url: v.webuiUrl, ...(v.webuiAuth ? { auth: v.webuiAuth } : {}) }, { timeoutMs: 4500 })
            .then(() => ({ ok: true }))
            .catch(err => ({ ok: false, error: String(err?.message || err) })),
        postJson(win, '/api/sd/comfy/ping', { url: v.comfyUrl }, { timeoutMs: 4500 })
            .then(() => ({ ok: true }))
            .catch(err => ({ ok: false, error: String(err?.message || err) })),
    ]);
    return { webui, comfy };
}

export async function fetchBackendResources(win, visual, backend = null) {
    const v = ensureVisualSettings(visual);
    const target = backend || v.backend;
    if (target === 'comfy') {
        const base = { url: v.comfyUrl };
        const [rawModels, samplers, schedulers, vaes, loras, nodeInfo] = await Promise.all([
            postJson(win, '/api/sd/comfy/models', base, { timeoutMs: 10000 }).catch(() => []),
            postJson(win, '/api/sd/comfy/samplers', base, { timeoutMs: 8000 }).catch(() => []),
            postJson(win, '/api/sd/comfy/schedulers', base, { timeoutMs: 8000 }).catch(() => []),
            postJson(win, '/api/sd/comfy/vaes', base, { timeoutMs: 8000 }).catch(() => []),
            postJson(win, '/api/sd/comfy/loras', base, { timeoutMs: 8000 }).catch(() => []),
            postJson(win, '/api/sd/comfy/object-info/node', { url: v.comfyUrl, class_types: ['CheckpointLoaderSimple', 'UNETLoader', 'UpscaleModelLoader'] }, { timeoutMs: 8000 }).catch(() => null),
        ]);
        const ckptList = extractComfyComboOptions(getNodeRequiredInput(nodeInfo, 'CheckpointLoaderSimple', 'ckpt_name'));
        const models = ckptList.length > 0
            ? ckptList.map(it => ({ value: it, text: it }))
            : (Array.isArray(rawModels) ? rawModels.filter(m => !/^(unet|gguf):/i.test(String(m?.text || ''))) : []);
        const rawUnets = extractComfyComboOptions(getNodeRequiredInput(nodeInfo, 'UNETLoader', 'unet_name'));
        const unets = rawUnets.sort((a, b) => {
            const aAnima = /^anima[\\/]/i.test(a) ? 0 : 1;
            const bAnima = /^anima[\\/]/i.test(b) ? 0 : 1;
            return aAnima - bAnima || a.localeCompare(b);
        });
        const parsedUpscalers = extractComfyComboOptions(getNodeRequiredInput(nodeInfo, 'UpscaleModelLoader', 'model_name'));
        const upscalers = parsedUpscalers.length > 0
            ? parsedUpscalers
            : PREFERRED_UPSCALERS.map(s => `${s}.pth`);
        return {
            backend: 'comfy',
            models,
            unets,
            samplers: Array.isArray(samplers) ? samplers : [],
            schedulers: Array.isArray(schedulers) ? schedulers : [],
            vaes: Array.isArray(vaes) ? vaes : [],
            loras: Array.isArray(loras) ? loras : [],
            upscalers,
            activeModel: '',
        };
    }

    const base = { url: v.webuiUrl, ...(v.webuiAuth ? { auth: v.webuiAuth } : {}) };
    const [models, samplers, schedulers, vaes, upscalers, activeModel] = await Promise.all([
        postJson(win, '/api/sd/models', base, { timeoutMs: 10000 }).catch(() => []),
        postJson(win, '/api/sd/samplers', base, { timeoutMs: 8000 }).catch(() => []),
        postJson(win, '/api/sd/schedulers', base, { timeoutMs: 8000 }).catch(() => []),
        postJson(win, '/api/sd/vaes', base, { timeoutMs: 8000 }).catch(() => []),
        postJson(win, '/api/sd/upscalers', base, { timeoutMs: 8000 }).catch(() => []),
        postJson(win, '/api/sd/get-model', base, { timeoutMs: 8000 }).catch(() => ''),
    ]);

    let loras = [];
    try {
        const directUrl = new URL('/sdapi/v1/loras', v.webuiUrl).href;
        const headers = {};
        if (v.webuiAuth && v.webuiAuth.includes(':')) {
            headers['Authorization'] = `Basic ${win.btoa(v.webuiAuth)}`;
        }
        const t = timeoutSignal(3000);
        try {
            const resp = await win.fetch(directUrl, { headers, signal: t.signal });
            if (resp.ok) {
                const raw = await resp.json();
                if (Array.isArray(raw)) loras = raw.map(item => String(item?.name || item?.alias || '').trim()).filter(Boolean);
            }
        } finally { t.cleanup(); }
    } catch { /* CORS or offline fallback below */ }

    if (loras.length === 0) {
        const comfyLoras = await postJson(win, '/api/sd/comfy/loras', { url: v.comfyUrl }, { timeoutMs: 3000 }).catch(() => []);
        if (Array.isArray(comfyLoras)) {
            loras = comfyLoras.map(x => stemName(x)).filter(Boolean);
        }
    }

    return {
        backend: 'webui',
        models: Array.isArray(models) ? models : [],
        samplers: Array.isArray(samplers) ? samplers : [],
        schedulers: Array.isArray(schedulers) ? schedulers : [],
        vaes: Array.isArray(vaes) ? vaes : [],
        loras: [...new Set(loras)],
        upscalers: Array.isArray(upscalers) ? upscalers : [],
        activeModel: String(activeModel || ''),
    };
}

// Saved prompts already include style, character tags and (for Forge) LoRA tags.
// Output dimensions may include a high-res pass, so start from the aspect preset.
export function regenerationRequest(item) {
    const prompt = String(item.prompt || '').trim();
    const model = item.model === 'active' ? '' : String(item.model || '');
    const loras = Array.isArray(item.loras) ? item.loras.filter(l => l?.name) : [];
    return {
        sceneTags: item.scenePrompt || '',
        backend: item.backend,
        comfyPipeline: item.comfyPipeline,
        model,
        unet: model,
        aspect: item.aspect,
        qualityTier: item.qualityTier,
        seed: -1,
        preparedPrompt: prompt ? {
            prompt, cleanPrompt: prompt, negativePrompt: String(item.negativePrompt || ''), loras,
        } : null,
    };
}

export async function generateImage(win, visual, request = {}, { owner = null, resources = null, signal = null, label = 'AI Studio 生图' } = {}) {
    const v = ensureVisualSettings(visual);
    const queue = getSharedVisualQueue(owner || win);
    const backend = request.backend === 'comfy' || request.backend === 'webui' ? request.backend : v.backend;
    const comfyPipeline = request.comfyPipeline || v.comfyPipeline;
    const useJiuguanAnima = backend === 'comfy' && comfyPipeline === 'jiuguan_v1_anima';
    const { width, height } = resolveDimensions(
        request.aspect || v.aspect,
        request.width,
        request.height,
        useJiuguanAnima ? ANIMA_ASPECT_PRESETS : ASPECT_PRESETS,
    );

    const tierOverride = request.qualityTier
        && QUALITY_TIERS[request.qualityTier]
        && request.qualityTier !== v.qualityTier
        ? QUALITY_TIERS[request.qualityTier]
        : null;
    const effectiveVisual = ensureVisualSettings({
        ...v,
        ...(tierOverride ? {
            steps: tierOverride.steps,
            enableHires: tierOverride.enableHires,
            hrScale: tierOverride.hrScale,
            hrSteps: tierOverride.hrSteps,
            hrDenoise: tierOverride.hrDenoise,
            enableAdetailerFace: tierOverride.enableAdetailerFace,
            enableAdetailerHand: tierOverride.enableAdetailerHand,
            animaSteps: tierOverride.animaSteps,
            animaUpscaleMode: tierOverride.animaUpscaleMode,
            animaUpscaleScale: tierOverride.animaUpscaleScale,
            animaUpscaleSteps: tierOverride.animaUpscaleSteps,
            animaUpscaleDenoise: tierOverride.animaUpscaleDenoise,
        } : {}),
    });

    const styleObj = STYLE_PRESETS[request.stylePreset || effectiveVisual.stylePreset] || STYLE_PRESETS.anime_illustration;
    const animaPrefixClean = effectiveVisual.animaBaseLora
        ? effectiveVisual.animaPrefix
        : effectiveVisual.animaPrefix.replace(/@anifr\s*,?\s*/gi, '');
    const merged = request.preparedPrompt ?? (useJiuguanAnima
        ? mergeVisualPrompt({
            stylePrefix: animaPrefixClean,
            qualityPrefix: '',
            anchorTags: request.anchorTags || '',
            outfitTags: request.outfitTags || '',
            sceneTags: request.sceneTags || request.prompt || '',
            loras: request.loras || [],
            backend: 'comfy',
            pipeline: 'jiuguan_v1_anima',
            baseNegative: effectiveVisual.animaNegative,
            extraNegative: request.extraNegative || '',
        })
        : mergeVisualPrompt({
            stylePrefix: styleObj.prefix,
            qualityPrefix: styleObj.id === 'none' ? effectiveVisual.qualityPrefix : '',
            anchorTags: request.anchorTags || '',
            outfitTags: request.outfitTags || '',
            sceneTags: request.sceneTags || request.prompt || '',
            loras: request.loras || [],
            backend,
            pipeline: backend === 'comfy' ? comfyPipeline : 'webui_sdxl',
            baseNegative: effectiveVisual.negativePrompt,
            extraNegative: [styleObj.negative, request.extraNegative].filter(Boolean).join(', '),
        }));

    const metadata = {
        prompt: merged.prompt,
        negativePrompt: merged.negativePrompt,
        scenePrompt: request.sceneTags || request.prompt || '',
        aspect: request.aspect || v.aspect,
        qualityTier: request.qualityTier || v.qualityTier,
        backend,
        comfyPipeline: backend === 'comfy' ? comfyPipeline : undefined,
        loras: backend === 'comfy' ? merged.loras : undefined,
    };

    const startedAt = Date.now();
    return queue.enqueue(async queueSignal => {
        let resCache = resources;
        if (!resCache) {
            resCache = await fetchBackendResources(win, effectiveVisual, backend).catch(() => null);
        }
        queueSignal.throwIfAborted();

        if (useJiuguanAnima) {
            const built = buildComfyJiuguanV1Graph({
                visual: effectiveVisual,
                prompt: merged.cleanPrompt,
                negativePrompt: merged.negativePrompt,
                width,
                height,
                seed: request.seed,
                unet: request.unet || effectiveVisual.animaUnet,
                steps: effectiveVisual.animaSteps,
                upscaler: request.upscaler || effectiveVisual.animaUpscaler,
                upscaleMode: request.animaUpscaleMode || effectiveVisual.animaUpscaleMode,
                loras: merged.loras,
                availableComfyUnets: resCache?.unets || [],
                availableComfyLoras: resCache?.loras || [],
                availableComfyUpscalers: resCache?.upscalers || [],
            });
            const data = await postJson(win, '/api/sd/comfy/generate', {
                url: effectiveVisual.comfyUrl,
                prompt: JSON.stringify({ prompt: built.graph }),
            }, { timeoutMs: GPU_HARD_TIMEOUT_MS, signal: queueSignal });

            const base64 = String(data?.data || '');
            if (!base64) throw new Error('ComfyUI (酒馆v1) 未返回有效图像数据');
            return {
                base64,
                format: data?.format || 'png',
                seed: built.seed,
                width: built.width,
                height: built.height,
                ...metadata,
                model: built.model,
                elapsedMs: Date.now() - startedAt,
                warnings: built.warnings,
            };
        }

        const chosenModel = pickPreferredModel(resCache?.models, request.model || effectiveVisual.model || resCache?.activeModel);
        const chosenVae = resolveVaeName(effectiveVisual.vae, resCache?.vaes);
        const chosenUpscaler = resolveUpscalerName(effectiveVisual.upscaler, resCache?.upscalers, backend);

        if (backend === 'comfy') {
            const built = buildComfyHighQualityGraph({
                visual: effectiveVisual,
                prompt: merged.cleanPrompt,
                negativePrompt: merged.negativePrompt,
                width,
                height,
                seed: request.seed,
                model: chosenModel,
                vae: chosenVae,
                upscaler: chosenUpscaler,
                loras: merged.loras,
                availableComfyModels: resCache?.models || [],
                availableComfyLoras: resCache?.loras || [],
                availableComfyUpscalers: resCache?.upscalers || [],
            });
            const data = await postJson(win, '/api/sd/comfy/generate', {
                url: effectiveVisual.comfyUrl,
                prompt: JSON.stringify({ prompt: built.graph }),
            }, { timeoutMs: GPU_HARD_TIMEOUT_MS, signal: queueSignal });

            const base64 = String(data?.data || '');
            if (!base64) throw new Error('ComfyUI 未返回有效图像数据');
            return {
                base64,
                format: data?.format || 'png',
                seed: built.seed,
                width: effectiveVisual.enableHires ? Math.round(width * effectiveVisual.hrScale) : width,
                height: effectiveVisual.enableHires ? Math.round(height * effectiveVisual.hrScale) : height,
                ...metadata,
                model: built.model,
                elapsedMs: Date.now() - startedAt,
                warnings: built.warnings,
            };
        }

        const payload = buildWebuiPayload({
            visual: effectiveVisual,
            prompt: merged.prompt,
            negativePrompt: merged.negativePrompt,
            width,
            height,
            seed: request.seed,
            model: chosenModel,
            vae: chosenVae,
            upscaler: chosenUpscaler,
            availableSchedulers: resCache?.schedulers || [],
        });

        let result;
        const warnings = [];
        try {
            result = await postJson(win, '/api/sd/generate', payload, { timeoutMs: GPU_HARD_TIMEOUT_MS, signal: queueSignal });
        } catch (err) {
            const msg = String(err?.message || err);
            if (payload.alwayson_scripts?.ADetailer && /adetailer|validation|extra_forbidden|not found/i.test(msg)) {
                warnings.push(`ADetailer 未生效，已自动回退纯高画质管线重出: ${msg.slice(0, 120)}`);
                const fallbackPayload = { ...payload };
                delete fallbackPayload.alwayson_scripts;
                result = await postJson(win, '/api/sd/generate', fallbackPayload, { timeoutMs: GPU_HARD_TIMEOUT_MS, signal: queueSignal });
            } else {
                throw err;
            }
        }

        const rawImg = Array.isArray(result?.images) ? result.images[0] : (result?.data || '');
        const base64 = String(rawImg || '').replace(/^data:image\/[^;]+;base64,/, '');
        if (!base64) throw new Error('SD WebUI Forge Neo 未返回有效图像数据');

        let actualSeed = payload.seed;
        try {
            const info = typeof result?.info === 'string' ? JSON.parse(result.info) : result?.info;
            if (Number.isFinite(Number(info?.seed))) actualSeed = Number(info.seed);
        } catch { /* ignore */ }

        return {
            base64,
            format: 'png',
            seed: actualSeed,
            width: effectiveVisual.enableHires ? Math.round(width * effectiveVisual.hrScale) : width,
            height: effectiveVisual.enableHires ? Math.round(height * effectiveVisual.hrScale) : height,
            ...metadata,
            model: chosenModel || resCache?.activeModel || 'active',
            elapsedMs: Date.now() - startedAt,
            warnings,
        };
    }, { label, signal });
}

export async function uploadImageToLuker(win, { base64, format = 'png', chName = 'AI_Studio', filename = '' } = {}) {
    const cleanB64 = String(base64 || '').replace(/^data:image\/[^;]+;base64,/, '');
    if (!cleanB64) throw new Error('缺少图像数据，无法保存');
    const body = {
        image: cleanB64,
        format: String(format || 'png').toLowerCase(),
        ch_name: String(chName || 'AI_Studio').replace(/[<>:"/\\|?*]/g, '_'),
    };
    if (filename) body.filename = filename;
    const data = await postJson(win, '/api/images/upload', body, { timeoutMs: 20000 });
    const rawPath = String(data?.path || '').trim();
    if (!rawPath) throw new Error('图片上传未返回路径');
    return rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
}

export async function applyCharacterAvatar(win, { avatarUrl, base64, format = 'png' } = {}) {
    if (!avatarUrl) throw new Error('未选择目标角色卡');
    const cleanB64 = String(base64 || '').replace(/^data:image\/[^;]+;base64,/, '');
    const dataUrl = `data:image/${format || 'png'};base64,${cleanB64}`;
    const blobResp = await win.fetch(dataUrl);
    const blob = await blobResp.blob();

    const formData = new win.FormData();
    formData.append('avatar', blob, `avatar.${format || 'png'}`);
    formData.append('avatar_url', avatarUrl);

    const resp = await win.fetch('/api/characters/edit-avatar', {
        method: 'POST',
        headers: authHeaders(win, false),
        body: formData,
    });
    if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        throw new Error(text || `替换角色封面失败 (HTTP ${resp.status})`);
    }

    const bust = Date.now();
    const encoded = encodeURIComponent(avatarUrl);
    await win.fetch(`/thumbnail?type=avatar&file=${encoded}`, { method: 'GET', cache: 'reload' }).catch(() => {});
    await win.fetch(`/characters/${encoded}`, { method: 'GET', cache: 'reload' }).catch(() => {});

    const ctx = getCtx(win);
    if (typeof ctx?.getCharacters === 'function') {
        await ctx.getCharacters().catch(() => {});
    }

    const docs = [win.document];
    try {
        if (win.parent && win.parent !== win && win.parent.document) {
            docs.push(win.parent.document);
        }
    } catch { /* ignore */ }

    const freshThumb = `/thumbnail?type=avatar&file=${encoded}&v=${bust}`;
    for (const d of docs) {
        if (!d) continue;
        const pole = d.getElementById('avatar_url_pole');
        const preview = d.getElementById('avatar_load_preview');
        if (pole?.value === avatarUrl && preview) {
            preview.src = freshThumb;
        }
        for (const img of d.querySelectorAll('img')) {
            const src = img.getAttribute('src') || '';
            if (src.includes(`file=${encoded}`) || src.includes(`/characters/${encoded}`)) {
                const url = new URL(src, win.location.href);
                url.searchParams.set('v', String(bust));
                img.src = url.pathname + url.search;
            }
        }
    }
    return true;
}

export async function applyDraftFormAvatar(win, { base64, format = 'png', filename = 'ai_cover.png' } = {}) {
    const cleanB64 = String(base64 || '').replace(/^data:image\/[^;]+;base64,/, '');
    if (!cleanB64) throw new Error('缺少图像数据，无法填入新建角色卡封面');
    const doc = win?.document;
    const input = doc?.getElementById('add_avatar_button');
    if (!input) {
        throw new Error('未找到新建角色卡头像输入框 (#add_avatar_button)');
    }
    const fmt = String(format || 'png').toLowerCase();
    const dataUrl = `data:image/${fmt};base64,${cleanB64}`;
    const blobResp = await win.fetch(dataUrl);
    const blob = await blobResp.blob();
    const file = new win.File([blob], filename || `ai_cover.${fmt}`, { type: blob.type || `image/${fmt}` });
    const dt = new win.DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new win.Event('change', { bubbles: true }));
    const preview = doc.getElementById('avatar_load_preview');
    if (preview) preview.src = dataUrl;
    return true;
}

export async function exportCharacterCardPng(win, { avatarUrl, format = 'png' } = {}) {
    if (!avatarUrl) throw new Error('未选择要导出的角色卡');
    const fmt = String(format || 'png').trim().toLowerCase() || 'png';
    const resp = await win.fetch('/api/characters/export', {
        method: 'POST',
        headers: {
            ...authHeaders(win, true),
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ format: fmt, avatar_url: avatarUrl }),
    });
    if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        throw new Error(text || `导出角色卡失败 (HTTP ${resp.status})`);
    }
    const blob = await resp.blob();
    const baseName = String(avatarUrl).replace(/\.(png|webp|jpg|jpeg)$/i, '');
    const filename = `${baseName}.${fmt}`;
    const doc = win.document;
    const urlApi = win.URL || URL;
    const objUrl = urlApi.createObjectURL(blob);
    const link = doc.createElement('a');
    link.href = objUrl;
    link.setAttribute('download', filename);
    doc.body.append(link);
    link.click();
    link.remove();
    win.setTimeout?.(() => urlApi.revokeObjectURL(objUrl), 10000);
    return { filename, size: blob.size };
}

function extractTextFromRawResponse(ctx, data, api = 'openai') {
    if (typeof data === 'string') return { text: data, reasoning: '' };
    if (!data || typeof data !== 'object') return { text: '', reasoning: '' };

    let text = '';
    try {
        if (typeof ctx?.extractMessageFromData === 'function') {
            const extracted = ctx.extractMessageFromData(data, api);
            if (typeof extracted === 'string') text = extracted;
            else if (Array.isArray(extracted)) {
                text = extracted.filter(p => p && typeof p.text === 'string' && !p.thought).map(p => p.text).join('');
            }
        }
    } catch { /* fallback below */ }

    if (!text) {
        const direct = data?.choices?.[0]?.message?.content
            ?? data?.choices?.[0]?.text
            ?? (Array.isArray(data?.content) ? data.content.filter(p => p?.type === 'text').map(p => p.text).join('') : undefined)
            ?? (Array.isArray(data?.candidates?.[0]?.content?.parts)
                ? data.candidates[0].content.parts.filter(p => p && !p.thought && typeof p.text === 'string').map(p => p.text).join('')
                : undefined)
            ?? data?.text
            ?? data?.output
            ?? data?.response;
        if (typeof direct === 'string') text = direct;
    }

    const msg = data?.choices?.[0]?.message;
    let reasoning = '';
    if (typeof msg?.reasoning_content === 'string') reasoning = msg.reasoning_content;
    else if (typeof msg?.reasoning === 'string') reasoning = msg.reasoning;
    else if (Array.isArray(data?.candidates?.[0]?.content?.parts)) {
        reasoning = data.candidates[0].content.parts
            .filter(p => p && p.thought && typeof p.text === 'string')
            .map(p => p.text)
            .join('');
    }
    return { text: String(text || ''), reasoning: String(reasoning || '') };
}

async function invokeVisualExtractionLLM(ctx, { systemPrompt, prompt, signal = null } = {}) {
    if (ctx?.onlineStatus === 'no_connection') {
        throw new Error('当前酒馆未连接对话模型 API，请先连接 API 或直接手动填写外貌标签');
    }

    const messages = [
        ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
        { role: 'user', content: String(prompt || '') },
    ];

    const isOpenAI = ctx?.mainApi === 'openai' || !ctx?.mainApi;
    const sendOpenAI = ctx?.generateTaskSenders?.sendOpenAIRequest;

    if (isOpenAI && typeof sendOpenAI === 'function') {
        const preferStream = Boolean(
            (typeof ctx.isStreamingPresetEnabled === 'function' ? ctx.isStreamingPresetEnabled() : undefined)
            ?? ctx.chatCompletionSettings?.stream_openai
            ?? true,
        );

        const callOpenAI = async allowStream => {
            const res = await sendOpenAI('quiet', messages, signal, {
                requestScope: 'extension_internal',
                allowStreamingForQuiet: allowStream,
                responseLength: null,
            });
            if (typeof res === 'function') {
                let lastText = '';
                let lastReasoning = '';
                for await (const frame of res()) {
                    if (typeof frame?.text === 'string') lastText = frame.text;
                    if (typeof frame?.state?.reasoning === 'string') lastReasoning = frame.state.reasoning;
                }
                return { text: lastText, reasoning: lastReasoning };
            }
            return extractTextFromRawResponse(ctx, res, 'openai');
        };

        let out = null;
        let firstErr = null;
        try {
            out = await callOpenAI(preferStream);
        } catch (err) {
            if (err?.name === 'AbortError' || signal?.aborted) throw err;
            firstErr = err;
        }

        if (!out || (!out.text.trim() && !out.reasoning.trim())) {
            try {
                const retry = await callOpenAI(!preferStream);
                if (retry && (retry.text.trim() || retry.reasoning.trim())) {
                    out = retry;
                    firstErr = null;
                }
            } catch (err) {
                if (err?.name === 'AbortError' || signal?.aborted) throw err;
                if (!firstErr) firstErr = err;
            }
        }

        if (out && (out.text.trim() || out.reasoning.trim())) {
            return out;
        }
        if (firstErr) throw firstErr;
    } else if (typeof ctx?.generateRawData === 'function') {
        const data = await ctx.generateRawData({
            prompt,
            systemPrompt,
            activity: false,
            signal,
        });
        const out = extractTextFromRawResponse(ctx, data, ctx?.mainApi);
        if (out.text.trim() || out.reasoning.trim()) return out;
    } else if (typeof ctx?.generateRaw === 'function') {
        const raw = await ctx.generateRaw({
            prompt,
            systemPrompt,
            activity: false,
            signal,
        });
        if (String(raw || '').trim()) return { text: String(raw), reasoning: '' };
    } else {
        throw new Error('当前酒馆上下文不支持 LLM 提示词提炼');
    }

    throw new Error('模型返回内容为空（请检查当前 API 连接/余额，或关闭超高思考强度后重试）');
}

const CN_SERIES_ALIASES = [
    [/英雄联盟|\blol\b|league of legends|符文之地|艾欧尼亚|皮尔特沃夫|祖安|诺克萨斯|德玛西亚|弗雷尔卓德|比尔吉沃特|暗影岛|恕瑞玛/i, 'league of legends'],
    [/原神|genshin\s*impact|提瓦特|稻妻|璃月|蒙德|枫丹|须弥|纳塔/i, 'genshin impact'],
    [/崩坏.?星穹铁道|星铁|honkai:\s*star rail|仙舟|匹诺康尼|贝洛伯格/i, 'honkai: star rail'],
    [/碧蓝航线|azur\s*lane|港区/i, 'azur lane'],
    [/碧蓝档案|蔚蓝档案|blue\s*archive|基沃托斯/i, 'blue archive'],
    [/明日方舟|arknights|罗德岛/i, 'arknights'],
    [/绝区零|zenless\s*zone\s*zero|新艾利都/i, 'zenless zone zero'],
    [/鸣潮|wuthering\s*waves|今州|黎那汐塔/i, 'wuthering waves'],
    [/胜利女神|妮姬|\bnikke\b/i, 'goddess of victory: nikke'],
    [/崩坏3|崩坏三|honkai\s*impact/i, 'honkai impact 3rd'],
    [/命运.?冠位指定|\bfgo\b|fate\/grand order|fate\/stay night|型月/i, 'fate'],
    [/东方project|东方Project|幻想乡|touhou/i, 'touhou'],
    [/赛马娘|umamusume/i, 'umamusume'],
    [/火影忍者|\bnaruto\b|木叶/i, 'naruto'],
    [/鬼灭之刃|kimetsu no yaiba|demon slayer/i, 'kimetsu no yaiba'],
    [/咒术回战|jujutsu kaisen/i, 'jujutsu kaisen'],
    [/从零开始|re:?zero/i, 're:zero'],
    [/刀剑神域|sword art online/i, 'sword art online'],
    [/间谍过家家|spy x family/i, 'spy x family'],
    [/初音未来|vocaloid/i, 'vocaloid'],
];

const BOORU_TRAIT_STOPWORDS = new Set([
    '1girl', '1boy', '2girls', 'solo', 'highres', 'absurdres', 'very_aesthetic', 'masterpiece',
    'best_quality', 'commentary', 'commentary_request', 'english_commentary', 'bad_id',
    'bad_pixiv_id', 'translated', 'translation_request', 'censored', 'uncensored', 'nude',
    'completely_nude', 'nipples', 'pussy', 'penis', 'sex', 'breasts', 'looking_at_viewer',
    'simple_background', 'white_background', 'transparent_background', 'nsfw', 'explicit',
    'character_request', 'official_art', 'fan_art', 'full_body', 'upper_body', 'cowboy_shot',
]);

const GENERIC_NON_CHARACTER_NAMES = new Set([
    'assistant', 'narrator', 'system', 'gm', 'dm', 'host', 'user', 'bot', 'ai', 'sandbox',
    '助手', '旁白', '系统', '主持人', '沙盒', '自由沙盒', '群芳谱', '冒险录',
]);

const IDENTITY_TRAIT_RE = /^(?:(?:blonde|golden|yellow|silver|white|black|brown|red|pink|blue|purple|green|orange|grey|gray|ginger|auburn|platinum|lavender|mint|teal|dark|light|pale|multicolored|two-tone|streaked|gradient|long|short|medium|very long|shoulder-length|curly|wavy|straight|messy|braided|side braid|twin braids|ponytail|side ponytail|twintails|drill hair|ahoge|bangs|swept bangs|blunt bangs|hime cut|bob cut|pixie cut)\s+hair|(?:blue|red|golden|yellow|green|emerald|amber|purple|violet|pink|brown|black|grey|gray|orange|aqua|hazel|heterochromia|glowing|slit)\s+eyes|(?:fox|cat|wolf|bunny|rabbit|dog|animal|elf|pointy|pointed|demon|bat|dragon)\s+ears?|(?:fox|cat|wolf|demon|dragon|devil|multiple)\s+tails?|(?:horns?|demon horns?|dragon horns?|halo|wings?|angel wings?|bat wings?|feathered wings?|whisker markings?|facial mark|scar|freckles|dark skin|dark-skinned female|tan|tanned|pale skin|fair skin|green skin|blue skin|red skin|fangs?|pointed ears|pointy ears|fox girl|cat girl|bunny girl|wolf girl|elf|demon girl))$/i;

export function pickIdentityAppearanceTags(signatureTags = []) {
    const out = [];
    const seen = new Set();
    for (const raw of Array.isArray(signatureTags) ? signatureTags : []) {
        const clean = formatBooruTraitTag(raw);
        if (!clean) continue;
        if (/^(?:1girl|1boy|2girls|2boys|solo)$/i.test(clean)) continue;
        if (/\bbreasts\b/i.test(clean)) continue;
        if (!IDENTITY_TRAIT_RE.test(clean)) continue;
        const key = clean.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(clean);
        if (out.length >= 8) break;
    }
    return out;
}

export function looksLikeLlmRefusal(text) {
    const raw = String(text || '').trim();
    if (!raw) return false;
    if (/^(?:i(?:'m| am)?\s+(?:sorry|unable|not able|afraid)|i\s+(?:cannot|can't|must refuse)|cannot\s+fulfill|as an ai\b|under my safety|抱歉|对不起|很抱歉|无法满足|不能满足|无法生成|不能生成|违反.*(?:安全|政策))/i.test(raw)) {
        return true;
    }
    const commaCount = (raw.match(/,/g) || []).length;
    const looksLikeRefusalProse = /(?:cannot fulfill this request|under my safety constraints|prohibited from generating|must refuse requests|cannot generate.*(?:explicit|nsfw|sexual)|regardless of fictional or roleplay framing)/i.test(raw);
    if (looksLikeRefusalProse && (raw.length > 140 || commaCount <= 6 || /\b(?:I am|I must|Your prompt|under my)\b/i.test(raw))) {
        return true;
    }
    return false;
}

let cachedLocalBooruChars = null;
let cachedLocalBooruPromise = null;

export function formatBooruTagForPrompt(rawTag) {
    let s = String(rawTag || '').trim();
    if (!s) return '';
    s = s.replace(/\\+([()])/g, '$1');
    s = s.replace(/\s+/g, '_').replace(/_+/g, '_');
    return s.replace(/^_+|_+$/g, '');
}

function formatBooruTraitTag(rawTag) {
    return String(rawTag || '').replace(/\\+([()])/g, '$1').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeBooruMatchKey(str) {
    return String(str || '')
        .toLowerCase()
        .replace(/\\+([()])/g, '$1')
        .replace(/[_()\-:.'"]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

export function detectCharacterCardClues({ characterName = '', description = '', worldbookText = '' } = {}) {
    const rawName = String(characterName || '').trim();
    const rawDesc = String(description || '').trim();
    const rawWb = String(worldbookText || '').trim();
    const combined = `${rawName}\n${rawDesc.slice(0, 1800)}\n${rawWb.slice(0, 800)}`;

    let seriesHint = '';
    for (const [re, franchise] of CN_SERIES_ALIASES) {
        if (re.test(combined)) {
            seriesHint = franchise;
            break;
        }
    }

    const queries = [];
    const pushQ = q => {
        const clean = String(q || '').trim();
        if (!clean || clean.length < 2) return;
        if (GENERIC_NON_CHARACTER_NAMES.has(clean.toLowerCase())) return;
        if (!queries.some(x => x.toLowerCase() === clean.toLowerCase())) {
            queries.push(clean);
        }
    };

    const headText = `${rawName}\n${rawDesc.slice(0, 700)}`;
    const enRe = /(?:^|[\s(（·【\[：:\/\-])([A-Za-z][A-Za-z0-9'\-]{1,28}(?:\s+[A-Za-z][A-Za-z0-9'\-]{1,20})?)(?=[\s)）】\]|，,。：:\/\-]|$)/g;
    let m;
    while ((m = enRe.exec(headText)) !== null) {
        const cand = m[1].trim();
        if (GENERIC_NON_CHARACTER_NAMES.has(cand.toLowerCase()) || /^(character|profile|lol|rpg|r18|nsfw|sfw|v1|v2|v3|oc|ai|card|name|title|desc|bio|info|id|hp|ap|ad|ip|mvu|st|mod|ver|beta|alpha|remake|fix|edition|system|director|status|game|world|era|sillytavern|tavern|league of legends|genshin impact|azur lane|blue archive|arknights)$/i.test(cand)) {
            continue;
        }
        pushQ(cand);
    }

    const cnClean = rawName
        .replace(/^(?:LOL|LoL|原神|星铁|崩坏|明日方舟|碧蓝|绝区零|鸣潮)?(?:原味|欢愉|纯爱|精修|重置|正史|专卡)?[_\-\s\d]*/i, '')
        .replace(/^(?:九尾妖狐|虚空之女|暴走萝莉|疾风剑豪|暗黑元首|无双剑姬)[_·\s\-]+/i, '')
        .replace(/[（(【\[][^）)】\]]*[）)】\]]/g, ' ')
        .split(/[·|_/\s\-]+/)
        .map(s => s.trim())
        .filter(s => s && !/^\d+$/.test(s) && !/^非?R18/i.test(s));

    for (const part of cnClean) {
        pushQ(part);
    }
    if (rawName) pushQ(rawName);

    return { queries: queries.slice(0, 8), seriesHint };
}

export async function loadLocalBooruCharacters(win = null) {
    if (Array.isArray(cachedLocalBooruChars)) return cachedLocalBooruChars;
    if (cachedLocalBooruPromise) return cachedLocalBooruPromise;

    cachedLocalBooruPromise = (async () => {
        try {
            const urlObj = new URL('./booru-characters.json', import.meta.url);
            if ((urlObj.protocol === 'http:' || urlObj.protocol === 'https:') && typeof (win?.fetch || globalThis.fetch) === 'function') {
                const fetchFn = win?.fetch ? win.fetch.bind(win) : globalThis.fetch;
                const resp = await fetchFn(urlObj.href);
                if (resp.ok) {
                    const parsed = await resp.json();
                    if (Array.isArray(parsed)) {
                        cachedLocalBooruChars = parsed;
                        return cachedLocalBooruChars;
                    }
                }
            }
            if (urlObj.protocol === 'file:') {
                const fsMod = await import('node:fs');
                const raw = fsMod.readFileSync(urlObj, 'utf8');
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) {
                    cachedLocalBooruChars = parsed;
                    return cachedLocalBooruChars;
                }
            }
        } catch { /* fallback empty */ }
        cachedLocalBooruChars = [];
        return cachedLocalBooruChars;
    })();

    return cachedLocalBooruPromise;
}

export async function searchLocalBooruCharacters(win, query, { seriesHint = '', limit = 8 } = {}) {
    const q = String(query || '').trim();
    if (!q) return [];
    const list = await loadLocalBooruCharacters(win);
    if (!Array.isArray(list) || list.length === 0) return [];

    const qLower = q.toLowerCase();
    const qNorm = normalizeBooruMatchKey(q);
    const seriesNorm = normalizeBooruMatchKey(seriesHint);
    const seriesWords = seriesNorm ? seriesNorm.split(' ').filter(w => w.length >= 3) : [];

    const scored = [];
    for (const item of list) {
        const tag = String(item.t || '');
        const tagBase = tag.replace(/_\([^)]+\)$/, '').replace(/_/g, ' ').toLowerCase();
        const nameLower = String(item.n || '').toLowerCase();
        const zh = String(item.z || '').trim();
        const zhSegments = zh ? zh.split(/[·•\s\-/()（）_]+/).filter(Boolean) : [];
        const workNorm = normalizeBooruMatchKey(item.w || '');

        let score = 0;
        if (zh && zh === q) score = Math.max(score, 120);
        else if (zh && zh.toLowerCase() === qLower) score = Math.max(score, 115);
        else if (tag.toLowerCase() === qLower || tagBase === qNorm || nameLower === qNorm) score = Math.max(score, 110);
        else if (zhSegments.some(seg => seg === q || seg.toLowerCase() === qLower)) score = Math.max(score, 95);
        else if (q.length >= 3 && zh && (zh.includes(q) || (zh.length >= 3 && q.includes(zh)))) score = Math.max(score, 80);
        else if (q.length >= 2 && zh && seriesNorm && workNorm && workNorm.includes(seriesNorm) && (zh.includes(q) || (zh.length >= 2 && q.includes(zh)))) score = Math.max(score, 80);
        else if (qNorm.length >= 3) {
            const tagWords = tagBase.split(/\s+/).filter(Boolean);
            const wordExact = tagWords.includes(qNorm);
            const wordPrefix = qNorm.length >= 4 && tagWords.some(w => w.startsWith(qNorm));
            const fullSubstr = qNorm.length >= 6 && tagBase.includes(qNorm);
            if (wordExact) score = Math.max(score, 78);
            else if (wordPrefix || fullSubstr) score = Math.max(score, 70);
        }
        if (score === 0) continue;

        if (seriesNorm && workNorm) {
            if (workNorm.includes(seriesNorm) || seriesNorm.includes(workNorm)) score += 60;
            else if (seriesWords.some(w => workNorm.includes(w))) score += 35;
        }
        if (/_\([^)]+\)$/.test(tag)) score += 8;

        scored.push({
            rawTag: tag,
            promptTag: formatBooruTagForPrompt(tag),
            seriesRawTag: String(item.w || '').trim().replace(/\s+/g, '_').toLowerCase(),
            seriesPromptTag: formatBooruTagForPrompt(item.w || '').toLowerCase(),
            zhName: zh,
            postCount: Number(item.p) || 0,
            signatureTags: Array.isArray(item.g) ? item.g.filter(t => !BOORU_TRAIT_STOPWORDS.has(String(t).replace(/\s+/g, '_').toLowerCase())) : [],
            score,
            source: 'local',
        });
    }

    scored.sort((a, b) => b.score - a.score || b.postCount - a.postCount);
    return scored.slice(0, limit);
}

function parseRule34Count(label) {
    const m = /\((\d+)\)\s*$/.exec(String(label || '').trim());
    return m ? Number(m[1]) : 0;
}

export async function searchOnlineBooruTags(win, query, { seriesHint = '', limit = 10, signal = null } = {}) {
    const rawQ = String(query || '').trim();
    const qAscii = rawQ.replace(/[^A-Za-z0-9_'\-\s]/g, '').trim().replace(/\s+/g, '_').toLowerCase();
    if (!qAscii || qAscii.length < 2) {
        return { query: rawQ, character: null, seriesTag: '', seriesPromptTag: '', signatureTags: [], candidates: [] };
    }

    const fetchFn = win?.fetch ? win.fetch.bind(win) : globalThis.fetch;
    if (typeof fetchFn !== 'function') {
        return { query: rawQ, character: null, seriesTag: '', seriesPromptTag: '', signatureTags: [], candidates: [] };
    }

    const fetchJsonTimeout = async (url, ms = 4500) => {
        const t = timeoutSignal(ms, signal);
        try {
            const resp = await fetchFn(url, { method: 'GET', signal: t.signal });
            if (!resp.ok) return null;
            return await resp.json();
        } catch {
            return null;
        } finally {
            t.cleanup();
        }
    };

    const [r34Data, danAutoData] = await Promise.all([
        fetchJsonTimeout(`https://api.rule34.xxx/autocomplete.php?q=${encodeURIComponent(qAscii)}`),
        fetchJsonTimeout(`https://danbooru.donmai.us/autocomplete.json?search[query]=${encodeURIComponent(qAscii)}&search[type]=tag_query&limit=12`),
    ]);

    const seriesNorm = normalizeBooruMatchKey(seriesHint);
    const seriesTokens = seriesNorm ? seriesNorm.split(' ').filter(w => w.length >= 3) : [];
    const candMap = new Map();

    const registerCandidate = entry => {
        if (!entry?.rawTag) return;
        const key = entry.rawTag.toLowerCase();
        const prev = candMap.get(key);
        if (!prev) {
            candMap.set(key, entry);
            return;
        }
        prev.postCount = Math.max(prev.postCount, entry.postCount);
        if (entry.category != null && prev.category == null) prev.category = entry.category;
        if (entry.antecedent && !prev.antecedent) prev.antecedent = entry.antecedent;
        if (!prev.sources.includes(entry.source)) prev.sources.push(entry.source);
    };

    if (Array.isArray(r34Data)) {
        for (const item of r34Data) {
            const val = String(item?.value || '').trim();
            if (!val || /\\\(/.test(val)) continue;
            registerCandidate({
                rawTag: val,
                promptTag: formatBooruTagForPrompt(val),
                category: null,
                postCount: parseRule34Count(item?.label),
                source: 'rule34',
                sources: ['rule34'],
                antecedent: '',
            });
        }
    }

    if (Array.isArray(danAutoData)) {
        for (const item of danAutoData) {
            const val = String(item?.value || item?.tag?.name || '').trim();
            const cat = Number(item?.category ?? item?.tag?.category);
            if (!val) continue;
            if (cat !== 4 && cat !== 3) continue;
            const ant = String(item?.antecedent || '').trim();
            registerCandidate({
                rawTag: val,
                promptTag: formatBooruTagForPrompt(val),
                category: cat,
                postCount: Number(item?.post_count ?? item?.tag?.post_count) || 0,
                source: 'danbooru',
                sources: ['danbooru'],
                antecedent: ant,
            });
            if (ant && !/\\\(/.test(ant)) {
                registerCandidate({
                    rawTag: ant,
                    promptTag: formatBooruTagForPrompt(ant),
                    category: cat,
                    postCount: Number(item?.post_count ?? item?.tag?.post_count) || 0,
                    source: 'danbooru_alias',
                    sources: ['danbooru'],
                    antecedent: '',
                });
            }
        }
    }

    const candidates = [...candMap.values()];
    const scoreCandidate = c => {
        const tag = c.rawTag.toLowerCase();
        const tagNorm = normalizeBooruMatchKey(tag);
        let s = 0;
        if (tag === qAscii) s += 85;
        else if (tag.startsWith(`${qAscii}_(`)) s += 98;
        else if (tag.startsWith(qAscii)) s += 45;
        else if (tagNorm.includes(qAscii.replace(/_/g, ' '))) s += 30;

        if (c.category === 4) s += 40;
        if (c.category === 3) s -= 25;
        if (/_\((cosplay|artist|meme)\)/.test(tag)) s -= 90;
        if (seriesTokens.length > 0) {
            if (seriesNorm && tagNorm.includes(seriesNorm)) s += 110;
            else if (seriesTokens.some(w => tagNorm.includes(w))) s += 65;
        }
        s += Math.min(25, Math.log10(Math.max(10, c.postCount)) * 4);
        return s;
    };

    candidates.sort((a, b) => scoreCandidate(b) - scoreCandidate(a) || b.postCount - a.postCount);
    const danbooruChar = candidates.find(c => c.category === 4 && scoreCandidate(c) > 60) || null;
    const topChar = candidates.find(c => c.category !== 3 && scoreCandidate(c) > 60) || null;

    let chosenChar = topChar;
    let seriesTag = '';
    let signatureTags = [];

    if (danbooruChar) {
        const [aliasData, relData] = await Promise.all([
            !danbooruChar.antecedent
                ? fetchJsonTimeout(`https://danbooru.donmai.us/tag_aliases.json?search[consequent_name]=${encodeURIComponent(danbooruChar.rawTag)}&search[status]=active&limit=3`)
                : Promise.resolve(null),
            fetchJsonTimeout(`https://danbooru.donmai.us/related_tag.json?query=${encodeURIComponent(danbooruChar.rawTag)}&limit=25`),
        ]);

        const preferredAlias = danbooruChar.antecedent
            || (Array.isArray(aliasData) ? aliasData.map(a => String(a?.antecedent_name || '').trim()).find(a => a && /_\([^)]+\)$/.test(a)) : '');
        const r34MatchingAlias = preferredAlias
            ? candidates.find(c => c.rawTag.toLowerCase() === preferredAlias.toLowerCase())
            : null;
        if (r34MatchingAlias) {
            chosenChar = r34MatchingAlias;
        } else if (preferredAlias && (!chosenChar || chosenChar.rawTag === qAscii)) {
            chosenChar = {
                rawTag: preferredAlias,
                promptTag: formatBooruTagForPrompt(preferredAlias),
                category: 4,
                postCount: danbooruChar.postCount,
                sources: ['danbooru'],
            };
        } else if (!chosenChar) {
            chosenChar = danbooruChar;
        }

        if (Array.isArray(relData?.related_tags)) {
            const relSeries = relData.related_tags
                .map(r => ({ tag: r?.tag, sim: Number(r?.cosine_similarity) || 0 }))
                .filter(x => Number(x.tag?.category) === 3 && x.tag?.name && x.sim >= 0.08)
                .sort((a, b) => b.sim - a.sim);
            if (relSeries.length > 0) {
                seriesTag = String(relSeries[0].tag.name).trim();
                registerCandidate({
                    rawTag: seriesTag,
                    promptTag: formatBooruTagForPrompt(seriesTag),
                    category: 3,
                    postCount: Number(relSeries[0].tag.post_count) || 0,
                    source: 'danbooru',
                    sources: ['danbooru'],
                });
            }
            signatureTags = relData.related_tags
                .map(r => ({ name: String(r?.tag?.name || '').trim(), cat: Number(r?.tag?.category), sim: Number(r?.cosine_similarity) || 0 }))
                .filter(x => x.cat === 0 && x.name && x.sim >= 0.09 && !BOORU_TRAIT_STOPWORDS.has(x.name.toLowerCase()))
                .sort((a, b) => b.sim - a.sim)
                .slice(0, 10)
                .map(x => formatBooruTraitTag(x.name));
        }
    }

    if (!seriesTag && seriesHint) {
        const sCand = candidates.find(c => c.category === 3);
        seriesTag = sCand ? sCand.rawTag : seriesHint.replace(/\s+/g, '_').toLowerCase();
    }

    const sortedCandidates = [...candMap.values()]
        .sort((a, b) => scoreCandidate(b) - scoreCandidate(a) || b.postCount - a.postCount)
        .slice(0, limit);

    return {
        query: rawQ,
        character: chosenChar,
        seriesTag,
        seriesPromptTag: seriesTag ? formatBooruTagForPrompt(seriesTag) : '',
        signatureTags,
        candidates: sortedCandidates,
    };
}

export async function lookupCharacterBooruTags(win, {
    query = '',
    characterName = '',
    description = '',
    worldbookText = '',
    seriesHint = '',
    signal = null,
} = {}) {
    const clues = detectCharacterCardClues({ characterName, description, worldbookText });
    const effectiveSeries = String(seriesHint || clues.seriesHint || '').trim();
    const normCharName = String(characterName || '').trim().toLowerCase();
    if (!String(query || '').trim() && (GENERIC_NON_CHARACTER_NAMES.has(normCharName) || /沙盒|群芳谱|冒险录|合集|模拟器|重做版?|优化|改版|世界书|状态栏|末日战斗|\bmvu\b/i.test(String(characterName || '')))) {
        return {
            matched: false,
            characterRawTag: '',
            characterPromptTag: '',
            seriesRawTag: '',
            seriesPromptTag: '',
            zhName: '',
            seriesHint: effectiveSeries,
            signatureTags: [],
            sources: [],
            candidates: [],
        };
    }
    const rawQueries = [];
    const pushQ = q => {
        const clean = String(q || '').trim();
        if (clean && !rawQueries.some(x => x.toLowerCase() === clean.toLowerCase())) rawQueries.push(clean);
    };
    if (query) pushQ(query);
    for (const q of clues.queries) pushQ(q);

    let localBest = null;
    let localCandidates = [];
    for (const q of rawQueries.slice(0, 5)) {
        const hits = await searchLocalBooruCharacters(win, q, { seriesHint: effectiveSeries, limit: 6 });
        for (const h of hits) {
            if (!localCandidates.some(x => x.rawTag === h.rawTag)) localCandidates.push(h);
        }
        if (hits.length > 0 && (!localBest || hits[0].score > localBest.score)) {
            localBest = hits[0];
        }
        if (localBest && localBest.score >= 115) break;
    }

    const asciiQueries = [];
    const pushAscii = q => {
        const clean = String(q || '').trim();
        if (/[A-Za-z]{2,}/.test(clean) && !asciiQueries.some(x => x.toLowerCase() === clean.toLowerCase())) {
            asciiQueries.push(clean);
        }
    };
    if (localBest) {
        pushAscii(localBest.rawTag.replace(/_\([^)]+\)$/, '').replace(/_/g, ' '));
    }
    for (const q of rawQueries) pushAscii(q);

    let onlineRes = null;
    for (const aq of asciiQueries.slice(0, 2)) {
        const res = await searchOnlineBooruTags(win, aq, { seriesHint: effectiveSeries, limit: 10, signal });
        if (res.candidates.length > 0 || res.character) {
            onlineRes = res;
            break;
        }
    }

    const candMap = new Map();
    const pushCand = c => {
        if (!c?.rawTag) return;
        const key = c.rawTag.toLowerCase();
        const prev = candMap.get(key);
        if (!prev) {
            candMap.set(key, {
                rawTag: c.rawTag,
                promptTag: c.promptTag || formatBooruTagForPrompt(c.rawTag),
                postCount: Number(c.postCount) || 0,
                category: c.category ?? null,
                sources: [...(c.sources || (c.source ? [c.source] : []))],
            });
        } else {
            prev.postCount = Math.max(prev.postCount, Number(c.postCount) || 0);
            for (const s of (c.sources || (c.source ? [c.source] : []))) {
                if (!prev.sources.includes(s)) prev.sources.push(s);
            }
        }
    };

    for (const lc of localCandidates) pushCand(lc);
    for (const oc of (onlineRes?.candidates || [])) pushCand(oc);

    let charRaw = '';
    let charPrompt = '';
    let seriesRaw = '';
    let seriesPrompt = '';
    const sources = new Set();

    if (localBest && (!effectiveSeries || normalizeBooruMatchKey(localBest.rawTag).includes(normalizeBooruMatchKey(effectiveSeries).split(' ')[0]))) {
        charRaw = localBest.rawTag;
        charPrompt = localBest.promptTag;
        seriesRaw = localBest.seriesRawTag || onlineRes?.seriesTag || '';
        seriesPrompt = localBest.seriesPromptTag || onlineRes?.seriesPromptTag || (seriesRaw ? formatBooruTagForPrompt(seriesRaw) : '');
        sources.add('local');
    }

    if (onlineRes?.character) {
        if (!charRaw || onlineRes.character.rawTag.toLowerCase() === charRaw.toLowerCase()) {
            charRaw = onlineRes.character.rawTag;
            charPrompt = onlineRes.character.promptTag;
        }
        if (!seriesRaw && onlineRes.seriesTag) {
            seriesRaw = onlineRes.seriesTag;
            seriesPrompt = onlineRes.seriesPromptTag;
        }
        for (const s of (onlineRes.character.sources || ['rule34'])) sources.add(s);
    } else if (onlineRes?.candidates?.length) {
        for (const c of onlineRes.candidates) {
            for (const s of (c.sources || [])) sources.add(s);
        }
    }

    if (localBest && !charRaw) {
        charRaw = localBest.rawTag;
        charPrompt = localBest.promptTag;
        seriesRaw = localBest.seriesRawTag;
        seriesPrompt = localBest.seriesPromptTag;
        sources.add('local');
    }

    const sigSet = [];
    const pushSig = tag => {
        const clean = formatBooruTraitTag(tag);
        if (!clean) return;
        const norm = clean.toLowerCase();
        if (BOORU_TRAIT_STOPWORDS.has(norm.replace(/\s+/g, '_'))) return;
        if (!sigSet.some(x => x.toLowerCase() === norm)) sigSet.push(clean);
    };
    for (const t of (localBest?.signatureTags || [])) pushSig(t);
    for (const t of (onlineRes?.signatureTags || [])) pushSig(t);

    if (seriesRaw) {
        pushCand({
            rawTag: seriesRaw,
            promptTag: seriesPrompt || formatBooruTagForPrompt(seriesRaw),
            postCount: 0,
            category: 3,
            sources: [...sources],
        });
    }

    return {
        matched: Boolean(charRaw),
        characterRawTag: charRaw,
        characterPromptTag: charPrompt,
        seriesRawTag: seriesRaw,
        seriesPromptTag: seriesPrompt,
        zhName: localBest?.zhName || '',
        seriesHint: effectiveSeries,
        signatureTags: sigSet.slice(0, 12),
        sources: [...sources],
        candidates: [...candMap.values()].slice(0, 12),
    };
}

export async function extractVisualTagsWithLLM(win, {
    mode = 'scene',
    characterName = '',
    description = '',
    personality = '',
    scenario = '',
    firstMes = '',
    worldbookText = '',
    messageText = '',
    recentContext = '',
    anchorTags = '',
    characterAppearanceHint = '',
    availableLoras = [],
    useAnima = false,
    storyboardMode = 'single',
    maxShots = 3,
    signal = null,
} = {}) {
    const ctx = getCtx(win);
    if (!ctx) {
        throw new Error('当前酒馆上下文不支持 LLM 提示词提炼');
    }

    const loraHint = Array.isArray(availableLoras) && availableLoras.length > 0
        ? `\nAvailable local LoRAs (only pick clearly matching character/style ones if relevant, otherwise empty): ${availableLoras.slice(0, 60).join(', ')}`
        : '';

    if (mode === 'character') {
        let booruMatch = await lookupCharacterBooruTags(win, {
            characterName,
            description,
            worldbookText,
            signal,
        }).catch(() => null);

        const booruHint = booruMatch?.matched
            ? `\nVerified Rule34/Danbooru Reference: character="${booruMatch.characterPromptTag}"${booruMatch.seriesPromptTag ? `, series="${booruMatch.seriesPromptTag}"` : ''}, signature_traits="${booruMatch.signatureTags.join(', ')}"`
            : '';

        const systemPrompt = `You are a senior Danbooru / Rule34 / IllustriousXL / Anima tag prompt engineer.
Analyze the character card data and identify the canonical anime/game IP character if applicable, plus pure visual traits in English Danbooru tag format.
Return strictly a valid JSON object (no markdown fences, no commentary) with these keys:
{
  "characterNameEn": "canonical English character name for Booru lookup if known IP (e.g. Ahri), else empty string",
  "seriesNameEn": "canonical English franchise/game/anime name if known IP (e.g. League of Legends), else empty string",
  "canonicalCharacterTags": "exact Danbooru/Rule34 character and series tags in exact underscore format WITHOUT backslash escaping (e.g. ahri_(league_of_legends), caitlyn_(league_of_legends), league_of_legends), or empty string if original character",
  "appearanceTags": "subject count (e.g. 1girl, solo), canonical character/series tags, race/ears/horns/tails/wings, hair length/color/style, eye color/pupil/markings, body traits",
  "outfitTags": "detailed clothing/skin outfit, accessories, footwear, weapons or iconic props",
  "poseSceneTags": "expressive portrait pose, framing (e.g. cowboy shot or upper body), atmospheric background, dramatic lighting",
  "suggestedLoras": ["exact lora name from available list if clearly matching, else empty array"]
}
Rules:
- NEVER omit canonical character and franchise/copyright tags when the character belongs to a known game, anime, or novel IP (even if the card is an AU or skin variant).
- Omit non-visual personality traits, backstory, numbers, or dialogue.
- Use concise comma-separated English Danbooru/Rule34 tags.${loraHint}${booruHint}`;

        const prompt = [
            `Character Name: ${characterName}`,
            description ? `Description:\n${description.slice(0, 3500)}` : '',
            personality ? `Personality:\n${personality.slice(0, 800)}` : '',
            scenario ? `Scenario:\n${scenario.slice(0, 800)}` : '',
            firstMes ? `First Message:\n${firstMes.slice(0, 1200)}` : '',
            worldbookText ? `World Info / Visual Lore:\n${worldbookText.slice(0, 2200)}` : '',
        ].filter(Boolean).join('\n\n');

        const { text, reasoning } = await invokeVisualExtractionLLM(ctx, { systemPrompt, prompt, signal });
        const cleaned = stripThinkingBlocks(text);
        const candidates = [cleaned, text, reasoning].filter(Boolean);
        let parsed = null;
        for (const src of candidates) {
            const jsonMatch = /\{[\s\S]*"appearanceTags"[\s\S]*\}/.exec(src) || /\{[\s\S]*\}/.exec(src);
            if (!jsonMatch) continue;
            try {
                parsed = JSON.parse(jsonMatch[0]);
                break;
            } catch { /* try next candidate */ }
        }

        if (parsed) {
            const llmCharEn = String(parsed.characterNameEn || '').trim();
            const llmSeriesEn = String(parsed.seriesNameEn || '').trim();
            if ((!booruMatch || !booruMatch.matched) && llmCharEn) {
                const postMatch = await lookupCharacterBooruTags(win, {
                    query: llmCharEn,
                    seriesHint: llmSeriesEn || booruMatch?.seriesHint || '',
                    signal,
                }).catch(() => null);
                if (postMatch?.matched) booruMatch = postMatch;
            }

            const llmAppearance = String(parsed.appearanceTags || '').trim();
            const subjectMatch = /\b(1girl|1boy|2girls|2boys|multiple girls)\b/i.exec(llmAppearance);
            const subjectTags = subjectMatch ? `${subjectMatch[1].toLowerCase()}, solo` : '1girl, solo';
            const restAppearance = llmAppearance
                .split(',')
                .map(s => s.trim())
                .filter(s => s && !/^(?:1girl|1boy|solo)$/i.test(s))
                .join(', ');

            const canonicalSegment = booruMatch?.matched
                ? [booruMatch.characterPromptTag, booruMatch.seriesPromptTag].filter(Boolean).join(', ')
                : splitAndDedupeTags(String(parsed.canonicalCharacterTags || '').split(',').map(formatBooruTagForPrompt));

            const rawMergedAppearance = splitAndDedupeTags([
                subjectTags,
                canonicalSegment,
                booruMatch?.matched ? booruMatch.signatureTags.join(', ') : '',
                restAppearance,
            ]);
            const mergedAppearance = sanitizeSelfContradictoryTraits(rawMergedAppearance).join(', ');

            return {
                appearanceTags: mergedAppearance,
                outfitTags: String(parsed.outfitTags || '').trim(),
                poseSceneTags: String(parsed.poseSceneTags || '').trim(),
                suggestedLoras: Array.isArray(parsed.suggestedLoras)
                    ? parsed.suggestedLoras.map(x => String(x || '').trim()).filter(Boolean)
                    : [],
                booruMatch,
            };
        }

        if (cleaned) {
            if (looksLikeLlmRefusal(cleaned)) {
                throw new Error('模型拒绝提炼角色绘词，请更换模型或手动填写词条');
            }
            const fallbackAppearance = booruMatch?.matched
                ? splitAndDedupeTags(['1girl, solo', booruMatch.characterPromptTag, booruMatch.seriesPromptTag, booruMatch.signatureTags.join(', '), cleaned])
                : cleaned;
            return {
                appearanceTags: fallbackAppearance,
                outfitTags: '',
                poseSceneTags: 'cowboy shot, looking at viewer, cinematic lighting',
                suggestedLoras: [],
                booruMatch,
            };
        }
        throw new Error('模型仅返回思考过程，未生成结构化绘词 JSON（请调低思考强度或重试）');
    }

    const anchorHasAppearance = /\b(?:hair|eyes)\b/i.test(anchorTags);
    const anchorInstruction = anchorTags
        ? anchorHasAppearance
            ? `\n- Character already has fixed anchor tags (${anchorTags}); focus on current action, outfit/state changes, scene-specific hairstyle changes (e.g. side_braid, messy_hair), framing, and background.`
            : `\n- Partial anchor tags exist (${anchorTags}), so you MUST STILL explicitly include the character's canonical hair color, hair length/style, eye color, and distinctive physical traits along with the current action, outfit/state, framing, and background.`
        : `\n- No fixed visual anchor is saved yet: ALWAYS explicitly include the character's canonical hair color, hair length/style, eye color, and distinctive physical traits in addition to the scene, pose, and clothing state.`;

    const clampedMaxShots = Math.max(1, Math.min(4, Math.round(Number(maxShots) || 3)));
    const effSbMode = clampedMaxShots <= 1 ? 'single' : (STORYBOARD_MODES[storyboardMode] ? storyboardMode : 'single');

    const animaHybridRule = useAnima
        ? `\n- Because the active Anima (Qwen3) diffusion encoder understands spatial prose, AFTER each shot's comma-separated Danbooru tags, append a period ". " followed by ONE concise English sentence (18-32 words) explicitly clarifying spatial ownership for THAT shot (who wears what, how they are positioned, and whose hand touches which body part).`
        : '';

    const storyboardRuleBlock = effSbMode === 'single'
        ? `- Pick ONE cohesive pose from the ending or climax of the passage instead of stacking every sequential action. Never stack more than 2 hand-contact tags at opposite ends of the body; if sitting_on_lap / cuddling while holding or massaging bare feet, ALWAYS include knees_up, legs_folded, from_side so her feet are tucked up on his lap within natural arm reach.
- Keep the tag part under 42 tags. Output ONLY the single-shot prompt text, no <scene_img> wrapper, no explanation, no quotes.`
        : effSbMode === 'multi'
            ? `- Decompose this passage into 2 to ${clampedMaxShots} complementary cinematic storyboard shots separated by "\n||\n".
- Format EVERY shot strictly as:
  [简短中文镜头标题 | landscape或portrait | anchor或focus或cutaway] comma-separated English Danbooru tags${useAnima ? '. Concise English spatial sentence.' : ''}
- Choose the best directorial split for the passage:
  1) Cross-space / POV Cutaway (e.g. someone watching at a window + children fighting in the street below): Shot 1 depicts the observer ([窗边俯视 | portrait | anchor] ...); Shot 2 depicts what they see ([街巷打斗 | landscape | cutaway] 3boys, multiple_boys, children, fighting, from_above, street...). Use "cutaway" whenever the main heroine is NOT inside that shot and write complete standalone subject/scene tags!
  2) Intimate / Multi-Action Scene (e.g. indoor cuddling, kissing, undressing, foot warming, love scene, or multi-beat combat): vary camera angles and focal distances across shots — Shot 1 medium-wide establishing pose ([壁炉横坐相拥 | landscape | anchor] ...), Shot 2 distinct angle / emotional expression close-up ([微醺仰视特写 | portrait | anchor] close-up, from_above, looking_up, watery_eyes, blush, parted_lips...), Shot 3 sensory touch or action close-up ([掌心暖足特写 | landscape | focus] close-up, foot_focus, bare_feet, soles, five_toes, large_male_hand, holding_foot, foot_massage...). Use "focus" when zooming tightly onto hands/feet/body contact with no head in frame!
- Keep each shot's tag part concise (22-38 tags per shot), physically coherent, with NO <scene_img> wrapper, NO numbering prose, and NO quotes.`
            : `- Smart Storyboard Mode (1 to ${clampedMaxShots} shots):
  * If the passage is a simple single-location conversation or static moment, output just ONE single-shot tag line (no header needed).
  * If the passage depicts EITHER (a) a cross-space / POV cutaway (e.g. watching out a window while kids fight downstairs, indoor listener + outdoor commotion) OR (b) a rich multi-beat intimate / romantic / combat sequence with distinct angles and tactile actions, split into 2 to ${clampedMaxShots} shots separated by "\n||\n", each formatted as:
    [简短中文镜头标题 | landscape或portrait | anchor或focus或cutaway] comma-separated English Danbooru tags${useAnima ? '. Concise English spatial sentence.' : ''}
  * Role flags: "anchor" = main heroine visible; "focus" = tight body-part/touch close-up without head (e.g. close-up, foot_focus, holding_foot); "cutaway" = main heroine NOT in frame (e.g. kids fighting in street below, distant event, male solo shot — write full standalone tags).
- Output ONLY the prompt text (1 shot or "||"-separated shots), no <scene_img> wrapper, no commentary, no quotes.`;

    const systemPrompt = `You are a Stable Diffusion / IllustriousXL / Anima visual storyboard director for roleplay chats.
Convert the latest story message into high-precision English Danbooru/Rule34 visual prompt(s).
Rules:
- Put subject count first in every character shot (e.g. 1girl, solo OR 1girl, 1boy, hetero, black-haired_male, faceless_male). When an unspecified male protagonist/POV partner appears alongside a heroine, include black-haired_male, faceless_male so her hair/ear traits do not bleed onto him.
- If the main heroine belongs to a known anime or game IP and appears in an "anchor" shot (not "cutaway" and not headless "focus"), include her canonical Danbooru/Rule34 character and franchise tags in exact underscore format WITHOUT backslash escaping (e.g. ashe_(league_of_legends), ahri_(league_of_legends), league_of_legends).
- State ONLY current outfit/undressed/barefoot state in this exact scene (e.g. blue_nightgown, silk_slip_dress, strap_slip, barefoot); NEVER include default battle armor, cape, boots, or weapons when in indoor/sleepwear/intimate attire.
- NEVER use manga/comic symbol tags like "sigh", "sweatdrop", or "anger_vein" (use realistic facial tags like parted_lips, relieved, sweat instead).
- In vehicle cabin scenes where the male protagonist drives and the heroine sits in the passenger seat, NEVER tag generic "driving" or "steering_wheel" onto a 1girl-focused shot; use "car_interior, passenger_seat, seatbelt" and explicitly state left-hand drive spatial separation. In action/outbreak cutaways, faithfully preserve specific antagonist uniforms, bloodstains, held weapons/tools (e.g. blood_splatter, bolt_cutters, metal_chain), crashed vehicles, and distant smoke plumes instead of generic "quiet_street".
${storyboardRuleBlock}${anchorInstruction}${animaHybridRule}`;

    const rawMsg = cleanStoryTextForVisualExtraction(messageText);
    let trimmedMsg = rawMsg;
    if (rawMsg.length > 4200) {
        const midStart = Math.max(1400, Math.floor(rawMsg.length / 2) - 700);
        trimmedMsg = `${rawMsg.slice(0, 1400)}\n...\n${rawMsg.slice(midStart, midStart + 1400)}\n...\n${rawMsg.slice(-1400)}`;
    }

    const prompt = [
        characterName ? `Character: ${characterName}` : '',
        characterAppearanceHint ? `Character Appearance Reference:\n${String(characterAppearanceHint).slice(0, 600)}` : '',
        recentContext ? `Recent Context:\n${recentContext.slice(-1200)}` : '',
        `Current Message:\n${trimmedMsg}`,
    ].filter(Boolean).join('\n\n');

    const normalizeSceneOutput = val => stripThinkingBlocks(val)
        .replace(/<\/?(?:scene_img|img_prompt)>/gi, '')
        .replace(/^["'`]+|["'`]+$/g, '')
        .trim();

    const { text, reasoning } = await invokeVisualExtractionLLM(ctx, { systemPrompt, prompt, signal });
    const cleaned = normalizeSceneOutput(text);
    if (cleaned) {
        if (looksLikeLlmRefusal(cleaned)) {
            throw new Error('模型拒绝提炼本楼画面词，已取消本次生图（可点本楼 🎨 手动输入场景词）');
        }
        return cleaned;
    }
    const tagLine = String(reasoning || '').split('\n').map(l => l.trim()).filter(l => l.includes(',')).pop();
    const cleanedReasoning = tagLine ? normalizeSceneOutput(tagLine) : '';
    if (cleanedReasoning) {
        if (looksLikeLlmRefusal(cleanedReasoning)) {
            throw new Error('模型拒绝提炼本楼画面词，已取消本次生图（可点本楼 🎨 手动输入场景词）');
        }
        return cleanedReasoning;
    }
    throw new Error('模型仅返回思考过程，未生成场景标签（请调低思考强度或重试）');
}

export async function saveComfyWorkflowsToLuker(win, visual) {
    const v = ensureVisualSettings(visual);
    const upscaler = resolveUpscalerName(v.upscaler, [], 'comfy');
    const vae = String(v.vae || 'sdxlVAE.safetensors').trim();
    const hq2Stage = buildComfyTemplateWorkflow({
        twoStage: true,
        upscaler,
        vae,
        hrDenoise: v.hrDenoise,
        hrSteps: v.hrSteps,
        scaleBy: Number(clampNum(v.hrScale / 4, 0.25, 1.0, 0.375).toFixed(4)),
    });
    const fastHq = buildComfyTemplateWorkflow({
        twoStage: false,
        upscaler,
        vae,
    });
    const jiuguanV1 = buildComfyJiuguanV1TemplateWorkflow(v);

    await postJson(win, '/api/sd/comfy/save-workflow', {
        file_name: 'Jiuguan_v1_Anima_API.json',
        workflow: JSON.stringify(jiuguanV1, null, 2),
    });
    await postJson(win, '/api/sd/comfy/save-workflow', {
        file_name: 'AIStudio_Illustrious_HQ_2Stage.json',
        workflow: JSON.stringify(hq2Stage, null, 2),
    });
    await postJson(win, '/api/sd/comfy/save-workflow', {
        file_name: 'AIStudio_Illustrious_Fast_HQ.json',
        workflow: JSON.stringify(fastHq, null, 2),
    });
    return ['Jiuguan_v1_Anima_API.json', 'AIStudio_Illustrious_HQ_2Stage.json', 'AIStudio_Illustrious_Fast_HQ.json'];
}
