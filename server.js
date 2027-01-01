import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const firebaseConfigPath = path.join(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8'));

const ADMIN_EMAIL = 'nguyenphuongducaa2@gmail.com';

const adminApp =
  getApps().length > 0
    ? getApps()[0]
    : initializeApp({
        projectId: firebaseConfig.projectId,
      });

const adminAuth = getAuth(adminApp);
const adminDb = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);

const DEFAULT_SHOP_CONFIG = {
  shopName: 'Kho Acc Nguyễn Đức',
  tagline: 'Acc Ngon - Bổ - Rẻ - An toàn',
  zaloUrl: 'https://zalo.me/0374173848',
  zaloDisplay: '037.417.3848',
  messengerUrl: 'https://www.facebook.com/share/1CfDopH1rj/',
  messengerDisplay: 'Facebook Nguyễn Đức',
  warrantyPolicy:
    'Uy tín, tạo niềm tin. Cam kết acc như ảnh 99% (Rank và tỷ lệ thắng có thể lệch 1 chút)',
};

function buildInitialDemoAccounts(nowTs) {
  return [
    {
      id: 'acc-lq-8801',
      data: {
        code: 'LQ-8801',
        title: 'Full 118 Tướng • 342 Skin • Nakroth Thứ Nguyên & Murad Tuyệt Thế Thần Binh',
        rank: 'Chiến Tướng',
        price: 1850000,
        originalPrice: 2300000,
        heroesCount: 118,
        skinsCount: 342,
        arcanaLevel: 90,
        winRate: 64.8,
        loginType: 'Trắng thông tin',
        status: 'available',
        featured: true,
        highlightSkins: [
          'Nakroth Thứ Nguyên Vệ Thần',
          'Murad Tuyệt Thế Thần Binh',
          'Tulen Thần Sứ',
          'Raz Muay Thái',
          'Florentino Tinh Hệ',
          'Violet Thứ Nguyên Vệ Thần',
        ],
        coverImage: '/assets/skin-cyber-gold.jpg',
        galleryImages: [
          '/assets/skin-jade-dragon.jpg',
          '/assets/skin-crimson-paladin.jpg',
        ],
        description:
          'Acc tâm huyết mùa đầu, full 118 tướng và 10 bảng ngọc 90 chuẩn cho Đi Rừng - Đường Tà Thần. Sở hữu bộ sưu tập skin bậc SSS cực hiếm kèm hiệu ứng biến về độc quyền. Garena hoàn toàn trắng thông tin, chưa gắn CCCD hay SĐT.',
        ownerId: 'system_seed',
        createdAt: nowTs,
        updatedAt: nowTs,
      },
    },
    {
      id: 'acc-lq-8802',
      data: {
        code: 'LQ-8802',
        title: 'Tulen Thần Sứ • Lauriel Thứ Nguyên • Liliana Nguyệt Mị Ly (265 Skin)',
        rank: 'Cao Thủ',
        price: 1290000,
        originalPrice: 1550000,
        heroesCount: 114,
        skinsCount: 265,
        arcanaLevel: 90,
        winRate: 61.2,
        loginType: 'Trắng thông tin',
        status: 'available',
        featured: true,
        highlightSkins: [
          'Tulen Thần Sứ',
          'Lauriel Thứ Nguyên Vệ Thần',
          'Liliana Nguyệt Mị Ly',
          'Krixi Phù Thủy Thời Không',
          'Ilumia Lưỡng Nghi Long Hậu',
        ],
        coverImage: '/assets/skin-jade-dragon.jpg',
        galleryImages: ['/assets/skin-cyber-gold.jpg'],
        description:
          'Acc chuyên Mid cực cháy với dàn trang phục Pháp Sư bậc SSS/SS Hữu Hạn. Tỉ lệ thắng đẹp, uy tín 100 điểm, sẵn thẻ đổi tên trong túi đồ.',
        ownerId: 'system_seed',
        createdAt: Timestamp.fromMillis(nowTs.toMillis() - 60000),
        updatedAt: Timestamp.fromMillis(nowTs.toMillis() - 60000),
      },
    },
    {
      id: 'acc-lq-8803',
      data: {
        code: 'LQ-8803',
        title: 'Xạ Thủ Chủ Lực • Violet Thứ Nguyên • Hayate Tu La & Elsu Sứ Giả',
        rank: 'Cao Thủ',
        price: 950000,
        originalPrice: 1150000,
        heroesCount: 108,
        skinsCount: 214,
        arcanaLevel: 90,
        winRate: 58.5,
        loginType: 'Garena sạch',
        status: 'available',
        featured: false,
        highlightSkins: [
          'Violet Thứ Nguyên Vệ Thần',
          'Hayate Tu La Thánh Đế',
          'Elsu Sứ Giả Tận Thế',
          'Capheny Kimono',
          'Laville Xạ Thần Tinh Vệ',
        ],
        coverImage: '/assets/skin-crimson-paladin.jpg',
        galleryImages: ['/assets/skin-cyber-gold.jpg'],
        description:
          'Tối ưu cho anh em leo rank Xạ Thủ đường Rồng. Ngọc Chí Mạng - Tốc Đánh nâng tối đa cấp 3, 214 skin đồng đều các vị trí.',
        ownerId: 'system_seed',
        createdAt: Timestamp.fromMillis(nowTs.toMillis() - 120000),
        updatedAt: Timestamp.fromMillis(nowTs.toMillis() - 120000),
      },
    },
    {
      id: 'acc-lq-8804',
      data: {
        code: 'LQ-8804',
        title: 'Acc Giá Mềm Leo Rank • Raz Muay Thái & Ryoma Samurai (138 Skin)',
        rank: 'Tinh Anh',
        price: 420000,
        originalPrice: 550000,
        heroesCount: 95,
        skinsCount: 138,
        arcanaLevel: 90,
        winRate: 55.4,
        loginType: 'Trắng thông tin',
        status: 'available',
        featured: false,
        highlightSkins: [
          'Raz Muay Thái',
          'Ryoma Samurai Huyền Thoại',
          'Zuka Diệt Nguyệt Nguyên Soái',
          'Airi Bích Hải Thánh Nữ',
        ],
        coverImage: '/assets/skin-cyber-gold.jpg',
        galleryImages: [],
        description:
          'Mức giá cực tốt để sở hữu Raz Muay Thái chuẩn cảm giác tay, trắng thông tin Garena sang tên trong 1 nốt nhạc.',
        ownerId: 'system_seed',
        createdAt: Timestamp.fromMillis(nowTs.toMillis() - 180000),
        updatedAt: Timestamp.fromMillis(nowTs.toMillis() - 180000),
      },
    },
    {
      id: 'acc-lq-8805',
      data: {
        code: 'LQ-8805',
        title: 'Siêu Phẩm Sưu Tầm Thách Đấu • 410 Skin • Full Collab Anime Hiếm',
        rank: 'Thách Đấu',
        price: 3450000,
        originalPrice: 3900000,
        heroesCount: 118,
        skinsCount: 410,
        arcanaLevel: 90,
        winRate: 68.2,
        loginType: 'Trắng thông tin',
        status: 'reserved',
        featured: true,
        highlightSkins: [
          'Murad Zenitsu Agatsuma',
          'Keera Nezuko Kamado',
          'Yan Tanjiro Kamado',
          'Allain Kirito Hắc Kiếm Sĩ',
          'Butterfly Asuna Tia Chớp',
          'Nakroth Thứ Nguyên Vệ Thần',
        ],
        coverImage: '/assets/skin-jade-dragon.jpg',
        galleryImages: [
          '/assets/skin-crimson-paladin.jpg',
          '/assets/skin-cyber-gold.jpg',
        ],
        description:
          'Khung Thách Đấu 3 mùa liên tiếp, bộ sưu tập skin giới hạn không mở bán lại. Hiện đang có khách đặt cọc giữ mã.',
        ownerId: 'system_seed',
        createdAt: Timestamp.fromMillis(nowTs.toMillis() - 240000),
        updatedAt: Timestamp.fromMillis(nowTs.toMillis() - 240000),
      },
    },
    {
      id: 'acc-lq-8806',
      data: {
        code: 'LQ-8806',
        title: 'Acc Khởi Đầu Ngon Bổ Rẻ • Flo Tinh Hệ & Ngộ Không Siêu Việt (86 Skin)',
        rank: 'Kim Cương',
        price: 250000,
        originalPrice: 320000,
        heroesCount: 78,
        skinsCount: 86,
        arcanaLevel: 90,
        winRate: 53.9,
        loginType: 'Trắng thông tin',
        status: 'sold',
        featured: false,
        highlightSkins: [
          'Florentino Tinh Hệ',
          'Ngộ Không Siêu Việt 2.0',
          'Valhein Vũ Khí Tối Thượng',
        ],
        coverImage: '/assets/skin-crimson-paladin.jpg',
        galleryImages: [],
        description:
          'Acc sinh viên đầy đủ ngọc chuẩn cho Đấu Sĩ và Sát Thủ, đã giao dịch thành công.',
        ownerId: 'system_seed',
        createdAt: Timestamp.fromMillis(nowTs.toMillis() - 300000),
        updatedAt: Timestamp.fromMillis(nowTs.toMillis() - 300000),
      },
    },
  ];
}

