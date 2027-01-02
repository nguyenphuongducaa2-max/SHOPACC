import crypto from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';

const BOT_CONFIG_DOC = 'telegram';
const ZALO_GROUP_BOX_URL = 'https://zalo.me/g/xqubxkelichrxggpfvsh';
const ALLOWED_RANKS = [
  'Đồng',
  'Bạc',
  'Vàng',
  'Bạch Kim',
  'Kim Cương',
  'Tinh Anh',
  'Cao Thủ',
  'Chiến Tướng',
  'Thách Đấu',
];
const ALLOWED_LOGINS = ['Trắng thông tin', 'Garena sạch', 'Facebook sạch'];
const GEMINI_MODEL_CANDIDATES = [
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-flash-latest',
];

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fmtPrice(val) {
  return `${Math.max(0, Math.round(Number(val) || 0)).toLocaleString('vi-VN')}đ`;
}

function formatShortPrice(val) {
  const p = Math.max(0, Math.round(Number(val) || 0));
  if (p >= 1000000) {
    const millions = Math.floor(p / 1000000);
    const rest = String(p % 1000000).padStart(6, '0').replace(/0+$/, '');
    return `${millions}m${rest}`;
  }
  if (p >= 1000 && p % 1000 === 0) {
    return `${p / 1000}k`;
  }
  return fmtPrice(p);
}

export function parseVietnamesePrice(input) {
  const raw = String(input || '').trim().toLowerCase();
  if (!raw) return 0;

  // Match shorthand like "3m5", "1tr2", "1.25tr", "800k", "1,5m", "950.000", "3500000"
  const mShorthand = raw.match(/(?:^|\s)(\d+)\s*(?:tr|triệu|m)\s*(\d{1,3})(?=\s|$|[^\d])/i);
  if (mShorthand) {
    const millions = Number(mShorthand[1]);
    const fracStr = mShorthand[2];
    const frac = Number(fracStr) / Math.pow(10, fracStr.length);
    return Math.round((millions + frac) * 1000000);
  }

  const mDecimal = raw.match(/(?:^|\s)(\d+(?:[.,]\d+)?)\s*(tr|triệu|m|k|nghìn|ngàn|cành)(?=\s|$|[^\d])/i);
  if (mDecimal) {
    const num = Number(mDecimal[1].replace(',', '.'));
    if (!Number.isFinite(num) || num <= 0) return 0;
    const unit = mDecimal[2].toLowerCase();
    if (unit === 'tr' || unit === 'triệu' || unit === 'm') {
      return Math.round(num * 1000000);
    }
    return Math.round(num * 1000);
  }

  const plainDigits = raw.match(/(?:^|\s)(\d{1,3}(?:[.,]\d{3})+|\d{3,9})(?:\s*(?:đ|d|vnd))?(?=\s|$)/i);
  if (plainDigits) {
    const num = Number(plainDigits[1].replace(/[.,]/g, ''));
    if (!Number.isFinite(num) || num <= 0) return 0;
    if (num < 10000) return Math.round(num * 1000);
    return Math.round(num);
  }

  return 0;
}

function calculateSellingPrice(costPrice, marginPercent, roundStep = 10000) {
  const cost = Math.max(0, Math.round(Number(costPrice) || 0));
  if (cost <= 0) return { costPrice: 0, sellPrice: 0, originalPrice: 0, profit: 0 };

  const margin = Math.max(0, Math.min(200, Number(marginPercent) || 0));
  const step = [1000, 10000, 50000].includes(Number(roundStep)) ? Number(roundStep) : 10000;
  const rawSell = cost * (1 + margin / 100);
  const sellPrice = Math.min(500000000, Math.ceil(rawSell / step) * step);
  const rawAnchor = sellPrice * 1.18;
  const originalPrice = Math.min(500000000, Math.ceil(rawAnchor / step) * step);

  return {
    costPrice: cost,
    sellPrice,
    originalPrice,
    profit: sellPrice - cost,
  };
}

function buildDirectUrl(code, publicOrigin) {
  const base = String(publicOrigin || 'https://nguyenduc-lienquan.cloud.run').replace(/\/+$/, '');
  return `${base}/?acc=${encodeURIComponent(code)}`;
}

function buildFacebookPost(acc, shopConfig, publicOrigin) {
  const baseUrl = String(publicOrigin || 'https://nguyenduc-lienquan.cloud.run').replace(/\/+$/, '');
  const digits = String(shopConfig.zaloDisplay || '0374173848').replace(/[^0-9]/g, '') || '0374173848';
  const zaloPhone = digits.length === 10 ? `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}` : digits;

  return [
    `#${acc.code} ⚡ - #${formatShortPrice(acc.price)} - ⚡${acc.skinsCount} Skin`,
    '',
    `🔎 Xem Full kho acc: ${baseUrl}`,
    `🔎 Box Zalo: ${ZALO_GROUP_BOX_URL}`,
    `📩 SDT / Zalo ${zaloPhone}`,
  ].join('\n');
}

export function buildZaloGroupPost(acc, shopConfig, publicOrigin) {
  const codeDisplay = String(acc.code || '').replace(/-/g, ' ').trim();
  return `#${codeDisplay}: ${formatShortPrice(acc.price)}`;
}

// Compute Hamming distance between two 64-bit hex dHash signatures (16 hex chars)
export function hammingDistanceHex(hexA, hexB) {
  const a = String(hexA || '').trim().toLowerCase();
  const b = String(hexB || '').trim().toLowerCase();
  if (!/^[0-9a-f]{16}$/.test(a) || !/^[0-9a-f]{16}$/.test(b)) return 999;
  let dist = 0;
  for (let i = 0; i < 16; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) {
      dist += x & 1;
      x >>= 1;
    }
  }
  return dist;
}

export function isJunkSourceText(text) {
  const t = String(text || '').toLowerCase();
  if (!t) return false;
  return /(chuyển\s*khoản|vietcombank|techcombank|mbbank|\bacb\b|bidv|vietinbank|tpbank|momo|check\s*scam|checkscam|giao\s*dịch\s*thành\s*công|\bbill\b|uy\s*tín\s*100|chúc\s*mừng\s*năm\s*mới|cảm\s*ơn\s*ae)/i.test(
    t
  );
}

function generateShortCode() {
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function maskChatId(chatId) {
  const s = String(chatId || '');
  if (s.length <= 4) return s;
  return `${s.slice(0, 2)}***${s.slice(-3)}`;
}

async function telegramApi(botToken, method, payload = {}) {
  const res = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.description || `Telegram API ${method} HTTP ${res.status}`);
  }
  return data.result;
}

async function downloadTelegramFile(botToken, fileId) {
  const fileMeta = await telegramApi(botToken, 'getFile', { file_id: fileId });
  if (!fileMeta?.file_path) {
    throw new Error('Không lấy được đường dẫn ảnh từ Telegram.');
  }
  const fileUrl = `https://api.telegram.org/file/bot${botToken}/${fileMeta.file_path}`;
  const res = await fetch(fileUrl);
  if (!res.ok) {
    throw new Error(`Không tải được ảnh từ Telegram (HTTP ${res.status}).`);
  }
  const arrayBuf = await res.arrayBuffer();
  return Buffer.from(arrayBuf);
}

