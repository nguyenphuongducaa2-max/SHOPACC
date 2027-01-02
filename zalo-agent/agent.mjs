import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CONFIG_PATH = path.join(__dirname, 'config.json');
const SEEN_PATH = path.join(__dirname, 'seen.json');
const PROFILE_DIR = path.join(__dirname, 'zalo-profile');
const TMP_DIR = path.join(__dirname, 'tmp-post');

function log(msg) {
  const ts = new Date().toLocaleTimeString('vi-VN', { hour12: false });
  console.log(`[${ts}] ${msg}`);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function loadLocalConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    throw new Error(
      'Khong tim thay file config.json! Hay tai bo cai .zip tu Web Admin -> Cai dat & AI -> Zalo Agent 24/7.'
    );
  }
  const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  const serverUrl = String(raw.serverUrl || 'https://nguyenduc-lienquan.cloud.run').replace(/\/+$/, '');
  const workerSecret = String(raw.workerSecret || '').trim();
  if (!workerSecret || workerSecret.includes('PASTE_WORKER_SECRET')) {
    throw new Error('Chua co workerSecret hop le trong config.json!');
  }
  return {
    serverUrl,
    workerSecret,
    pollIntervalMs: Math.max(5000, Number(raw.pollIntervalMs) || 8000),
    groupSettleMs: Math.max(6000, Number(raw.groupSettleMs) || 12000),
  };
}

function loadSeenSet() {
  try {
    if (fs.existsSync(SEEN_PATH)) {
      const arr = JSON.parse(fs.readFileSync(SEEN_PATH, 'utf8'));
      if (Array.isArray(arr)) return new Set(arr.slice(-1500));
    }
  } catch {
    // Ignore corrupted seen file
  }
  return new Set();
}

function saveSeenSet(seenSet) {
  try {
    const arr = Array.from(seenSet).slice(-1500);
    fs.writeFileSync(SEEN_PATH, JSON.stringify(arr, null, 2), 'utf8');
  } catch {
    // Ignore disk write warning
  }
}

