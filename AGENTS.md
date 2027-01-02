---
summary: Project rules for SHOPACC (manual git push on request, safe .gcloudignore, Cloud Run & Firestore conventions)
---

# Quy tắc dự án SHOPACC

## 1. Git & GitHub (chỉ đẩy khi người dùng yêu cầu)
- **Không tự động commit hoặc `git push` lên GitHub** sau mỗi thay đổi trong quá trình đang xây dựng. Chỉ commit và đẩy lên nhánh `main` của `https://github.com/nguyenphuongducaa2-max/SHOPACC.git` khi người dùng yêu cầu (ví dụ khi chốt bản final).
- Khi đẩy lên GitHub, chỉ stage các file thuộc dự án; tuyệt đối không commit `node_modules/`, `.env*`, hoặc các file/thư mục hệ thống của máy ảo (`/.android/`, `/.config/`, `/.gemini/`, `/.gradle/`, `/.npm/`, `/.gitconfig`, v.v.).
- Nếu `git push` báo lỗi HTTP 403, kiểm tra xem cuộc trò chuyện đã ở trong Project `SHOPACC` và repo `nguyenphuongducaa2-max/SHOPACC` đã được đính kèm (`github/repo`) chưa.

## 2. Đóng gói Cloud Run (`--no-build`)
- Trong `.gcloudignore`, luôn neo các thư mục loại trừ ở cấp gốc bằng dấu `/` đầu dòng (ví dụ `/src/`, `/.git/`, `/.cache/`, `/coverage/`). Không viết `src/` không dấu `/` vì sẽ loại nhầm `node_modules/**/src/` và gây lỗi `MODULE_NOT_FOUND` khi container khởi động.
- Không bỏ qua `node_modules/` hoặc thư mục `public/` khi triển khai với `--no-build --run-upload`.

## 3. Quy ước dữ liệu & bảo mật
- Mọi thay đổi schema Firestore phải cập nhật đồng bộ giữa `firebase-blueprint.json`, `firestore.rules` và kiểm tra dữ liệu phía client (`src/main.js`).
