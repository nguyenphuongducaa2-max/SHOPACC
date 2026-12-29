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

const state = {
  accounts: [],
  shopConfig: {
    shopName: 'ARENA VAULT VN',
    tagline: 'Kho Acc Liên Quân Tuyển Chọn • Skin SSS, Thứ Nguyên & Trắng Thông Tin',
    zaloUrl: 'https://zalo.me/0901234567',
    zaloDisplay: '0901.234.567',
    messengerUrl: 'https://m.me/arenavaultvn',
    messengerDisplay: 'm.me/arenavaultvn',
    warrantyPolicy:
      'Cam kết đúng hình chụp thực tế 100%, hỗ trợ đổi mật khẩu và bàn giao trắng thông tin ngay sau khi chốt mã Acc.',
  },
  adminEmail: DEFAULT_ADMIN_EMAIL,
  user: null,
  filters: {
    status: 'all',
    search: '',
    rank: 'all',
    price: 'all',
    sort: 'newest',
  },
  editorCover: '/assets/skin-cyber-gold.jpg',
  editorGallery: [],
};

let unsubAccounts = null;
let unsubShopConfig = null;

function formatVnd(amount) {
  return `${Math.max(0, Math.round(Number(amount) || 0)).toLocaleString('vi-VN')}đ`;
}

function statusLabel(status) {
  if (status === 'reserved') return 'Đang giữ';
  if (status === 'sold') return 'Đã bán';
  return 'Còn hàng';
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
  }, 4200);
}

