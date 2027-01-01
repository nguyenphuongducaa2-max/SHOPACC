# Kho Acc Nguyễn Đức — Trưng Bày & Giao Dịch Acc Liên Quân

Trang web trưng bày và quản lý danh mục tài khoản Liên Quân Mobile tối ưu trải nghiệm duyệt Acc nhanh, lọc một chạm, xem ảnh phóng to và chốt mã tự động qua Zalo/Messenger.

## Tính năng nổi bật (v2)

- **Vào trang thấy Acc ngay**: Lược bỏ banner thừa, tập trung toàn bộ không gian cho danh sách Acc kèm trạng thái trực tiếp (`Còn hàng` / `Đang giữ` / `Đã bán`).
- **Tìm kiếm & lọc 1 chạm**: Gõ mã Acc hoặc tên skin (phím tắt `/`), chọn nhanh chip **Giá** (`< 500K`, `500K–1.5Tr`, `> 1.5Tr`), chip **Rank**, sắp xếp ưu tiên Acc còn hàng & VIP, hoặc bấm trực tiếp vào thẻ Skin để lọc các Acc cùng có Skin đó.
- **Trình xem ảnh & thông số chuyên nghiệp**: Lướt nhiều ảnh bằng nút mũi tên / bàn phím (`←` / `→`) / vuốt ngang trên điện thoại, phóng to toàn màn hình (Lightbox), chuyển nhanh **Acc trước / Acc sau** ngay trong modal và chia sẻ link trực tiếp từng Acc (`?acc=LQ-8801`).
- **Tự động Copy Mã Acc**: Bấm vào mã `#LQ-8801`, nút **Chốt Zalo** hoặc **Nhắn Messenger** để tự động sao chép nội dung hỏi mua kèm mã Acc và giá vào clipboard.
- **Bảng Quản trị Chủ Shop**: Đăng nhập Google để thêm/sửa/xoá Acc, đổi nhanh trạng thái, tải ảnh chụp màn hình từ máy (tự nén) và cập nhật thông tin liên hệ Shop.

## Cấu trúc dự án

- `server.js` — Express server phục vụ frontend tĩnh, API danh mục công khai (`/api/catalog`) và endpoint quản trị đã xác thực ID token (`/api/admin/seed-demo`).
- `src/main.js` — Logic frontend, bộ lọc một chạm, gallery/lightbox và bảng quản trị Firestore thời gian thực.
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
