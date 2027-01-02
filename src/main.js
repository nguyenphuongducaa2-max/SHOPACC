import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './firebase.js';
import {
  analyzeAccountImagesWithGemini,
  buildAccountDirectUrl,
  buildFacebookPost,
  buildZaloGroupPost,
  calculateSellingPrice,
  clearGeminiKey,
  getSavedGeminiKey,
  parseVietnamesePrice,
  saveGeminiKey,
} from './ai-assistant.js';

// Normalize 127.0.0.1 to localhost per Firebase Auth requirements
const standaloneUrl = new URL(window.location.href);
if (standaloneUrl.hostname === '127.0.0.1') {
  standaloneUrl.hostname = 'localhost';
  window.location.replace(standaloneUrl.toString());
}

const DEFAULT_ADMIN_EMAIL = 'nguyenphuongducaa2@gmail.com';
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
const ALLOWED_STATUSES = ['available', 'reserved', 'sold'];
const STATUS_WEIGHT = { available: 0, reserved: 1, sold: 2 };

const state = {
  accounts: [],
  filteredAccounts: [],
  loaded: false,
  shopConfig: {
    shopName: 'Kho Acc Nguyễn Đức',
    tagline: 'Acc Ngon - Bổ - Rẻ - An toàn',
    zaloUrl: 'https://zalo.me/0374173848',
    zaloDisplay: '037.417.3848',
    messengerUrl: 'https://www.facebook.com/share/1CfDopH1rj/',
    messengerDisplay: 'Facebook Nguyễn Đức',
    warrantyPolicy:
      'Uy tín, tạo niềm tin. Cam kết acc như ảnh 99% (Rank và tỷ lệ thắng có thể lệch 1 chút)',
  },
  adminEmail: DEFAULT_ADMIN_EMAIL,
  user: null,
  filters: {
    status: 'all',
    search: '',
    rank: 'all',
    price: 'all',
    sort: 'smart',
  },
  activeDetailId: null,
  activeGalleryImages: [],
  activeGalleryIndex: 0,
  editorCover: '/assets/skin-cyber-gold.jpg',
  editorGallery: [],
  aiSelectedMargin: 18,
  aiLocalFiles: [],
  activeShareAccountId: null,
};

let unsubAccounts = null;
let unsubShopConfig = null;
let deepLinkHandled = false;

function formatVnd(amount) {
  return `${Math.max(0, Math.round(Number(amount) || 0)).toLocaleString('vi-VN')}đ`;
}

function statusLabel(status) {
  if (status === 'reserved') return 'Đang giữ';
  if (status === 'sold') return 'Đã bán';
  return 'Còn hàng';
}

function computeDiscountPct(price, originalPrice) {
  const p = Number(price) || 0;
  const orig = Number(originalPrice) || 0;
  if (orig <= p || orig <= 0) return 0;
  return Math.round(((orig - p) / orig) * 100);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isAdminUser(user) {
  return Boolean(user && user.email === state.adminEmail && user.emailVerified);
}

function showToast(message) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3600);
}