function buildOrderMessage(acc) {
  return `Chào shop, mình quan tâm Acc Liên Quân mã #${acc.code} (${acc.rank} • ${acc.heroesCount} Tướng • ${acc.skinsCount} Skin) giá ${formatVnd(acc.price)}. Acc này còn không ạ?`;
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

async function handleContactAction(acc, channel) {
  const msg = buildOrderMessage(acc);
  await copyTextToClipboard(msg);
  const channelName = channel === 'zalo' ? 'Zalo' : 'Facebook Messenger';
  showToast(`Đã copy Mã #${acc.code}! Hãy Dán (Paste) tin nhắn vào khung chat ${channelName}.`);
  const targetUrl =
    channel === 'zalo' ? state.shopConfig.zaloUrl : state.shopConfig.messengerUrl;
  window.open(targetUrl, '_blank', 'noopener,noreferrer');
}

function applyShopBranding() {
  const cfg = state.shopConfig;
  document.title = `${cfg.shopName} — Trưng Bày & Giao Dịch Acc Liên Quân`;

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
  setTxt('header-zalo-label', cfg.zaloDisplay);
  setTxt('hero-warranty-text', cfg.warrantyPolicy);
  setTxt('footer-shop-name', cfg.shopName);
  setTxt('footer-warranty-note', cfg.warrantyPolicy);

  setHref('header-zalo-link', cfg.zaloUrl);
  setHref('footer-zalo-link', cfg.zaloUrl);
  setHref('header-messenger-link', cfg.messengerUrl);
  setHref('footer-messenger-link', cfg.messengerUrl);

  // Sync settings form inputs if not actively focused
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

function renderHeroMetricsAndSpotlight() {
  const availableAccs = state.accounts.filter((a) => a.status === 'available');
  const totalSkins = state.accounts.reduce((sum, a) => sum + (Number(a.skinsCount) || 0), 0);
  const minPrice =
    availableAccs.length > 0
      ? Math.min(...availableAccs.map((a) => Number(a.price) || 0))
      : 0;

  const availEl = document.getElementById('stat-available-count');
  const skinsEl = document.getElementById('stat-total-skins');
  const minEl = document.getElementById('stat-min-price');

  if (availEl) availEl.textContent = String(availableAccs.length);
  if (skinsEl) skinsEl.textContent = `${totalSkins.toLocaleString('vi-VN')}+`;
  if (minEl) minEl.textContent = minPrice > 0 ? formatVnd(minPrice) : 'Liên hệ';

  const spotlightContainer = document.getElementById('hero-spotlight-container');
  if (!spotlightContainer) return;

  const spotlight =
    availableAccs.find((a) => a.featured) ||
    availableAccs[0] ||
    state.accounts[0];

  if (!spotlight) {
    spotlightContainer.innerHTML = '';
    return;
  }

  const skinsHtml = (spotlight.highlightSkins || [])
    .slice(0, 3)
    .map((s) => `<span class="skin-tag">${escapeHtml(s)}</span>`)
    .join('');

  spotlightContainer.innerHTML = `
    <article class="spotlight-card" id="hero-spotlight-card">
      <div class="spotlight-media" data-open-detail="${escapeHtml(spotlight.id)}" style="cursor:pointer">
        <img src="${escapeHtml(spotlight.coverImage)}" alt="${escapeHtml(spotlight.title)}" />
        <div class="spotlight-overlay">
          <div class="spotlight-top-row">
            <span class="vip-tag">Acc Tâm Điểm • #${escapeHtml(spotlight.code)}</span>
            <span class="status-badge status-badge--${escapeHtml(spotlight.status)}">
              ${escapeHtml(statusLabel(spotlight.status))}
            </span>
          </div>
          <div class="spotlight-top-row">
            <span class="rank-label">Rank ${escapeHtml(spotlight.rank)}</span>
            <span class="login-label">${escapeHtml(spotlight.loginType)} • ${spotlight.heroesCount} Tướng • ${spotlight.skinsCount} Skin</span>
          </div>
        </div>
      </div>
      <div class="spotlight-body">
        <h2 class="spotlight-title">${escapeHtml(spotlight.title)}</h2>
        <div class="skin-tags">${skinsHtml}</div>
        <div class="spotlight-footer">
          <div class="price-block">
            <span class="price-current">${formatVnd(spotlight.price)}</span>
            ${
              spotlight.originalPrice > spotlight.price
                ? `<span class="price-old">${formatVnd(spotlight.originalPrice)}</span>`
                : ''
            }
          </div>
          <div class="card-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-open-detail="${escapeHtml(spotlight.id)}">
              Xem chi tiết
            </button>
            <button type="button" class="btn btn-zalo btn-sm" data-contact-zalo="${escapeHtml(spotlight.id)}">
              Chốt Zalo
            </button>
          </div>
        </div>
      </div>
    </article>
  `;
}

function getFilteredAccounts() {
  const { status, search, rank, price, sort } = state.filters;
  const q = search.trim().toLowerCase();

  const filtered = state.accounts.filter((acc) => {
    if (status !== 'all' && acc.status !== status) return false;

    if (rank !== 'all') {
      if (rank === 'Vàng') {
        if (!['Vàng', 'Bạc', 'Đồng'].includes(acc.rank)) return false;
      } else if (acc.rank !== rank) {
        return false;
      }
    }

    if (price === 'under500' && acc.price >= 500000) return false;
    if (price === '500to1500' && (acc.price < 500000 || acc.price > 1500000)) return false;
    if (price === 'over1500' && acc.price <= 1500000) return false;

    if (q) {
      const haystack = [
        acc.code,
        `#${acc.code}`,
        acc.title,
        acc.rank,
        acc.loginType,
        ...(acc.highlightSkins || []),
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (sort === 'price-asc') return a.price - b.price;
    if (sort === 'price-desc') return b.price - a.price;
    if (sort === 'skins-desc') return b.skinsCount - a.skinsCount;
    return (b.createdAtMs || 0) - (a.createdAtMs || 0);
  });

  return filtered;
}

function renderCatalog() {
  const list = getFilteredAccounts();
  const grid = document.getElementById('account-grid');
  const summary = document.getElementById('catalog-result-summary');
  const resetBtn = document.getElementById('reset-filters-btn');

  const hasActiveFilter =
    state.filters.status !== 'all' ||
    state.filters.search.trim() !== '' ||
    state.filters.rank !== 'all' ||
    state.filters.price !== 'all';

  if (resetBtn) resetBtn.hidden = !hasActiveFilter;

  if (summary) {
    summary.textContent = `Hiển thị ${list.length} / ${state.accounts.length} tài khoản trong kho`;
  }

  if (!grid) return;

  if (list.length === 0) {
    grid.innerHTML = `
      <div class="empty-state">
        <h3>Không tìm thấy tài khoản phù hợp</h3>
        <p>Thử xoá bộ lọc hoặc tìm với tên Skin / bậc Rank khác.</p>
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

      return `
        <article class="acc-card ${isSold ? 'is-sold' : ''}" id="card-${escapeHtml(acc.id)}">
          <div class="acc-media" data-open-detail="${escapeHtml(acc.id)}">
            <img src="${escapeHtml(acc.coverImage)}" alt="${escapeHtml(acc.title)}" loading="lazy" />
            <div class="acc-media-top">
              <span class="code-badge">#${escapeHtml(acc.code)}</span>
              <span class="status-badge status-badge--${escapeHtml(acc.status)}">
                ${escapeHtml(statusLabel(acc.status))}
              </span>
            </div>
            <div class="acc-media-bottom">
              <span class="rank-label">${escapeHtml(acc.rank)}</span>
              <span class="login-label">${escapeHtml(acc.loginType)}</span>
            </div>
          </div>

          <div class="acc-content">
            <h3 class="acc-title" data-open-detail="${escapeHtml(acc.id)}">
              ${escapeHtml(acc.title)}
            </h3>

            <div class="acc-stats-bar">
              <div class="stat-cell">
                <span class="stat-num">${acc.heroesCount}</span>
                <span class="stat-cap">Tướng</span>
              </div>
              <div class="stat-cell">
                <span class="stat-num">${acc.skinsCount}</span>
                <span class="stat-cap">Trang phục</span>
              </div>
              <div class="stat-cell">
                <span class="stat-num">${acc.arcanaLevel}</span>
                <span class="stat-cap">Cấp Ngọc</span>
              </div>
            </div>

            <div class="skin-tags">
              ${visibleSkins.map((s) => `<span class="skin-tag">${escapeHtml(s)}</span>`).join('')}
              ${extraCount > 0 ? `<span class="skin-tag skin-tag--more">+${extraCount} skin</span>` : ''}
            </div>

            <div class="acc-footer">
              <div class="price-block">
                <span class="price-current">${formatVnd(acc.price)}</span>
                ${
                  acc.originalPrice > acc.price
                    ? `<span class="price-old">${formatVnd(acc.originalPrice)}</span>`
                    : ''
                }
              </div>
              <div class="card-actions">
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  data-copy-code="${escapeHtml(acc.id)}"
                  title="Sao chép mã Acc"
                >
                  Copy Mã
                </button>
                ${
                  isSold
                    ? `<button type="button" class="btn btn-ghost btn-sm" data-open-detail="${escapeHtml(acc.id)}">Chi tiết</button>`
                    : `<button type="button" class="btn btn-zalo btn-sm" data-contact-zalo="${escapeHtml(acc.id)}">Mua Zalo</button>`
                }
              </div>
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

function openDetailModal(accountId) {
  const acc = state.accounts.find((a) => a.id === accountId);
  if (!acc) return;

  const modal = document.getElementById('detail-modal');
  const body = document.getElementById('detail-modal-body');
  if (!modal || !body) return;

  const allImages = [acc.coverImage, ...(acc.galleryImages || [])].filter(Boolean);
  const isSold = acc.status === 'sold';

  body.innerHTML = `
    <div class="detail-grid">
      <div>
        <div class="detail-main-img">
          <img id="detail-active-image" src="${escapeHtml(allImages[0])}" alt="${escapeHtml(acc.title)}" />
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
                    data-detail-img="${escapeHtml(img)}"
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
        <div style="display:flex;align-items:center;gap:0.55rem;flex-wrap:wrap">
          <span class="code-badge">#${escapeHtml(acc.code)}</span>
          <span class="status-badge status-badge--${escapeHtml(acc.status)}">
            ${escapeHtml(statusLabel(acc.status))}
          </span>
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
                <p style="margin:0 0 0.4rem;font-size:0.78rem;color:var(--text-muted);font-weight:600">
                  SKIN HIẾM NỔI BẬT (${acc.highlightSkins.length})
                </p>
                <div class="skin-tags">
                  ${acc.highlightSkins.map((s) => `<span class="skin-tag">${escapeHtml(s)}</span>`).join('')}
                </div>
              </div>`
            : ''
        }

        ${acc.description ? `<p class="detail-desc">${escapeHtml(acc.description)}</p>` : ''}

        <div class="detail-contact-box">
          <div class="detail-price-row">
            <div>
              <span class="price-current" style="font-size:1.45rem">${formatVnd(acc.price)}</span>
              ${
                acc.originalPrice > acc.price
                  ? `<span class="price-old" style="margin-left:0.5rem">${formatVnd(acc.originalPrice)}</span>`
                  : ''
              }
            </div>
            <span style="font-size:0.78rem;color:var(--text-muted)">Tự động copy Mã #${escapeHtml(acc.code)}</span>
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
              Sao chép Mã Acc & nội dung hỏi mua
            </button>
          </div>
        </div>
      </div>
    </div>
  `;

  body.querySelectorAll('[data-detail-img]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const src = btn.getAttribute('data-detail-img');
      const mainImg = document.getElementById('detail-active-image');
      if (mainImg && src) mainImg.src = src;
      body.querySelectorAll('.detail-thumb-btn').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
    });
  });

  modal.hidden = false;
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

  // Check embedded iframe fallback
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

  if (!user) {
    if (authPanel) authPanel.hidden = false;
    if (workspace) workspace.hidden = true;
    if (userBadge) userBadge.hidden = true;
    if (signoutBtn) signoutBtn.hidden = true;
    if (adminBtnLabel) adminBtnLabel.textContent = 'Quản trị Shop';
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
    if (adminBtnLabel) adminBtnLabel.textContent = 'Quản trị (Chủ Shop)';
    if (fallbackBanner) fallbackBanner.hidden = true;
    renderAdminList();
  } else {
    if (authPanel) authPanel.hidden = false;
    if (workspace) workspace.hidden = true;
    if (adminBtnLabel) adminBtnLabel.textContent = 'Tài khoản Khách';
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

function switchAdminTab(tabName) {
  document.querySelectorAll('[data-admin-tab]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.getAttribute('data-admin-tab') === tabName);
  });
  const panes = ['accounts', 'editor', 'settings'];
  panes.forEach((p) => {
    const el = document.getElementById(`admin-pane-${p}`);
    if (el) el.hidden = p !== tabName;
  });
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

function renderGalleryPreview() {
  const strip = document.getElementById('gallery-preview-strip');
  if (!strip) return;
  strip.innerHTML = state.editorGallery
    .map(
      (img, i) => `
      <div class="gallery-preview-item" title="Ảnh phụ ${i + 1}">
        <img src="${escapeHtml(img)}" alt="Ảnh phụ ${i + 1}" />
      </div>
    `
    )
    .join('');
}

function resetEditorForm(existingAcc = null) {
  setAdminAlert('');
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
    state.editorGallery = [...(existingAcc.galleryImages || [])].slice(0, 3);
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

async function compressImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Không thể đọc tệp hình ảnh.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Định dạng ảnh không hợp lệ.'));
      img.onload = () => {
        const maxW = 920;
        const maxH = 540;
        let { width, height } = img;
        const ratio = Math.min(maxW / width, maxH / height, 1);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);

        let dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        if (dataUrl.length > 165000) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.52);
        }
        if (dataUrl.length > 175000) {
          reject(new Error('Ảnh quá lớn sau khi nén, vui lòng chọn ảnh nhẹ hơn.'));
          return;
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function isValidImageString(val) {
  if (typeof val !== 'string' || val.length < 1 || val.length > 180000) return false;
  return (
    /^\/assets\/[a-zA-Z0-9._-]+$/.test(val) ||
    /^https:\/\/.+/.test(val) ||
    /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(val)
  );
}

async function handleSaveAccount(e) {
  e.preventDefault();
  setAdminAlert('');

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
  const winRate = Math.min(
    100,
    Math.max(0, Number(Number(document.getElementById('acc-winrate').value || 50).toFixed(1)))
  );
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
  const galleryImages = state.editorGallery.filter(isValidImageString).slice(0, 3);

  // Strict client-side validation synchronized with firebase-blueprint.json & firestore.rules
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
    setAdminAlert('Ảnh bìa phải là ảnh tải từ máy, ảnh mẫu, hoặc link bắt đầu bằng https://.');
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

  try {
    if (editId) {
      await updateDoc(doc(db, 'accounts', editId), basePayload);
      showToast(`Đã cập nhật Acc #${rawCode} thành công!`);
    } else {
      await addDoc(collection(db, 'accounts'), {
        ...basePayload,
        ownerId: auth.currentUser.uid,
        createdAt: serverTimestamp(),
      });
      showToast(`Đã đăng Acc mới #${rawCode} lên trang trưng bày!`);
    }
    switchAdminTab('accounts');
  } catch (err) {
    setAdminAlert('Không thể lưu dữ liệu tài khoản. Vui lòng kiểm tra quyền quản trị.');
    handleFirestoreError(
      err,
      editId ? OperationType.UPDATE : OperationType.CREATE,
      editId ? `accounts/${editId}` : 'accounts'
    );
  } finally {
    if (saveBtn) saveBtn.disabled = false;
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
    setAdminAlert('Link Messenger phải bắt đầu bằng https:// (ví dụ https://m.me/tenshop).');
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
    showToast('Đã cập nhật thông tin liên hệ Zalo & Messenger của Shop!');
  } catch (err) {
    setAdminAlert('Không thể cập nhật cài đặt Shop.');
    handleFirestoreError(err, OperationType.WRITE, 'shop_config/main');
  } finally {
    if (btn) btn.disabled = false;
  }
}

function resetFilters() {
  state.filters = {
    status: 'all',
    search: '',
    rank: 'all',
    price: 'all',
    sort: 'newest',
  };
  const s = document.getElementById('search-input');
  const r = document.getElementById('filter-rank');
  const p = document.getElementById('filter-price');
  const o = document.getElementById('filter-sort');
  if (s) s.value = '';
  if (r) r.value = 'all';
  if (p) p.value = 'all';
  if (o) o.value = 'newest';
  document.querySelectorAll('.status-tab').forEach((t) => {
    t.classList.toggle('is-active', t.getAttribute('data-status') === 'all');
  });
  renderCatalog();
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
      renderHeroMetricsAndSpotlight();
      renderCatalog();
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
      renderHeroMetricsAndSpotlight();
      renderCatalog();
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
      document.querySelectorAll('.status-tab').forEach((t) => t.classList.remove('is-active'));
      tab.classList.add('is-active');
      renderCatalog();
    });
  });

  document.getElementById('search-input')?.addEventListener('input', (e) => {
    state.filters.search = e.target.value;
    renderCatalog();
  });
  document.getElementById('filter-rank')?.addEventListener('change', (e) => {
    state.filters.rank = e.target.value;
    renderCatalog();
  });
  document.getElementById('filter-price')?.addEventListener('change', (e) => {
    state.filters.price = e.target.value;
    renderCatalog();
  });
  document.getElementById('filter-sort')?.addEventListener('change', (e) => {
    state.filters.sort = e.target.value;
    renderCatalog();
  });
  document.getElementById('reset-filters-btn')?.addEventListener('click', resetFilters);

  document.getElementById('quick-guide-btn')?.addEventListener('click', () => {
    document.getElementById('process-section')?.scrollIntoView({ behavior: 'smooth' });
  });

  // Delegated clicks for cards, hero spotlight, and detail modal CTAs
  document.addEventListener('click', async (e) => {
    const detailTrigger = e.target.closest('[data-open-detail]');
    if (detailTrigger) {
      openDetailModal(detailTrigger.getAttribute('data-open-detail'));
      return;
    }

    const zaloBtn = e.target.closest('[data-contact-zalo]');
    if (zaloBtn) {
      const acc = state.accounts.find((a) => a.id === zaloBtn.getAttribute('data-contact-zalo'));
      if (acc) await handleContactAction(acc, 'zalo');
      return;
    }

    const msgBtn = e.target.closest('[data-contact-messenger]');
    if (msgBtn) {
      const acc = state.accounts.find(
        (a) => a.id === msgBtn.getAttribute('data-contact-messenger')
      );
      if (acc) await handleContactAction(acc, 'messenger');
      return;
    }

    const copyBtn = e.target.closest('[data-copy-code]');
    if (copyBtn) {
      const acc = state.accounts.find((a) => a.id === copyBtn.getAttribute('data-copy-code'));
      if (acc) {
        await copyTextToClipboard(buildOrderMessage(acc));
        showToast(`Đã sao chép Mã #${acc.code} kèm thông tin Acc vào bộ nhớ tạm!`);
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

  // Detail modal close
  const detailModal = document.getElementById('detail-modal');
  document.getElementById('close-detail-modal-btn')?.addEventListener('click', () => {
    if (detailModal) detailModal.hidden = true;
  });
  detailModal?.addEventListener('click', (e) => {
    if (e.target === detailModal) detailModal.hidden = true;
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

  // Escape key closes open modals
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (detailModal && !detailModal.hidden) detailModal.hidden = true;
      else if (adminModal && !adminModal.hidden) adminModal.hidden = true;
    }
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
    if (!file) return;
    try {
      const dataUrl = await compressImageFile(file);
      updateCoverPreview(dataUrl);
      showToast('Đã nén và nạp ảnh bìa từ máy!');
    } catch (err) {
      setAdminAlert(err.message);
    }
  });

  document.getElementById('acc-gallery-files')?.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []).slice(0, 3);
    if (files.length === 0) return;
    try {
      const compressed = [];
      for (const f of files) {
        compressed.push(await compressImageFile(f));
      }
      state.editorGallery = compressed.slice(0, 3);
      renderGalleryPreview();
      showToast(`Đã nạp ${compressed.length} ảnh chi tiết!`);
    } catch (err) {
      setAdminAlert(err.message);
    }
  });

  document.getElementById('clear-gallery-btn')?.addEventListener('click', () => {
    state.editorGallery = [];
    renderGalleryPreview();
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

  document.getElementById('account-editor-form')?.addEventListener('submit', handleSaveAccount);
  document.getElementById('shop-settings-form')?.addEventListener('submit', handleSaveSettings);
}

// Initialize app
wireEvents();
loadInitialPublicCatalog();

onAuthStateChanged(auth, (user) => {
  state.user = user;
  updateAdminAuthUI();
  attachRealtimeListeners(user);
});