async function analyzeBuffersWithGemini({ apiKey, images, sourceNote }) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    throw new Error('Chưa cài Gemini API Key cho Bot trong Web Admin → Cài đặt & AI.');
  }
  if (!Array.isArray(images) || images.length === 0) {
    throw new Error('Chưa có ảnh nào để AI phân tích.');
  }

  const inlineParts = images.slice(0, 3).map((item) => ({
    inline_data: {
      mime_type: item.mimeType || 'image/jpeg',
      data: item.buffer.toString('base64'),
    },
  }));

  const prompt = [
    'Bạn là trợ lý chuyên đọc ảnh chụp màn hình game Liên Quân Mobile (Arena of Valor) cho shop bán Acc tại Việt Nam.',
    'Hãy phân tích kỹ các hình ảnh đính kèm (cộng với ghi chú từ chủ shop nếu có) và trả về DUY NHẤT một JSON object hợp lệ với đúng các trường sau:',
    '{',
    `  "rank": một giá trị duy nhất trong danh sách [${ALLOWED_RANKS.map((r) => `"${r}"`).join(', ')}] (mặc định "Cao Thủ" nếu không rõ),`,
    `  "loginType": một giá trị duy nhất trong danh sách [${ALLOWED_LOGINS.map((l) => `"${l}"`).join(', ')}] (mặc định "Trắng thông tin" nếu ghi chú là "trắng tt" hoặc không rõ),`,
    '  "heroesCount": số nguyên số Tướng (1..200, ước lượng hợp lý nếu ảnh không hiển thị số chính xác),',
    '  "skinsCount": số nguyên số Trang phục / Skin (0..1000),',
    '  "arcanaLevel": số nguyên cấp bảng ngọc (0..120, mặc định 90 nếu thấy nhiều tướng/skin),',
    '  "winRate": số thập phân tỉ lệ thắng % (0..100, mặc định 55 nếu ảnh không rõ),',
    '  "title": tiêu đề bán Acc ngắn gọn hấp dẫn bằng tiếng Việt (tối đa 110 ký tự, nêu bật số tướng/skin hoặc dòng skin nổi bật),',
    '  "highlightSkins": mảng tối đa 6 tên Skin hiếm/đẹp nổi bật nhìn thấy trong ảnh hoặc ghi chú (nếu không chắc chắn tên skin cụ thể, trả về mảng rỗng []),',
    '  "description": mô tả ngắn gọn 2-3 câu bằng tiếng Việt về điểm mạnh của acc (tối đa 350 ký tự).',
    '}',
    sourceNote ? `Ghi chú bổ sung từ nguồn tổng: "${sourceNote}"` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const requestBody = JSON.stringify({
    contents: [{ parts: [{ text: prompt }, ...inlineParts] }],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
    },
  });

  const callModel = async (model) => {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cleanKey,
      },
      body: requestBody,
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  };

  const queue = [...GEMINI_MODEL_CANDIDATES];
  const tried = new Set();
  const overloadedModels = [];
  let payload = null;
  let lastErr = '';

  while (queue.length > 0) {
    const model = queue.shift();
    if (tried.has(model)) continue;
    tried.add(model);

    const { ok, status, data } = await callModel(model);
    if (ok) {
      payload = data;
      break;
    }

    lastErr = data?.error?.message || `HTTP ${status}`;
    const isModelUnavailable =
      status === 404 ||
      /no longer available|not found|is not supported|deprecated|update your code to use/i.test(lastErr);
    const isTransientOverload =
      status === 429 ||
      status === 500 ||
      status === 503 ||
      /high demand|overloaded|unavailable|try again later|temporarily/i.test(lastErr);

    if (isModelUnavailable) {
      const suggested = lastErr.match(/models\/([a-z0-9.\-]+)/gi) || [];
      for (const s of suggested) {
        const name = s.replace(/^models\//i, '').replace(/[.\-]+$/, '');
        if (name && !tried.has(name)) queue.unshift(name);
      }
      continue;
    }
    if (isTransientOverload) {
      overloadedModels.push(model);
      continue;
    }
    throw new Error(`Lỗi Gemini AI: ${lastErr}`);
  }

  if (!payload && overloadedModels.length > 0) {
    await waitMs(1800);
    for (const model of overloadedModels.slice(0, 2)) {
      const { ok, status, data } = await callModel(model);
      if (ok) {
        payload = data;
        break;
      }
      lastErr = data?.error?.message || `HTTP ${status}`;
    }
  }

  if (!payload) {
    throw new Error(`Gemini AI đang bận (${lastErr || 'không khả dụng'}). Vui lòng thử lại sau vài giây.`);
  }

  const rawText = (payload?.candidates?.[0]?.content?.parts || [])
    .filter((p) => typeof p?.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('')
    .trim();
  if (!rawText) {
    throw new Error('AI không trả về dữ liệu phân tích.');
  }

  const jsonStr = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(jsonStr);

  const safeRank = ALLOWED_RANKS.includes(parsed.rank) ? parsed.rank : 'Cao Thủ';
  const safeLogin = ALLOWED_LOGINS.includes(parsed.loginType) ? parsed.loginType : 'Trắng thông tin';
  const heroesCount = Math.min(200, Math.max(1, Math.round(Number(parsed.heroesCount) || 100)));
  const skinsCount = Math.min(1000, Math.max(0, Math.round(Number(parsed.skinsCount) || 150)));
  const arcanaLevel = Math.min(120, Math.max(0, Math.round(Number(parsed.arcanaLevel) || 90)));
  const rawWin = Number(parsed.winRate);
  const winRate = Number.isFinite(rawWin) ? Math.min(100, Math.max(0, Number(rawWin.toFixed(1)))) : 55;
  const highlightSkins = Array.isArray(parsed.highlightSkins)
    ? parsed.highlightSkins
        .map((s) => String(s || '').trim())
        .filter((s) => s.length >= 2 && s.length <= 80)
        .slice(0, 10)
    : [];
  const title = String(parsed.title || `Acc Rank ${safeRank} • ${heroesCount} Tướng • ${skinsCount} Skin`)
    .trim()
    .slice(0, 140);
  const description = String(parsed.description || '').trim().slice(0, 2000);

  return {
    rank: safeRank,
    loginType: safeLogin,
    heroesCount,
    skinsCount,
    arcanaLevel,
    winRate,
    highlightSkins,
    title,
    description,
  };
}

export function registerTelegramBotRoutes({
  app,
  adminDb,
  verifyAdminRequest,
  saveImageBuffer,
  loadImageEntry,
  defaultShopConfig,
}) {
  const configRef = adminDb.collection('bot_config').doc(BOT_CONFIG_DOC);

  function getPublicOrigin(req) {
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').trim();
    if (host && !host.startsWith('localhost') && !host.startsWith('127.0.0.1')) {
      return `https://${host}`;
    }
    return 'https://nguyenduc-lienquan.cloud.run';
  }

  async function readBotConfig() {
    const snap = await configRef.get();
    return snap.exists ? snap.data() || {} : {};
  }

  function toPublicBotStatus(cfg, publicOrigin) {
    return {
      configured: Boolean(cfg.botToken),
      botUsername: cfg.botUsername || '',
      hasGeminiKey: Boolean(cfg.geminiApiKey),
      ownerPaired: Boolean(cfg.ownerChatId),
      ownerName: cfg.ownerName || '',
      ownerChatIdMasked: cfg.ownerChatId ? maskChatId(cfg.ownerChatId) : '',
      linkCode: cfg.linkCode || '',
      defaultRoundStep: Number(cfg.defaultRoundStep) || 10000,
      webhookUrl: `${publicOrigin}/api/telegram/webhook`,
    };
  }

  async function getShopConfig() {
    const snap = await adminDb.collection('shop_config').doc('main').get();
    if (!snap.exists) return { ...defaultShopConfig };
    const data = snap.data() || {};
    return {
      ...defaultShopConfig,
      ...data,
    };
  }

  async function generateNextAccountCode() {
    const snap = await adminDb.collection('accounts').get();
    let maxNum = 0;
    const existing = new Set();
    snap.forEach((docSnap) => {
      const code = String(docSnap.data()?.code || '').toUpperCase();
      existing.add(code);
      const m = code.match(/^LQ-(\d+)$/);
      if (m) {
        const n = Number(m[1]);
        if (n < 1000 && n > maxNum) maxNum = n;
      }
    });
    let nextNum = maxNum + 1;
    let candidate = `LQ-${String(nextNum).padStart(2, '0')}`;
    while (existing.has(candidate)) {
      nextNum += 1;
      candidate = `LQ-${String(nextNum).padStart(2, '0')}`;
    }
    return candidate;
  }

  const workerConfigRef = adminDb.collection('bot_config').doc('zalo_worker');

  async function readWorkerConfig() {
    const snap = await workerConfigRef.get();
    return snap.exists ? snap.data() || {} : {};
  }

  async function enqueueZaloGroupPost({ accountId = '', accountDoc, publicOrigin }) {
    const wCfg = await readWorkerConfig();
    const targetGroupName = String(wCfg.targetGroupName || '').trim();
    if (!targetGroupName || !wCfg.workerSecret) {
      return { queued: false, reason: 'not_configured' };
    }

    const minDelay = Math.max(30, Math.min(900, Number(wCfg.minDelaySec) || 75));
    const maxDelay = Math.max(minDelay + 15, Math.min(1200, Number(wCfg.maxDelaySec) || 165));
    const randomGapMs =
      (minDelay + Math.floor(Math.random() * (maxDelay - minDelay + 1))) * 1000;

    // Anti-spam pacing: check latest queued/posted job time
    let baseMs = Date.now();
    let hasRecentOrPending = false;
    const recentSnap = await adminDb
      .collection('zalo_post_queue')
      .orderBy('scheduledAt', 'desc')
      .limit(1)
      .get()
      .catch(() => null);

    if (recentSnap && !recentSnap.empty) {
      const lastJob = recentSnap.docs[0].data() || {};
      const lastSchedMs = lastJob.scheduledAt?.toMillis?.() || 0;
      if (lastSchedMs > Date.now() - minDelay * 1000) {
        hasRecentOrPending = true;
        baseMs = Math.max(Date.now(), lastSchedMs);
      }
    }

    const scheduledMs = hasRecentOrPending ? baseMs + randomGapMs : Date.now() + 6000;
    const waitSec = Math.max(5, Math.round((scheduledMs - Date.now()) / 1000));

    const shopConfig = await getShopConfig();
    const zaloText = buildZaloGroupPost(accountDoc, shopConfig, publicOrigin);
    const imageUrls = [accountDoc.coverImage, ...(accountDoc.galleryImages || [])]
      .filter(Boolean)
      .slice(0, 6);
    const nowTs = Timestamp.now();

    const jobRef = await adminDb.collection('zalo_post_queue').add({
      accountId: String(accountId || ''),
      code: accountDoc.code,
      targetGroupName,
      zaloText,
      imageUrls,
      status: 'pending',
      scheduledAt: Timestamp.fromMillis(scheduledMs),
      errorMessage: '',
      createdAt: nowTs,
      updatedAt: nowTs,
    });

    return {
      queued: true,
      jobId: jobRef.id,
      targetGroupName,
      waitSec,
    };
  }

  async function sendApprovalCard(botToken, chatId, draftId, draft, roundStep, publicOrigin) {
    const ai = draft.aiData || {};
    const cost = Number(draft.costPrice) || 0;
    const p15 = calculateSellingPrice(cost, 15, roundStep);
    const p18 = calculateSellingPrice(cost, 18, roundStep);
    const p20 = calculateSellingPrice(cost, 20, roundStep);
    const dId = String(draftId || chatId);

    const originHeader =
      draft.sourceOrigin === 'zalo_source'
        ? `📡 TỰ ĐỘNG BẮT TỪ ZALO NGUỒN${draft.sourceGroupName ? ` [${draft.sourceGroupName}]` : ''}`
        : `🤖 AI ĐÃ ĐỌC XONG (${(draft.imageUrls || []).length} ảnh HD)`;

    const lines = [
      originHeader,
      `🖼️ Số ảnh HD: ${(draft.imageUrls || []).length} ảnh • Mã dự kiến: #${draft.suggestedCode}`,
      `🏆 Rank: ${ai.rank} • WR: ${ai.winRate}%`,
      `⚔️ ${ai.heroesCount} Tướng • ${ai.skinsCount} Skin • Ngọc ${ai.arcanaLevel}`,
      `🛡️ Liên kết: ${ai.loginType}`,
      `📌 ${ai.title}`,
      draft.sourceNote ? `💬 Ghi chú nguồn: "${String(draft.sourceNote).slice(0, 140)}"` : null,
      '',
      cost > 0
        ? `💵 Giá nhập nguồn: ${fmtPrice(cost)}`
        : '⚠️ Chưa rõ giá nguồn — bấm [✏️ Nhập giá bán] hoặc nhắn giá nhập (VD: 3m5 / 800k):',
    ].filter((l) => l !== null);

    const keyboard =
      cost > 0
        ? [
            [
              { text: `✅ +15% (${formatShortPrice(p15.sellPrice)})`, callback_data: `pub:${dId}:15` },
              { text: `✅ +18% (${formatShortPrice(p18.sellPrice)})`, callback_data: `pub:${dId}:18` },
              { text: `✅ +20% (${formatShortPrice(p20.sellPrice)})`, callback_data: `pub:${dId}:20` },
            ],
            [
              { text: '✏️ Nhập giá bán khác', callback_data: `cprice:${dId}` },
              { text: '❌ Bỏ qua', callback_data: `cancel:${dId}` },
            ],
          ]
        : [
            [
              { text: '✏️ Nhập giá bán trực tiếp', callback_data: `cprice:${dId}` },
              { text: '❌ Bỏ qua', callback_data: `cancel:${dId}` },
            ],
          ];

    const captionText = lines.join('\n').slice(0, 1000);
    const firstImg = Array.isArray(draft.imageUrls) && draft.imageUrls[0] ? draft.imageUrls[0] : '';

    if (draft.sourceOrigin === 'zalo_source' && firstImg && publicOrigin) {
      const photoUrl = firstImg.startsWith('http') ? firstImg : `${publicOrigin}${firstImg}`;
      const sentPhoto = await telegramApi(botToken, 'sendPhoto', {
        chat_id: chatId,
        photo: photoUrl,
        caption: captionText,
        reply_markup: { inline_keyboard: keyboard },
      }).catch(() => null);
      if (sentPhoto) return;
    }

    await telegramApi(botToken, 'sendMessage', {
      chat_id: chatId,
      text: captionText,
      reply_markup: { inline_keyboard: keyboard },
    });
  }

  async function runAnalyzeForDraft(botToken, chatId, cfg, draftId = String(chatId), publicOrigin = 'https://nguyenduc-lienquan.cloud.run') {
    const dId = String(draftId || chatId);
    const draftRef = adminDb.collection('bot_drafts').doc(dId);
    const snap = await draftRef.get();
    if (!snap.exists) {
      await telegramApi(botToken, 'sendMessage', {
        chat_id: chatId,
        text: '⚠️ Chưa có ảnh nào đang chờ xử lý. Hãy gửi 1 hoặc nhiều ảnh Acc kèm giá nhập (VD: 3m5).',
      });
      return;
    }
    const draft = snap.data() || {};
    const imageUrls = Array.isArray(draft.imageUrls) ? draft.imageUrls : [];
    if (imageUrls.length === 0) {
      await telegramApi(botToken, 'sendMessage', {
        chat_id: chatId,
        text: '⚠️ Nháp chưa có ảnh. Hãy gửi ảnh chụp Acc Liên Quân vào đây trước nhé.',
      });
      return;
    }

    await telegramApi(botToken, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});

    const buffers = [];
    for (const url of imageUrls.slice(0, 3)) {
      const id = String(url).replace(/^\/api\/images\//, '');
      const entry = await loadImageEntry(id);
      if (entry?.buffer) {
        buffers.push(entry);
      }
    }

    let aiData;
    try {
      aiData = await analyzeBuffersWithGemini({
        apiKey: cfg.geminiApiKey,
        images: buffers,
        sourceNote: draft.sourceNote || '',
      });
    } catch (err) {
      await telegramApi(botToken, 'sendMessage', {
        chat_id: chatId,
        text: `⚠️ ${err.message}\nBạn có thể bấm thử lại hoặc kiểm tra Gemini API Key trong Web Admin.`,
        reply_markup: {
          inline_keyboard: [[{ text: '🔄 Thử AI đọc lại', callback_data: `analyze:${dId}` }]],
        },
      });
      return;
    }

    const suggestedCode = draft.suggestedCode || (await generateNextAccountCode());
    const updated = {
      ...draft,
      aiData,
      suggestedCode,
      status: 'ready',
      updatedAt: Timestamp.now(),
    };
    await draftRef.set(updated, { merge: true });
    await sendApprovalCard(
      botToken,
      chatId,
      dId,
      updated,
      Number(cfg.defaultRoundStep) || 10000,
      publicOrigin
    );
  }

  async function publishDraft({
    botToken,
    chatId,
    draftId,
    draft,
    sellPrice,
    originalPrice,
    profit,
    publicOrigin,
  }) {
    const ai = draft.aiData || {};
    const imageUrls = Array.isArray(draft.imageUrls) ? draft.imageUrls : [];
    if (imageUrls.length === 0) {
      throw new Error('Không tìm thấy ảnh Acc để đăng.');
    }

    const code = await generateNextAccountCode();
    const nowTs = Timestamp.now();
    const safePrice = Math.min(500000000, Math.max(0, Math.round(Number(sellPrice) || 0)));
    const safeOrig = Math.min(
      500000000,
      Math.max(safePrice, Math.round(Number(originalPrice) || safePrice))
    );

    const accountDoc = {
      code,
      title: String(ai.title || `Acc Rank ${ai.rank || 'Cao Thủ'} • ${ai.heroesCount || 100} Tướng • ${ai.skinsCount || 150} Skin`)
        .trim()
        .slice(0, 140),
      rank: ALLOWED_RANKS.includes(ai.rank) ? ai.rank : 'Cao Thủ',
      price: safePrice,
      originalPrice: safeOrig,
      heroesCount: Math.min(200, Math.max(1, Math.round(Number(ai.heroesCount) || 100))),
      skinsCount: Math.min(1000, Math.max(0, Math.round(Number(ai.skinsCount) || 150))),
      arcanaLevel: Math.min(120, Math.max(0, Math.round(Number(ai.arcanaLevel) || 90))),
      winRate: Number.isFinite(Number(ai.winRate))
        ? Math.min(100, Math.max(0, Number(Number(ai.winRate).toFixed(1))))
        : 55,
      loginType: ALLOWED_LOGINS.includes(ai.loginType) ? ai.loginType : 'Trắng thông tin',
      status: 'available',
      featured: safePrice >= 1500000,
      highlightSkins: Array.isArray(ai.highlightSkins)
        ? ai.highlightSkins
            .map((s) => String(s || '').trim())
            .filter((s) => s.length >= 1 && s.length <= 80)
            .slice(0, 10)
        : [],
      coverImage: imageUrls[0],
      galleryImages: imageUrls.slice(1, 7),
      description: String(ai.description || '').trim().slice(0, 2000),
      ownerId: draft.sourceOrigin === 'zalo_source' ? 'zalo_agent_admin' : 'telegram_bot_admin',
      createdAt: nowTs,
      updatedAt: nowTs,
    };

    const createdRef = await adminDb.collection('accounts').add(accountDoc);
    const secretCost = Math.max(0, Math.round(Number(draft.costPrice) || 0));
    await adminDb
      .collection('account_ledger')
      .doc(createdRef.id)
      .set({
        code,
        costPrice: secretCost,
        sellPrice: safePrice,
        profit: secretCost > 0 ? safePrice - secretCost : 0,
        sourceOrigin: String(draft.sourceOrigin || 'telegram').slice(0, 32),
        sourceGroupName: String(draft.sourceGroupName || '').slice(0, 160),
        sourceNote: String(draft.sourceNote || '').slice(0, 500),
        imageSig: String(draft.imageSig || '').slice(0, 32),
        status: 'available',
        publishedAt: nowTs,
        soldAt: null,
        updatedAt: nowTs,
      })
      .catch((err) => console.error('account_ledger write error:', err));

    const dId = String(draftId || chatId);
    await adminDb.collection('bot_drafts').doc(dId).delete().catch(() => {});

    // Phase 3: Automatically enqueue outgoing Zalo group post if enabled
    const wCfg = await readWorkerConfig();
    let zaloQueueLine = '';
    if (wCfg.autoPostZaloGroup !== false && wCfg.targetGroupName && wCfg.workerSecret) {
      const qRes = await enqueueZaloGroupPost({
        accountId: createdRef.id,
        accountDoc,
        publicOrigin,
      }).catch(() => ({ queued: false }));
      if (qRes.queued) {
        zaloQueueLine = `\n📤 Nhóm Zalo "${qRes.targetGroupName}": Tự động đăng sau ~${qRes.waitSec}s (chống spam)`;
      }
    }

    const shopConfig = await getShopConfig();
    const directLink = buildDirectUrl(code, publicOrigin);
    const profitText = profit > 0 ? `\n📈 Lãi dự kiến: +${fmtPrice(profit)}` : '';

    await telegramApi(botToken, 'sendMessage', {
      chat_id: chatId,
      text: `✅ ĐÃ ĐĂNG THÀNH CÔNG MÃ #${code} LÊN WEB!\n💰 Giá bán: ${fmtPrice(safePrice)} (#${formatShortPrice(safePrice)})${profitText}${zaloQueueLine}\n🔗 Link xem ảnh HD: ${directLink}\n\n👇 Bên dưới là bài viết sẵn để Copy dán lên Facebook cá nhân (& Nhóm Zalo nếu cần):`,
    });

    // Tin nhắn 1: Mẫu Facebook cá nhân
    await telegramApi(botToken, 'sendMessage', {
      chat_id: chatId,
      text: buildFacebookPost(accountDoc, shopConfig, publicOrigin),
      disable_web_page_preview: true,
    });

    // Tin nhắn 2: Mẫu Nhóm Zalo
    await telegramApi(botToken, 'sendMessage', {
      chat_id: chatId,
      text: buildZaloGroupPost(accountDoc, shopConfig, publicOrigin),
      disable_web_page_preview: true,
    });
  }

  async function notifyTelegramOwner(messageText) {
    const cfg = await readBotConfig();
    if (!cfg.botToken || !cfg.ownerChatId) return false;
    await telegramApi(cfg.botToken, 'sendMessage', {
      chat_id: String(cfg.ownerChatId),
      text: String(messageText || '').slice(0, 3800),
      disable_web_page_preview: true,
    }).catch(() => {});
    return true;
  }

  // Phase 3+4 Bridge: Ingest wholesale Zalo account captured by Laptop Zalo Agent
  async function ingestFromZaloSource({
    sourceGroupName = '',
    sourceNote = '',
    costPrice = 0,
    imageBuffers = [],
    sourceHash = '',
    imageSig = '',
    publicOrigin = 'https://nguyenduc-lienquan.cloud.run',
  }) {
    const cfg = await readBotConfig();
    if (!cfg.botToken || !cfg.ownerChatId) {
      throw new Error('Telegram Bot chưa ghép nối với Chủ Shop (/link).');
    }
    if (!Array.isArray(imageBuffers) || imageBuffers.length === 0) {
      throw new Error('Không có ảnh nào trong gói tin từ Zalo nguồn.');
    }

    // Mục 5: Safety-net junk filter before spending Gemini quota
    if (isJunkSourceText(sourceNote)) {
      return { duplicate: false, skipped: true, reason: 'junk_text' };
    }

    if (sourceHash) {
      const dupSnap = await adminDb
        .collection('bot_drafts')
        .where('sourceHash', '==', sourceHash)
        .limit(1)
        .get();
      if (!dupSnap.empty) {
        return { duplicate: true, draftId: dupSnap.docs[0].id };
      }
    }

    const parsedCost = Number(costPrice) > 0 ? Number(costPrice) : parseVietnamesePrice(sourceNote);
    const cleanSig = /^[0-9a-f]{16}$/i.test(String(imageSig || '')) ? String(imageSig).toLowerCase() : '';
    let duplicateTip = '';

    // Mục 2: Visual perceptual duplicate detection across source groups
    if (cleanSig && !String(sourceHash || '').startsWith('test_')) {
      const [recentDrafts, recentLedger] = await Promise.all([
        adminDb.collection('bot_drafts').limit(40).get().catch(() => null),
        adminDb.collection('account_ledger').limit(60).get().catch(() => null),
      ]);
      const candidates = [];
      if (recentDrafts) {
        recentDrafts.docs.forEach((d) => candidates.push({ kind: 'draft', id: d.id, ...(d.data() || {}) }));
      }
      if (recentLedger) {
        recentLedger.docs.forEach((d) => candidates.push({ kind: 'ledger', id: d.id, ...(d.data() || {}) }));
      }

      let bestMatch = null;
      let bestDist = 999;
      for (const c of candidates) {
        if (!c.imageSig) continue;
        const dist = hammingDistanceHex(cleanSig, c.imageSig);
        if (dist <= 10 && dist < bestDist) {
          bestDist = dist;
          bestMatch = c;
        }
      }

      if (bestMatch) {
        const prevCost = Number(bestMatch.costPrice) || 0;
        const prevGroup = bestMatch.sourceGroupName || 'nhóm trước';
        const curGroup = sourceGroupName || 'nhóm mới';
        const labelCode = bestMatch.code ? `#${bestMatch.code}` : bestMatch.suggestedCode ? `#${bestMatch.suggestedCode}` : 'nháp cũ';

        if (parsedCost > 0 && prevCost > 0 && parsedCost < prevCost) {
          const diff = prevCost - parsedCost;
          duplicateTip = `⚡ TRÙNG ACC (${labelCode})! "${prevGroup}" rao ${fmtPrice(prevCost)} → "${curGroup}" rao ${fmtPrice(parsedCost)} (RẺ HƠN ${fmtPrice(diff)} — nên nhập bên này!)`;
        } else {
          if (parsedCost > 0 && prevCost > 0 && curGroup !== prevGroup) {
            const diff = Math.abs(parsedCost - prevCost);
            await notifyTelegramOwner(
              diff > 0
                ? `ℹ️ PHÁT HIỆN ACC TRÙNG (${labelCode}): "${prevGroup}" rao ${fmtPrice(prevCost)}, "${curGroup}" rao ${fmtPrice(parsedCost)} → nhập bên "${prevGroup}" rẻ hơn ${fmtPrice(diff)}! (Đã bỏ qua tạo trùng)`
                : `ℹ️ PHÁT HIỆN ACC TRÙNG (${labelCode}) giữa "${prevGroup}" và "${curGroup}" (cùng giá ${fmtPrice(prevCost)}). Đã bỏ qua tạo trùng.`
            );
          }
          return { duplicate: true, reason: 'visual_duplicate', matchedId: bestMatch.id };
        }
      }
    }

    const uploadedUrls = [];
    const geminiInputs = [];
    for (const item of imageBuffers.slice(0, 7)) {
      const saved = await saveImageBuffer(item.buffer, 'zalo_agent_admin');
      uploadedUrls.push(saved.url);
      if (geminiInputs.length < 3) {
        geminiInputs.push({ mimeType: saved.mimeType, buffer: item.buffer });
      }
    }

    let aiData = null;
    if (cfg.geminiApiKey) {
      aiData = await analyzeBuffersWithGemini({
        apiKey: cfg.geminiApiKey,
        images: geminiInputs,
        sourceNote,
      }).catch(() => null);
    }

    if (!aiData) {
      aiData = {
        rank: 'Cao Thủ',
        loginType: /garena/i.test(sourceNote)
          ? 'Garena sạch'
          : /fb|facebook/i.test(sourceNote)
          ? 'Facebook sạch'
          : 'Trắng thông tin',
        heroesCount: 110,
        skinsCount: 200,
        arcanaLevel: 90,
        winRate: 55,
        highlightSkins: [],
        title: sourceNote ? String(sourceNote).slice(0, 110) : 'Acc Liên Quân tuyển chọn',
        description: sourceNote ? String(sourceNote).slice(0, 500) : '',
      };
    }

    const draftId = `d_${crypto.randomBytes(5).toString('hex')}`;
    const suggestedCode = await generateNextAccountCode();
    const combinedNote = duplicateTip ? `${duplicateTip} | ${sourceNote}` : sourceNote;
    const draftDoc = {
      chatId: String(cfg.ownerChatId),
      mediaGroupId: '',
      sourceOrigin: 'zalo_source',
      sourceGroupName: String(sourceGroupName || '').slice(0, 160),
      sourceHash: String(sourceHash || '').slice(0, 128),
      imageSig: cleanSig,
      imageUrls: uploadedUrls,
      costPrice: parsedCost,
      sourceNote: String(combinedNote || '').slice(0, 500),
      aiData,
      suggestedCode,
      status: 'ready',
      updatedAt: Timestamp.now(),
    };

    await adminDb.collection('bot_drafts').doc(draftId).set(draftDoc);
    if (duplicateTip) {
      await notifyTelegramOwner(duplicateTip);
    }
    await sendApprovalCard(
      cfg.botToken,
      String(cfg.ownerChatId),
      draftId,
      draftDoc,
      Number(cfg.defaultRoundStep) || 10000,
      publicOrigin
    );

    return { duplicate: false, draftId, suggestedCode };
  }

  // Admin: Read current bot status (never leaks raw secrets)
  app.get('/api/admin/bot-config', async (req, res) => {
    const adminUser = await verifyAdminRequest(req, res);
    if (!adminUser) return;

    try {
      let cfg = await readBotConfig();
      if (!cfg.linkCode && !cfg.ownerChatId) {
        const linkCode = generateShortCode();
        await configRef.set({ linkCode, updatedAt: Timestamp.now() }, { merge: true });
        cfg = { ...cfg, linkCode };
      }
      res.json(toPublicBotStatus(cfg, getPublicOrigin(req)));
    } catch (err) {
      console.error('GET /api/admin/bot-config error:', err);
      res.status(500).json({ error: 'Không thể tải trạng thái Telegram Bot.' });
    }
  });

  // Admin: Save Telegram Bot Token + Gemini Key + Auto-register Webhook
  app.post('/api/admin/bot-config', async (req, res) => {
    const adminUser = await verifyAdminRequest(req, res);
    if (!adminUser) return;

    try {
      const body = req.body || {};
      const existing = await readBotConfig();
      const publicOrigin = getPublicOrigin(req);

      if (body.disconnectBot === true) {
        if (existing.botToken) {
          await telegramApi(existing.botToken, 'deleteWebhook', { drop_pending_updates: false }).catch(
            () => {}
          );
        }
        await configRef.set(
          {
            botToken: '',
            botUsername: '',
            webhookSecret: '',
            ownerChatId: '',
            ownerName: '',
            linkCode: generateShortCode(),
            updatedAt: Timestamp.now(),
          },
          { merge: true }
        );
        const fresh = await readBotConfig();
        res.json({
          ...toPublicBotStatus(fresh, publicOrigin),
          message: 'Đã ngắt kết nối Telegram Bot.',
        });
        return;
      }

      const nextToken =
        typeof body.botToken === 'string' && body.botToken.trim()
          ? body.botToken.trim()
          : existing.botToken || '';
      const nextGeminiKey =
        typeof body.geminiApiKey === 'string' && body.geminiApiKey.trim()
          ? body.geminiApiKey.trim()
          : existing.geminiApiKey || '';
      const nextRoundStep = [1000, 10000, 50000].includes(Number(body.defaultRoundStep))
        ? Number(body.defaultRoundStep)
        : Number(existing.defaultRoundStep) || 10000;

      const patch = {
        geminiApiKey: nextGeminiKey,
        defaultRoundStep: nextRoundStep,
        updatedAt: Timestamp.now(),
      };

      if (body.unpairOwner === true) {
        patch.ownerChatId = '';
        patch.ownerName = '';
        patch.linkCode = generateShortCode();
      } else if (body.regenerateLinkCode === true || (!existing.ownerChatId && !existing.linkCode)) {
        patch.linkCode = generateShortCode();
      }

      let botUsername = existing.botUsername || '';
      if (nextToken) {
        const me = await telegramApi(nextToken, 'getMe');
        botUsername = me?.username || '';
        const webhookSecret =
          existing.webhookSecret || crypto.randomBytes(24).toString('hex');
        const webhookUrl = `${publicOrigin}/api/telegram/webhook`;
        await telegramApi(nextToken, 'setWebhook', {
          url: webhookUrl,
          secret_token: webhookSecret,
          allowed_updates: ['message', 'callback_query'],
        });
        patch.botToken = nextToken;
        patch.botUsername = botUsername;
        patch.webhookSecret = webhookSecret;
      }

      await configRef.set(patch, { merge: true });
      const saved = await readBotConfig();
      res.json({
        ...toPublicBotStatus(saved, publicOrigin),
        message: nextToken
          ? `Đã kích hoạt Telegram Bot @${botUsername || 'Bot'} thành công!`
          : 'Đã lưu cấu hình Bot.',
      });
    } catch (err) {
      console.error('POST /api/admin/bot-config error:', err);
      res.status(400).json({ error: `Không thể kích hoạt Bot: ${err.message}` });
    }
  });

  // Telegram Webhook Receiver
  app.post('/api/telegram/webhook', async (req, res) => {
    try {
      const cfg = await readBotConfig();
      if (!cfg.botToken || !cfg.webhookSecret) {
        res.status(503).json({ ok: false });
        return;
      }

      const incomingSecret = String(req.headers['x-telegram-bot-api-secret-token'] || '');
      const expectedBuf = Buffer.from(cfg.webhookSecret);
      const incomingBuf = Buffer.from(incomingSecret);
      if (
        expectedBuf.length !== incomingBuf.length ||
        !crypto.timingSafeEqual(expectedBuf, incomingBuf)
      ) {
        res.status(401).json({ ok: false });
        return;
      }

      const update = req.body || {};
      const publicOrigin = getPublicOrigin(req);
      const botToken = cfg.botToken;

      // 1. Handle Inline Button Callbacks (supports both single chatId & multi-draft d_xxx IDs)
      if (update.callback_query) {
        const cq = update.callback_query;
        const chatId = String(cq.message?.chat?.id || '');
        const data = String(cq.data || '');

        await telegramApi(botToken, 'answerCallbackQuery', { callback_query_id: cq.id }).catch(
          () => {}
        );

        if (!cfg.ownerChatId || chatId !== String(cfg.ownerChatId)) {
          res.status(200).json({ ok: true });
          return;
        }

        if (data === 'cancel_draft' || data.startsWith('cancel:')) {
          const dId = data.startsWith('cancel:') ? data.slice(7) : chatId;
          await adminDb.collection('bot_drafts').doc(dId).delete().catch(() => {});
          await telegramApi(botToken, 'sendMessage', {
            chat_id: chatId,
            text: '🗑️ Đã bỏ qua / huỷ nháp Acc này.',
          });
          res.status(200).json({ ok: true });
          return;
        }

        if (data === 'analyze_now' || data.startsWith('analyze:')) {
          const dId = data.startsWith('analyze:') ? data.slice(8) : chatId;
          await runAnalyzeForDraft(botToken, chatId, cfg, dId, publicOrigin);
          res.status(200).json({ ok: true });
          return;
        }

        if (data === 'custom_price' || data.startsWith('cprice:')) {
          const dId = data.startsWith('cprice:') ? data.slice(7) : chatId;
          const draftRef = adminDb.collection('bot_drafts').doc(dId);
          const draftSnap = await draftRef.get();
          if (!draftSnap.exists) {
            await telegramApi(botToken, 'sendMessage', {
              chat_id: chatId,
              text: '⚠️ Nháp này đã được đăng hoặc đã huỷ rồi.',
            });
          } else {
            await draftRef.set(
              { status: 'awaiting_custom_price', updatedAt: Timestamp.now() },
              { merge: true }
            );
            await configRef.set({ activeCustomDraftId: dId }, { merge: true });
            const dData = draftSnap.data() || {};
            await telegramApi(botToken, 'sendMessage', {
              chat_id: chatId,
              text: `✏️ Nhập giá bán mong muốn cho Acc ${dData.suggestedCode ? `#${dData.suggestedCode}` : ''} (VD: 4m2, 950k, 1tr5) để đăng ngay lên web:`,
            });
          }
          res.status(200).json({ ok: true });
          return;
        }

        if (data.startsWith('pub:')) {
          const parts = data.split(':');
          const dId = parts.length === 3 ? parts[1] : chatId;
          const margin = Number(parts.length === 3 ? parts[2] : parts[1] || 18);
          const draftSnap = await adminDb.collection('bot_drafts').doc(dId).get();
          const draft = draftSnap.exists ? draftSnap.data() || {} : null;

          if (!draft || !draft.aiData) {
            await telegramApi(botToken, 'sendMessage', {
              chat_id: chatId,
              text: '⚠️ Nháp này đã được đăng hoặc đã huỷ trước đó.',
            });
          } else {
            const calc = calculateSellingPrice(
              draft.costPrice,
              margin,
              Number(cfg.defaultRoundStep) || 10000
            );
            await publishDraft({
              botToken,
              chatId,
              draftId: dId,
              draft,
              sellPrice: calc.sellPrice,
              originalPrice: calc.originalPrice,
              profit: calc.profit,
              publicOrigin,
            });
          }
          res.status(200).json({ ok: true });
          return;
        }

        res.status(200).json({ ok: true });
        return;
      }

      // 2. Handle Messages (Commands, Photos, Text)
      const msg = update.message;
      if (!msg || !msg.chat) {
        res.status(200).json({ ok: true });
        return;
      }

      const chatId = String(msg.chat.id);
      const text = String(msg.text || msg.caption || '').trim();
      const senderName =
        [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ') ||
        msg.from?.username ||
        'Chủ Shop';

      // Pairing flow before ownerChatId is bound
      if (!cfg.ownerChatId) {
        const linkMatch = text.match(/^\/link\s+([A-Za-z0-9]+)$/i);
        if (linkMatch && cfg.linkCode && linkMatch[1].toUpperCase() === cfg.linkCode.toUpperCase()) {
          await configRef.set(
            {
              ownerChatId: chatId,
              ownerName: senderName.slice(0, 120),
              linkCode: '',
              updatedAt: Timestamp.now(),
            },
            { merge: true }
          );
          await telegramApi(botToken, 'sendMessage', {
            chat_id: chatId,
            text: [
              `🎉 Ghép nối thành công với Chủ Shop ${senderName}!`,
              '',
              '🚀 CÁCH DÙNG NHANH TRONG 10 GIÂY:',
              '1️⃣ Laptop Zalo Agent tự bắt Acc mới từ nhóm nguồn → bắn thẻ duyệt về đây (hoặc bạn gửi trực tiếp ảnh + giá nguồn vào đây).',
              '2️⃣ Chạm 1 nút `+15%` / `+18%` / `+20%` → tự đăng lên Web + tự xếp hàng đăng vào Nhóm Zalo của bạn!',
              '3️⃣ Copy ngay bài mẫu Facebook cá nhân Bot trả về!',
              '',
              '📌 Lệnh phụ: `/list` (xem kho) • `/sold LQ-02` (đã bán) • `/giu LQ-02` (đang giữ) • `/zalo LQ-02` (đăng lại vào nhóm Zalo)',
            ].join('\n'),
          });
          res.status(200).json({ ok: true });
          return;
        }

        await telegramApi(botToken, 'sendMessage', {
          chat_id: chatId,
          text: '🔐 Bot chưa ghép nối Chủ Shop.\nHãy mở Web Admin → Cài đặt & AI → lấy mã ghép nối rồi nhắn lệnh:\n/link MÃ_GHÉP_NỐI',
        });
        res.status(200).json({ ok: true });
        return;
      }

      // Strict owner-only authorization
      if (chatId !== String(cfg.ownerChatId)) {
        await telegramApi(botToken, 'sendMessage', {
          chat_id: chatId,
          text: '⛔ Bot này chỉ dành riêng cho Chủ Shop Kho Acc Nguyễn Đức.',
        });
        res.status(200).json({ ok: true });
        return;
      }

      // Commands for paired owner
      if (/^\/(start|help)\b/i.test(text)) {
        await telegramApi(botToken, 'sendMessage', {
          chat_id: chatId,
          text: [
            '⚡ TRỢ LÝ KHO ACC NGUYỄN ĐỨC — HƯỚNG DẪN NHANH',
            '',
            '📡 Tự động Giai đoạn 3–4:',
            '• Laptop Zalo Agent tự canh 5 nhóm nguồn 24/7 → lọc rác, tách từng ảnh/giá, chống trùng xuyên nhóm → bắn duyệt về đây → tự lên Web & tự đăng Nhóm Zalo!',
            '',
            '📸 Đăng thủ công qua Telegram:',
            '• Gửi 1 hoặc nhiều ảnh kèm giá nguồn (VD: `3m5` hoặc `800k`) → bấm nút duyệt.',
            '',
            '📋 Lệnh quản lý kho & lãi/lỗ:',
            '• `/list` — Xem các Acc đang còn hàng',
            '• `/sold LQ-02` — Chuyển sang Đã bán + ghi nhận lãi',
            '• `/giu LQ-02` — Chuyển sang Đang giữ',
            '• `/con LQ-02` — Mở lại Còn hàng',
            '• `/report` — Báo cáo doanh thu & lãi ròng ngày / tuần / tháng',
            '• `/stale` — Xem acc tồn quá 3 ngày chưa bay',
            '• `/fb LQ-02` — Lấy lại mẫu copy Facebook',
            '• `/zalo LQ-02` — Đẩy Acc vào hàng đợi đăng Nhóm Zalo + lấy mẫu copy',
            '• `/cancel` — Huỷ nháp đang nhập',
          ].join('\n'),
        });
        res.status(200).json({ ok: true });
        return;
      }

      if (/^\/cancel\b/i.test(text)) {
        await adminDb.collection('bot_drafts').doc(chatId).delete().catch(() => {});
        if (cfg.activeCustomDraftId) {
          await configRef.set({ activeCustomDraftId: '' }, { merge: true }).catch(() => {});
        }
        await telegramApi(botToken, 'sendMessage', {
          chat_id: chatId,
          text: '🗑️ Đã xoá nháp hiện tại.',
        });
        res.status(200).json({ ok: true });
        return;
      }

      if (/^\/report\b/i.test(text)) {
        const [accSnap, ledgerSnap] = await Promise.all([
          adminDb.collection('accounts').limit(300).get(),
          adminDb.collection('account_ledger').limit(300).get(),
        ]);
        const ledgerById = new Map();
        ledgerSnap.docs.forEach((d) => ledgerById.set(d.id, d.data() || {}));

        const nowMs = Date.now();
        const vnStartOfDayMs = (() => {
          const d = new Date(nowMs + 7 * 3600 * 1000);
          return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - 7 * 3600 * 1000;
        })();
        const weekStartMs = nowMs - 7 * 24 * 3600 * 1000;
        const monthStartMs = nowMs - 30 * 24 * 3600 * 1000;
        const staleCutoffMs = nowMs - 3 * 24 * 3600 * 1000;

        const bucket = () => ({ soldCount: 0, revenue: 0, cost: 0, profit: 0 });
        const today = bucket();
        const week = bucket();
        const month = bucket();
        let availCount = 0;
        let staleCount = 0;

        for (const d of accSnap.docs) {
          const a = d.data() || {};
          const l = ledgerById.get(d.id) || {};
          const status = l.status || a.status || 'available';
          const createdMs = a.createdAt?.toMillis?.() || l.publishedAt?.toMillis?.() || 0;
          if (status === 'available') {
            availCount++;
            if (createdMs > 0 && createdMs <= staleCutoffMs) staleCount++;
          }
          if (status === 'sold') {
            const soldMs = l.soldAt?.toMillis?.() || a.updatedAt?.toMillis?.() || 0;
            const sellPrice = Number(l.sellPrice) || Number(a.price) || 0;
            const costPrice = Math.max(0, Number(l.costPrice) || 0);
            const profit = costPrice > 0 ? sellPrice - costPrice : 0;
            const addTo = (b) => {
              b.soldCount++;
              b.revenue += sellPrice;
              b.cost += costPrice;
              b.profit += profit;
            };
            if (soldMs >= vnStartOfDayMs) addTo(today);
            if (soldMs >= weekStartMs) addTo(week);
            if (soldMs >= monthStartMs) addTo(month);
          }
        }

        await telegramApi(botToken, 'sendMessage', {
          chat_id: chatId,
          text: [
            '📊 BÁO CÁO DOANH THU & LÃI RÒNG',
            '',
            `• Hôm nay: ${today.soldCount} acc | Thu ${fmtPrice(today.revenue)} | Lãi ${today.profit >= 0 ? '+' : ''}${fmtPrice(today.profit)}`,
            `• 7 ngày: ${week.soldCount} acc | Thu ${fmtPrice(week.revenue)} | Lãi ${week.profit >= 0 ? '+' : ''}${fmtPrice(week.profit)}`,
            `• 30 ngày: ${month.soldCount} acc | Thu ${fmtPrice(month.revenue)} | Lãi ${month.profit >= 0 ? '+' : ''}${fmtPrice(month.profit)}`,
            '',
            `📦 Tồn kho hiện tại: ${availCount} acc (${staleCount} acc > 3 ngày chưa bay)`,
            staleCount > 0 ? '👉 Gõ `/stale` để xem acc cần đẩy lại / giảm giá.' : '✅ Hàng xoay vòng tốt!',
            '💡 Giá gốc & lãi chỉ Admin mới thấy, không lộ trên web.',
          ].join('\n'),
        });
        res.status(200).json({ ok: true });
        return;
      }

      if (/^\/stale\b/i.test(text)) {
        const snap = await adminDb.collection('accounts').where('status', '==', 'available').limit(100).get();
        const nowMs = Date.now();
        const staleRows = snap.docs
          .map((d) => {
            const a = d.data() || {};
            const createdMs = a.createdAt?.toMillis?.() || nowMs;
            const ageDays = Math.floor((nowMs - createdMs) / (24 * 3600 * 1000));
            return { code: a.code, rank: a.rank, price: a.price, ageDays };
          })
          .filter((x) => x.ageDays >= 3)
          .sort((a, b) => b.ageDays - a.ageDays);

        if (staleRows.length === 0) {
          await telegramApi(botToken, 'sendMessage', {
            chat_id: chatId,
            text: '✅ Tuyệt vời! Không có acc nào tồn quá 3 ngày.',
          });
        } else {
          const lines = staleRows
            .slice(0, 20)
            .map((x) => `• #${x.code} — ${fmtPrice(x.price)} — tồn ${x.ageDays} ngày (${x.rank})`);
          await telegramApi(botToken, 'sendMessage', {
            chat_id: chatId,
            text: [
              `⏳ ACC TỒN > 3 NGÀY (${staleRows.length} acc):`,
              '',
              ...lines,
              '',
              '👉 Gõ `/zalo MÃ_ACC` để đẩy lại nhóm Zalo hoặc `/fb MÃ_ACC` lấy bài đăng Facebook.',
            ].join('\n'),
          });
        }
        res.status(200).json({ ok: true });
        return;
      }

      if (/^\/list\b/i.test(text)) {
        const snap = await adminDb
          .collection('accounts')
          .where('status', '==', 'available')
          .limit(30)
          .get();
        if (snap.empty) {
          await telegramApi(botToken, 'sendMessage', {
            chat_id: chatId,
            text: '📦 Hiện chưa có Acc nào ở trạng thái Còn hàng.',
          });
        } else {
          const rows = snap.docs
            .map((d) => d.data())
            .sort((a, b) => String(a.code).localeCompare(String(b.code)))
            .map(
              (a) =>
                `• #${a.code} — ${a.rank} — ${fmtPrice(a.price)} (#${formatShortPrice(a.price)})`
            );
          await telegramApi(botToken, 'sendMessage', {
            chat_id: chatId,
            text: `📦 KHO ĐANG CÒN HÀNG (${rows.length} Acc):\n\n${rows.join('\n')}\n\nNhắn /sold MÃ_ACC để đánh dấu đã bán.`,
          });
        }
        res.status(200).json({ ok: true });
        return;
      }

      const fbCmd = text.match(/^\/fb\s+#?([A-Za-z0-9_-]{2,24})$/i);
      if (fbCmd) {
        const code = fbCmd[1].toUpperCase();
        const snap = await adminDb.collection('accounts').where('code', '==', code).limit(1).get();
        if (snap.empty) {
          await telegramApi(botToken, 'sendMessage', {
            chat_id: chatId,
            text: `❌ Không tìm thấy Acc mã #${code} trong kho.`,
          });
        } else {
          const shopConfig = await getShopConfig();
          await telegramApi(botToken, 'sendMessage', {
            chat_id: chatId,
            text: buildFacebookPost(snap.docs[0].data(), shopConfig, publicOrigin),
            disable_web_page_preview: true,
          });
        }
        res.status(200).json({ ok: true });
        return;
      }

      const zaloPushCmd = text.match(/^\/zalo\s+#?([A-Za-z0-9_-]{2,24})$/i);
      if (zaloPushCmd) {
        const code = zaloPushCmd[1].toUpperCase();
        const snap = await adminDb.collection('accounts').where('code', '==', code).limit(1).get();
        if (snap.empty) {
          await telegramApi(botToken, 'sendMessage', {
            chat_id: chatId,
            text: `❌ Không tìm thấy Acc mã #${code} trong kho.`,
          });
        } else {
          const docSnap = snap.docs[0];
          const accountDoc = docSnap.data();
          const shopConfig = await getShopConfig();
          const qRes = await enqueueZaloGroupPost({
            accountId: docSnap.id,
            accountDoc,
            publicOrigin,
          });
          if (!qRes.queued) {
            await telegramApi(botToken, 'sendMessage', {
              chat_id: chatId,
              text: '⚠️ Chưa cấu hình Tên Nhóm Zalo nhận bài trong Web Admin → Cài đặt & AI → Zalo Agent 24/7.',
            });
          } else {
            await telegramApi(botToken, 'sendMessage', {
              chat_id: chatId,
              text: `📤 Đã xếp hàng đăng Mã #${code} vào Nhóm Zalo "${qRes.targetGroupName}" (dự kiến đăng sau ~${qRes.waitSec}s)!`,
            });
          }
          await telegramApi(botToken, 'sendMessage', {
            chat_id: chatId,
            text: buildZaloGroupPost(accountDoc, shopConfig, publicOrigin),
            disable_web_page_preview: true,
          });
        }
        res.status(200).json({ ok: true });
        return;
      }

      const statusCmd = text.match(/^\/(sold|giu|con)\s+#?([A-Za-z0-9_-]{2,24})$/i);
      if (statusCmd) {
        const action = statusCmd[1].toLowerCase();
        const code = statusCmd[2].toUpperCase();
        const nextStatus = action === 'sold' ? 'sold' : action === 'giu' ? 'reserved' : 'available';
        const label = nextStatus === 'sold' ? 'Đã bán' : nextStatus === 'reserved' ? 'Đang giữ' : 'Còn hàng';
        const snap = await adminDb.collection('accounts').where('code', '==', code).limit(1).get();
        if (snap.empty) {
          await telegramApi(botToken, 'sendMessage', {
            chat_id: chatId,
            text: `❌ Không tìm thấy Acc mã #${code} trong kho.`,
          });
        } else {
          const accSnap = snap.docs[0];
          const accData = accSnap.data() || {};
          const nowTs = Timestamp.now();
          await accSnap.ref.update({ status: nextStatus, updatedAt: nowTs });

          // Phase 4: Sync admin-only ledger & compute profit
          const ledgerRef = adminDb.collection('account_ledger').doc(accSnap.id);
          const ledgerSnap = await ledgerRef.get();
          const prevLedger = ledgerSnap.exists ? ledgerSnap.data() || {} : {};
          const costPrice = Math.max(0, Number(prevLedger.costPrice) || 0);
          const sellPrice = Math.max(0, Number(accData.price) || Number(prevLedger.sellPrice) || 0);
          const profit = costPrice > 0 ? sellPrice - costPrice : 0;

          await ledgerRef.set(
            {
              code,
              costPrice,
              sellPrice,
              profit,
              status: nextStatus,
              sourceOrigin: prevLedger.sourceOrigin || 'web_admin',
              sourceGroupName: prevLedger.sourceGroupName || '',
              sourceNote: prevLedger.sourceNote || '',
              imageSig: prevLedger.imageSig || '',
              publishedAt: prevLedger.publishedAt || accData.createdAt || nowTs,
              soldAt: nextStatus === 'sold' ? nowTs : null,
              updatedAt: nowTs,
            },
            { merge: true }
          );

          const profitLine =
            nextStatus === 'sold'
              ? costPrice > 0
                ? `\n💰 Giá bán: ${fmtPrice(sellPrice)} | Giá gốc: ${fmtPrice(costPrice)}\n📈 Lãi ròng: ${profit >= 0 ? '+' : ''}${fmtPrice(profit)}`
                : `\n💰 Giá bán: ${fmtPrice(sellPrice)}\n(Chưa có giá gốc — có thể nhập bí mật trong Web Admin → Lãi/Lỗ)`
              : '';
          const fbReminder =
            nextStatus === 'sold'
              ? `\n\n👇 Gợi ý cập nhật bài Facebook (copy nhanh):\n#${code.replace(/-/g, ' ')} — ĐÃ BÁN ✅ Cảm ơn anh em đã ủng hộ!`
              : '';

          await telegramApi(botToken, 'sendMessage', {
            chat_id: chatId,
            text: `✅ Đã chuyển Acc #${code} sang trạng thái: ${label}!${profitLine}${fbReminder}`,
          });
        }
        res.status(200).json({ ok: true });
        return;
      }

      // Photo intake (single photo or album photo)
      if (Array.isArray(msg.photo) && msg.photo.length > 0) {
        const largest = msg.photo[msg.photo.length - 1];
        const buf = await downloadTelegramFile(botToken, largest.file_id);
        const uploaded = await saveImageBuffer(buf, 'telegram_bot_admin');
        const mediaGroupId = msg.media_group_id ? String(msg.media_group_id) : '';
        const parsedCost = parseVietnamesePrice(text);

        const draftRef = adminDb.collection('bot_drafts').doc(chatId);
        const existingSnap = await draftRef.get();
        const existingDraft = existingSnap.exists ? existingSnap.data() || {} : null;

        const isSameAlbum =
          Boolean(mediaGroupId) &&
          existingDraft &&
          existingDraft.mediaGroupId === mediaGroupId &&
          existingDraft.status === 'collecting';
        const isAddingMorePhotos =
          !mediaGroupId &&
          existingDraft &&
          existingDraft.status === 'collecting' &&
          !existingDraft.aiData &&
          Date.now() - (existingDraft.updatedAt?.toMillis?.() || 0) < 90000;

        if (isSameAlbum || isAddingMorePhotos) {
          const updateData = {
            imageUrls: FieldValue.arrayUnion(uploaded.url),
            updatedAt: Timestamp.now(),
          };
          if (parsedCost > 0) updateData.costPrice = parsedCost;
          if (text) updateData.sourceNote = text.slice(0, 500);
          await draftRef.set(updateData, { merge: true });
          res.status(200).json({ ok: true });
          return;
        }

        // Start a fresh direct Telegram draft
        const newDraft = {
          chatId,
          mediaGroupId,
          sourceOrigin: 'telegram',
          imageUrls: [uploaded.url],
          costPrice: parsedCost,
          sourceNote: text.slice(0, 500),
          status: 'collecting',
          updatedAt: Timestamp.now(),
        };
        await draftRef.set(newDraft);

        if (!mediaGroupId && parsedCost > 0) {
          await runAnalyzeForDraft(botToken, chatId, cfg, chatId, publicOrigin);
          res.status(200).json({ ok: true });
          return;
        }

        const hint =
          parsedCost > 0
            ? `📸 Đã nhận ảnh HD (giá nguồn ${fmtPrice(parsedCost)}).\nĐợi ảnh tải hết (1–2 giây) rồi bấm nút bên dưới để AI đọc ảnh & tính giá:`
            : '📸 Đã nhận ảnh HD!\nBạn có thể gửi thêm ảnh, sau đó nhắn giá nhập nguồn (VD: 3m5 hoặc 800k trắng tt) hoặc bấm nút bên dưới:';
        await telegramApi(botToken, 'sendMessage', {
          chat_id: chatId,
          text: hint,
          reply_markup: {
            inline_keyboard: [
              [
                { text: '🤖 AI Đọc Ảnh & Tính Giá', callback_data: `analyze:${chatId}` },
                { text: '❌ Huỷ', callback_data: `cancel:${chatId}` },
              ],
            ],
          },
        });
        res.status(200).json({ ok: true });
        return;
      }

      // Text message while a draft exists (entering source cost or custom selling price)
      if (text) {
        const targetDraftId = cfg.activeCustomDraftId || chatId;
        const draftRef = adminDb.collection('bot_drafts').doc(targetDraftId);
        const draftSnap = await draftRef.get();
        if (draftSnap.exists) {
          const draft = draftSnap.data() || {};
          const parsedPrice = parseVietnamesePrice(text);

          if (draft.status === 'awaiting_custom_price') {
            if (parsedPrice <= 0) {
              await telegramApi(botToken, 'sendMessage', {
                chat_id: chatId,
                text: '⚠️ Giá không hợp lệ. Hãy nhập lại (VD: 4m2, 950k, 1500000).',
              });
            } else {
              const step = Number(cfg.defaultRoundStep) || 10000;
              const anchor = Math.min(500000000, Math.ceil((parsedPrice * 1.18) / step) * step);
              const profit = draft.costPrice > 0 ? parsedPrice - draft.costPrice : 0;
              if (cfg.activeCustomDraftId) {
                await configRef.set({ activeCustomDraftId: '' }, { merge: true }).catch(() => {});
              }
              await publishDraft({
                botToken,
                chatId,
                draftId: targetDraftId,
                draft,
                sellPrice: parsedPrice,
                originalPrice: anchor,
                profit,
                publicOrigin,
              });
            }
            res.status(200).json({ ok: true });
            return;
          }

          if (parsedPrice > 0) {
            const mergedNote = [draft.sourceNote, text].filter(Boolean).join(' • ').slice(0, 500);
            await draftRef.set(
              { costPrice: parsedPrice, sourceNote: mergedNote, updatedAt: Timestamp.now() },
              { merge: true }
            );
            if (draft.aiData) {
              const updatedDraft = { ...draft, costPrice: parsedPrice, sourceNote: mergedNote };
              await sendApprovalCard(
                botToken,
                chatId,
                targetDraftId,
                updatedDraft,
                Number(cfg.defaultRoundStep) || 10000,
                publicOrigin
              );
            } else {
              await runAnalyzeForDraft(botToken, chatId, cfg, targetDraftId, publicOrigin);
            }
            res.status(200).json({ ok: true });
            return;
          }
        }

        await telegramApi(botToken, 'sendMessage', {
          chat_id: chatId,
          text: '📸 Hãy gửi ảnh chụp Acc Liên Quân (kèm giá nhập VD: 3m5 hoặc 800k) hoặc bật Laptop Zalo Agent để tự bắt từ nhóm nguồn!\nGõ /help để xem tất cả lệnh.',
        });
      }

      res.status(200).json({ ok: true });
    } catch (err) {
      console.error('Telegram webhook error:', err);
      res.status(200).json({ ok: true });
    }
  });

  return {
    ingestFromZaloSource,
    enqueueZaloGroupPost,
    notifyTelegramOwner,
  };
}
