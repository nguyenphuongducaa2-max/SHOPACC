const GEMINI_KEY_STORAGE = 'khoacc_gemini_api_key';
const GEMINI_MODEL_CANDIDATES = [
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-flash-latest',
];

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getSavedGeminiKey() {
  try {
    return (window.localStorage.getItem(GEMINI_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function saveGeminiKey(key) {
  const clean = String(key || '').trim();
  try {
    if (clean) window.localStorage.setItem(GEMINI_KEY_STORAGE, clean);
    else window.localStorage.removeItem(GEMINI_KEY_STORAGE);
  } catch {
    // Ignore storage errors in restricted environments
  }
  return clean;
}

export function clearGeminiKey() {
  saveGeminiKey('');
}

/**
 * Parse Vietnamese shorthand prices:
 * "800k" -> 800000, "1tr2" -> 1200000, "1.25tr" -> 1250000, "950.000" -> 950000, "850" -> 850000
 */
export function parseVietnamesePrice(raw) {
  const input = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/đ|vnd|vnđ/g, '');
  if (!input) return 0;

  // Format like "1tr2" or "1tr25" or "2m5"
  const compactTr = input.match(/^(\d+)(?:tr|m)(\d+)$/);
  if (compactTr) {
    const millions = Number(compactTr[1]);
    const fracStr = compactTr[2].padEnd(3, '0').slice(0, 3);
    const thousands = Number(fracStr);
    return millions * 1000000 + thousands * 1000;
  }

  // Format like "1.2tr", "1,25tr", "2m"
  const decTr = input.match(/^(\d+(?:[.,]\d+)?)(?:tr|m)$/);
  if (decTr) {
    const val = Number(decTr[1].replace(',', '.'));
    return Number.isFinite(val) ? Math.round(val * 1000000) : 0;
  }

  // Format like "800k", "850.5k"
  const kMatch = input.match(/^(\d+(?:[.,]\d+)?)k$/);
  if (kMatch) {
    const val = Number(kMatch[1].replace(',', '.'));
    return Number.isFinite(val) ? Math.round(val * 1000) : 0;
  }

  // Plain numbers with thousand separators like "950.000" or "950,000" or "950000"
  const digitsOnly = input.replace(/[.,]/g, '');
  if (/^\d+$/.test(digitsOnly)) {
    const num = Number(digitsOnly);
    if (num >= 50 && num < 10000) {
      return num * 1000;
    }
    return num;
  }
  return 0;
}

export function calculateSellingPrice(costVnd, marginPct = 18, roundStep = 10000) {
  const cost = Math.max(0, Math.round(Number(costVnd) || 0));
  if (cost <= 0) return null;

  const step = Math.max(1000, Number(roundStep) || 10000);
  const rawPrice = cost * (1 + Number(marginPct) / 100);
  const sellingPrice = Math.min(500000000, Math.ceil(rawPrice / step) * step);
  const originalPrice = Math.min(500000000, Math.ceil((sellingPrice * 1.18) / step) * step);
  const profit = sellingPrice - cost;
  const effectivePct = Number(((profit / cost) * 100).toFixed(1));

  return {
    cost,
    sellingPrice,
    originalPrice,
    profit,
    effectivePct,
  };
}

function fileOrUrlToInlineBase64(source) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let objectUrl = null;

    const cleanup = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };

    img.onload = () => {
      try {
        const maxLong = 1400;
        const scale = Math.min(maxLong / Math.max(img.naturalWidth, img.naturalHeight), 1);
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);

        const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
        const base64 = dataUrl.split(',')[1] || '';
        cleanup();
        if (!base64) {
          reject(new Error('Không thể đọc dữ liệu ảnh để gửi AI.'));
          return;
        }
        resolve({ mimeType: 'image/jpeg', data: base64 });
      } catch (err) {
        cleanup();
        reject(err);
      }
    };

    img.onerror = () => {
      cleanup();
      reject(new Error('Không thể nạp ảnh để AI phân tích.'));
    };

    if (source instanceof Blob) {
      objectUrl = URL.createObjectURL(source);
      img.src = objectUrl;
    } else {
      img.src = String(source);
    }
  });
}

