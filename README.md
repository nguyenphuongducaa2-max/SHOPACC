# ARENA VAULT VN — Shop Trưng Bày Acc Liên Quân

Trang web trưng bày và quản lý danh mục tài khoản Liên Quân Mobile với bộ lọc nhanh, xem chi tiết nhiều ảnh, tự động sao chép mã Acc khi liên hệ Zalo/Messenger và bảng quản trị đăng nhập Google.

## Tính năng chính

- **Trang trưng bày công khai**: Hiển thị Acc tâm điểm (VIP), danh sách tài khoản với thông số Rank, Tướng, Skin, Bảng Ngọc, Tỉ lệ thắng và trạng thái (`Còn hàng` / `Đang giữ` / `Đã bán`).
- **Tìm kiếm & lọc tức thì**: Tìm theo mã Acc (`#LQ-8801`), tên skin hiếm; lọc theo bậc Rank, khoảng giá, trạng thái và sắp xếp linh hoạt.
- **Tự động Copy Mã Acc**: Khi nhấn **Mua Zalo** hoặc **Nhắn Messenger**, hệ thống tự động sao chép nội dung hỏi mua kèm mã Acc và giá vào clipboard trước khi mở khung chat.
- **Bảng Quản trị Chủ Shop**: Đăng nhập Google để thêm/sửa/xoá Acc, đổi trạng thái nhanh, chọn ảnh mẫu hoặc tải ảnh chụp màn hình từ máy (tự động nén trên trình duyệt), và tuỳ chỉnh thông tin liên hệ Shop.

## Cấu trúc dự án

- `server.js` — Express server phục vụ frontend tĩnh, API danh mục công khai (`/api/catalog`) và endpoint quản trị đã xác thực ID token (`/api/admin/seed-demo`).
- `src/main.js` — Logic frontend, bộ lọc, modal chi tiết và bảng quản trị kết nối Firestore thời gian thực.
- `src/firebase.js` — Khởi tạo Firebase Web SDK và xử lý lỗi Firestore.
- `public/` — Giao diện `index.html`, `styles.css`, bundle `bundle.js` và thư mục ảnh `assets/`.
- `firestore.rules` — Quy tắc bảo mật Firestore (chỉ tài khoản quản trị được xác thực mới có quyền ghi).
- `firebase-blueprint.json` — Mô hình dữ liệu cho Firestore.

## Cài đặt & Chạy local

```bash
npm install
npm run build
npm start
```

Mặc định server chạy tại `http://localhost:8080` (hoặc theo biến môi trường `PORT`).