function buildOrderMessage(acc) {
  return `Chào ${state.shopConfig.shopName}, mình quan tâm Acc Liên Quân mã #${acc.code} (${acc.rank} • ${acc.heroesCount} Tướng • ${acc.skinsCount} Skin) giá ${formatVnd(acc.price)}. Acc này còn không ạ?`;
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

function normalizeZaloUrl(rawUrl, fallbackPhone = '0374173848') {
  const trimmed = String(rawUrl || '').trim();
  const fallbackDigits = String(fallbackPhone || '0374173848').replace(/[^0-9]/g, '') || '0374173848';
  if (!trimmed) return `https://zalo.me/${fallbackDigits}`;
  if (/^[0-9.\s+-]{8,15}$/.test(trimmed)) {
    return `https://zalo.me/${trimmed.replace(/[^0-9]/g, '')}`;
  }
  return trimmed;
}

const DEFAULT_ZALO_QR_CODE = 'e9amhnf6o206';
const DEFAULT_ZALO_PHONE = '0374173848';

function extractZaloQrCode(url) {
  const m = String(url || '').match(/\/qr\/p\/([A-Za-z0-9_-]+)/i);
  return m ? m[1] : '';
}

function extractZaloPhone(url, fallbackDisplay = DEFAULT_ZALO_PHONE) {
  const m = String(url || '').match(/zalo\.me\/([0-9]{8,15})/i);
  if (m) return m[1];
  const digits = String(fallbackDisplay || DEFAULT_ZALO_PHONE).replace(/[^0-9]/g, '');
  return digits.length >= 8 ? digits : DEFAULT_ZALO_PHONE;
}

function openExternalChannel(channel, rawUrl) {
  const targetUrl =
    channel === 'zalo'
      ? normalizeZaloUrl(rawUrl, state.shopConfig.zaloDisplay)
      : String(rawUrl || '').trim();
  if (!targetUrl) return;

  if (channel === 'zalo') {
    const ua = navigator.userAgent || '';
    const isAndroid = /Android/i.test(ua);
    const isIOS = /iPhone|iPad|iPod/i.test(ua);
    const phone = extractZaloPhone(targetUrl, state.shopConfig.zaloDisplay);
    const qrCode =
      extractZaloQrCode(targetUrl) || (phone === DEFAULT_ZALO_PHONE ? DEFAULT_ZALO_QR_CODE : '');

    // Nếu là link nhóm Zalo (zalo.me/g/...) thì mở trực tiếp
    if (/zalo\.me\/g\//i.test(targetUrl)) {
      if (isAndroid || isIOS) {
        window.location.href = targetUrl;
      } else {
        window.open(targetUrl, '_blank', 'noopener,noreferrer');
      }
      return;
    }

    // Dùng deep-link Mã QR cá nhân Zalo -> mở thẳng trang nhắn tin trên cả Android & iOS
    if (qrCode) {
      if (isIOS) {
        window.location.href = `zalo://qr/p/${qrCode}`;
        return;
      }
      if (isAndroid) {
        window.location.href = `zalo://zaloapp.com/qr/p/${qrCode}`;
        return;
      }
      window.open(`https://chat.zalo.me/?phone=${phone}`, '_blank', 'noopener,noreferrer');
      return;
    }

    // Fallback cho số Zalo khác chưa gắn mã QR
    if (isAndroid || isIOS) {
      window.location.href = targetUrl;
      return;
    }

    window.open(`https://chat.zalo.me/?phone=${phone}`, '_blank', 'noopener,noreferrer');
    return;
  }

  window.open(targetUrl, '_blank', 'noopener,noreferrer');
}

function handleContactAction(acc, channel) {
  const msg = buildOrderMessage(acc);
  copyTextToClipboard(msg).catch(() => {});
  const channelName = channel === 'zalo' ? 'Zalo' : 'Messenger';
  showToast(`Đã copy Mã #${acc.code}! Dán (Paste) ngay vào khung chat ${channelName}.`);
  const targetUrl =
    channel === 'zalo' ? state.shopConfig.zaloUrl : state.shopConfig.messengerUrl;
  openExternalChannel(channel, targetUrl);
}

function updateUrlQueryForAccount(code) {
  try {
    const u = new URL(window.location.href);
    if (code) u.searchParams.set('acc', code);
    else u.searchParams.delete('acc');
    window.history.replaceState({}, '', u.toString());
  } catch {
    // Ignore history API restrictions
  }
}

function applyShopBranding() {
  const cfg = state.shopConfig;
  document.title = `${cfg.shopName} — Danh Mục Acc Liên Quân Tuyển Chọn`;

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  const setHref = (id, url) => {
    const el = document.getElementById(id);
    if (el && /^https?:\/\//i.test(url)) el.href = url;
  };

  setTxt('header-shop-name', cfg.shopName);
  setTxt('header-shop-tagline', cfg.tagline);
  setTxt('footer-shop-name', cfg.shopName);
  setTxt('footer-warranty-note', cfg.warrantyPolicy);
  setTxt('footer-zalo-label', cfg.zaloDisplay);
  setTxt('footer-messenger-label', cfg.messengerDisplay || 'Facebook / Messenger');
  setTxt('footer-tagline', cfg.tagline);

  setHref('footer-zalo-link', cfg.zaloUrl);
  setHref('footer-messenger-link', cfg.messengerUrl);

  const activeId = document.activeElement?.id || '';
  if (!activeId.startsWith('cfg-')) {
    const assignVal = (id, val) => {
      const input = document.getElementById(id);
      if (input) input.value = val || '';
    };
    assignVal('cfg-shop-name', cfg.shopName);
    assignVal('cfg-tagline', cfg.tagline);
    assignVal('cfg-zalo-url', cfg.zaloUrl);
    assignVal('cfg-zalo-display', cfg.zaloDisplay);
    assignVal('cfg-messenger-url', cfg.messengerUrl);
    assignVal('cfg-messenger-display', cfg.messengerDisplay);
    assignVal('cfg-warranty', cfg.warrantyPolicy);
  }
}

function updateLiveCounts() {
  const total = state.accounts.length;
  const available = state.accounts.filter((a) => a.status === 'available').length;
  const reserved = state.accounts.filter((a) => a.status === 'reserved').length;
  const sold = state.accounts.filter((a) => a.status === 'sold').length;

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };

  setTxt('count-all', total);
  setTxt('count-available', available);
  setTxt('count-reserved', reserved);
  setTxt('count-sold', sold);

  const stockBadge = document.getElementById('header-stock-badge');
  if (stockBadge) {
    stockBadge.textContent = `${available} acc còn hàng`;
  }
}

function getFilteredAccounts() {
  const { status, search, rank, price, sort } = state.filters;
  const q = search.trim().toLowerCase();

  const filtered = state.accounts.filter((acc) => {
    if (status !== 'all' && acc.status !== status) return false;

    if (rank !== 'all') {
      if (rank === 'Vàng') {
        if (!['Bạch Kim', 'Vàng', 'Bạc', 'Đồng'].includes(acc.rank)) return false;
      } else if (acc.rank !== rank) {
        return false;
      }
    }

    if (price === 'under500' && acc.price >= 500000) return false;
    if (price === '500to1500' && (acc.price < 500000 || acc.price > 1500000)) return false;
    if (price === 'over1500' && acc.price <= 1500000) return false;

    if (q) {
      const normCode = q.replace(/^#/, '');
      if (!String(acc.code || '').toLowerCase().includes(normCode)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (sort === 'smart') {
      const sw = (STATUS_WEIGHT[a.status] ?? 9) - (STATUS_WEIGHT[b.status] ?? 9);
      if (sw !== 0) return sw;
      if (a.featured !== b.featured) return a.featured ? -1 : 1;
      return (b.createdAtMs || 0) - (a.createdAtMs || 0);
    }
    if (sort === 'price-asc') return a.price - b.price;
    if (sort === 'price-desc') return b.price - a.price;
    if (sort === 'skins-desc') return b.skinsCount - a.skinsCount;
    return (b.createdAtMs || 0) - (a.createdAtMs || 0);
  });

  state.filteredAccounts = filtered;
  return filtered;
}

function renderCatalog() {
  updateLiveCounts();
  const list = getFilteredAccounts();
  const grid = document.getElementById('account-grid');
  const summary = document.getElementById('catalog-result-summary');
  const resetBtn = document.getElementById('reset-filters-btn');
  const searchClearBtn = document.getElementById('search-clear-btn');

  const hasSearch = state.filters.search.trim() !== '';
  if (searchClearBtn) searchClearBtn.hidden = !hasSearch;

  const hasActiveFilter =
    state.filters.status !== 'all' ||
    hasSearch ||
    state.filters.rank !== 'all' ||
    state.filters.price !== 'all';

  if (resetBtn) resetBtn.hidden = !hasActiveFilter;

  if (summary) {
    if (hasActiveFilter) {
      summary.innerHTML = `Tìm thấy <strong>${list.length}</strong> / ${state.accounts.length} tài khoản phù hợp`;
    } else {
      summary.innerHTML = `Đang trưng bày <strong>${list.length}</strong> tài khoản`;
    }
  }

  if (!grid) return;

  if (list.length === 0) {
    grid.innerHTML = `
      <div class="empty-state">
        <h2>Không tìm thấy tài khoản phù hợp</h2>
        <p>Thử xoá bộ lọc hoặc kiểm tra lại Mã Acc / bậc Rank khác.</p>
        <button type="button" class="btn btn-outline-gold btn-sm" id="empty-reset-btn">
          Xem toàn bộ kho Acc
        </button>
      </div>
    `;
    document.getElementById('empty-reset-btn')?.addEventListener('click', resetFilters);
    return;
  }

  grid.innerHTML = list
    .map((acc) => {
      const skins = acc.highlightSkins || [];
      const visibleSkins = skins.slice(0, 3);
      const extraCount = Math.max(0, skins.length - visibleSkins.length);
      const isSold = acc.status === 'sold';
      const photoCount = 1 + (acc.galleryImages || []).length;
      const discountPct = computeDiscountPct(acc.price, acc.originalPrice);

      return `
        <article class="acc-card ${isSold ? 'is-sold' : ''}" id="card-${escapeHtml(acc.id)}">
          <div class="acc-media" data-open-detail="${escapeHtml(acc.id)}">
            <img src="${escapeHtml(acc.coverImage)}" alt="${escapeHtml(acc.title)}" loading="lazy" />
            <div class="acc-media-top">
              <div class="media-top-left">
                <button
                  type="button"
                  class="code-badge code-badge--btn"
                  data-copy-code="${escapeHtml(acc.id)}"
                  title="Bấm để sao chép Mã #${escapeHtml(acc.code)}"
                >
                  #${escapeHtml(acc.code)}
                </button>
                ${acc.featured && !isSold ? '<span class="vip-mini-badge">VIP</span>' : ''}
              </div>
              <span class="status-badge status-badge--${escapeHtml(acc.status)}">
                ${escapeHtml(statusLabel(acc.status))}
              </span>
            </div>
            <div class="acc-media-bottom">
              <div class="rank-login-wrap">
                <span class="rank-label">${escapeHtml(acc.rank)}</span>
                <span class="spec-dot">•</span>
                <span class="login-label">${escapeHtml(acc.loginType)}</span>
              </div>
              ${
                photoCount > 1
                  ? `<span class="photo-count-pill">${photoCount} ảnh</span>`
                  : ''
              }
            </div>
          </div>

          <div class="acc-content">
            <h2 class="acc-title" data-open-detail="${escapeHtml(acc.id)}">
              ${escapeHtml(acc.title)}
            </h2>

            <div class="acc-spec-grid">
              <div class="spec-cell">
                <span class="spec-val">${acc.heroesCount}</span>
                <span class="spec-lbl">Tướng</span>
              </div>
              <div class="spec-cell">
                <span class="spec-val">${acc.skinsCount}</span>
                <span class="spec-lbl">Skin</span>
              </div>
              <div class="spec-cell">
                <span class="spec-val">${acc.arcanaLevel}</span>
                <span class="spec-lbl">Ngọc</span>
              </div>
              <div class="spec-cell">
                <span class="spec-val">${acc.winRate}%</span>
                <span class="spec-lbl">Thắng</span>
              </div>
            </div>

            ${
              visibleSkins.length > 0
                ? `<div class="skin-tags">
                    ${visibleSkins.map((s) => `<span class="skin-tag">${escapeHtml(s)}</span>`).join('')}
                    ${
                      extraCount > 0
                        ? `<span class="skin-tag skin-tag--more">+${extraCount}</span>`
                        : ''
                    }
                  </div>`
                : ''
            }

            <div class="acc-footer">
              <div class="price-block">
                <div class="price-current-row">
                  <span class="price-current">${formatVnd(acc.price)}</span>
                  ${
                    discountPct >= 5
                      ? `<span class="discount-badge">-${discountPct}%</span>`
                      : ''
                  }
                </div>
                ${
                  acc.originalPrice > acc.price
                    ? `<span class="price-old">${formatVnd(acc.originalPrice)}</span>`
                    : ''
                }
              </div>
              <div class="card-actions ${isSold ? 'card-actions--single' : ''}">
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  data-open-detail="${escapeHtml(acc.id)}"
                >
                  Xem chi tiết
                </button>
                ${
                  isSold
                    ? ''
                    : `<button type="button" class="btn btn-zalo btn-sm" data-contact-zalo="${escapeHtml(acc.id)}">Chốt Zalo</button>`
                }
              </div>
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

function setLightboxZoom(zoomed) {
  const lightbox = document.getElementById('image-lightbox');
  const zoomBtn = document.getElementById('lightbox-zoom-btn');
  const stage = document.getElementById('lightbox-scroll-stage');
  if (!lightbox) return;
  lightbox.classList.toggle('is-zoomed', zoomed);
  if (zoomBtn) {
    zoomBtn.classList.toggle('is-active', zoomed);
    zoomBtn.textContent = zoomed ? 'Thu gọn 1x' : 'Zoom 2x';
  }
  if (!zoomed && stage) {
    stage.scrollTo({ top: 0, left: 0 });
  }
}

function setActiveGallerySlide(index) {
  const images = state.activeGalleryImages;
  if (!images.length) return;
  const wrapped = ((index % images.length) + images.length) % images.length;
  state.activeGalleryIndex = wrapped;

  const mainImg = document.getElementById('detail-active-image');
  if (mainImg) mainImg.src = images[wrapped];

  const counter = document.getElementById('detail-stage-counter');
  if (counter) counter.textContent = `${wrapped + 1} / ${images.length}`;

  document.querySelectorAll('.detail-thumb-btn').forEach((btn, idx) => {
    btn.classList.toggle('is-active', idx === wrapped);
  });

  // Sync fullscreen lightbox if open and reset zoom on slide switch
  const lightbox = document.getElementById('image-lightbox');
  if (lightbox && !lightbox.hidden) {
    setLightboxZoom(false);
    const lbImg = document.getElementById('lightbox-img');
    const lbCap = document.getElementById('lightbox-caption');
    if (lbImg) lbImg.src = images[wrapped];
    if (lbCap) {
      const acc = state.accounts.find((a) => a.id === state.activeDetailId);
      lbCap.textContent = `${acc ? `#${acc.code} — ` : ''}Ảnh ${wrapped + 1} / ${images.length} • Bấm vào ảnh để Zoom 2x`;
    }
  }
}

function openImageLightbox() {
  if (!state.activeGalleryImages.length) return;
  const lightbox = document.getElementById('image-lightbox');
  const prevBtn = document.getElementById('lightbox-prev-btn');
  const nextBtn = document.getElementById('lightbox-next-btn');
  if (!lightbox) return;

  const hasMulti = state.activeGalleryImages.length > 1;
  if (prevBtn) prevBtn.hidden = !hasMulti;
  if (nextBtn) nextBtn.hidden = !hasMulti;

  setLightboxZoom(false);
  lightbox.hidden = false;
  setActiveGallerySlide(state.activeGalleryIndex);
}

function closeDetailModal() {
  const modal = document.getElementById('detail-modal');
  if (modal) modal.hidden = true;
  state.activeDetailId = null;
  updateUrlQueryForAccount(null);
}

function updateDetailPrevNextButtons() {
  const list = state.filteredAccounts.length ? state.filteredAccounts : state.accounts;
  const idx = list.findIndex((a) => a.id === state.activeDetailId);
  const prevBtn = document.getElementById('detail-prev-acc-btn');
  const nextBtn = document.getElementById('detail-next-acc-btn');
  if (prevBtn) prevBtn.disabled = idx <= 0;
  if (nextBtn) nextBtn.disabled = idx < 0 || idx >= list.length - 1;
}

function openDetailModal(accountId) {
  const acc = state.accounts.find((a) => a.id === accountId);
  if (!acc) return;

  state.activeDetailId = acc.id;
  const modal = document.getElementById('detail-modal');
  const body = document.getElementById('detail-modal-body');
  if (!modal || !body) return;

  const allImages = [acc.coverImage, ...(acc.galleryImages || [])].filter(Boolean);
  state.activeGalleryImages = allImages;
  state.activeGalleryIndex = 0;

  const isSold = acc.status === 'sold';
  const discountPct = computeDiscountPct(acc.price, acc.originalPrice);

  body.innerHTML = `
    <div class="detail-grid">
      <div>
        <div class="detail-stage" id="detail-gallery-stage">
          <img
            id="detail-active-image"
            src="${escapeHtml(allImages[0])}"
            alt="${escapeHtml(acc.title)}"
            title="Bấm để phóng to ảnh"
          />
          ${
            allImages.length > 1
              ? `
                <button type="button" class="stage-arrow stage-arrow--prev" id="stage-prev-btn" aria-label="Ảnh trước">‹</button>
                <button type="button" class="stage-arrow stage-arrow--next" id="stage-next-btn" aria-label="Ảnh tiếp theo">›</button>
              `
              : ''
          }
          <div class="stage-counter-row">
            ${
              allImages.length > 1
                ? `<span class="stage-pill" id="detail-stage-counter">1 / ${allImages.length}</span>`
                : ''
            }
            <button type="button" class="stage-pill stage-zoom-btn" id="stage-zoom-btn">
              Phóng to
            </button>
          </div>
        </div>
        ${
          allImages.length > 1
            ? `<div class="detail-thumbs">
                ${allImages
                  .map(
                    (img, idx) => `
                  <button
                    type="button"
                    class="detail-thumb-btn ${idx === 0 ? 'is-active' : ''}"
                    data-detail-idx="${idx}"
                    aria-label="Xem ảnh ${idx + 1}"
                  >
                    <img src="${escapeHtml(img)}" alt="Ảnh chi tiết ${idx + 1}" />
                  </button>`
                  )
                  .join('')}
              </div>`
            : ''
        }
      </div>

      <div class="detail-info">
        <div class="detail-badges-row">
          <button
            type="button"
            class="code-badge code-badge--btn"
            data-copy-code="${escapeHtml(acc.id)}"
            title="Sao chép mã #${escapeHtml(acc.code)}"
          >
            #${escapeHtml(acc.code)}
          </button>
          <span class="status-badge status-badge--${escapeHtml(acc.status)}">
            ${escapeHtml(statusLabel(acc.status))}
          </span>
          ${acc.featured && !isSold ? '<span class="vip-mini-badge">VIP</span>' : ''}
        </div>
        <h2 id="detail-modal-title">${escapeHtml(acc.title)}</h2>

        <div class="detail-specs">
          <div class="spec-box"><span>Bậc Rank</span><strong>${escapeHtml(acc.rank)}</strong></div>
          <div class="spec-box"><span>Liên kết</span><strong>${escapeHtml(acc.loginType)}</strong></div>
          <div class="spec-box"><span>Số Tướng</span><strong>${acc.heroesCount}</strong></div>
          <div class="spec-box"><span>Trang phục</span><strong>${acc.skinsCount}</strong></div>
          <div class="spec-box"><span>Bảng Ngọc</span><strong>Cấp ${acc.arcanaLevel}</strong></div>
          <div class="spec-box"><span>Tỉ lệ thắng</span><strong>${acc.winRate}%</strong></div>
        </div>

        ${
          (acc.highlightSkins || []).length > 0
            ? `<div style="margin-bottom:0.8rem">
                <p class="detail-skins-heading">
                  Skin nổi bật (${acc.highlightSkins.length})
                </p>
                <div class="skin-tags">
                  ${acc.highlightSkins
                    .map((s) => `<span class="skin-tag">${escapeHtml(s)}</span>`)
                    .join('')}
                </div>
              </div>`
            : ''
        }

        ${acc.description ? `<p class="detail-desc">${escapeHtml(acc.description)}</p>` : ''}

        <div class="detail-contact-box">
          <div class="detail-price-row">
            <div class="price-current-row">
              <span class="detail-price-main">${formatVnd(acc.price)}</span>
              ${
                discountPct >= 5
                  ? `<span class="discount-badge">-${discountPct}%</span>`
                  : ''
              }
              ${
                acc.originalPrice > acc.price
                  ? `<span class="price-old">${formatVnd(acc.originalPrice)}</span>`
                  : ''
              }
            </div>
            <span class="detail-copy-hint">Tự copy #${escapeHtml(acc.code)}</span>
          </div>

          <div class="detail-cta-stack">
            <button
              type="button"
              class="btn btn-zalo"
              data-contact-zalo="${escapeHtml(acc.id)}"
              ${isSold ? 'disabled' : ''}
            >
              Chốt qua Zalo
            </button>
            <button
              type="button"
              class="btn btn-gold"
              data-contact-messenger="${escapeHtml(acc.id)}"
              ${isSold ? 'disabled' : ''}
            >
              Nhắn Messenger
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-sm detail-copy-btn"
              data-copy-code="${escapeHtml(acc.id)}"
            >
              Sao chép Mã #${escapeHtml(acc.code)} & nội dung hỏi mua
            </button>
          </div>
        </div>
      </div>
    </div>
  `;

  // Wire gallery thumbnails, arrows, zoom, and touch swipe
  body.querySelectorAll('[data-detail-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setActiveGallerySlide(Number(btn.getAttribute('data-detail-idx')));
    });
  });

  document.getElementById('stage-prev-btn')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    setActiveGallerySlide(state.activeGalleryIndex - 1);
  });
  document.getElementById('stage-next-btn')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    setActiveGallerySlide(state.activeGalleryIndex + 1);
  });
  document.getElementById('stage-zoom-btn')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    openImageLightbox();
  });
  document.getElementById('detail-active-image')?.addEventListener('click', openImageLightbox);

  const stage = document.getElementById('detail-gallery-stage');
  if (stage && allImages.length > 1) {
    let touchStartX = 0;
    stage.addEventListener(
      'touchstart',
      (ev) => {
        touchStartX = ev.changedTouches[0]?.clientX || 0;
      },
      { passive: true }
    );
    stage.addEventListener(
      'touchend',
      (ev) => {
        const dx = (ev.changedTouches[0]?.clientX || 0) - touchStartX;
        if (Math.abs(dx) > 42) {
          setActiveGallerySlide(state.activeGalleryIndex + (dx < 0 ? 1 : -1));
        }
      },
      { passive: true }
    );
  }

  updateDetailPrevNextButtons();
  updateUrlQueryForAccount(acc.code);
  modal.hidden = false;
  modal.querySelector('.modal-panel')?.scrollTo({ top: 0 });
}

function renderAdminList() {
  const listEl = document.getElementById('admin-accounts-list');
  const summaryEl = document.getElementById('admin-total-summary');
  if (summaryEl) {
    const avail = state.accounts.filter((a) => a.status === 'available').length;
    summaryEl.textContent = `${state.accounts.length} tài khoản (${avail} đang còn hàng)`;
  }
  if (!listEl) return;

  if (state.accounts.length === 0) {
    listEl.innerHTML = `<p style="color:var(--text-muted);font-size:0.9rem">Kho hiện chưa có tài khoản nào. Hãy bấm "+ Thêm Acc Mới" hoặc "Khôi phục 6 Acc mẫu".</p>`;
    return;
  }

  listEl.innerHTML = state.accounts
    .map(
      (acc) => `
      <div class="admin-row">
        <img class="admin-row-thumb" src="${escapeHtml(acc.coverImage)}" alt="${escapeHtml(acc.code)}" />
        <div>
          <span class="code-badge">#${escapeHtml(acc.code)}</span>
          <p class="admin-row-title">${escapeHtml(acc.title)}</p>
          <span class="admin-row-meta">
            ${escapeHtml(acc.rank)} • ${acc.heroesCount} Tướng • ${acc.skinsCount} Skin • <strong style="color:var(--gold-400)">${formatVnd(acc.price)}</strong>
          </span>
        </div>
        <div class="admin-row-actions">
          <select data-quick-status="${escapeHtml(acc.id)}" aria-label="Đổi trạng thái ${escapeHtml(acc.code)}">
            <option value="available" ${acc.status === 'available' ? 'selected' : ''}>Còn hàng</option>
            <option value="reserved" ${acc.status === 'reserved' ? 'selected' : ''}>Đang giữ</option>
            <option value="sold" ${acc.status === 'sold' ? 'selected' : ''}>Đã bán</option>
          </select>
          <button type="button" class="btn btn-outline-gold btn-sm" data-share-acc="${escapeHtml(acc.id)}">
            Bài đăng
          </button>
          <button type="button" class="btn btn-ghost btn-sm" data-edit-acc="${escapeHtml(acc.id)}">
            Sửa
          </button>
          <button type="button" class="btn btn-danger btn-sm" data-delete-acc="${escapeHtml(acc.id)}">
            Xoá
          </button>
        </div>
      </div>
    `
    )
    .join('');
}

function updateAdminAuthUI() {
  const user = state.user;
  const authPanel = document.getElementById('admin-auth-panel');
  const workspace = document.getElementById('admin-workspace');
  const userBadge = document.getElementById('admin-user-badge');
  const signoutBtn = document.getElementById('signout-btn');
  const adminBtnLabel = document.getElementById('admin-btn-label');
  const authHeading = document.getElementById('admin-auth-heading');
  const authDesc = document.getElementById('admin-auth-desc');
  const signinBtn = document.getElementById('google-signin-btn');

  const fallbackBanner = document.getElementById('auth-browser-fallback');
  const standaloneLink = document.getElementById('open-standalone-signin-link');
  if (standaloneLink) {
    const cleanUrl = new URL(window.location.href);
    if (cleanUrl.hostname === '127.0.0.1') cleanUrl.hostname = 'localhost';
    standaloneLink.href = cleanUrl.toString();
  }
  if (fallbackBanner && window.self !== window.top && !user) {
    fallbackBanner.hidden = false;
  }

  const adminBtn = document.getElementById('open-admin-btn');

  if (!user) {
    if (authPanel) authPanel.hidden = false;
    if (workspace) workspace.hidden = true;
    if (userBadge) userBadge.hidden = true;
    if (signoutBtn) signoutBtn.hidden = true;
    if (adminBtnLabel) adminBtnLabel.textContent = 'Admin';
    if (adminBtn) adminBtn.classList.remove('is-admin-signed-in');
    if (authHeading) authHeading.textContent = 'Đăng nhập Google để quản lý kho Acc';
    if (authDesc) {
      authDesc.textContent =
        'Thêm acc mới, tải ảnh chụp màn hình từ máy, cập nhật giá bán, đánh dấu Đã bán và chỉnh sửa link Zalo / Messenger ngay trên web.';
    }
    if (signinBtn) signinBtn.textContent = 'Đăng nhập với Google';
    return;
  }

  if (userBadge) {
    userBadge.hidden = false;
    userBadge.textContent = user.email || 'Đã đăng nhập';
  }
  if (signoutBtn) signoutBtn.hidden = false;

  if (isAdminUser(user)) {
    if (authPanel) authPanel.hidden = true;
    if (workspace) workspace.hidden = false;
    if (adminBtnLabel) adminBtnLabel.textContent = 'Chủ Shop';
    if (adminBtn) adminBtn.classList.add('is-admin-signed-in');
    if (fallbackBanner) fallbackBanner.hidden = true;
    renderAdminList();
    syncAiKeyStatusUI();
  } else {
    if (authPanel) authPanel.hidden = false;
    if (workspace) workspace.hidden = true;
    if (adminBtnLabel) adminBtnLabel.textContent = 'Tài khoản';
    if (adminBtn) adminBtn.classList.remove('is-admin-signed-in');
    if (authHeading) authHeading.textContent = 'Tài khoản hiện tại không phải Chủ Shop';
    if (authDesc) {
      authDesc.textContent = `Bạn đang đăng nhập bằng ${user.email}. Chỉ tài khoản Chủ Shop (${state.adminEmail}) mới có quyền chỉnh sửa kho Acc.`;
    }
    if (signinBtn) signinBtn.textContent = 'Đổi tài khoản Google khác';
  }
}

function setAdminAlert(msg) {
  const el = document.getElementById('admin-alert-banner');
  if (!el) return;
  if (!msg) {
    el.hidden = true;
    el.textContent = '';
  } else {
    el.hidden = false;
    el.textContent = msg;
  }
}

async function triggerGoogleSignIn() {
  setAdminAlert('');
  const cleanUrl = new URL(window.location.href);
  if (cleanUrl.hostname === '127.0.0.1') {
    cleanUrl.hostname = 'localhost';
    window.location.replace(cleanUrl.toString());
    return null;
  }
  try {
    const cred = await signInWithPopup(auth, googleProvider);
    return cred.user;
  } catch (err) {
    const code = err?.code || '';
    const fallbackBanner = document.getElementById('auth-browser-fallback');
    if (
      fallbackBanner &&
      (window.self !== window.top ||
        code === 'auth/popup-blocked' ||
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        code === 'auth/unauthorized-domain')
    ) {
      fallbackBanner.hidden = false;
    }
    if (code === 'auth/unauthorized-domain') {
      setAdminAlert(
        'Tên miền hiện tại đang đồng bộ với hệ thống đăng nhập Google (tối đa 60 giây). Vui lòng tải lại trang hoặc mở bằng nút tab mới ở trên.'
      );
    } else if (code !== 'auth/popup-closed-by-user') {
      setAdminAlert(`Không thể hoàn tất đăng nhập Google (${code || err.message}).`);
    }
    return null;
  }
}

function syncAiKeyStatusUI() {
  const hasKey = Boolean(getSavedGeminiKey());
  const pill = document.getElementById('ai-key-status-pill');
  const statusEl = document.getElementById('cfg-gemini-status');
  const inputEl = document.getElementById('cfg-gemini-key');

  if (pill) {
    pill.textContent = hasKey ? '✓ AI Vision sẵn sàng' : 'Chưa gắn Key AI';
    pill.classList.toggle('is-ready', hasKey);
  }
  if (statusEl) {
    statusEl.textContent = hasKey
      ? '✓ Đã lưu Gemini API Key cục bộ trên trình duyệt này. AI Vision đã sẵn sàng đọc ảnh Acc.'
      : 'Chưa gắn Key. Bạn vẫn có thể dùng bộ tính giá +15%/+18%/+20% và tự tạo bài Zalo/FB bình thường.';
    statusEl.classList.toggle('is-success', hasKey);
  }
  if (inputEl && document.activeElement !== inputEl) {
    inputEl.value = hasKey ? '••••••••••••••••••••••••' : '';
  }
}

function applyAiMarginPricing(marginPct) {
  state.aiSelectedMargin = marginPct;
  document.querySelectorAll('.ai-margin-btn').forEach((btn) => {
    btn.classList.toggle('is-active', Number(btn.getAttribute('data-margin')) === marginPct);
  });

  const costRaw = document.getElementById('ai-cost-input')?.value || '';
  const costVnd = parseVietnamesePrice(costRaw);
  const roundStep = Number(document.getElementById('ai-round-step')?.value || 10000);
  const previewEl = document.getElementById('ai-profit-preview');

  if (!costVnd) {
    if (previewEl) {
      previewEl.hidden = true;
      previewEl.textContent = '';
    }
    return null;
  }

  const calc = calculateSellingPrice(costVnd, marginPct, roundStep);
  if (!calc) return null;

  const priceInput = document.getElementById('acc-price');
  const origInput = document.getElementById('acc-original-price');
  if (priceInput) priceInput.value = String(calc.sellingPrice);
  if (origInput) origInput.value = String(calc.originalPrice);

  if (previewEl) {
    previewEl.hidden = false;
    previewEl.textContent = `Giá bán: ${formatVnd(calc.sellingPrice)} • Lãi: +${formatVnd(calc.profit)} (+${calc.effectivePct}%)`;
  }
  return calc;
}

function renderShareComposer(preferredAccountOrId = null) {
  const selectEl = document.getElementById('share-account-select');
  const zaloArea = document.getElementById('share-zalo-text');
  const fbArea = document.getElementById('share-fb-text');
  const mediaBar = document.getElementById('share-media-bar');

  let targetAcc = null;
  if (preferredAccountOrId && typeof preferredAccountOrId === 'object') {
    targetAcc = preferredAccountOrId;
    state.activeShareAccountId = targetAcc.id || targetAcc.code;
  } else if (typeof preferredAccountOrId === 'string') {
    state.activeShareAccountId = preferredAccountOrId;
  }

  if (selectEl) {
    selectEl.innerHTML = state.accounts
      .map(
        (a) =>
          `<option value="${escapeHtml(a.id)}">#${escapeHtml(a.code)} — ${escapeHtml(a.rank)} — ${formatVnd(a.price)} (${escapeHtml(statusLabel(a.status))})</option>`
      )
      .join('');
  }

  if (!targetAcc) {
    targetAcc =
      state.accounts.find(
        (a) => a.id === state.activeShareAccountId || a.code === state.activeShareAccountId
      ) || state.accounts[0];
  }

  if (!targetAcc) {
    if (zaloArea) zaloArea.value = 'Chưa có tài khoản nào trong kho để tạo bài đăng.';
    if (fbArea) fbArea.value = 'Chưa có tài khoản nào trong kho để tạo bài đăng.';
    if (mediaBar) mediaBar.innerHTML = '';
    return;
  }

  if (selectEl && targetAcc.id) {
    selectEl.value = targetAcc.id;
    state.activeShareAccountId = targetAcc.id;
  }

  if (zaloArea) zaloArea.value = buildZaloGroupPost(targetAcc, state.shopConfig);
  if (fbArea) fbArea.value = buildFacebookPost(targetAcc, state.shopConfig);

  if (mediaBar) {
    const imgs = [targetAcc.coverImage, ...(targetAcc.galleryImages || [])].filter(Boolean);
    mediaBar.innerHTML = imgs
      .map(
        (url, idx) => `
        <a
          href="${escapeHtml(url)}"
          target="_blank"
          rel="noopener noreferrer"
          download="${escapeHtml(targetAcc.code)}-anh-${idx + 1}.jpg"
          class="share-media-link"
        >
          <img src="${escapeHtml(url)}" alt="Ảnh ${idx + 1}" />
          <span>Tải ảnh ${idx + 1}</span>
        </a>
      `
      )
      .join('');
  }
}

function switchAdminTab(tabName) {
  document.querySelectorAll('[data-admin-tab]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.getAttribute('data-admin-tab') === tabName);
  });
  ['accounts', 'editor', 'share', 'settings'].forEach((p) => {
    const el = document.getElementById(`admin-pane-${p}`);
    if (el) el.hidden = p !== tabName;
  });
  if (tabName === 'share') {
    renderShareComposer();
  } else if (tabName === 'settings') {
    syncAiKeyStatusUI();
    loadTelegramBotStatus();
    loadZaloWorkerStatus();
  }
}

function updateCoverPreview(src) {
  state.editorCover = src;
  const urlInput = document.getElementById('acc-cover-url');
  const box = document.getElementById('cover-preview-box');
  const img = document.getElementById('cover-preview-img');

  if (urlInput && !src.startsWith('data:')) {
    urlInput.value = src;
  } else if (urlInput && src.startsWith('data:')) {
    urlInput.value = '';
    urlInput.placeholder = 'Đang dùng ảnh tải trực tiếp từ máy';
  }

  document.querySelectorAll('.preset-thumb').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.getAttribute('data-preset') === src);
  });

  if (box && img) {
    if (src) {
      img.src = src;
      box.hidden = false;
    } else {
      box.hidden = true;
    }
  }
}

