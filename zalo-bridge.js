import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Timestamp } from 'firebase-admin/firestore';

const ZALO_WORKER_DOC = 'zalo_worker';

export function buildStoreZipBuffer(entries) {
  const now = new Date();
  const dosYear = Math.max(1980, now.getFullYear()) - 1980;
  const dosDate = (dosYear << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), 'utf8');
    const crc = zlib.crc32(data) >>> 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(0, 8); // Method 0 = STORE
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(data.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBytes, data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(data.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBytes.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBytes);
    offset += localHeader.length + nameBytes.length + data.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function toCrlf(text) {
  return String(text || '').replace(/\r?\n/g, '\r\n');
}

export function registerZaloBridgeRoutes({
  app,
  baseDir,
  adminDb,
  verifyAdminRequest,
  telegramBridge,
}) {
  const workerRef = adminDb.collection('bot_config').doc(ZALO_WORKER_DOC);
  let lastLoginAlertMs = 0;

  function getPublicOrigin(req) {
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').trim();
    if (host && !host.startsWith('localhost') && !host.startsWith('127.0.0.1')) {
      return `https://${host}`;
    }
    return 'https://nguyenduc-lienquan.cloud.run';
  }

  async function ensureWorkerConfig() {
    const snap = await workerRef.get();
    const existing = snap.exists ? snap.data() || {} : {};
    if (!existing.workerSecret) {
      const workerSecret = `za_${crypto.randomBytes(24).toString('hex')}`;
      const initPatch = {
        workerSecret,
        sourceGroupNames: Array.isArray(existing.sourceGroupNames) ? existing.sourceGroupNames : [],
        targetGroupName: existing.targetGroupName || '',
        autoPostZaloGroup: existing.autoPostZaloGroup !== false,
        minDelaySec: Number(existing.minDelaySec) || 75,
        maxDelaySec: Number(existing.maxDelaySec) || 165,
        workerStatus: existing.workerStatus || 'offline',
        workerNote: existing.workerNote || '',
        updatedAt: Timestamp.now(),
      };
      await workerRef.set(initPatch, { merge: true });
      return { ...existing, ...initPatch };
    }
    return existing;
  }

  async function verifyWorkerBearer(req, res) {
    const authHeader = String(req.headers.authorization || '');
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Thiếu khóa kết nối Laptop Zalo Agent.' });
      return null;
    }
    const incoming = authHeader.slice('Bearer '.length).trim();
    const cfg = await ensureWorkerConfig();
    const expectedBuf = Buffer.from(String(cfg.workerSecret || ''));
    const incomingBuf = Buffer.from(incoming);
    if (
      expectedBuf.length === 0 ||
      expectedBuf.length !== incomingBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, incomingBuf)
    ) {
      res.status(403).json({ error: 'Khóa kết nối Laptop Zalo Agent không hợp lệ.' });
      return null;
    }
    return cfg;
  }

  async function countPendingJobs() {
    const snap = await adminDb
      .collection('zalo_post_queue')
      .where('status', 'in', ['pending', 'processing'])
      .limit(50)
      .get()
      .catch(() => null);
    return snap ? snap.size : 0;
  }

  async function toAdminWorkerStatus(cfg) {
    const lastHeartbeatMs = cfg.lastHeartbeatAt?.toMillis?.() || 0;
    const isOnline = lastHeartbeatMs > 0 && Date.now() - lastHeartbeatMs < 45000;
    const pendingQueueCount = await countPendingJobs();
    return {
      online: isOnline,
      workerStatus: isOnline ? cfg.workerStatus || 'listening' : 'offline',
      workerNote: cfg.workerNote || '',
      lastHeartbeatMs,
      sourceGroupNames: Array.isArray(cfg.sourceGroupNames) ? cfg.sourceGroupNames : [],
      targetGroupName: cfg.targetGroupName || '',
      autoPostZaloGroup: cfg.autoPostZaloGroup !== false,
      minDelaySec: Number(cfg.minDelaySec) || 75,
      maxDelaySec: Number(cfg.maxDelaySec) || 165,
      pendingQueueCount,
      testCapturePending: Boolean(cfg.testCaptureRequested),
    };
  }

  // 1. Admin: Get Laptop Zalo Agent live status & settings
  app.get('/api/admin/zalo-worker-config', async (req, res) => {
    const adminUser = await verifyAdminRequest(req, res);
    if (!adminUser) return;

    try {
      const cfg = await ensureWorkerConfig();
      res.json(await toAdminWorkerStatus(cfg));
    } catch (err) {
      console.error('GET /api/admin/zalo-worker-config error:', err);
      res.status(500).json({ error: 'Không thể tải cấu hình Zalo Agent.' });
    }
  });

  // 2. Admin: Update source/target Zalo groups, pacing, test capture, or queue reset
  app.post('/api/admin/zalo-worker-config', async (req, res) => {
    const adminUser = await verifyAdminRequest(req, res);
    if (!adminUser) return;

    try {
      const body = req.body || {};
      const existing = await ensureWorkerConfig();
      const patch = { updatedAt: Timestamp.now() };
      let message = 'Đã lưu cấu hình Zalo Agent 24/7!';

      if (body.rotateSecret === true) {
        patch.workerSecret = `za_${crypto.randomBytes(24).toString('hex')}`;
        message = 'Đã tạo khóa kết nối mới! Hãy tải lại bộ cài .zip cho Laptop.';
      }

      if (body.requestTestCapture === true) {
        patch.testCaptureRequested = true;
        message = 'Đã gửi lệnh Quét thử! Laptop Zalo Agent sẽ bóc 1 bài mới nhất trong ~8 giây.';
      }

      if (body.clearQueue === true) {
        const pendingSnap = await adminDb
          .collection('zalo_post_queue')
          .where('status', 'in', ['pending', 'processing'])
          .limit(50)
          .get();
        const batch = adminDb.batch();
        pendingSnap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
        message = `Đã xoá ${pendingSnap.size} bài đang chờ trong hàng đợi Nhóm Zalo.`;
      }

      if (Array.isArray(body.sourceGroupNames)) {
        patch.sourceGroupNames = body.sourceGroupNames
          .map((s) => String(s || '').trim())
          .filter((s) => s.length >= 2 && s.length <= 160)
          .slice(0, 8);
      }

      if (typeof body.targetGroupName === 'string') {
        patch.targetGroupName = body.targetGroupName.trim().slice(0, 160);
      }

      if (typeof body.autoPostZaloGroup === 'boolean') {
        patch.autoPostZaloGroup = body.autoPostZaloGroup;
      }

      if (body.minDelaySec !== undefined || body.maxDelaySec !== undefined) {
        const minD = Math.max(30, Math.min(600, Number(body.minDelaySec) || existing.minDelaySec || 75));
        const maxD = Math.max(minD + 15, Math.min(1200, Number(body.maxDelaySec) || existing.maxDelaySec || 165));
        patch.minDelaySec = minD;
        patch.maxDelaySec = maxD;
      }

      await workerRef.set(patch, { merge: true });
      const updated = await ensureWorkerConfig();
      res.json({
        ...(await toAdminWorkerStatus(updated)),
        message,
      });
    } catch (err) {
      console.error('POST /api/admin/zalo-worker-config error:', err);
      res.status(400).json({ error: `Không thể lưu cấu hình Zalo Agent: ${err.message}` });
    }
  });

  // 3. Admin: Enqueue an existing catalog account for auto-posting to Owner's Zalo Group
  app.post('/api/admin/zalo-worker-enqueue', async (req, res) => {
    const adminUser = await verifyAdminRequest(req, res);
    if (!adminUser) return;

    try {
      const accountId = String(req.body?.accountId || '').trim();
      if (!accountId) {
        res.status(400).json({ error: 'Thiếu mã định danh tài khoản.' });
        return;
      }
      const docSnap = await adminDb.collection('accounts').doc(accountId).get();
      if (!docSnap.exists) {
        res.status(404).json({ error: 'Không tìm thấy tài khoản trong kho.' });
        return;
      }
      const qRes = await telegramBridge.enqueueZaloGroupPost({
        accountId: docSnap.id,
        accountDoc: docSnap.data(),
        publicOrigin: getPublicOrigin(req),
      });
      if (!qRes.queued) {
        res.status(400).json({
          error: 'Chưa điền Tên Nhóm Zalo của bạn trong mục Cài đặt & AI → Zalo Agent 24/7.',
        });
        return;
      }
      res.json({
        ok: true,
        message: `Đã đưa Mã #${docSnap.data().code} vào hàng đợi đăng Nhóm Zalo "${qRes.targetGroupName}" (sau ~${qRes.waitSec}s)!`,
      });
    } catch (err) {
      console.error('POST /api/admin/zalo-worker-enqueue error:', err);
      res.status(500).json({ error: 'Không thể xếp hàng đăng Nhóm Zalo.' });
    }
  });

  // 4. Admin: Download pre-configured khoacc-zalo-agent.zip for Laptop
  app.get('/api/admin/zalo-agent.zip', async (req, res) => {
    const adminUser = await verifyAdminRequest(req, res);
    if (!adminUser) return;

    try {
      const cfg = await ensureWorkerConfig();
      const publicOrigin = getPublicOrigin(req);
      const agentDir = path.join(baseDir, 'zalo-agent');

      const readTemplate = (fname) => fs.readFileSync(path.join(agentDir, fname), 'utf8');
      const prefilledConfig = JSON.stringify(
        {
          serverUrl: publicOrigin,
          workerSecret: cfg.workerSecret,
          pollIntervalMs: 8000,
          groupSettleMs: 12000,
        },
        null,
        2
      );

      const zipBuf = buildStoreZipBuffer([
        {
          name: 'khoacc-zalo-agent/1-CAI-DAT-LAN-DAU.bat',
          data: toCrlf(readTemplate('1-CAI-DAT-LAN-DAU.bat')),
        },
        {
          name: 'khoacc-zalo-agent/2-CHAY-ZALO-AGENT-24-7.bat',
          data: toCrlf(readTemplate('2-CHAY-ZALO-AGENT-24-7.bat')),
        },
        {
          name: 'khoacc-zalo-agent/HUONG-DAN-3-BUOC.txt',
          data: toCrlf(readTemplate('HUONG-DAN-3-BUOC.txt')),
        },
        {
          name: 'khoacc-zalo-agent/chay-mac-linux.sh',
          data: readTemplate('chay-mac-linux.sh'),
        },
        {
          name: 'khoacc-zalo-agent/package.json',
          data: readTemplate('package.json'),
        },
        {
          name: 'khoacc-zalo-agent/config.json',
          data: prefilledConfig,
        },
        {
          name: 'khoacc-zalo-agent/agent.mjs',
          data: readTemplate('agent.mjs'),
        },
      ]);

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="khoacc-zalo-agent.zip"');
      res.setHeader('Content-Length', String(zipBuf.length));
      res.setHeader('Cache-Control', 'no-store');
      res.end(zipBuf);
    } catch (err) {
      console.error('GET /api/admin/zalo-agent.zip error:', err);
      res.status(500).json({ error: 'Không thể tạo bộ cài Zalo Agent (.zip).' });
    }
  });

  // 5. Laptop Worker: Heartbeat poll & fetch due outgoing Zalo group post job
  app.post('/api/zalo-worker/poll', async (req, res) => {
    const cfg = await verifyWorkerBearer(req, res);
    if (!cfg) return;

    try {
      const status = String(req.body?.status || 'listening').slice(0, 60);
      const note = String(req.body?.note || '').slice(0, 300);
      const testCapture = Boolean(cfg.testCaptureRequested);

      const updateFields = {
        workerStatus: status,
        workerNote: note,
        lastHeartbeatAt: Timestamp.now(),
      };
      if (testCapture) {
        updateFields.testCaptureRequested = false;
      }
      await workerRef.set(updateFields, { merge: true });

      if (status === 'login_required' && Date.now() - lastLoginAlertMs > 30 * 60 * 1000) {
        lastLoginAlertMs = Date.now();
        await telegramBridge.notifyTelegramOwner(
          '⚠️ Laptop Zalo Agent đang chờ quét mã QR đăng nhập nick Zalo phụ trên cửa sổ Chrome của Laptop.'
        );
      }

      // Fetch due outgoing Zalo post job (only when worker is logged in & listening)
      let dueJob = null;
      if (status === 'listening') {
        const snap = await adminDb
          .collection('zalo_post_queue')
          .where('status', '==', 'pending')
          .limit(15)
          .get();
        const nowMs = Date.now();
        const dueDocs = snap.docs
          .map((d) => ({ id: d.id, ref: d.ref, data: d.data() || {} }))
          .filter((item) => (item.data.scheduledAt?.toMillis?.() || 0) <= nowMs)
          .sort(
            (a, b) =>
              (a.data.scheduledAt?.toMillis?.() || 0) - (b.data.scheduledAt?.toMillis?.() || 0)
          );

        if (dueDocs.length > 0) {
          const picked = dueDocs[0];
          await picked.ref.update({
            status: 'processing',
            updatedAt: Timestamp.now(),
          });
          dueJob = {
            id: picked.id,
            code: picked.data.code,
            targetGroupName: picked.data.targetGroupName || cfg.targetGroupName || '',
            zaloText: picked.data.zaloText,
            imageUrls: Array.isArray(picked.data.imageUrls) ? picked.data.imageUrls : [],
          };
        }
      }

      res.json({
        ok: true,
        testCapture,
        config: {
          sourceGroupNames: Array.isArray(cfg.sourceGroupNames) ? cfg.sourceGroupNames : [],
          targetGroupName: cfg.targetGroupName || '',
        },
        job: dueJob,
      });
    } catch (err) {
      console.error('POST /api/zalo-worker/poll error:', err);
      res.status(500).json({ error: 'Poll failed' });
    }
  });

  // 6. Laptop Worker: Report completion/failure of outgoing Zalo Group post
  app.post('/api/zalo-worker/jobs/:jobId/complete', async (req, res) => {
    const cfg = await verifyWorkerBearer(req, res);
    if (!cfg) return;

    try {
      const jobId = String(req.params.jobId || '').trim();
      const ok = Boolean(req.body?.ok);
      const errorMessage = String(req.body?.errorMessage || '').slice(0, 400);
      const jobRef = adminDb.collection('zalo_post_queue').doc(jobId);
      const snap = await jobRef.get();

      if (snap.exists) {
        const job = snap.data() || {};
        await jobRef.update({
          status: ok ? 'posted' : 'failed',
          errorMessage: ok ? '' : errorMessage,
          updatedAt: Timestamp.now(),
        });
        if (ok) {
          await telegramBridge.notifyTelegramOwner(
            `✅ Laptop Zalo Agent đã tự động đăng Mã #${job.code} kèm ${(job.imageUrls || []).length} ảnh HD vào Nhóm Zalo "${job.targetGroupName}"!`
          );
        } else {
          await telegramBridge.notifyTelegramOwner(
            `⚠️ Không thể tự động đăng Mã #${job.code} vào Nhóm Zalo "${job.targetGroupName}": ${errorMessage}`
          );
        }
      }

      res.json({ ok: true });
    } catch (err) {
      console.error('POST /api/zalo-worker/jobs/:id/complete error:', err);
      res.status(500).json({ error: 'Complete update failed' });
    }
  });

  // 7. Laptop Worker: Submit captured wholesale Zalo account screenshots + price text
  app.post('/api/zalo-worker/intake', async (req, res) => {
    const cfg = await verifyWorkerBearer(req, res);
    if (!cfg) return;

    try {
      const body = req.body || {};
      const rawImages = Array.isArray(body.images) ? body.images.slice(0, 6) : [];
      if (rawImages.length === 0) {
        res.status(400).json({ error: 'Không có ảnh đính kèm.' });
        return;
      }

      const imageBuffers = [];
      for (const im of rawImages) {
        const b64 = String(im?.dataBase64 || '').trim();
        if (!b64) continue;
        const buf = Buffer.from(b64, 'base64');
        if (buf.length > 0 && buf.length <= 3 * 1024 * 1024) {
          imageBuffers.push({
            mimeType: String(im?.mimeType || 'image/jpeg'),
            buffer: buf,
          });
        }
      }

      if (imageBuffers.length === 0) {
        res.status(400).json({ error: 'Không có ảnh hợp lệ (<= 3MB).' });
        return;
      }

      const result = await telegramBridge.ingestFromZaloSource({
        sourceGroupName: String(body.sourceGroupName || ''),
        sourceNote: String(body.sourceNote || ''),
        costPrice: Number(body.costPrice) || 0,
        sourceHash: String(body.sourceHash || ''),
        imageSig: String(body.imageSig || ''),
        imageBuffers,
        publicOrigin: getPublicOrigin(req),
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      console.error('POST /api/zalo-worker/intake error:', err);
      res.status(400).json({ error: err.message });
    }
  });

  // 8. Mục 3: Laptop Worker reports a "sold / bay" message spotted in a wholesale source group
  app.post('/api/zalo-worker/source-sold', async (req, res) => {
    const cfg = await verifyWorkerBearer(req, res);
    if (!cfg) return;

    try {
      const sourceGroupName = String(req.body?.sourceGroupName || '').trim().slice(0, 160);
      const messageText = String(req.body?.messageText || '').trim().slice(0, 220);
      const quoteText = String(req.body?.quoteText || '').trim().slice(0, 220);
      if (!sourceGroupName || !messageText) {
        res.json({ ok: true, alerted: false });
        return;
      }

      const ledgerSnap = await adminDb
        .collection('account_ledger')
        .where('status', 'in', ['available', 'reserved'])
        .limit(80)
        .get()
        .catch(() => null);

      const groupNorm = sourceGroupName.toLowerCase();
      const matched = ledgerSnap
        ? ledgerSnap.docs
            .map((d) => ({ id: d.id, ...(d.data() || {}) }))
            .filter((l) => String(l.sourceGroupName || '').toLowerCase() === groupNorm)
        : [];

      if (matched.length === 0) {
        res.json({ ok: true, alerted: false });
        return;
      }

      const codeList = matched.slice(0, 8).map((m) => `#${m.code}`).join(', ');
      const quoteLine = quoteText ? `\nTrích dẫn: "${quoteText}"` : '';
      await telegramBridge.notifyTelegramOwner(
        `⚠️ CẢNH BÁO MẤT HÀNG TỪ NGUỒN!\nNhóm "${sourceGroupName}" vừa có tin báo: "${messageText}"${quoteLine}\n\n👉 Kiểm tra lại các mã đang mở từ nhóm này để tránh bán hớ:\n${codeList}\n\nNếu đã hết hàng, gõ /sold MÃ_ACC để cập nhật ngay.`
      );
      res.json({ ok: true, alerted: true, matchedCount: matched.length });
    } catch (err) {
      console.error('POST /api/zalo-worker/source-sold error:', err);
      res.status(500).json({ error: 'Source-sold alert failed' });
    }
  });

  // 9. Phase 4 Admin: Get secret cost/profit ledger & stale inventory (>3 days)
  app.get('/api/admin/ledger', async (req, res) => {
    const adminUser = await verifyAdminRequest(req, res);
    if (!adminUser) return;

    try {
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

      const items = accSnap.docs.map((d) => {
        const a = d.data() || {};
        const l = ledgerById.get(d.id) || {};
        const status = a.status || l.status || 'available';
        const sellPrice = Math.max(0, Number(a.price) || Number(l.sellPrice) || 0);
        const costPrice = Math.max(0, Number(l.costPrice) || 0);
        const profit = costPrice > 0 ? sellPrice - costPrice : 0;
        const createdMs = a.createdAt?.toMillis?.() || l.publishedAt?.toMillis?.() || nowMs;
        const soldMs = l.soldAt?.toMillis?.() || (status === 'sold' ? a.updatedAt?.toMillis?.() || 0 : 0);
        const ageDays = Math.max(0, Math.floor((nowMs - createdMs) / (24 * 3600 * 1000)));
        const isStale = status === 'available' && createdMs <= staleCutoffMs;

        if (status === 'available') {
          availCount++;
          if (isStale) staleCount++;
        }
        if (status === 'sold') {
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

        return {
          accountId: d.id,
          code: a.code || l.code || '',
          title: a.title || '',
          rank: a.rank || '',
          status,
          sellPrice,
          costPrice,
          profit,
          sourceGroupName: l.sourceGroupName || '',
          sourceOrigin: l.sourceOrigin || 'web_admin',
          ageDays,
          isStale,
          soldAtMs: soldMs,
        };
      });

      items.sort((a, b) => String(b.code).localeCompare(String(a.code)));
      res.json({
        summary: { today, week, month, availCount, staleCount },
        items,
      });
    } catch (err) {
      console.error('GET /api/admin/ledger error:', err);
      res.status(500).json({ error: 'Không thể tải báo cáo Lãi / Lỗ.' });
    }
  });

  // 10. Phase 4 Admin: Update secret costPrice / sourceGroupName / sync status
  app.post('/api/admin/ledger/:accountId', async (req, res) => {
    const adminUser = await verifyAdminRequest(req, res);
    if (!adminUser) return;

    try {
      const accountId = String(req.params.accountId || '').trim();
      const accRef = adminDb.collection('accounts').doc(accountId);
      const accSnap = await accRef.get();
      if (!accSnap.exists) {
        res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
        return;
      }

      const accData = accSnap.data() || {};
      const ledgerRef = adminDb.collection('account_ledger').doc(accountId);
      const ledgerSnap = await ledgerRef.get();
      const prev = ledgerSnap.exists ? ledgerSnap.data() || {} : {};
      const body = req.body || {};
      const nowTs = Timestamp.now();

      const nextCost =
        body.costPrice !== undefined
          ? Math.min(500000000, Math.max(0, Math.round(Number(body.costPrice) || 0)))
          : Math.max(0, Number(prev.costPrice) || 0);
      const nextSource =
        typeof body.sourceGroupName === 'string'
          ? body.sourceGroupName.trim().slice(0, 160)
          : String(prev.sourceGroupName || '');
      const allowedStatuses = ['available', 'reserved', 'sold'];
      const nextStatus = allowedStatuses.includes(body.status)
        ? body.status
        : accData.status || prev.status || 'available';

      const sellPrice = Math.max(0, Number(accData.price) || Number(prev.sellPrice) || 0);
      const profit = nextCost > 0 ? sellPrice - nextCost : 0;

      if (nextStatus !== accData.status) {
        await accRef.update({ status: nextStatus, updatedAt: nowTs });
      }

      await ledgerRef.set(
        {
          code: accData.code || prev.code || '',
          costPrice: nextCost,
          sellPrice,
          profit,
          sourceOrigin: prev.sourceOrigin || 'web_admin',
          sourceGroupName: nextSource,
          sourceNote: prev.sourceNote || '',
          imageSig: prev.imageSig || '',
          status: nextStatus,
          publishedAt: prev.publishedAt || accData.createdAt || nowTs,
          soldAt: nextStatus === 'sold' ? prev.soldAt || nowTs : null,
          updatedAt: nowTs,
        },
        { merge: true }
      );

      res.json({ ok: true, accountId, costPrice: nextCost, sellPrice, profit, status: nextStatus, sourceGroupName: nextSource });
    } catch (err) {
      console.error('POST /api/admin/ledger/:id error:', err);
      res.status(400).json({ error: `Không thể lưu giá gốc: ${err.message}` });
    }
  });

  // 11. Mục 5: Lightweight 5-minute offline watchdog for Laptop Zalo Agent
  const watchdogTimer = setInterval(async () => {
    try {
      const snap = await workerRef.get();
      if (!snap.exists) return;
      const cfg = snap.data() || {};
      const lastHbMs = cfg.lastHeartbeatAt?.toMillis?.() || 0;
      if (!lastHbMs) return; // Never connected yet
      const lastAlertMs = cfg.lastOfflineAlertAt?.toMillis?.() || 0;
      const offlineMs = Date.now() - lastHbMs;
      if (offlineMs > 5 * 60 * 1000 && lastAlertMs < lastHbMs) {
        await workerRef.set({ lastOfflineAlertAt: Timestamp.now() }, { merge: true });
        await telegramBridge.notifyTelegramOwner(
          `🚨 CẢNH BÁO: Laptop Zalo Agent đã mất kết nối hơn ${Math.floor(offlineMs / 60000)} phút!\nHãy kiểm tra laptop có bị tắt nguồn, ngủ đông (Sleep) hay rớt mạng không.`
        );
      }
    } catch {
      // Ignore transient watchdog errors
    }
  }, 60 * 1000);
  if (typeof watchdogTimer.unref === 'function') watchdogTimer.unref();
}