export async function analyzeAccountImagesWithGemini({
  apiKey,
  imageSources,
  sourceNote,
  allowedRanks,
  allowedLogins,
}) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    throw new Error('Chưa cài Gemini API Key. Hãy vào tab "Cài đặt & AI" để dán Key miễn phí từ Google AI Studio.');
  }
  if (!Array.isArray(imageSources) || imageSources.length === 0) {
    throw new Error('Hãy chọn ít nhất 1 ảnh Acc trước khi bấm AI đọc ảnh.');
  }

  const inlineParts = [];
  for (const src of imageSources.slice(0, 3)) {
    const encoded = await fileOrUrlToInlineBase64(src);
    inlineParts.push({
      inline_data: {
        mime_type: encoded.mimeType,
        data: encoded.data,
      },
    });
  }

  const prompt = [
    'Bạn là trợ lý chuyên đọc ảnh chụp màn hình game Liên Quân Mobile (Arena of Valor) cho shop bán Acc tại Việt Nam.',
    'Hãy phân tích kỹ các hình ảnh đính kèm (cộng với ghi chú từ chủ shop nếu có) và trả về DUY NHẤT một JSON object hợp lệ với đúng các trường sau:',
    '{',
    `  "rank": một giá trị duy nhất trong danh sách [${allowedRanks.map((r) => `"${r}"`).join(', ')}] (mặc định "Cao Thủ" nếu không rõ),`,
    `  "loginType": một giá trị duy nhất trong danh sách [${allowedLogins.map((l) => `"${l}"`).join(', ')}] (mặc định "Trắng thông tin" nếu ghi chú là "trắng tt" hoặc không rõ),`,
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
    contents: [
      {
        parts: [{ text: prompt }, ...inlineParts],
      },
    ],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
    },
  });

  // Thử lần lượt các model; tự chuyển model khi Google ngừng hỗ trợ hoặc máy chủ đang quá tải tạm thời (503/429).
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

    throw new Error(`Lỗi gọi Gemini AI: ${lastErr}`);
  }

  // Nếu tất cả model khả dụng đều báo quá tải tạm thời, đợi ngắn rồi thử lại 1 lượt.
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
    if (overloadedModels.length > 0) {
      throw new Error(
        `Máy chủ Gemini AI đang quá tải tạm thời (${lastErr}). Vui lòng đợi 5–10 giây rồi bấm thử lại.`
      );
    }
    throw new Error(`Lỗi gọi Gemini AI: ${lastErr || 'Không tìm thấy model khả dụng.'}`);
  }

  const rawText = (payload?.candidates?.[0]?.content?.parts || [])
    .filter((p) => typeof p?.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('')
    .trim();
  if (!rawText) {
    throw new Error('AI không trả về dữ liệu phân tích. Vui lòng thử lại.');
  }

  const jsonStr = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(jsonStr);

  const safeRank = allowedRanks.includes(parsed.rank) ? parsed.rank : 'Cao Thủ';
  const safeLogin = allowedLogins.includes(parsed.loginType) ? parsed.loginType : 'Trắng thông tin';
  const heroesCount = Math.min(200, Math.max(1, Math.round(Number(parsed.heroesCount) || 100)));
  const skinsCount = Math.min(1000, Math.max(0, Math.round(Number(parsed.skinsCount) || 150)));
  const arcanaLevel = Math.min(120, Math.max(0, Math.round(Number(parsed.arcanaLevel) || 90)));
  const winRate = Math.min(
    100,
    Math.max(0, Number((Number(parsed.winRate) || 55).toFixed(1)))
  );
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

function fmtPrice(val) {
  return `${Math.max(0, Math.round(Number(val) || 0)).toLocaleString('vi-VN')}đ`;
}

export function buildAccountDirectUrl(code, origin = window.location.origin) {
  const url = new URL(origin);
  url.searchParams.set('acc', code);
  return url.toString();
}

export function buildZaloGroupPost(acc, shopConfig, origin = window.location.origin) {
  const link = buildAccountDirectUrl(acc.code, origin);
  const skinsLine =
    Array.isArray(acc.highlightSkins) && acc.highlightSkins.length > 0
      ? `✨ Skin nổi bật: ${acc.highlightSkins.slice(0, 5).join(', ')}\n`
      : '';
  const descLine = acc.description ? `📝 ${acc.description}\n` : '';
  const oldPriceText =
    acc.originalPrice > acc.price ? ` (Giá gốc ${fmtPrice(acc.originalPrice)})` : '';

  return [
    `🔥 LÊN SÓNG ACC #${acc.code} | Rank ${acc.rank}`,
    `• ${acc.title}`,
    `• ${acc.heroesCount} Tướng | ${acc.skinsCount} Skin | Ngọc ${acc.arcanaLevel} | WR ${acc.winRate}%`,
    `• Tình trạng: ${acc.loginType}`,
    skinsLine ? skinsLine.trimEnd() : null,
    descLine ? descLine.trimEnd() : null,
    `💰 Giá chốt: ${fmtPrice(acc.price)}${oldPriceText}`,
    `📸 Xem full ảnh HD Zoom 2x: ${link}`,
    `👉 Chốt nhanh mã #${acc.code} nhắn Zalo: ${shopConfig.zaloDisplay}`,
  ]
    .filter(Boolean)
    .join('\n');
}

const ZALO_GROUP_BOX_URL = 'https://zalo.me/g/xqubxkelichrxggpfvsh';

// Giá rút gọn kiểu shop: 4.200.000 -> "4m2", 4.000.000 -> "4m", 1.250.000 -> "1m25", 850.000 -> "850k"
export function formatShortPrice(val) {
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

export function buildFacebookPost(acc, shopConfig, origin = window.location.origin) {
  const link = buildAccountDirectUrl(acc.code, origin);
  const zaloPhone = String(shopConfig.zaloDisplay || '0374173848').replace(/[^0-9]/g, '') || '0374173848';

  return [
    `⚡ MÃ #${acc.code} ⚡ - #${formatShortPrice(acc.price)}`,
    '',
    `🎮 Thông số chi tiết:`,
    `- Bậc Rank: ${acc.rank} (Tỉ lệ thắng ${acc.winRate}%)`,
    `- Sở hữu: ${acc.heroesCount} Tướng • ${acc.skinsCount} Trang phục`,
    '',
    `🔎 Soi full ảnh HD sắc nét tại: ${link}`,
    `🔎 Box Zalo: ${ZALO_GROUP_BOX_URL}`,
    `📩 Zalo ${zaloPhone}`,
    '',
    '#LienQuanMobile #KhoAccNguyenDuc #AccLienQuan',
  ].join('\n');
}