const MAX_GALLERY_IMAGES = 6;
const MAX_UPLOAD_BYTES = Math.floor(2.8 * 1024 * 1024); // 2.8 MiB original/HD upload cap

let pendingUploadsCount = 0;

function setUploadingDelta(delta) {
  pendingUploadsCount = Math.max(0, pendingUploadsCount + delta);
  const saveBtn = document.getElementById('save-account-btn');
  if (saveBtn) {
    saveBtn.disabled = pendingUploadsCount > 0;
    saveBtn.textContent =
      pendingUploadsCount > 0 ? 'Đang tải ảnh gốc HD...' : 'Lưu Lên Web & Tạo Bài Zalo/FB';
  }
}

function formatBytesMb(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function setUploadMeta(id, text, isSuccess = false) {
  const el = document.getElementById(id);
  if (!el) return;
  if (!text) {
    el.hidden = true;
    el.textContent = '';
    el.classList.remove('is-success');
  } else {
    el.hidden = false;
    el.textContent = text;
    el.classList.toggle('is-success', isSuccess);
  }
}

function renderGalleryPreview() {
  const strip = document.getElementById('gallery-preview-strip');
  if (!strip) return;
  strip.innerHTML = state.editorGallery
    .map(
      (img, i) => `
      <div class="gallery-preview-item" title="Ảnh phụ ${i + 1}">
        <img src="${escapeHtml(img)}" alt="Ảnh phụ ${i + 1}" />
        <button
          type="button"
          class="gallery-remove-btn"
          data-remove-gallery-idx="${i}"
          aria-label="Xoá ảnh phụ ${i + 1}"
        >
          ✕
        </button>
      </div>
    `
    )
    .join('');
}

function resetEditorForm(existingAcc = null) {
  setAdminAlert('');
  setUploadMeta(
    'cover-upload-meta',
    'Giữ nguyên ảnh gốc sắc nét (tối đa 2.8 MB/ảnh; ảnh lớn hơn tự tối ưu 2K WebP).'
  );
  setUploadMeta('gallery-upload-meta', '');
  setUploadMeta('ai-analyze-status', '');
  state.aiLocalFiles = [];
  const costEl = document.getElementById('ai-cost-input');
  const noteEl = document.getElementById('ai-source-note');
  const profitEl = document.getElementById('ai-profit-preview');
  if (costEl) costEl.value = '';
  if (noteEl) noteEl.value = '';
  if (profitEl) {
    profitEl.hidden = true;
    profitEl.textContent = '';
  }
  document.querySelectorAll('.ai-margin-btn').forEach((btn) => {
    btn.classList.toggle(
      'is-active',
      Number(btn.getAttribute('data-margin')) === state.aiSelectedMargin
    );
  });
  syncAiKeyStatusUI();

  const titleEl = document.getElementById('editor-form-title');
  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = v;
  };

  if (existingAcc) {
    if (titleEl) titleEl.textContent = `Chỉnh Sửa Acc #${existingAcc.code}`;
    setVal('edit-account-id', existingAcc.id);
    setVal('acc-code', existingAcc.code);
    setVal('acc-status', existingAcc.status);
    setVal('acc-rank', existingAcc.rank);
    setVal('acc-login-type', existingAcc.loginType);
    setVal('acc-title', existingAcc.title);
    setVal('acc-price', existingAcc.price);
    setVal('acc-original-price', existingAcc.originalPrice || existingAcc.price);
    setVal('acc-heroes', existingAcc.heroesCount);
    setVal('acc-skins', existingAcc.skinsCount);
    setVal('acc-arcana', existingAcc.arcanaLevel);
    setVal('acc-winrate', existingAcc.winRate);
    setVal('acc-highlight-skins', (existingAcc.highlightSkins || []).join(', '));
    setVal('acc-description', existingAcc.description || '');
    const feat = document.getElementById('acc-featured');
    if (feat) feat.checked = Boolean(existingAcc.featured);
    updateCoverPreview(existingAcc.coverImage || '/assets/skin-cyber-gold.jpg');
    state.editorGallery = [...(existingAcc.galleryImages || [])].slice(0, MAX_GALLERY_IMAGES);
    renderGalleryPreview();
  } else {
    const nextNum = 8800 + state.accounts.length + 1;
    if (titleEl) titleEl.textContent = 'Đăng Acc Liên Quân Mới';
    setVal('edit-account-id', '');
    setVal('acc-code', `LQ-${nextNum}`);
    setVal('acc-status', 'available');
    setVal('acc-rank', 'Cao Thủ');
    setVal('acc-login-type', 'Trắng thông tin');
    setVal('acc-title', '');
    setVal('acc-price', '');
    setVal('acc-original-price', '');
    setVal('acc-heroes', 115);
    setVal('acc-skins', 200);
    setVal('acc-arcana', 90);
    setVal('acc-winrate', 60);
    setVal('acc-highlight-skins', '');
    setVal('acc-description', '');
    const feat = document.getElementById('acc-featured');
    if (feat) feat.checked = false;
    updateCoverPreview('/assets/skin-cyber-gold.jpg');
    state.editorGallery = [];
    renderGalleryPreview();
  }
}