function serializeAccount(id, data) {
  return {
    id,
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
    updatedAtMs: data.updatedAt?.toMillis ? data.updatedAt.toMillis() : Date.now(),
  };
}

function serializeShopConfig(data) {
  return {
    shopName: data.shopName || DEFAULT_SHOP_CONFIG.shopName,
    tagline: data.tagline ?? DEFAULT_SHOP_CONFIG.tagline,
    zaloUrl: data.zaloUrl || DEFAULT_SHOP_CONFIG.zaloUrl,
    zaloDisplay: data.zaloDisplay || DEFAULT_SHOP_CONFIG.zaloDisplay,
    messengerUrl: data.messengerUrl || DEFAULT_SHOP_CONFIG.messengerUrl,
    messengerDisplay: data.messengerDisplay || DEFAULT_SHOP_CONFIG.messengerDisplay,
    warrantyPolicy: data.warrantyPolicy ?? DEFAULT_SHOP_CONFIG.warrantyPolicy,
  };
}

let bootstrapPromise = null;

async function ensureInitialStorefrontData() {
  if (bootstrapPromise) return bootstrapPromise;
  bootstrapPromise = (async () => {
    const configRef = adminDb.collection('shop_config').doc('main');
    const configSnap = await configRef.get();
    if (!configSnap.exists) {
      const nowTs = Timestamp.now();
      const batch = adminDb.batch();
      batch.set(configRef, {
        ...DEFAULT_SHOP_CONFIG,
        ownerId: 'system_seed',
        createdAt: nowTs,
        updatedAt: nowTs,
      });

      const existingAccs = await adminDb.collection('accounts').limit(1).get();
      if (existingAccs.empty) {
        for (const item of buildInitialDemoAccounts(nowTs)) {
          batch.set(adminDb.collection('accounts').doc(item.id), item.data);
        }
      }
      await batch.commit();
    } else {
      const existingCfg = configSnap.data() || {};
      const legacyWarrantyValues = [
        'Cam kết đúng hình chụp thực tế 100%, hỗ trợ đổi mật khẩu và bàn giao trắng thông tin ngay sau khi chốt mã Acc.',
        'Đúng ảnh thực tế 100%, hỗ trợ đổi mật khẩu và bàn giao trắng thông tin ngay sau khi chốt mã Acc.',
      ];
      const patch = {};
      if (existingCfg.shopName === 'ARENA VAULT VN') {
        patch.shopName = DEFAULT_SHOP_CONFIG.shopName;
        patch.tagline = DEFAULT_SHOP_CONFIG.tagline;
        if (existingCfg.messengerUrl === 'https://m.me/arenavaultvn') {
          patch.messengerUrl = DEFAULT_SHOP_CONFIG.messengerUrl;
        }
        if (existingCfg.messengerDisplay === 'm.me/arenavaultvn') {
          patch.messengerDisplay = DEFAULT_SHOP_CONFIG.messengerDisplay;
        }
      } else if (
        existingCfg.shopName === 'Shop acc Nguyễn Đức' &&
        existingCfg.messengerDisplay === 'm.me/arenavaultvn'
      ) {
        patch.shopName = 'Kho Acc Nguyễn Đức';
        patch.messengerDisplay = 'Facebook Nguyễn Đức';
      }
      if (legacyWarrantyValues.includes(existingCfg.warrantyPolicy)) {
        patch.warrantyPolicy = DEFAULT_SHOP_CONFIG.warrantyPolicy;
      }
      if (Object.keys(patch).length > 0) {
        patch.updatedAt = Timestamp.now();
        await configRef.update(patch);
      }
    }
  })().finally(() => {
    bootstrapPromise = null;
  });
  return bootstrapPromise;
}