function normText(s) {
  return String(s || '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// So khop ten nhom khong phu thuoc dau/emoji: "đoàn thùy" == "đoàn thuỳ 💕"
function foldName(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function isChatNoiseOnly(text) {
  const t = normText(text);
  if (!t) return true;
  if (t.length <= 28 && /^(ib|inbox|check ib|con k|còn k|còn ko|con ko|đã bán|da ban|bay|done|chốt|chot|ok|up|\.+)$/i.test(t)) {
    return true;
  }
  if (/^(đã bán|bay rồi|acc đã bay|sold)\b/i.test(t) && t.length < 45) {
    return true;
  }
  return false;
}

function parseAllVietnamesePrices(input) {
  const raw = String(input || '').trim();
  if (!raw) return [];

  // Match Vietnamese price formats in order without overlapping
  const regex =
    /(?:^|[\s#\-:;|(\[])(?:(\d+)\s*(?:tr|triệu|m)\s*(\d{1,3})|(\d+(?:[.,]\d+)?)\s*(tr|triệu|m|k|nghìn|ngàn|cành)|(\d{1,3}(?:[.,]\d{3})+|\d{5,9})(?:\s*(?:đ|d|vnd))?)(?=$|[\s.,;:|)\]])/gi;

  const matches = [];
  let m;
  while ((m = regex.exec(raw)) !== null) {
    let price = 0;
    if (m[1] !== undefined && m[2] !== undefined) {
      const millions = Number(m[1]);
      const fracStr = m[2];
      price = Math.round((millions + Number(fracStr) / Math.pow(10, fracStr.length)) * 1000000);
    } else if (m[3] !== undefined && m[4] !== undefined) {
      const num = Number(m[3].replace(',', '.'));
      if (!Number.isFinite(num) || num <= 0) continue;
      const unit = m[4].toLowerCase();
      price = unit === 'tr' || unit === 'triệu' || unit === 'm' ? Math.round(num * 1000000) : Math.round(num * 1000);
    } else if (m[5] !== undefined) {
      const num = Number(m[5].replace(/[.,]/g, ''));
      if (Number.isFinite(num) && num >= 50000 && num <= 500000000) {
        price = Math.round(num);
      }
    }
    if (price >= 50000 && price <= 500000000) {
      matches.push({ price, index: m.index, end: m.index + m[0].length });
    }
  }

  // Build concise snippet for each price (text from this price up to next price)
  return matches.map((cur, idx) => {
    const start = cur.index;
    const stop = idx + 1 < matches.length ? matches[idx + 1].index : raw.length;
    const snippet = raw.slice(start, stop).replace(/^[\s#\-:;|]+/, '').trim().slice(0, 220);
    return { price: cur.price, snippet: snippet || raw.slice(0, 220) };
  });
}

function parseVietnamesePrice(input) {
  const all = parseAllVietnamesePrices(input);
  return all.length > 0 ? all[0].price : 0;
}

// Bai cua chinh shop (link web / mau dang) -> khong bao gio coi la hang nguon
function isOwnShopPost(text) {
  const t = String(text || '').toLowerCase();
  return t.includes('nguyenduc-lienquan') || t.includes('kho acc nguyễn đức') || /xem full ac tại/i.test(t);
}

// Mục 5: Bo qua tin rac / bill chuyen khoan / check uy tin truoc khi goi Gemini AI
function isJunkSourceText(text) {
  const t = String(text || '').toLowerCase();
  if (!t) return false;
  return /(chuyển\s*khoản|vietcombank|techcombank|mbbank|\bacb\b|bidv|vietinbank|tpbank|momo|check\s*scam|checkscam|giao\s*dịch\s*thành\s*công|\bbill\b|uy\s*tín\s*100|chúc\s*mừng\s*năm\s*mới|cảm\s*ơn\s*ae)/i.test(
    t
  );
}

// Mục 3: Phat hien tin bao "bay / da ban / sold" o nhom nguon
function isSoldSignalText(text) {
  const t = normText(text);
  if (!t || t.length > 55) return false;
  return /\b(đã bán|da ban|bay rồi|bay roi|acc đã bay|acc da bay|bay|sold|done|chốt rồi|chot roi)\b/i.test(t);
}

// Nguyen tac box nguon: MOI ANH la 1 Acc rieng biet, GIA nam o tin BEN DUOI anh.
// Tach rieng tung anh va ghep 1-1 voi tung gia theo dung thu tu (KHONG gop 3 anh thanh 1 Acc).
function extractPricedAccItems(blocks) {
  const paired = [];
  const openImages = [];

  for (let idx = 0; idx < blocks.length; idx++) {
    const b = blocks[idx];
    const hasImages = Array.isArray(b.images) && b.images.length > 0;
    const cleanTxt = b.text && !isChatNoiseOnly(b.text) ? b.text : '';
    const prices = cleanTxt ? parseAllVietnamesePrices(cleanTxt) : [];

    if (hasImages) {
      // Caption chua dung so gia == so anh -> ghep truc tiep 1-1
      if (prices.length === b.images.length && prices.length > 0) {
        for (let i = 0; i < b.images.length; i++) {
          paired.push({
            images: [b.images[i]],
            costPrice: prices[i].price,
            noteText: prices[i].snippet,
          });
        }
        continue;
      }

      // Neu co nhieu anh ma chua du gia trong caption -> dua tung anh vao hang cho ghep voi tin gia ben duoi
      for (const img of b.images) {
        openImages.push(img);
      }

      // Neu la 1 anh kem 1 gia ngay trong caption -> chot ngay
      if (b.images.length === 1 && prices.length > 0) {
        const img = openImages.pop();
        paired.push({
          images: [img],
          costPrice: prices[0].price,
          noteText: prices[0].snippet || cleanTxt.slice(0, 220),
        });
      }
      // Giu hang cho toi da 8 anh de tranh dinh anh cu tu nhieu tin truoc
      while (openImages.length > 8) openImages.shift();
      continue;
    }

    // Tin chu (khong co anh): gom TOAN BO cac tin gia lien tiep ben duoi cum anh
    if (openImages.length === 0) continue;
    const textPrices = [];
    let j = idx;
    while (j < blocks.length) {
      const nb = blocks[j];
      if (Array.isArray(nb.images) && nb.images.length > 0) break;
      const nTxt = nb.text && !isChatNoiseOnly(nb.text) ? nb.text : '';
      const nPrices = nTxt ? parseAllVietnamesePrices(nTxt) : [];
      for (const p of nPrices) {
        textPrices.push({ price: p.price, snippet: p.snippet || nTxt.slice(0, 220) });
      }
      j++;
    }
    idx = j - 1; // Nhay toi cuoi cum tin chu

    if (textPrices.length === 0) continue;

    // Neu chi co 1 gia ma co nhieu anh dang cho -> ghep cho anh GAN NHAT (ngay phia tren tin gia), KHONG gop cac anh
    if (textPrices.length === 1 && openImages.length > 1) {
      const nearestImg = openImages.pop();
      paired.push({
        images: [nearestImg],
        costPrice: textPrices[0].price,
        noteText: textPrices[0].snippet,
      });
    } else {
      // Neu co nhieu gia (vd: 3 anh -> 3 tin gia hoac 1 tin 3 gia) -> ghep dung thu tu FIFO (anh 1 = gia 1, anh 2 = gia 2, anh 3 = gia 3)
      for (const p of textPrices) {
        if (openImages.length === 0) break;
        const img = openImages.shift();
        paired.push({
          images: [img],
          costPrice: p.price,
          noteText: p.snippet,
        });
      }
    }
  }

  return paired;
}

function pickLatestPricedAcc(blocks) {
  const items = extractPricedAccItems(blocks);
  if (items.length > 0) {
    return { ...items[items.length - 1], totalDetected: items.length };
  }
  return null;
}

async function apiPost(cfg, routePath, payload) {
  const res = await fetch(`${cfg.serverUrl}${routePath}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.workerSecret}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

async function launchZaloBrowser() {
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  const baseOpts = {
    headless: false,
    viewport: null,
    permissions: ['clipboard-read', 'clipboard-write'],
    args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
  };

  for (const channel of ['chrome', 'msedge', null]) {
    try {
      const opts = channel ? { ...baseOpts, channel } : baseOpts;
      const context = await chromium.launchPersistentContext(PROFILE_DIR, opts);
      log(`Da mo trinh duyet (${channel || 'chromium'}) voi ho so luu dang nhap zalo-profile.`);
      return context;
    } catch {
      // Try next browser channel
    }
  }
  throw new Error('Khong the khoi dong Chrome/Edge/Chromium. Hay chay lai 1-CAI-DAT-LAN-DAU.bat.');
}

async function isZaloLoggedIn(page) {
  return page
    .evaluate(() => {
      const searchInput =
        document.querySelector('#contact-search-input') ||
        document.querySelector('input[placeholder*="Tìm kiếm"]') ||
        document.querySelector('input[placeholder*="Search"]');
      const convList =
        document.querySelector('#conversationListId') ||
        document.querySelector('.msg-item') ||
        document.querySelector('.conv-item') ||
        document.querySelector('#main-tab');
      return Boolean(searchInput || convList);
    })
    .catch(() => false);
}

async function getCurrentOpenChatTitle(page) {
  return page
    .evaluate(() => {
      const selectors = [
        'header .header-title',
        '#header .header-title',
        '[data-id*="div_Main_Header"] .truncate',
        '.chat-box-header .header-title',
        'header span.truncate',
      ];
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (el && el.textContent && el.textContent.trim().length >= 2) {
          return el.textContent.trim();
        }
      }
      return '';
    })
    .catch(() => '');
}

async function openGroupChatRaw(page, groupName) {
  const targetNorm = foldName(groupName);
  if (!targetNorm) return false;

  const currentTitle = await getCurrentOpenChatTitle(page);
  if (currentTitle && foldName(currentTitle).includes(targetNorm)) {
    return true;
  }

  // 1. Try clicking directly in left conversation sidebar
  const clickedSidebar = await page
    .evaluate((tNorm) => {
      const candidates = Array.from(
        document.querySelectorAll(
          '.conv-item, [id^="friend-item-"], [data-id*="div_TabMsg"], .msg-item, [role="listitem"]'
        )
      );
      for (const el of candidates) {
        const rect = el.getBoundingClientRect();
        if (rect.left > 420 || rect.width < 80 || rect.height < 24) continue;
        const txt = (el.textContent || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        if (txt.includes(tNorm)) {
          el.click();
          return true;
        }
      }
      return false;
    }, targetNorm)
    .catch(() => false);

  if (clickedSidebar) {
    await sleep(1200);
    return true;
  }

  // 2. Fallback: Use Zalo Web sidebar search box
  const searchLocator = page
    .locator('#contact-search-input, input[placeholder*="Tìm kiếm"], input[placeholder*="Search"]')
    .first();
  if ((await searchLocator.count()) > 0) {
    await searchLocator.click({ timeout: 3000 }).catch(() => {});
    await searchLocator.fill('');
    await sleep(250);
    await searchLocator.fill(String(groupName).replace(/[^\p{L}\p{N}\s\-]/gu, ' ').replace(/\s+/g, ' ').trim());
    await sleep(1400);

    const clickedSearch = await page
      .evaluate((tNorm) => {
        const items = Array.from(
          document.querySelectorAll(
            '.conv-item, [id^="friend-item-"], [data-id*="search"], .search-result-item, div.truncate, span.truncate'
          )
        );
        for (const el of items) {
          const rect = el.getBoundingClientRect();
          if (rect.left > 450 || rect.top < 75 || rect.height < 14) continue;
          const txt = (el.textContent || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
          if (txt.includes(tNorm)) {
            const clickable = el.closest('.conv-item, [id^="friend-item-"], [role="listitem"]') || el;
            clickable.click();
            return true;
          }
        }
        return false;
      }, targetNorm)
      .catch(() => false);

    if (clickedSearch) {
      await sleep(1400);
      return true;
    }
  }

  return false;
}

// Mo nhom va XAC MINH tieu de khung chat dung la nhom can mo (tranh gan nham ten nhom)
async function openGroupChat(page, groupName) {
  const ok = await openGroupChatRaw(page, groupName);
  if (!ok) return false;
  await sleep(600);
  const title = await getCurrentOpenChatTitle(page);
  if (title && !foldName(title).includes(foldName(groupName))) {
    log(`[!] Dang mo nham nhom "${title}" thay vi "${groupName}" -> bo qua luot nay.`);
    return false;
  }
  return true;
}

// Extract recent message blocks (text + full-res screenshots) from the open right-hand chat view
async function extractRecentChatBlocks(page) {
  return page.evaluate(async () => {
    function computeSigAndReceiptFlag(img) {
      try {
        const nw = img.naturalWidth || img.width || 0;
        const nh = img.naturalHeight || img.height || 0;
        const isExtremeTall = nw > 0 && nh > nw * 2.25;
        const c = document.createElement('canvas');
        c.width = 9;
        c.height = 8;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, 9, 8);
        const data = ctx.getImageData(0, 0, 9, 8).data;
        let bits = '';
        let brightPixels = 0;
        for (let y = 0; y < 8; y++) {
          for (let x = 0; x < 9; x++) {
            const idx = (y * 9 + x) * 4;
            const luma = data[idx] * 0.299 + data[idx + 1] * 0.587 + data[idx + 2] * 0.114;
            if (luma >= 232) brightPixels++;
            if (x < 8) {
              const idx2 = (y * 9 + x + 1) * 4;
              const luma2 = data[idx2] * 0.299 + data[idx2 + 1] * 0.587 + data[idx2 + 2] * 0.114;
              bits += luma > luma2 ? '1' : '0';
            }
          }
        }
        let hex = '';
        for (let i = 0; i < 64; i += 4) {
          hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
        }
        const isReceiptLike = isExtremeTall || brightPixels / 72 >= 0.74;
        return { sig: hex, isReceiptLike };
      } catch {
        return { sig: '', isReceiptLike: false };
      }
    }

    async function imgToBase64(img) {
      const src = img.currentSrc || img.src || '';
      if (!src || src.startsWith('data:image/svg')) return null;

      const meta = computeSigAndReceiptFlag(img);
      if (meta.isReceiptLike) {
        return { skippedReceipt: true };
      }

      try {
        const res = await fetch(src);
        if (res.ok) {
          const blob = await res.blob();
          if (blob.size >= 8000 && /^image\/(jpeg|png|webp)/i.test(blob.type)) {
            const ab = await blob.arrayBuffer();
            const bytes = new Uint8Array(ab);
            let binary = '';
            const chunk = 0x8000;
            for (let i = 0; i < bytes.length; i += chunk) {
              binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
            }
            return {
              mimeType: blob.type || 'image/jpeg',
              dataBase64: btoa(binary),
              sig: meta.sig,
            };
          }
        }
      } catch {
        // Fallback to high-quality canvas capture below
      }

      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (w < 240 || h < 140) return null;
        const scale = Math.min(1, 2560 / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
        const comma = dataUrl.indexOf(',');
        if (comma > 0) {
          return {
            mimeType: 'image/jpeg',
            dataBase64: dataUrl.slice(comma + 1),
            sig: meta.sig,
          };
        }
      } catch {
        return null;
      }
      return null;
    }

    const rawNodes = Array.from(
      document.querySelectorAll(
        '.chat-message, .msg-item, [data-id*="div_ReceivedMsg"], [data-id*="div_SentMsg"], .card'
      )
    ).filter((el) => {
      const r = el.getBoundingClientRect();
      return r.left >= 280 && r.width >= 60 && r.height >= 22;
    });

    // Deduplicate nested containers (keep outermost message bubble)
    const outerNodes = rawNodes.filter(
      (node) => !rawNodes.some((other) => other !== node && other.contains(node))
    );
    const recent = outerNodes.slice(-16);

    const results = [];
    for (const node of recent) {
      const imgs = Array.from(node.querySelectorAll('img')).filter((img) => {
        const nw = img.naturalWidth || img.width || 0;
        const nh = img.naturalHeight || img.height || 0;
        const r = img.getBoundingClientRect();
        // Exclude tiny avatars, reaction icons, and small stickers
        if (r.width < 75 && nw < 240) return false;
        if (nw < 240 || nh < 140) return false;
        const cls = `${img.className || ''} ${img.parentElement?.className || ''}`.toLowerCase();
        if (cls.includes('avatar') || cls.includes('sticker') || cls.includes('emoji')) return false;
        return true;
      });

      const quoteEl = node.querySelector('[class*="quote"], [class*="reply"]');
      const quoteText = quoteEl ? (quoteEl.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 180) : '';

      const cloned = node.cloneNode(true);
      cloned
        .querySelectorAll(
          '.card-send-time, .msg-send-time, [class*="time"], [class*="avatar"], [class*="sender"], [class*="display-name"], .message-name, [class*="link-preview"], [class*="linkPreview"], [class*="link-card"], [class*="quote"]'
        )
        .forEach((n) => n.remove());
      const cleanText = (cloned.textContent || '')
        .replace(/\b\d{1,2}:\d{2}\b/g, '')
        .replace(/\s+/g, ' ')
        .trim();

      const imgSrcKey = imgs
        .map((im) => (im.currentSrc || im.src || '').slice(-48))
        .join('|');
      const key = `${cleanText.slice(0, 120)}__${imgs.length}__${imgSrcKey}`;

      if (!cleanText && imgs.length === 0) continue;

      const encodedImages = [];
      for (const im of imgs.slice(0, 6)) {
        const enc = await imgToBase64(im);
        if (enc && !enc.skippedReceipt) encodedImages.push(enc);
      }

      results.push({
        key,
        text: cleanText,
        quoteText,
        imageCount: encodedImages.length,
        images: encodedImages,
      });
    }
    return results;
  });
}

async function executeOutgoingPostJob(page, cfg, job) {
  log(`Dang tu dong dang Ma #${job.code} vao Nhom Zalo "${job.targetGroupName}"...`);
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const localFiles = [];

  try {
    // 1. Download HD images from Cloud Run
    const urls = Array.isArray(job.imageUrls) ? job.imageUrls.slice(0, 6) : [];
    for (let i = 0; i < urls.length; i++) {
      const fullUrl = urls[i].startsWith('http') ? urls[i] : `${cfg.serverUrl}${urls[i]}`;
      const res = await fetch(fullUrl);
      if (!res.ok) continue;
      const ctype = res.headers.get('content-type') || 'image/jpeg';
      const ext = ctype.includes('png') ? 'png' : ctype.includes('webp') ? 'webp' : 'jpg';
      const filePath = path.join(TMP_DIR, `${job.code}-${i + 1}.${ext}`);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(filePath, buf);
      localFiles.push(filePath);
    }

    // 2. Open target Zalo Group
    const opened = await openGroupChat(page, job.targetGroupName);
    if (!opened) {
      throw new Error(`Khong tim thay Nhom Zalo "${job.targetGroupName}" tren nick Zalo phu.`);
    }
    await sleep(1000);

    // 3. Attach HD images
    if (localFiles.length > 0) {
      let attached = false;
      const fileInputs = page.locator('input[type="file"]');
      const inputCount = await fileInputs.count();
      for (let i = 0; i < inputCount; i++) {
        const inp = fileInputs.nth(i);
        const accept = ((await inp.getAttribute('accept')) || '').toLowerCase();
        if (!accept || accept.includes('image') || accept.includes('*')) {
          await inp.setInputFiles(localFiles);
          attached = true;
          break;
        }
      }

      if (!attached) {
        const photoBtn = page
          .locator(
            '[data-translate-title*="Gửi hình"], [title*="Gửi hình"], [data-id*="div_SendPhoto"], [icon*="Photo"]'
          )
          .first();
        if ((await photoBtn.count()) > 0) {
          const [chooser] = await Promise.all([
            page.waitForEvent('filechooser', { timeout: 5000 }),
            photoBtn.click(),
          ]);
          await chooser.setFiles(localFiles);
          attached = true;
        }
      }
      await sleep(2400);
    }

    // 4. Focus chat composer & paste multi-line post text cleanly
    const composer = page
      .locator('#richInput, #input_line_0, [contenteditable="true"]')
      .last();
    await composer.click({ timeout: 5000 });
    await sleep(300);

    const pastedOk = await page
      .evaluate(async (text) => {
        try {
          await navigator.clipboard.writeText(text);
          return true;
        } catch {
          return false;
        }
      }, job.zaloText)
      .catch(() => false);

    if (pastedOk) {
      const pasteShortcut = process.platform === 'darwin' ? 'Meta+V' : 'Control+V';
      await page.keyboard.press(pasteShortcut);
    } else {
      const lines = String(job.zaloText || '').split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (lines[i]) await page.keyboard.insertText(lines[i]);
        if (i < lines.length - 1) await page.keyboard.press('Shift+Enter');
      }
    }

    await sleep(800);
    await page.keyboard.press('Enter');
    await sleep(4500);

    await apiPost(cfg, `/api/zalo-worker/jobs/${encodeURIComponent(job.id)}/complete`, {
      ok: true,
    });
    log(`✓ Da dang thanh cong Ma #${job.code} (${localFiles.length} anh HD) vao "${job.targetGroupName}"!`);
  } catch (err) {
    log(`[!] Loi khi dang Ma #${job.code}: ${err.message}`);
    await apiPost(cfg, `/api/zalo-worker/jobs/${encodeURIComponent(job.id)}/complete`, {
      ok: false,
      errorMessage: err.message,
    }).catch(() => {});
  } finally {
    for (const f of localFiles) {
      try {
        fs.unlinkSync(f);
      } catch {
        // Ignore cleanup warning
      }
    }
  }
}

async function main() {
  const cfg = loadLocalConfig();
  const seenSet = loadSeenSet();
  const baselinedGroups = new Set();
  const soldAlertCooldown = new Map();

  log(`Ket noi may chu: ${cfg.serverUrl}`);
  const context = await launchZaloBrowser();
  const page = context.pages()[0] || (await context.newPage());

  await page.goto('https://chat.zalo.me', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(3500);

  let sourceGroups = [];
  let sourceIdx = 0;
  let lastRotateMs = 0;
  let pendingImageQueue = [];
  let currentGroup = '';
  let targetGroupName = '';

  async function emitSingleAcc(groupName, image, costPrice, noteText) {
    if (!image || !costPrice || costPrice <= 0) return;
    const cleanNote = String(noteText || '').trim().slice(0, 480);
    const hashInput = `${groupName}__${costPrice}__${image.dataBase64.slice(0, 120)}`;
    const sourceHash = crypto.createHash('sha1').update(hashInput).digest('hex');

    if (seenSet.has(`hash_${sourceHash}`)) return;
    seenSet.add(`hash_${sourceHash}`);
    saveSeenSet(seenSet);

    log(
      `-> Phat hien 1 Acc moi tu "${groupName}" (1 anh, gia nguon: ${costPrice.toLocaleString('vi-VN')}d). Dang gui AI & Telegram...`
    );

    try {
      const res = await apiPost(cfg, '/api/zalo-worker/intake', {
        sourceGroupName: groupName,
        sourceNote: cleanNote,
        costPrice,
        sourceHash,
        images: [image],
      });
      if (res.duplicate) {
        log('   (Bo qua vi Acc nay da gui truoc do)');
      } else {
        log(`✓ Da ban the duyet Ma du kien #${res.suggestedCode} ve Telegram cua ban!`);
      }
    } catch (err) {
      log(`[!] Loi gui Acc ve may chu: ${err.message}`);
    }
  }

  function pruneExpiredPendingImages(forceGroup = null) {
    const now = Date.now();
    const maxWaitMs = cfg.groupSettleMs * 4;
    const kept = [];
    let dropped = 0;
    for (const item of pendingImageQueue) {
      const expired = now - item.addedMs >= maxWaitMs;
      const wrongGroup = forceGroup && item.groupName !== forceGroup;
      if (expired || wrongGroup) {
        dropped++;
      } else {
        kept.push(item);
      }
    }
    if (dropped > 0) {
      log(`(Bo qua ${dropped} anh chua thay gia ben duoi sau thoi gian cho)`);
    }
    pendingImageQueue = kept;
  }

  // Main 24/7 loop
  while (true) {
    try {
      const loggedIn = await isZaloLoggedIn(page);
      if (!loggedIn) {
        log('👉 Hay dung NICK ZALO PHU quet ma QR tren cua so Chrome Zalo Web...');
        await apiPost(cfg, '/api/zalo-worker/poll', {
          status: 'login_required',
          note: 'Đang chờ quét mã QR đăng nhập nick Zalo phụ trên Laptop',
        }).catch(() => {});
        await sleep(5000);
        continue;
      }

      const activeNote =
        sourceGroups.length > 0
          ? `Đang canh ${sourceGroups.length} nhóm nguồn: ${sourceGroups.join(', ')}`
          : 'Đã đăng nhập Zalo Web — Chờ nhập tên Nhóm Zalo nguồn trong Web Admin';

      const pollData = await apiPost(cfg, '/api/zalo-worker/poll', {
        status: 'listening',
        note: activeNote,
      });

      if (Array.isArray(pollData.config?.sourceGroupNames)) {
        sourceGroups = pollData.config.sourceGroupNames.filter(Boolean);
      }
      if (typeof pollData.config?.targetGroupName === 'string') {
        targetGroupName = pollData.config.targetGroupName;
      }

      // 1. Execute outgoing Zalo Group post job if due
      if (pollData.job) {
        pendingImageQueue = [];
        await executeOutgoingPostJob(page, cfg, pollData.job);
        lastRotateMs = 0; // Force returning to source group right after posting
        currentGroup = ''; // Dang o nhom cua minh -> khong duoc quet
      }

      // 2. Watch wholesale source group(s)
      if (sourceGroups.length > 0) {
        if (pendingImageQueue.length === 0 && Date.now() - lastRotateMs > 24000) {
          sourceIdx = sourceIdx % sourceGroups.length;
          const targetSource = sourceGroups[sourceIdx];
          const ok = await openGroupChat(page, targetSource);
          if (ok) {
            if (currentGroup && currentGroup !== targetSource) {
              pruneExpiredPendingImages(targetSource);
            }
            currentGroup = targetSource;
            lastRotateMs = Date.now();
          } else {
            currentGroup = '';
            log(`[!] Chua mo duoc nhom nguon "${targetSource}" tren Zalo Web (kiem tra ten nhom / nick phu da vao nhom chua).`);
          }
          if (sourceGroups.length > 1) {
            sourceIdx = (sourceIdx + 1) % sourceGroups.length;
          }
        }

        // Chi quet khi chac chan dang o dung 1 nhom NGUON (khong bao gio quet nhom cua minh)
        const activeGroup = currentGroup;
        const isOwnTarget =
          activeGroup && targetGroupName && foldName(activeGroup) === foldName(targetGroupName);
        if (activeGroup && !isOwnTarget) {
          const blocks = (await extractRecentChatBlocks(page)).filter((b) => !isOwnShopPost(b.text));

          // One-tap Test Capture requested from Web Admin
          if (pollData.testCapture) {
            const pick = pickLatestPricedAcc(blocks);
            if (pick) {
              log(
                `🧪 Quet thu 1 bai tu "${activeGroup}" (tach duoc ${pick.totalDetected} acc co gia, chon acc moi nhat: 1 anh, gia nguon ${pick.costPrice.toLocaleString('vi-VN')}d)...`
              );
              await apiPost(cfg, '/api/zalo-worker/intake', {
                sourceGroupName: activeGroup,
                sourceNote: pick.noteText,
                costPrice: pick.costPrice,
                sourceHash: `test_${Date.now()}`,
                imageSig: pick.images[0]?.sig || '',
                images: pick.images.slice(0, 1),
              });
              log('✓ Da gui bai quet thu ve Telegram cua ban!');
            } else {
              log('[!] Khong thay anh Acc nao co gia ben duoi trong man hinh chat hien tai de quet thu.');
            }
          }

          if (!baselinedGroups.has(activeGroup)) {
            for (const b of blocks) {
              seenSet.add(`${activeGroup}::${b.key}`);
            }
            saveSeenSet(seenSet);
            baselinedGroups.add(activeGroup);
            log(`✓ Da bat dau canh tin nhan moi trong nhom nguon: "${activeGroup}"`);
          } else {
            for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
              const b = blocks[bIdx];
              const mKey = `${activeGroup}::${b.key}`;
              if (seenSet.has(mKey)) continue;
              seenSet.add(mKey);
              saveSeenSet(seenSet);

              const hasImages = b.images.length > 0;
              // Mục 3: Phat hien tin bao "bay / da ban / sold" o nhom nguon de nhac kiem tra kho
              if (!hasImages && isSoldSignalText(b.text)) {
                const lastAlert = soldAlertCooldown.get(activeGroup) || 0;
                if (Date.now() - lastAlert > 2 * 60 * 1000) {
                  soldAlertCooldown.set(activeGroup, Date.now());
                  log(`⚠️ Phat hien tin bao het hang o "${activeGroup}": "${b.text}"`);
                  apiPost(cfg, '/api/zalo-worker/source-sold', {
                    sourceGroupName: activeGroup,
                    messageText: b.text,
                    quoteText: b.quoteText || '',
                  }).catch(() => {});
                }
                continue;
              }
              const cleanTxt = b.text && !isChatNoiseOnly(b.text) ? b.text : '';
              const prices = cleanTxt ? parseAllVietnamesePrices(cleanTxt) : [];

              if (hasImages) {
                // Neu tin anh co caption chua dung so gia == so anh -> tach ngay 1 anh = 1 Acc
                if (prices.length === b.images.length && prices.length > 0) {
                  for (let i = 0; i < b.images.length; i++) {
                    await emitSingleAcc(activeGroup, b.images[i], prices[i].price, prices[i].snippet);
                  }
                  continue;
                }

                // Neu 1 anh kem gia ngay trong caption -> tach ngay
                if (b.images.length === 1 && prices.length > 0) {
                  await emitSingleAcc(
                    activeGroup,
                    b.images[0],
                    prices[0].price,
                    prices[0].snippet || cleanTxt
                  );
                  continue;
                }

                // Nguoc lai: dua tung anh rieng biet vao hang doi cho gia ben duoi
                const nowMs = Date.now();
                for (const im of b.images) {
                  pendingImageQueue.push({
                    groupName: activeGroup,
                    image: im,
                    addedMs: nowMs,
                  });
                }
                while (pendingImageQueue.length > 8) {
                  pendingImageQueue.shift();
                }
                continue;
              }

              // Tin chu (khong co anh): gom TOAN BO cac tin gia lien tiep ben duoi cum anh
              const groupQueue = pendingImageQueue.filter((item) => item.groupName === activeGroup);
              if (groupQueue.length === 0) continue;

              const textPrices = [];
              let j = bIdx;
              while (j < blocks.length) {
                const nb = blocks[j];
                if (Array.isArray(nb.images) && nb.images.length > 0) break;
                const nKey = `${activeGroup}::${nb.key}`;
                if (j > bIdx && seenSet.has(nKey)) break;
                if (j > bIdx) {
                  seenSet.add(nKey);
                  saveSeenSet(seenSet);
                }
                const nTxt = nb.text && !isChatNoiseOnly(nb.text) ? nb.text : '';
                const nPrices = nTxt ? parseAllVietnamesePrices(nTxt) : [];
                for (const p of nPrices) {
                  textPrices.push({ price: p.price, snippet: p.snippet || nTxt.slice(0, 220) });
                }
                j++;
              }
              bIdx = j - 1;

              if (textPrices.length === 0) continue;

              // Truong hop 1 gia nhung nhieu anh dang cho -> chi ghep cho anh GAN NHAT (ngay phia tren tin gia), KHONG gop cac anh
              if (textPrices.length === 1 && groupQueue.length > 1) {
                const nearest = groupQueue[groupQueue.length - 1];
                const rmIdx = pendingImageQueue.indexOf(nearest);
                if (rmIdx >= 0) pendingImageQueue.splice(rmIdx, 1);
                await emitSingleAcc(activeGroup, nearest.image, textPrices[0].price, textPrices[0].snippet);
              } else {
                // Truong hop co nhieu gia (vd: 3 anh -> 3 tin gia hoac 1 tin 3 gia) -> ghep dung thu tu FIFO (anh 1 = gia 1, anh 2 = gia 2, anh 3 = gia 3)
                for (const p of textPrices) {
                  const nextIdx = pendingImageQueue.findIndex((item) => item.groupName === activeGroup);
                  if (nextIdx < 0) break;
                  const [matched] = pendingImageQueue.splice(nextIdx, 1);
                  await emitSingleAcc(activeGroup, matched.image, p.price, p.snippet);
                }
              }
            }
          }
        }
      }

      if (pendingImageQueue.length > 0) {
        pruneExpiredPendingImages();
      }
    } catch (err) {
      log(`[!] Canh bao vong lap: ${err.message}`);
    }

    await sleep(cfg.pollIntervalMs);
  }
}

main().catch((err) => {
  console.error('[LOI KHOI DONG]:', err.message);
  process.exit(1);
});