function loadImageDimensions(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ img, width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Định dạng ảnh không hợp lệ.'));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(canvas, mime, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality);
  });
}

async function prepareHighQualityImageBlob(file) {
  const allowedDirectMimes = ['image/jpeg', 'image/png', 'image/webp'];
  const { img, width: origW, height: origH } = await loadImageDimensions(file);

  // Preserve 100% original file untouched whenever <= 2.8 MB (zero quality loss!)
  if (allowedDirectMimes.includes(file.type) && file.size <= MAX_UPLOAD_BYTES) {
    return {
      blob: file,
      width: origW,
      height: origH,
      original: true,
    };
  }

  // Only for oversized > 2.8 MB files: keep up to 2560px (2K QHD) with high-quality WebP/JPEG
  const maxLongEdge = 2560;
  const scale = Math.min(maxLongEdge / Math.max(origW, origH), 1);
  const targetW = Math.max(1, Math.round(origW * scale));
  const targetH = Math.max(1, Math.round(origH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, targetW, targetH);

  const attempts = [
    ['image/webp', 0.94],
    ['image/webp', 0.88],
    ['image/jpeg', 0.93],
    ['image/webp', 0.82],
    ['image/jpeg', 0.86],
  ];

  for (const [mime, q] of attempts) {
    const blob = await canvasToBlob(canvas, mime, q);
    if (blob && blob.size <= MAX_UPLOAD_BYTES && allowedDirectMimes.includes(blob.type)) {
      return {
        blob,
        width: targetW,
        height: targetH,
        original: false,
      };
    }
  }

  throw new Error('Ảnh vượt quá dung lượng tối đa 2.8 MB. Hãy chọn ảnh nhẹ hơn một chút.');
}

async function uploadHighQualityImage(file) {
  if (!auth.currentUser) {
    const signedIn = await triggerGoogleSignIn();
    if (!signedIn) throw new Error('Vui lòng đăng nhập Google trước khi tải ảnh.');
  }
  if (!isAdminUser(auth.currentUser)) {
    throw new Error('Chỉ tài khoản Chủ Shop mới có quyền tải ảnh.');
  }

  const prepared = await prepareHighQualityImageBlob(file);
  const token = await auth.currentUser.getIdToken();

  const res = await fetch('/api/admin/upload-image', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': prepared.blob.type || 'application/octet-stream',
    },
    body: prepared.blob,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.url) {
    throw new Error(data.error || 'Không thể tải ảnh chất lượng cao lên máy chủ.');
  }

  return {
    url: data.url,
    width: prepared.width,
    height: prepared.height,
    bytes: data.bytes || prepared.blob.size,
    original: prepared.original,
  };
}