async function verifyAdminRequest(req, res) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Thiếu mã xác thực đăng nhập Google.' });
    return null;
  }
  const idToken = authHeader.slice('Bearer '.length).trim();
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    if (decoded.email !== ADMIN_EMAIL || decoded.email_verified !== true) {
      res.status(403).json({ error: 'Tài khoản này không có quyền Quản trị Shop.' });
      return null;
    }
    return decoded;
  } catch (err) {
    res.status(401).json({ error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' });
    return null;
  }
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

app.get('/api/catalog', async (_req, res) => {
  try {
    await ensureInitialStorefrontData();
    const [configSnap, accountsSnap] = await Promise.all([
      adminDb.collection('shop_config').doc('main').get(),
      adminDb.collection('accounts').orderBy('createdAt', 'desc').limit(100).get(),
    ]);

    const shopConfig = serializeShopConfig(configSnap.exists ? configSnap.data() : DEFAULT_SHOP_CONFIG);
    const accounts = accountsSnap.docs.map((d) => serializeAccount(d.id, d.data()));

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      shopConfig,
      accounts,
      adminEmail: ADMIN_EMAIL,
    });
  } catch (err) {
    console.error('Error loading /api/catalog:', err);
    res.status(500).json({
      error: 'Không thể tải danh mục tài khoản lúc này. Vui lòng thử lại sau.',
    });
  }
});

app.post('/api/admin/seed-demo', async (req, res) => {
  const adminUser = await verifyAdminRequest(req, res);
  if (!adminUser) return;

  try {
    const nowTs = Timestamp.now();
    const batch = adminDb.batch();
    for (const item of buildInitialDemoAccounts(nowTs)) {
      batch.set(adminDb.collection('accounts').doc(item.id), {
        ...item.data,
        ownerId: adminUser.uid,
      });
    }
    await batch.commit();
    res.json({ ok: true, count: 6 });
  } catch (err) {
    console.error('Error seeding demo accounts:', err);
    res.status(500).json({ error: 'Không thể nạp lại bộ dữ liệu mẫu.' });
  }
});

app.use(
  express.static(path.join(__dirname, 'public'), {
    maxAge: '1h',
    setHeaders(res, filePath) {
      if (filePath.endsWith('.html') || filePath.endsWith('bundle.js') || filePath.endsWith('styles.css')) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    },
  })
);

app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const PORT = Number(process.env.PORT) || 8080;
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

app.listen(PORT, host, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
