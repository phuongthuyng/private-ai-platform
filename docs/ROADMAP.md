# Lộ trình triển khai

Mỗi giai đoạn kết thúc bằng một phiên bản **chạy được và demo được**. Cột "Mảng" cho biết giai đoạn đó chứng minh kỹ năng gì trên CV.

| Giai đoạn | Nội dung | Mảng |
|---|---|---|
| **0. Nền móng** | Repo, Docker Compose (Nginx, Backend, Ollama, Postgres), API chat streaming, trang chat thử | DevOps, Backend, AI |
| **1. Người dùng & phân quyền** | Đăng ký/đăng nhập JWT, phòng ban, vai trò, lưu lịch sử hội thoại | Backend, Security |
| **2. RAG tài liệu nội bộ** | Upload tài liệu, trích văn bản, embedding bge-m3, tìm kiếm pgvector lọc theo quyền, trích dẫn nguồn | AI / LLM |
| **3. Frontend Next.js** | Giao diện chat, quản lý tài liệu, trang admin (người dùng, phòng ban, thống kê) | Full-stack |
| **4. Giám sát & vận hành** | Prometheus, Grafana, metrics (token/giây, độ trễ, số người dùng), log tập trung, cảnh báo | DevOps / System |
| **5. Hạ tầng production** | HTTPS nội bộ, script cài server Ubuntu (Ansible), backup và khôi phục tự động, kiểm thử khôi phục | IT Infrastructure |
| **6. CI/CD & chất lượng** | GitHub Actions: lint, test, build image, quét bảo mật; versioning và changelog | DevOps |
| **7. Hỗ trợ người dùng** | Hướng dẫn sử dụng cho nhân viên, runbook xử lý sự cố cho IT, FAQ, nút "báo lỗi" trong app, onboarding | IT Support |
| **8. Doanh nghiệp hóa** | SSO với Keycloak / Active Directory, quota theo phòng ban, chính sách lưu trữ dữ liệu | System / Security |

## Tài liệu sẽ có trong `docs/`

- `ARCHITECTURE.md`: kiến trúc và lý do chọn công nghệ
- `INSTALL.md`: cài đặt trên server mới từ đầu
- `ADMIN_GUIDE.md`: quản trị người dùng, phòng ban, tài liệu
- `USER_GUIDE.md`: hướng dẫn nhân viên sử dụng
- `RUNBOOK.md`: xử lý sự cố (model không phản hồi, hết RAM, DB đầy...)
- `BACKUP_RESTORE.md`: quy trình backup và khôi phục
- `SECURITY.md`: mô hình bảo mật, các rủi ro và cách giảm thiểu
- `BENCHMARK.md`: đo hiệu năng các model trên các cấu hình phần cứng