function isValidImageString(val) {
  if (typeof val !== 'string' || val.length < 1 || val.length > 180000) return false;
  return (
    /^\/api\/images\/[A-Za-z0-9_-]{8,48}$/.test(val) ||
    /^\/assets\/[A-Za-z0-9._-]+$/.test(val) ||
    (val.length >= 8 && val.length <= 300 && /^https:\/\/[A-Za-z0-9./:?&_=%+#~@-]+$/.test(val)) ||
    /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(val)
  );
}

async function handleSaveAccount(e) {
  e.preventDefault();
  setAdminAlert('');

  if (pendingUploadsCount > 0) {
    setAdminAlert('Đang tải ảnh gốc HD lên máy chủ, vui lòng chờ vài giây rồi bấm Lưu.');
    return;
  }

  if (!auth.currentUser) {
    const signedIn = await triggerGoogleSignIn();
    if (!signedIn) return;
  }
  if (!isAdminUser(auth.currentUser)) {
    setAdminAlert('Chỉ tài khoản Chủ Shop mới có thể lưu tài khoản.');
    return;
  }

  const editId = document.getElementById('edit-account-id').value.trim();
  const rawCode = document
    .getElementById('acc-code')
    .value.trim()
    .replace(/^#/, '')
    .toUpperCase();
  const title = document.getElementById('acc-title').value.trim();
  const rank = document.getElementById('acc-rank').value;
  const loginType = document.getElementById('acc-login-type').value;
  const status = document.getElementById('acc-status').value;
  const price = Math.round(Number(document.getElementById('acc-price').value) || 0);
  const rawOrig = Number(document.getElementById('acc-original-price').value) || 0;
  const originalPrice = Math.round(rawOrig > 0 ? rawOrig : price);
  const heroesCount = Math.round(Number(document.getElementById('acc-heroes').value) || 1);
  const skinsCount = Math.round(Number(document.getElementById('acc-skins').value) || 0);
  const arcanaLevel = Math.round(Number(document.getElementById('acc-arcana').value) || 90);
  const rawWin = Number(String(document.getElementById('acc-winrate').value || '50').replace(',', '.'));
  const winRate = Number.isFinite(rawWin)
    ? Math.min(100, Math.max(0, Number(rawWin.toFixed(1))))
    : 50;
  const featured = Boolean(document.getElementById('acc-featured').checked);
  const description = document.getElementById('acc-description').value.trim().slice(0, 2000);

  const highlightSkins = document
    .getElementById('acc-highlight-skins')
    .value.split(',')
    .map((s) => s.trim())
    .filter((s) => s.length >= 1 && s.length <= 80)
    .slice(0, 10);

  const manualUrl = document.getElementById('acc-cover-url').value.trim();
  const coverImage = manualUrl || state.editorCover || '/assets/skin-cyber-gold.jpg';
  const galleryImages = state.editorGallery.filter(isValidImageString).slice(0, MAX_GALLERY_IMAGES);

  if (!/^[A-Za-z0-9_-]{2,24}$/.test(rawCode)) {
    setAdminAlert('Mã Acc chỉ gồm chữ, số, dấu gạch ngang (2–24 ký tự, ví dụ LQ-8809).');
    return;
  }
  if (title.length < 3 || title.length > 140) {
    setAdminAlert('Tiêu đề Acc cần từ 3 đến 140 ký tự.');
    return;
  }
  if (!ALLOWED_RANKS.includes(rank) || !ALLOWED_LOGINS.includes(loginType) || !ALLOWED_STATUSES.includes(status)) {
    setAdminAlert('Thông tin Rank, Liên kết hoặc Trạng thái không hợp lệ.');
    return;
  }
  if (price < 0 || price > 500000000 || originalPrice < 0 || originalPrice > 500000000) {
    setAdminAlert('Giá bán cần nằm trong khoảng 0đ – 500.000.000đ.');
    return;
  }
  if (heroesCount < 1 || heroesCount > 200 || skinsCount < 0 || skinsCount > 1000 || arcanaLevel < 0 || arcanaLevel > 120) {
    setAdminAlert('Thông số Tướng (1–200), Skin (0–1000) hoặc Ngọc (0–120) vượt giới hạn cho phép.');
    return;
  }
  if (!isValidImageString(coverImage)) {
    setAdminAlert(
      'Ảnh bìa không hợp lệ (chỉ nhận ảnh tải từ máy, ảnh mẫu, hoặc link https:// không chứa khoảng trắng/ký tự đặc biệt, tối đa 300 ký tự).'
    );
    return;
  }

  const saveBtn = document.getElementById('save-account-btn');
  if (saveBtn) saveBtn.disabled = true;

  const basePayload = {
    code: rawCode,
    title,
    rank,
    price,
    originalPrice,
    heroesCount,
    skinsCount,
    arcanaLevel,
    winRate,
    loginType,
    status,
    featured,
    highlightSkins,
    coverImage,
    galleryImages,
    description,
    updatedAt: serverTimestamp(),
  };

  let savedId = editId;
  let savedOk = false;
  try {
    await auth.currentUser.getIdToken();
    if (editId) {
      await updateDoc(doc(db, 'accounts', editId), basePayload);
      showToast(`Đã cập nhật Acc #${rawCode}! Sẵn sàng copy bài Zalo & Facebook.`);
    } else {
      const createdRef = await addDoc(collection(db, 'accounts'), {
        ...basePayload,
        ownerId: auth.currentUser.uid,
        createdAt: serverTimestamp(),
      });
      savedId = createdRef.id;
      showToast(`Đã đăng Acc mới #${rawCode} lên Web! Sẵn sàng copy bài Zalo & Facebook.`);
    }
    savedOk = true;
  } catch (err) {
    const errCode = err?.code || 'unknown';
    const errMsg = err?.message || String(err || '');
    if (errCode === 'unavailable' || errCode === 'deadline-exceeded') {
      setAdminAlert('Kết nối mạng tạm thời gián đoạn khi lưu tài khoản. Vui lòng bấm Lưu lại.');
    } else if (errCode === 'permission-denied') {
      setAdminAlert(
        `Không thể lưu tài khoản (permission-denied). Hãy thử Đăng xuất rồi Đăng nhập lại đúng Gmail Chủ Shop, hoặc kiểm tra xem có ô dữ liệu nào vượt giới hạn không. [${errMsg}]`
      );
    } else {
      setAdminAlert(`Không thể lưu dữ liệu tài khoản (${errCode}): ${errMsg}`);
    }
    handleFirestoreError(
      err,
      editId ? OperationType.UPDATE : OperationType.CREATE,
      editId ? `accounts/${editId}` : 'accounts'
    );
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }

  if (savedOk) {
    try {
      const savedSnapshot = {
        id: savedId,
        ...basePayload,
      };
      state.activeShareAccountId = savedId;
      switchAdminTab('share');
      renderShareComposer(savedSnapshot);
    } catch (uiErr) {
      console.error('Post-save share composer error:', uiErr);
    }
  }
}

async function handleSaveSettings(e) {
  e.preventDefault();
  setAdminAlert('');

  if (!auth.currentUser) {
    const signedIn = await triggerGoogleSignIn();
    if (!signedIn) return;
  }
  if (!isAdminUser(auth.currentUser)) {
    setAdminAlert('Chỉ tài khoản Chủ Shop mới có thể lưu cài đặt.');
    return;
  }

  const shopName = document.getElementById('cfg-shop-name').value.trim();
  const tagline = document.getElementById('cfg-tagline').value.trim();
  const zaloUrl = document.getElementById('cfg-zalo-url').value.trim();
  const zaloDisplay = document.getElementById('cfg-zalo-display').value.trim();
  const messengerUrl = document.getElementById('cfg-messenger-url').value.trim();
  const messengerDisplay = document.getElementById('cfg-messenger-display').value.trim();
  const warrantyPolicy = document.getElementById('cfg-warranty').value.trim();

  if (shopName.length < 2 || shopName.length > 80) {
    setAdminAlert('Tên Shop cần từ 2 đến 80 ký tự.');
    return;
  }
  if (!/^https:\/\/.+/.test(zaloUrl) || zaloUrl.length > 300) {
    setAdminAlert('Link Zalo phải bắt đầu bằng https:// (ví dụ https://zalo.me/0901234567).');
    return;
  }
  if (!/^https:\/\/.+/.test(messengerUrl) || messengerUrl.length > 300) {
    setAdminAlert('Link Messenger phải bắt đầu bằng https:// (ví dụ https://m.me/khoaccnguyenduc).');
    return;
  }
  if (zaloDisplay.length < 2 || zaloDisplay.length > 60 || messengerDisplay.length < 2 || messengerDisplay.length > 80) {
    setAdminAlert('Nhãn hiển thị Zalo và Facebook cần từ 2 ký tự trở lên.');
    return;
  }

  const btn = document.getElementById('save-settings-btn');
  if (btn) btn.disabled = true;

  const configRef = doc(db, 'shop_config', 'main');
  const mutableFields = {
    shopName,
    tagline: tagline.slice(0, 160),
    zaloUrl,
    zaloDisplay,
    messengerUrl,
    messengerDisplay,
    warrantyPolicy: warrantyPolicy.slice(0, 600),
    updatedAt: serverTimestamp(),
  };

  try {
    const existing = await getDoc(configRef);
    if (existing.exists()) {
      await updateDoc(configRef, mutableFields);
    } else {
      await setDoc(configRef, {
        ...mutableFields,
        ownerId: auth.currentUser.uid,
        createdAt: serverTimestamp(),
      });
    }
    state.shopConfig = { ...state.shopConfig, ...mutableFields };
    applyShopBranding();
    showToast('Đã cập nhật thông tin liên hệ của Shop!');
  } catch (err) {
    setAdminAlert('Không thể cập nhật cài đặt Shop.');
    handleFirestoreError(err, OperationType.WRITE, 'shop_config/main');
  } finally {
    if (btn) btn.disabled = false;
  }
}

function syncFilterUI() {
  const s = document.getElementById('search-input');
  const o = document.getElementById('filter-sort');
  if (s && s.value !== state.filters.search) s.value = state.filters.search;
  if (o) o.value = state.filters.sort;

  document.querySelectorAll('.status-tab').forEach((t) => {
    const active = t.getAttribute('data-status') === state.filters.status;
    t.classList.toggle('is-active', active);
    t.setAttribute('aria-selected', String(active));
  });

  document.querySelectorAll('[data-price]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.getAttribute('data-price') === state.filters.price);
  });

  document.querySelectorAll('[data-rank]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.getAttribute('data-rank') === state.filters.rank);
  });
}

function resetFilters() {
  state.filters = {
    status: 'all',
    search: '',
    rank: 'all',
    price: 'all',
    sort: 'smart',
  };
  syncFilterUI();
  renderCatalog();
}

function tryOpenDeepLinkedAccount() {
  if (deepLinkHandled || !state.accounts.length) return;
  deepLinkHandled = true;
  const code = new URL(window.location.href).searchParams.get('acc');
  if (!code) return;
  const target = state.accounts.find(
    (a) => a.code.toLowerCase() === code.trim().replace(/^#/, '').toLowerCase()
  );
  if (target) openDetailModal(target.id);
}

async function loadInitialPublicCatalog() {
  const errBanner = document.getElementById('catalog-error-banner');
  try {
    const res = await fetch('/api/catalog', { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const payload = await res.json();
    if (payload.adminEmail) state.adminEmail = payload.adminEmail;
    if (payload.shopConfig) {
      state.shopConfig = { ...state.shopConfig, ...payload.shopConfig };
      applyShopBranding();
    }
    if (Array.isArray(payload.accounts)) {
      state.accounts = payload.accounts;
      state.loaded = true;
      renderCatalog();
      tryOpenDeepLinkedAccount();
    }
    if (errBanner) errBanner.hidden = true;
  } catch (err) {
    console.error('Failed to fetch /api/catalog:', err);
    if (errBanner) {
      errBanner.hidden = false;
      errBanner.textContent = 'Không thể kết nối tới danh mục tài khoản. Vui lòng tải lại trang.';
    }
  }
}

function attachRealtimeListeners(user) {
  if (unsubAccounts) {
    unsubAccounts();
    unsubAccounts = null;
  }
  if (unsubShopConfig) {
    unsubShopConfig();
    unsubShopConfig = null;
  }
  if (!user) return;

  const accountsQuery = query(
    collection(db, 'accounts'),
    orderBy('createdAt', 'desc'),
    limit(100)
  );

  unsubAccounts = onSnapshot(
    accountsQuery,
    (snap) => {
      state.accounts = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          code: data.code || '',
          title: data.title || '',
          rank: data.rank || 'Cao Thủ',
          price: Number(data.price) || 0,
          originalPrice: Number(data.originalPrice) || 0,
          heroesCount: Number(data.heroesCount) || 0,
          skinsCount: Number(data.skinsCount) || 0,
          arcanaLevel: Number(data.arcanaLevel) || 90,
          winRate: Number(data.winRate) || 50,
          loginType: data.loginType || 'Trắng thông tin',
          status: data.status || 'available',
          featured: Boolean(data.featured),
          highlightSkins: Array.isArray(data.highlightSkins) ? data.highlightSkins : [],
          coverImage: data.coverImage || '/assets/skin-cyber-gold.jpg',
          galleryImages: Array.isArray(data.galleryImages) ? data.galleryImages : [],
          description: data.description || '',
          createdAtMs: data.createdAt?.toMillis ? data.createdAt.toMillis() : Date.now(),
        };
      });
      state.loaded = true;
      renderCatalog();
      tryOpenDeepLinkedAccount();
      if (isAdminUser(state.user)) {
        renderAdminList();
      }
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'accounts')
  );

  if (isAdminUser(user)) {
    unsubShopConfig = onSnapshot(
      doc(db, 'shop_config', 'main'),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        state.shopConfig = {
          shopName: data.shopName || state.shopConfig.shopName,
          tagline: data.tagline ?? state.shopConfig.tagline,
          zaloUrl: data.zaloUrl || state.shopConfig.zaloUrl,
          zaloDisplay: data.zaloDisplay || state.shopConfig.zaloDisplay,
          messengerUrl: data.messengerUrl || state.shopConfig.messengerUrl,
          messengerDisplay: data.messengerDisplay || state.shopConfig.messengerDisplay,
          warrantyPolicy: data.warrantyPolicy ?? state.shopConfig.warrantyPolicy,
        };
        applyShopBranding();
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'shop_config/main')
    );
  }
}

