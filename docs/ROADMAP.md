# Lộ trình triển khai

Mỗi giai đoạn kết thúc bằng một phiên bản chạy được và demo được.

| Giai đoạn | Nội dung | Mảng |
|---|---|---|
| **0. Nền móng** (xong) | Docker Compose (Nginx, Backend, Ollama, Postgres), API chat streaming, trang chat thử | DevOps, Backend |
| **1. Lõi hệ thống** | Đăng nhập, phòng ban, vai trò, nhật ký kiểm tra, AI Gateway, ước tính bộ nhớ trước khi tải model, cô lập mạng (đã xong) | Backend, Security |
| **2. Tri thức nội bộ** | Upload tài liệu, OCR cơ bản, embedding, tìm kiếm pgvector lọc theo quyền, trích dẫn nguồn, bộ câu hỏi chấm điểm, kiểm thử vượt quyền | AI / LLM |
| **3. Giao diện** | Next.js theo thiết kế Figma: chat, tài liệu, quản trị | Full-stack |
| **4. Ứng dụng phòng ban** | Trợ lý nhân sự, IT Helpdesk, trích xuất hóa đơn ra Excel, phân tích bảng tính Excel/CSV | AI, Full-stack |
| **5. Tự động hóa** | Tool calling, quy trình nhân viên mới có người duyệt trước khi thực hiện | AI, Backend |
| **6. Vận hành** | Prometheus, Grafana, Loki, cảnh báo, AI tóm tắt sự cố (chỉ đọc), CI/CD với GitHub Actions | DevOps, System |
| **7. Production mô phỏng** | Ubuntu Server cài bằng Ansible, HTTPS, Keycloak + LDAP, backup và diễn tập khôi phục, kiểm thử tải | IT Infrastructure |
| **8. Bàn giao** | Khảo sát nhu cầu, chạy thử với một phòng ban, nghiệm thu, runbook, hướng dẫn sử dụng | IT Support |

## Tiêu chí hoàn thành

- **Giai đoạn 1:** có test tự động cho đăng nhập và phân quyền; mọi lượt gọi model đều đi qua AI Gateway và được ghi nhật ký; `scripts/check-egress.sh` đạt.
- **Giai đoạn 2:** nhân viên phòng này không lấy được nội dung tài liệu của phòng khác, kể cả khi câu hỏi hoặc tài liệu chứa lệnh đánh lừa model; có điểm chất lượng trả lời trên bộ câu hỏi cố định.
- **Giai đoạn 4:** mọi con số trong báo cáo bảng tính khớp với kết quả tính bằng code trên file mẫu; dòng lỗi được liệt kê, không bị bỏ qua âm thầm.
- **Giai đoạn 5:** không hành động nào làm thay đổi dữ liệu chạy khi chưa có người duyệt.
- **Giai đoạn 7:** khôi phục được từ bản backup trên máy trắng, có ghi lại thời gian thực tế.

## Chưa làm, và lý do

| Hạng mục | Lý do |
|---|---|
| vLLM | Cần GPU. AI Gateway giữ sẵn chỗ để chuyển sang khi có. |
| Kubernetes | Một máy chủ chạy Docker Compose là đủ cho quy mô này. |
| Qdrant, Milvus | pgvector đáp ứng được và cho phép lọc quyền bằng SQL trong cùng một truy vấn. |
| Open WebUI | Phân quyền tài liệu và quy trình duyệt cần giao diện riêng. |
| Cloud LLM | Trái với yêu cầu giữ dữ liệu nội bộ. Nếu công ty cần, thêm qua AI Gateway và tắt mặc định. |
| Trợ lý lập trình, hỏi đáp SQL, tích hợp CRM/ERP/SharePoint | Ngoài phạm vi, chỉ xét lại sau giai đoạn 8. |

## Tài liệu sẽ có trong `docs/`

- `INSTALL.md`: cài đặt trên server mới từ đầu
- `ADMIN_GUIDE.md`: quản trị người dùng, phòng ban, tài liệu
- `USER_GUIDE.md`: hướng dẫn nhân viên sử dụng
- `RUNBOOK.md`: xử lý sự cố (model không phản hồi, hết RAM, DB đầy...)
- `BACKUP_RESTORE.md`: quy trình backup và khôi phục
- `SECURITY.md`: mô hình bảo mật, các rủi ro và cách giảm thiểu
- `BENCHMARK.md`: hiệu năng các model trên các cấu hình phần cứng
- `EVALUATION.md`: bộ câu hỏi và điểm chất lượng của hỏi đáp tài liệu