function wireEvents() {
  // Status filter tabs
  document.querySelectorAll('.status-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.filters.status = tab.getAttribute('data-status') || 'all';
      syncFilterUI();
      renderCatalog();
    });
  });

  // 1-Tap Price chips
  document.querySelectorAll('[data-price]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.filters.price = btn.getAttribute('data-price') || 'all';
      syncFilterUI();
      renderCatalog();
    });
  });

  // 1-Tap Rank chips
  document.querySelectorAll('[data-rank]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.filters.rank = btn.getAttribute('data-rank') || 'all';
      syncFilterUI();
      renderCatalog();
    });
  });

  // Search input + quick clear
  const searchInput = document.getElementById('search-input');
  searchInput?.addEventListener('input', (e) => {
    state.filters.search = e.target.value;
    renderCatalog();
  });

  document.getElementById('search-clear-btn')?.addEventListener('click', () => {
    state.filters.search = '';
    if (searchInput) {
      searchInput.value = '';
      searchInput.focus();
    }
    renderCatalog();
  });

  document.getElementById('filter-sort')?.addEventListener('change', (e) => {
    state.filters.sort = e.target.value;
    renderCatalog();
  });

  document.getElementById('reset-filters-btn')?.addEventListener('click', resetFilters);

  // Back to top visibility & scroll
  const backToTopBtn = document.getElementById('back-to-top-btn');
  window.addEventListener(
    'scroll',
    () => {
      if (backToTopBtn) {
        backToTopBtn.hidden = window.scrollY < 420;
      }
    },
    { passive: true }
  );
  backToTopBtn?.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // Delegated clicks for cards, detail modal, skin quick-filter, and admin rows
  document.addEventListener('click', async (e) => {
    const copyBtn = e.target.closest('[data-copy-code]');
    if (copyBtn) {
      e.stopPropagation();
      const acc = state.accounts.find((a) => a.id === copyBtn.getAttribute('data-copy-code'));
      if (acc) {
        await copyTextToClipboard(buildOrderMessage(acc));
        showToast(`Đã sao chép Mã #${acc.code} kèm thông tin Acc!`);
      }
      return;
    }

    const zaloBtn = e.target.closest('[data-contact-zalo]');
    if (zaloBtn) {
      e.stopPropagation();
      const acc = state.accounts.find((a) => a.id === zaloBtn.getAttribute('data-contact-zalo'));
      if (acc) await handleContactAction(acc, 'zalo');
      return;
    }

    const msgBtn = e.target.closest('[data-contact-messenger]');
    if (msgBtn) {
      e.stopPropagation();
      const acc = state.accounts.find(
        (a) => a.id === msgBtn.getAttribute('data-contact-messenger')
      );
      if (acc) await handleContactAction(acc, 'messenger');
      return;
    }

    const detailTrigger = e.target.closest('[data-open-detail]');
    if (detailTrigger) {
      openDetailModal(detailTrigger.getAttribute('data-open-detail'));
      return;
    }

    const shareBtn = e.target.closest('[data-share-acc]');
    if (shareBtn) {
      const acc = state.accounts.find((a) => a.id === shareBtn.getAttribute('data-share-acc'));
      if (acc) {
        state.activeShareAccountId = acc.id;
        switchAdminTab('share');
        renderShareComposer(acc);
      }
      return;
    }

    const editBtn = e.target.closest('[data-edit-acc]');
    if (editBtn) {
      const acc = state.accounts.find((a) => a.id === editBtn.getAttribute('data-edit-acc'));
      if (acc) {
        resetEditorForm(acc);
        switchAdminTab('editor');
      }
      return;
    }

    const delBtn = e.target.closest('[data-delete-acc]');
    if (delBtn) {
      const id = delBtn.getAttribute('data-delete-acc');
      const acc = state.accounts.find((a) => a.id === id);
      if (!acc || !isAdminUser(auth.currentUser)) return;
      if (!window.confirm(`Xoá vĩnh viễn Acc #${acc.code} khỏi danh mục?`)) return;
      try {
        await deleteDoc(doc(db, 'accounts', id));
        showToast(`Đã xoá Acc #${acc.code}.`);
      } catch (err) {
        setAdminAlert('Không thể xoá tài khoản.');
        handleFirestoreError(err, OperationType.DELETE, `accounts/${id}`);
      }
    }
  });

  // Detail modal topbar controls (Prev/Next account, Share link, Close)
  document.getElementById('detail-prev-acc-btn')?.addEventListener('click', () => {
    const list = state.filteredAccounts.length ? state.filteredAccounts : state.accounts;
    const idx = list.findIndex((a) => a.id === state.activeDetailId);
    if (idx > 0) openDetailModal(list[idx - 1].id);
  });

  document.getElementById('detail-next-acc-btn')?.addEventListener('click', () => {
    const list = state.filteredAccounts.length ? state.filteredAccounts : state.accounts;
    const idx = list.findIndex((a) => a.id === state.activeDetailId);
    if (idx >= 0 && idx < list.length - 1) openDetailModal(list[idx + 1].id);
  });

  document.getElementById('detail-share-btn')?.addEventListener('click', async () => {
    const acc = state.accounts.find((a) => a.id === state.activeDetailId);
    if (!acc) return;
    const shareUrl = new URL(window.location.href);
    shareUrl.searchParams.set('acc', acc.code);
    await copyTextToClipboard(shareUrl.toString());
    showToast(`Đã copy link chia sẻ trực tiếp Acc #${acc.code}!`);
  });

  const detailModal = document.getElementById('detail-modal');
  document.getElementById('close-detail-modal-btn')?.addEventListener('click', closeDetailModal);
  detailModal?.addEventListener('click', (e) => {
    if (e.target === detailModal) closeDetailModal();
  });

  // Fullscreen image lightbox controls
  const lightbox = document.getElementById('image-lightbox');
  const closeLightbox = () => {
    setLightboxZoom(false);
    if (lightbox) lightbox.hidden = true;
  };
  document.getElementById('close-lightbox-btn')?.addEventListener('click', closeLightbox);
  document.getElementById('lightbox-zoom-btn')?.addEventListener('click', () => {
    if (!lightbox) return;
    setLightboxZoom(!lightbox.classList.contains('is-zoomed'));
  });
  document.getElementById('lightbox-img')?.addEventListener('click', () => {
    if (!lightbox) return;
    setLightboxZoom(!lightbox.classList.contains('is-zoomed'));
  });
  document.getElementById('lightbox-prev-btn')?.addEventListener('click', () => {
    setActiveGallerySlide(state.activeGalleryIndex - 1);
  });
  document.getElementById('lightbox-next-btn')?.addEventListener('click', () => {
    setActiveGallerySlide(state.activeGalleryIndex + 1);
  });
  lightbox?.addEventListener('click', (e) => {
    if (e.target === lightbox) closeLightbox();
  });

  // Quick status change inside Admin list
  document.getElementById('admin-accounts-list')?.addEventListener('change', async (e) => {
    const sel = e.target.closest('[data-quick-status]');
    if (!sel || !isAdminUser(auth.currentUser)) return;
    const id = sel.getAttribute('data-quick-status');
    const newStatus = sel.value;
    if (!ALLOWED_STATUSES.includes(newStatus)) return;
    try {
      await updateDoc(doc(db, 'accounts', id), {
        status: newStatus,
        updatedAt: serverTimestamp(),
      });
      showToast(`Đã đổi trạng thái sang "${statusLabel(newStatus)}".`);
    } catch (err) {
      setAdminAlert('Không thể cập nhật trạng thái.');
      handleFirestoreError(err, OperationType.UPDATE, `accounts/${id}`);
    }
  });

  // Admin modal open/close
  const adminModal = document.getElementById('admin-modal');
  const openAdmin = () => {
    updateAdminAuthUI();
    if (adminModal) adminModal.hidden = false;
  };
  document.getElementById('open-admin-btn')?.addEventListener('click', openAdmin);
  document.getElementById('footer-admin-btn')?.addEventListener('click', openAdmin);
  document.getElementById('close-admin-modal-btn')?.addEventListener('click', () => {
    if (adminModal) adminModal.hidden = true;
  });
  adminModal?.addEventListener('click', (e) => {
    if (e.target === adminModal) adminModal.hidden = true;
  });

  // Global keyboard shortcuts (Esc to close, ArrowLeft/Right for gallery, '/' to focus search)
  document.addEventListener('keydown', (e) => {
    const isTyping = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);

    if (e.key === 'Escape') {
      if (lightbox && !lightbox.hidden) closeLightbox();
      else if (detailModal && !detailModal.hidden) closeDetailModal();
      else if (adminModal && !adminModal.hidden) adminModal.hidden = true;
      return;
    }

    if ((detailModal && !detailModal.hidden) || (lightbox && !lightbox.hidden)) {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setActiveGallerySlide(state.activeGalleryIndex - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setActiveGallerySlide(state.activeGalleryIndex + 1);
      }
      return;
    }

    if (e.key === '/' && !isTyping && adminModal?.hidden) {
      e.preventDefault();
      searchInput?.focus();
    }
  });

  // Footer Zalo button: open native Zalo app on mobile or chat.zalo.me on desktop
  document.getElementById('footer-zalo-link')?.addEventListener('click', (e) => {
    e.preventDefault();
    openExternalChannel('zalo', state.shopConfig.zaloUrl);
  });

  // Google Sign-In & Sign-Out
  document.getElementById('google-signin-btn')?.addEventListener('click', triggerGoogleSignIn);
  document.getElementById('signout-btn')?.addEventListener('click', async () => {
    await signOut(auth);
    showToast('Đã đăng xuất khỏi phiên quản trị.');
  });

  // Admin navigation tabs
  document.querySelectorAll('[data-admin-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.getAttribute('data-admin-tab');
      if (tab === 'editor' && !document.getElementById('edit-account-id').value) {
        resetEditorForm(null);
      }
      switchAdminTab(tab);
    });
  });

  document.getElementById('new-account-cta-btn')?.addEventListener('click', () => {
    resetEditorForm(null);
    switchAdminTab('editor');
  });
  document.getElementById('cancel-edit-btn')?.addEventListener('click', () => {
    resetEditorForm(null);
    switchAdminTab('accounts');
  });

  // Preset cover image picker
  document.querySelectorAll('.preset-thumb').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = btn.getAttribute('data-preset');
      if (preset) updateCoverPreview(preset);
    });
  });

  document.getElementById('acc-cover-url')?.addEventListener('input', (e) => {
    const val = e.target.value.trim();
    if (val) updateCoverPreview(val);
  });

  document.getElementById('acc-cover-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAdminAlert('');
    setUploadingDelta(1);
    setUploadMeta('cover-upload-meta', 'Đang tải ảnh bìa chất lượng cao lên máy chủ...');
    try {
      const uploaded = await uploadHighQualityImage(file);
      updateCoverPreview(uploaded.url);
      const tag = uploaded.original ? 'Ảnh gốc 100%' : 'Ảnh 2K HD';
      setUploadMeta(
        'cover-upload-meta',
        `✓ ${tag} • ${uploaded.width}×${uploaded.height} • ${formatBytesMb(uploaded.bytes)}`,
        true
      );
      showToast(`Đã tải ảnh bìa sắc nét (${uploaded.width}×${uploaded.height})!`);
    } catch (err) {
      setAdminAlert(err.message);
      setUploadMeta(
        'cover-upload-meta',
        'Giữ nguyên ảnh gốc sắc nét (tối đa 2.8 MB/ảnh; ảnh lớn hơn tự tối ưu 2K WebP).'
      );
    } finally {
      setUploadingDelta(-1);
    }
  });

  document.getElementById('acc-gallery-files')?.addEventListener('change', async (e) => {
    const remainingSlots = Math.max(0, MAX_GALLERY_IMAGES - state.editorGallery.length);
    const files = Array.from(e.target.files || []).slice(0, remainingSlots || MAX_GALLERY_IMAGES);
    e.target.value = '';
    if (files.length === 0) return;
    if (remainingSlots === 0) {
      setAdminAlert(`Đã đủ tối đa ${MAX_GALLERY_IMAGES} ảnh chi tiết. Hãy xoá bớt ảnh cũ trước khi thêm.`);
      return;
    }

    setAdminAlert('');
    setUploadingDelta(1);
    try {
      let done = 0;
      for (const f of files) {
        setUploadMeta('gallery-upload-meta', `Đang tải ảnh chi tiết HD (${done + 1}/${files.length})...`);
        const uploaded = await uploadHighQualityImage(f);
        state.editorGallery.push(uploaded.url);
        state.editorGallery = state.editorGallery.slice(0, MAX_GALLERY_IMAGES);
        renderGalleryPreview();
        done += 1;
      }
      setUploadMeta(
        'gallery-upload-meta',
        `✓ Đã tải ${done} ảnh chi tiết chất lượng cao (${state.editorGallery.length}/${MAX_GALLERY_IMAGES} ảnh).`,
        true
      );
      showToast(`Đã tải xong ${done} ảnh chi tiết HD!`);
    } catch (err) {
      setAdminAlert(err.message);
      setUploadMeta('gallery-upload-meta', '');
    } finally {
      setUploadingDelta(-1);
    }
  });

  document.getElementById('gallery-preview-strip')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-gallery-idx]');
    if (!btn) return;
    const idx = Number(btn.getAttribute('data-remove-gallery-idx'));
    if (Number.isInteger(idx) && idx >= 0 && idx < state.editorGallery.length) {
      state.editorGallery.splice(idx, 1);
      renderGalleryPreview();
      setUploadMeta(
        'gallery-upload-meta',
        state.editorGallery.length > 0
          ? `Hiện có ${state.editorGallery.length}/${MAX_GALLERY_IMAGES} ảnh chi tiết.`
          : ''
      );
    }
  });

  document.getElementById('clear-gallery-btn')?.addEventListener('click', () => {
    state.editorGallery = [];
    renderGalleryPreview();
    setUploadMeta('gallery-upload-meta', '');
  });

  // Seed demo accounts via backend verified route
  document.getElementById('seed-demo-btn')?.addEventListener('click', async () => {
    if (!isAdminUser(auth.currentUser)) return;
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch('/api/admin/seed-demo', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Lỗi nạp dữ liệu mẫu');
      showToast('Đã khôi phục 6 Acc mẫu chất lượng cao vào kho!');
    } catch (err) {
      setAdminAlert(err.message);
    }
  });

  // Phase 1: AI Margin Pricing (+15% / +18% / +20%)
  document.querySelectorAll('.ai-margin-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const margin = Number(btn.getAttribute('data-margin') || 18);
      applyAiMarginPricing(margin);
    });
  });

  document.getElementById('ai-cost-input')?.addEventListener('input', () => {
    applyAiMarginPricing(state.aiSelectedMargin);
  });

  document.getElementById('ai-round-step')?.addEventListener('change', () => {
    applyAiMarginPricing(state.aiSelectedMargin);
  });

  // Phase 1: Quick multi-photo HD upload (1st = Cover HD, 2..7 = Gallery HD) + keep local files for AI Vision
  document.getElementById('ai-quick-files')?.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []).slice(0, MAX_GALLERY_IMAGES + 1);
    e.target.value = '';
    if (files.length === 0) return;

    state.aiLocalFiles = files;
    setAdminAlert('');
    setUploadingDelta(1);
    setUploadMeta('ai-analyze-status', `Đang tải ${files.length} ảnh gốc HD lên kho ảnh...`);
    try {
      const first = await uploadHighQualityImage(files[0]);
      updateCoverPreview(first.url);
      const coverTag = first.original ? 'Ảnh gốc 100%' : 'Ảnh 2K HD';
      setUploadMeta(
        'cover-upload-meta',
        `✓ ${coverTag} • ${first.width}×${first.height} • ${formatBytesMb(first.bytes)}`,
        true
      );

      if (files.length > 1) {
        const galleryUrls = [];
        for (let i = 1; i < files.length; i++) {
          setUploadMeta('ai-analyze-status', `Đang tải ảnh gốc HD (${i + 1}/${files.length})...`);
          const up = await uploadHighQualityImage(files[i]);
          galleryUrls.push(up.url);
        }
        state.editorGallery = galleryUrls.slice(0, MAX_GALLERY_IMAGES);
        renderGalleryPreview();
        setUploadMeta(
          'gallery-upload-meta',
          `✓ Đã tải ${galleryUrls.length}/${MAX_GALLERY_IMAGES} ảnh chi tiết HD.`,
          true
        );
      }

      setUploadMeta(
        'ai-analyze-status',
        `✓ Đã nạp ${files.length} ảnh HD! Bấm "AI Đọc Ảnh & Điền Form" hoặc chỉnh thông số bên dưới.`,
        true
      );
      showToast(`Đã tải xong ${files.length} ảnh gốc HD!`);
    } catch (err) {
      setAdminAlert(err.message);
      setUploadMeta('ai-analyze-status', '');
    } finally {
      setUploadingDelta(-1);
    }
  });

  // Phase 1: Gemini Vision AI Read Screenshot & Auto-fill Form
  document.getElementById('ai-analyze-btn')?.addEventListener('click', async () => {
    setAdminAlert('');
    const apiKey = getSavedGeminiKey();
    if (!apiKey) {
      setAdminAlert(
        'Chưa gắn Gemini API Key. Hãy mở tab "Cài đặt & AI" để dán Key miễn phí từ Google AI Studio.'
      );
      return;
    }

    const imageSources =
      state.aiLocalFiles.length > 0
        ? state.aiLocalFiles.slice(0, 3)
        : [state.editorCover, ...state.editorGallery]
            .filter((u) => u && !u.startsWith('/assets/'))
            .slice(0, 3);

    if (imageSources.length === 0) {
      setAdminAlert('Hãy chọn ít nhất 1 ảnh Acc từ máy trước khi bấm AI đọc ảnh.');
      return;
    }

    const btn = document.getElementById('ai-analyze-btn');
    if (btn) btn.disabled = true;
    setUploadMeta('ai-analyze-status', 'AI đang đọc ảnh Liên Quân để trích xuất Rank, Tướng, Skin...');

    try {
      const sourceNote = document.getElementById('ai-source-note')?.value.trim() || '';
      const result = await analyzeAccountImagesWithGemini({
        apiKey,
        imageSources,
        sourceNote,
        allowedRanks: ALLOWED_RANKS,
        allowedLogins: ALLOWED_LOGINS,
      });

      const setVal = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.value = String(v);
      };
      setVal('acc-rank', result.rank);
      setVal('acc-login-type', result.loginType);
      setVal('acc-heroes', result.heroesCount);
      setVal('acc-skins', result.skinsCount);
      setVal('acc-arcana', result.arcanaLevel);
      setVal('acc-winrate', result.winRate);
      setVal('acc-title', result.title);
      setVal('acc-highlight-skins', result.highlightSkins.join(', '));
      setVal('acc-description', result.description);

      // Apply margin pricing automatically if source cost was entered
      if (document.getElementById('ai-cost-input')?.value.trim()) {
        applyAiMarginPricing(state.aiSelectedMargin);
      }

      setUploadMeta(
        'ai-analyze-status',
        `✓ AI đã điền xong: Rank ${result.rank} • ${result.heroesCount} Tướng • ${result.skinsCount} Skin. Kiểm tra nhanh rồi bấm Lưu!`,
        true
      );
      showToast('AI đã đọc ảnh và tự điền xong form Acc!');
    } catch (err) {
      setAdminAlert(err.message);
      setUploadMeta('ai-analyze-status', '');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  // Phase 1: Multi-channel Post Composer (Zalo & Facebook 1-Tap Copy)
  document.getElementById('share-account-select')?.addEventListener('change', (e) => {
    renderShareComposer(e.target.value);
  });

  document.getElementById('copy-zalo-post-btn')?.addEventListener('click', async () => {
    const txt = document.getElementById('share-zalo-text')?.value || '';
    if (!txt) return;
    await copyTextToClipboard(txt);
    showToast('Đã copy bài đăng Nhóm Zalo! Dán ngay vào nhóm Zalo của bạn.');
  });

  document.getElementById('copy-fb-post-btn')?.addEventListener('click', async () => {
    const txt = document.getElementById('share-fb-text')?.value || '';
    if (!txt) return;
    await copyTextToClipboard(txt);
    showToast('Đã copy bài đăng Facebook! Dán ngay lên Facebook của bạn.');
  });

  document.getElementById('share-copy-link-btn')?.addEventListener('click', async () => {
    const acc =
      state.accounts.find((a) => a.id === state.activeShareAccountId) || state.accounts[0];
    if (!acc) return;
    await copyTextToClipboard(buildAccountDirectUrl(acc.code));
    showToast(`Đã copy link trực tiếp Acc #${acc.code}!`);
  });

  document.getElementById('share-next-new-btn')?.addEventListener('click', () => {
    resetEditorForm(null);
    switchAdminTab('editor');
  });

  // Phase 1: Local Gemini API Key Settings
  document.getElementById('save-gemini-key-btn')?.addEventListener('click', () => {
    const input = document.getElementById('cfg-gemini-key');
    const raw = (input?.value || '').trim();
    if (!raw || raw.startsWith('••')) {
      setAdminAlert('Hãy dán Gemini API Key mới (bắt đầu bằng AIza...) rồi bấm Lưu Key AI.');
      return;
    }
    setAdminAlert('');
    saveGeminiKey(raw);
    syncAiKeyStatusUI();
    showToast('Đã lưu Gemini API Key cục bộ trên trình duyệt này!');
  });

  document.getElementById('clear-gemini-key-btn')?.addEventListener('click', () => {
    clearGeminiKey();
    syncAiKeyStatusUI();
    showToast('Đã xoá Gemini API Key khỏi trình duyệt.');
  });

  // Phase 2: Telegram Bot Setup & Pairing
  const renderTelegramBotStatus = (status) => {
    const pill = document.getElementById('tg-bot-status-pill');
    const tokenInput = document.getElementById('tg-bot-token');
    const roundSelect = document.getElementById('tg-round-step');
    const openLink = document.getElementById('tg-open-bot-link');
    const unpairBtn = document.getElementById('tg-unpair-btn');
    const disconnectBtn = document.getElementById('tg-disconnect-btn');
    const pairBox = document.getElementById('tg-pair-box');
    const pairCmd = document.getElementById('tg-pair-cmd');
    const metaHint = document.getElementById('tg-bot-meta-hint');

    if (roundSelect && status.defaultRoundStep) {
      roundSelect.value = String(status.defaultRoundStep);
    }
    if (tokenInput) {
      tokenInput.value = '';
      tokenInput.placeholder = status.configured
        ? 'Đã lưu Bot Token (chỉ nhập nếu muốn đổi Bot mới)'
        : '123456789:AAH... (dán Token từ BotFather)';
    }

    if (pill) {
      if (status.configured && status.ownerPaired) {
        pill.textContent = `✓ Đang chạy @${status.botUsername || 'Bot'}`;
        pill.classList.add('is-ready');
      } else if (status.configured) {
        pill.textContent = `Chờ ghép Telegram (@${status.botUsername || 'Bot'})`;
        pill.classList.remove('is-ready');
      } else {
        pill.textContent = 'Chưa kích hoạt';
        pill.classList.remove('is-ready');
      }
    }

    if (openLink) {
      if (status.configured && status.botUsername) {
        openLink.href = `https://t.me/${status.botUsername}`;
        openLink.textContent = `Mở @${status.botUsername} ↗`;
        openLink.hidden = false;
      } else {
        openLink.hidden = true;
      }
    }

    if (unpairBtn) unpairBtn.hidden = !status.ownerPaired;
    if (disconnectBtn) disconnectBtn.hidden = !status.configured;

    if (pairBox && pairCmd) {
      if (status.configured && !status.ownerPaired && status.linkCode) {
        pairCmd.textContent = `/link ${status.linkCode}`;
        pairBox.hidden = false;
      } else {
        pairBox.hidden = true;
      }
    }

    if (metaHint) {
      if (status.configured && status.ownerPaired) {
        const aiText = status.hasGeminiKey ? 'Đã đồng bộ Gemini AI' : 'Chưa đồng bộ Gemini AI (hãy bấm Kích hoạt để đồng bộ)';
        metaHint.textContent = `✓ Đã ghép độc quyền với Telegram: ${status.ownerName || status.ownerChatIdMasked} • ${aiText}.`;
        metaHint.classList.add('is-success');
      } else if (status.configured) {
        metaHint.textContent = 'Bot đã kết nối máy chủ. Hãy copy lệnh /link ở trên và gửi vào Bot trên Telegram để hoàn tất.';
        metaHint.classList.remove('is-success');
      } else {
        metaHint.textContent = 'Chưa gắn Bot. Mở @BotFather → gõ /newbot → copy Token dán vào ô trên rồi bấm Kích hoạt.';
        metaHint.classList.remove('is-success');
      }
    }
  };

  window.__loadTelegramBotStatus = async () => {
    if (!auth.currentUser || !isAdminUser(auth.currentUser)) return;
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch('/api/admin/bot-config', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) renderTelegramBotStatus(data);
    } catch {
      // Non-fatal
    }
  };

  const postTelegramBotConfig = async (payload, triggerBtn) => {
    if (!auth.currentUser || !isAdminUser(auth.currentUser)) {
      setAdminAlert('Chỉ tài khoản Chủ Shop mới có thể cấu hình Telegram Bot.');
      return;
    }
    setAdminAlert('');
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch('/api/admin/bot-config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Không thể lưu cấu hình Telegram Bot.');
      }
      renderTelegramBotStatus(data);
      showToast(data.message || 'Đã cập nhật cấu hình Telegram Bot!');
    } catch (err) {
      setAdminAlert(err.message);
    } finally {
      if (triggerBtn) triggerBtn.disabled = false;
    }
  };

  document.getElementById('tg-save-bot-btn')?.addEventListener('click', (e) => {
    const botToken = (document.getElementById('tg-bot-token')?.value || '').trim();
    const defaultRoundStep = Number(document.getElementById('tg-round-step')?.value || 10000);
    const localGeminiKey = getSavedGeminiKey();
    postTelegramBotConfig(
      {
        botToken,
        geminiApiKey: localGeminiKey,
        defaultRoundStep,
      },
      e.currentTarget
    );
  });

  document.getElementById('tg-copy-link-cmd-btn')?.addEventListener('click', async () => {
    const cmd = document.getElementById('tg-pair-cmd')?.textContent?.trim() || '';
    if (!cmd || cmd.includes('---')) return;
    await copyTextToClipboard(cmd);
    showToast(`Đã copy lệnh "${cmd}"! Dán gửi vào Bot Telegram của bạn.`);
  });

  document.getElementById('tg-unpair-btn')?.addEventListener('click', (e) => {
    postTelegramBotConfig({ unpairOwner: true }, e.currentTarget);
  });

  document.getElementById('tg-disconnect-btn')?.addEventListener('click', (e) => {
    if (!window.confirm('Ngắt kết nối Telegram Bot hiện tại?')) return;
    postTelegramBotConfig({ disconnectBot: true }, e.currentTarget);
  });

  // Phase 3: Laptop Zalo Agent 24/7 Setup, Live Status & 1-Click ZIP Download
  const renderZaloWorkerStatus = (st, preserveInputs = false) => {
    const pill = document.getElementById('za-status-pill');
    const srcInput = document.getElementById('za-source-groups');
    const tgtInput = document.getElementById('za-target-group');
    const delaySelect = document.getElementById('za-delay-preset');
    const autoCheck = document.getElementById('za-auto-post');
    const clearQueueBtn = document.getElementById('za-clear-queue-btn');
    const metaHint = document.getElementById('za-meta-hint');

    if (!preserveInputs) {
      if (srcInput && Array.isArray(st.sourceGroupNames)) {
        srcInput.value = st.sourceGroupNames.join(', ');
      }
      if (tgtInput && typeof st.targetGroupName === 'string') {
        tgtInput.value = st.targetGroupName;
      }
      if (autoCheck && typeof st.autoPostZaloGroup === 'boolean') {
        autoCheck.checked = st.autoPostZaloGroup;
      }
      if (delaySelect && st.minDelaySec) {
        const key = `${st.minDelaySec}-${st.maxDelaySec}`;
        if (['75-165', '120-240', '45-90'].includes(key)) {
          delaySelect.value = key;
        }
      }
    }

    if (pill) {
      if (st.online && st.workerStatus === 'login_required') {
        pill.textContent = 'Chờ quét QR Zalo phụ';
        pill.classList.remove('is-ready');
      } else if (st.online) {
        pill.textContent = '✓ Laptop đang chạy 24/7';
        pill.classList.add('is-ready');
      } else {
        pill.textContent = 'Chưa bật trên Laptop';
        pill.classList.remove('is-ready');
      }
    }

    if (clearQueueBtn) {
      const qCount = Number(st.pendingQueueCount) || 0;
      clearQueueBtn.hidden = qCount <= 0;
      clearQueueBtn.textContent = `Xoá hàng đợi (${qCount})`;
    }

    if (metaHint) {
      const qText =
        Number(st.pendingQueueCount) > 0
          ? ` • Hàng đợi chờ đăng: ${st.pendingQueueCount} bài`
          : '';
      if (st.online) {
        metaHint.textContent = `🟢 ${st.workerNote || 'Laptop Zalo Agent đang kết nối trực tuyến'}${qText}.`;
        metaHint.classList.toggle('is-success', st.workerStatus !== 'login_required');
      } else {
        metaHint.textContent = `Điền tên nhóm nguồn & nhóm của bạn → bấm "Tải Bộ Cài Cho Laptop (.zip)" → giải nén và nháy đúp chạy trên Laptop (chỉ quét QR bằng nick Zalo phụ)${qText}.`;
        metaHint.classList.remove('is-success');
      }
    }
  };

  const collectZaloFormPayload = () => {
    const rawSources = document.getElementById('za-source-groups')?.value || '';
    const sourceGroupNames = rawSources
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    const targetGroupName = (document.getElementById('za-target-group')?.value || '').trim();
    const autoPostZaloGroup = Boolean(document.getElementById('za-auto-post')?.checked);
    const preset = (document.getElementById('za-delay-preset')?.value || '75-165').split('-');
    const minDelaySec = Number(preset[0]) || 75;
    const maxDelaySec = Number(preset[1]) || 165;
    return {
      sourceGroupNames,
      targetGroupName,
      autoPostZaloGroup,
      minDelaySec,
      maxDelaySec,
    };
  };

  window.__loadZaloWorkerStatus = async () => {
    if (!auth.currentUser || !isAdminUser(auth.currentUser)) return;
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch('/api/admin/zalo-worker-config', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) renderZaloWorkerStatus(data, false);
    } catch {
      // Non-fatal
    }
  };

  const postZaloWorkerConfig = async (payload, triggerBtn, preserveInputs = false) => {
    if (!auth.currentUser || !isAdminUser(auth.currentUser)) {
      setAdminAlert('Chỉ tài khoản Chủ Shop mới có thể cấu hình Zalo Agent.');
      return null;
    }
    setAdminAlert('');
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch('/api/admin/zalo-worker-config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Không thể lưu cấu hình Zalo Agent.');
      }
      renderZaloWorkerStatus(data, preserveInputs);
      if (data.message) showToast(data.message);
      return data;
    } catch (err) {
      setAdminAlert(err.message);
      return null;
    } finally {
      if (triggerBtn) triggerBtn.disabled = false;
    }
  };

  document.getElementById('za-save-config-btn')?.addEventListener('click', (e) => {
    postZaloWorkerConfig(collectZaloFormPayload(), e.currentTarget);
  });

  document.getElementById('za-download-zip-btn')?.addEventListener('click', async (e) => {
    if (!auth.currentUser || !isAdminUser(auth.currentUser)) {
      setAdminAlert('Vui lòng đăng nhập Gmail Chủ Shop trước khi tải bộ cài.');
      return;
    }
    const btn = e.currentTarget;
    btn.disabled = true;
    setAdminAlert('');
    try {
      // Save current group inputs first so server matches immediately
      await postZaloWorkerConfig(collectZaloFormPayload(), null);
      const token = await auth.currentUser.getIdToken();
      const res = await fetch('/api/admin/zalo-agent.zip', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Không thể tải bộ cài .zip.');
      }
      const blob = await res.blob();
      const dlUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = 'khoacc-zalo-agent.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(dlUrl), 5000);
      showToast('Đã tải khoacc-zalo-agent.zip! Giải nén trên Laptop rồi chạy 1-CAI-DAT-LAN-DAU.bat.');
    } catch (err) {
      setAdminAlert(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('za-test-capture-btn')?.addEventListener('click', (e) => {
    postZaloWorkerConfig({ requestTestCapture: true }, e.currentTarget, true);
  });

  document.getElementById('za-clear-queue-btn')?.addEventListener('click', (e) => {
    postZaloWorkerConfig({ clearQueue: true }, e.currentTarget, true);
  });

  document.getElementById('enqueue-zalo-post-btn')?.addEventListener('click', async (e) => {
    if (!auth.currentUser || !isAdminUser(auth.currentUser)) {
      setAdminAlert('Chỉ tài khoản Chủ Shop mới có thể đẩy bài tự động.');
      return;
    }
    const acc =
      state.accounts.find((a) => a.id === state.activeShareAccountId) || state.accounts[0];
    if (!acc?.id) return;

    const btn = e.currentTarget;
    btn.disabled = true;
    setAdminAlert('');
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch('/api/admin/zalo-worker-enqueue', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ accountId: acc.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Không thể đưa vào hàng đợi Nhóm Zalo.');
      }
      showToast(data.message || `Đã xếp hàng đăng Mã #${acc.code} vào Nhóm Zalo!`);
    } catch (err) {
      setAdminAlert(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('account-editor-form')?.addEventListener('submit', handleSaveAccount);
  document.getElementById('shop-settings-form')?.addEventListener('submit', handleSaveSettings);
}

function loadTelegramBotStatus() {
  if (typeof window.__loadTelegramBotStatus === 'function') {
    window.__loadTelegramBotStatus();
  }
}

function loadZaloWorkerStatus() {
  if (typeof window.__loadZaloWorkerStatus === 'function') {
    window.__loadZaloWorkerStatus();
  }
}

function formatLedgerMoney(n) {
  const v = Math.round(Number(n) || 0);
  return `${v.toLocaleString('vi-VN')}đ`;
}

let cachedLedgerItems = [];

async function loadAdminLedger() {
  if (!auth.currentUser || !isAdminUser(auth.currentUser)) return;
  const card = document.getElementById('admin-ledger-card');
  if (!card) return;
  try {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch('/api/admin/ledger', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return;

    const s = data.summary || {};
    const fmtBucket = (prefix, b) => {
      const valEl = document.getElementById(`ledger-${prefix}-profit`);
      const metaEl = document.getElementById(`ledger-${prefix}-meta`);
      const prof = Number(b?.profit) || 0;
      if (valEl) valEl.textContent = `${prof > 0 ? '+' : ''}${formatLedgerMoney(prof)}`;
      if (metaEl) metaEl.textContent = `${Number(b?.soldCount) || 0} acc • Thu ${formatLedgerMoney(b?.revenue)}`;
    };
    fmtBucket('today', s.today);
    fmtBucket('week', s.week);
    fmtBucket('month', s.month);

    const staleEl = document.getElementById('ledger-stale-count');
    const availEl = document.getElementById('ledger-avail-meta');
    if (staleEl) staleEl.textContent = String(Number(s.staleCount) || 0);
    if (availEl) availEl.textContent = `${Number(s.availCount) || 0} còn hàng`;

    cachedLedgerItems = Array.isArray(data.items) ? data.items : [];
    const sel = document.getElementById('ledger-acc-select');
    if (sel) {
      const prevVal = sel.value;
      sel.innerHTML =
        '<option value="">Chọn mã acc để nhập/sửa giá gốc…</option>' +
        cachedLedgerItems
          .map(
            (it) =>
              `<option value="${escapeHtml(it.accountId)}">#${escapeHtml(it.code)} — Bán ${formatLedgerMoney(it.sellPrice)}${
                it.costPrice > 0 ? ` • Gốc ${formatLedgerMoney(it.costPrice)}` : ''
              }${it.isStale ? ` (Tồn ${it.ageDays}d)` : ''}</option>`
          )
          .join('');
      if (prevVal) sel.value = prevVal;
    }
  } catch {
    // Non-fatal
  }
}

document.getElementById('refresh-ledger-btn')?.addEventListener('click', () => {
  loadAdminLedger();
});

document.getElementById('ledger-acc-select')?.addEventListener('change', (e) => {
  const id = e.currentTarget.value;
  const found = cachedLedgerItems.find((x) => x.accountId === id);
  const input = document.getElementById('ledger-cost-input');
  if (input) input.value = found && found.costPrice > 0 ? String(found.costPrice) : '';
});

document.getElementById('save-ledger-cost-btn')?.addEventListener('click', async (e) => {
  if (!auth.currentUser || !isAdminUser(auth.currentUser)) return;
  const sel = document.getElementById('ledger-acc-select');
  const input = document.getElementById('ledger-cost-input');
  const msgEl = document.getElementById('admin-ledger-msg');
  const accountId = sel?.value || '';
  if (!accountId) {
    showToast('Vui lòng chọn mã acc trước.');
    return;
  }
  const costPrice = Math.max(0, Math.round(Number(input?.value) || 0));
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch(`/api/admin/ledger/${encodeURIComponent(accountId)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ costPrice }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Không thể lưu giá gốc.');
    if (msgEl) {
      msgEl.hidden = false;
      msgEl.textContent = `Đã lưu giá gốc bí mật ${formatLedgerMoney(data.costPrice)} (Lãi dự kiến: ${
        data.profit >= 0 ? '+' : ''
      }${formatLedgerMoney(data.profit)}).`;
    }
    showToast('Đã lưu giá gốc & tính lại lãi ròng!');
    await loadAdminLedger();
  } catch (err) {
    setAdminAlert(err.message);
  } finally {
    btn.disabled = false;
  }
});

// Initialize app
applyShopBranding();
wireEvents();
loadInitialPublicCatalog();

onAuthStateChanged(auth, (user) => {
  state.user = user;
  updateAdminAuthUI();
  attachRealtimeListeners(user);
  if (user && isAdminUser(user)) {
    loadAdminLedger();
  }
});
