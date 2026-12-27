# Lộ trình triển khai

Mỗi giai đoạn kết thúc bằng một phiên bản chạy được và demo được.

| Giai đoạn | Nội dung | Mảng |
|---|---|---|
| **0. Nền móng** (xong) | Docker Compose (Nginx, Backend, Ollama, Postgres), API chat streaming, trang chat thử | DevOps, Backend |
| **1. Lõi hệ thống** (xong) | Đăng nhập, phòng ban, vai trò, nhật ký kiểm tra, AI Gateway, hạn mức sử dụng, ước tính bộ nhớ trước khi tải model, cô lập mạng | Backend, Security |
| **2. Tri thức nội bộ** (xong) | Upload tài liệu, đồng bộ từ thư mục dùng chung, mức bảo mật tài liệu, OCR cơ bản, embedding, tìm kiếm pgvector lọc theo quyền, trích dẫn nguồn, bộ câu hỏi chấm điểm, kiểm thử vượt quyền | AI / LLM |
| **3. Giao diện** (xong) | Next.js theo thiết kế Figma: đăng nhập, chat có lịch sử, tài liệu, hồ sơ, quản trị | Full-stack |
| **4. Ứng dụng phòng ban** (xong) | Trợ lý nhân sự, IT Helpdesk, trích xuất hóa đơn ra Excel, phân tích bảng tính Excel/CSV | AI, Full-stack |
| **5. Tự động hóa** (xong) | Tool calling, quy trình nhân viên mới, nhân viên nghỉ việc và cấp quyền đọc tài liệu có người duyệt trước khi thực hiện, xử lý khi một bước bị lỗi | AI, Backend |
| **6. Vận hành** (xong) | Prometheus, Grafana, Loki, cảnh báo, AI tóm tắt sự cố (chỉ đọc), CI/CD với GitHub Actions, tách môi trường dev và production, n8n nhắc việc và gửi thông báo | DevOps, System |
| **7. Production mô phỏng** | Ubuntu Server cài bằng Ansible, HTTPS, WireGuard cho quản trị, Keycloak + LDAP, backup và diễn tập khôi phục, kiểm thử tải, bản demo trên VPS với dữ liệu mẫu | IT Infrastructure |
| **8. Bàn giao** | Khảo sát nhu cầu, chạy thử với một phòng ban, nghiệm thu, runbook, hướng dẫn sử dụng | IT Support |

Phạm vi thiết kế đã chốt ở Figma v2.4. Thay đổi sau đó chỉ để sửa lỗi hoặc khớp với code. API, quyền và test của từng màn hình nằm trong [API_MAP.md](API_MAP.md).

## Tiêu chí hoàn thành

- **Giai đoạn 1:** có test tự động cho đăng nhập và phân quyền; mọi lượt gọi model đều đi qua AI Gateway và được ghi nhật ký; `scripts/check-egress.sh` đạt.
- **Giai đoạn 2:** nhân viên phòng này không lấy được nội dung tài liệu của phòng khác, kể cả khi câu hỏi hoặc tài liệu chứa lệnh đánh lừa model; có điểm chất lượng trả lời trên bộ câu hỏi cố định.
- **Giai đoạn 3:** mọi chức năng đã có API đều dùng được trên giao diện, ở máy tính và điện thoại; mỗi vai trò chỉ thấy trang của mình; quản trị viên không đọc được cuộc trò chuyện của người khác.
- **Giai đoạn 4:** mọi con số trong báo cáo bảng tính khớp với kết quả tính bằng code trên file mẫu; dòng lỗi được liệt kê, không bị bỏ qua âm thầm.
- **Giai đoạn 5:** chạy lại một quy trình bị lỗi không lặp lại bước đã xong; không hành động nào làm thay đổi dữ liệu chạy khi chưa có người duyệt.
- **Giai đoạn 6:** mỗi sự kiện được gửi đi đúng một thông báo, kể cả khi n8n ngừng rồi chạy lại; tắt n8n thì ứng dụng vẫn hoạt động đủ chức năng.
- **Giai đoạn 7:** khôi phục được cơ sở dữ liệu, tài liệu và cấu hình từ bản backup trên máy trắng; ghi lại thời gian thực tế và so với mục tiêu RTO.

## n8n làm gì

n8n chỉ chạy theo lịch, nhắc việc và gửi thông báo. Việc làm thay đổi quyền hoặc dữ liệu nằm trong ứng dụng, vì ở đó có người duyệt, giao dịch và nhật ký. Ứng dụng ghi sự kiện vào bảng outbox trong cùng giao dịch với thay đổi, rồi gửi lại đến khi n8n nhận; mỗi sự kiện có mã để không xử lý hai lần. n8n đọc thêm thông tin qua API chỉ đọc bằng tài khoản riêng. Thông báo chỉ có mã như `WF-0012`, không có nội dung tài liệu.

| Quy trình | Người nhận | Giai đoạn |
|---|---|---|
| Cảnh báo sự cố máy chủ, AI tóm tắt nhật ký | IT | 6 |
| Yêu cầu chờ duyệt quá lâu | Người duyệt | 6 |
| Báo cáo hằng tuần | Quản lý | 6 |
| Sắp đến ngày nhân viên mới đi làm mà còn việc chưa xong | Nhân sự | 6 |
| Hóa đơn chờ duyệt quá lâu | Kế toán | 6 |
| Yêu cầu hỗ trợ quá hạn | IT | 6 |
| Quyền đọc tài liệu sắp hết hạn | Trưởng phòng giữ tài liệu | 6 |
| Tài khoản lâu không đăng nhập | Quản trị viên | 6 |
| Kết quả backup | IT | 7 |

## Chưa làm, và lý do

| Hạng mục | Lý do |
|---|---|
| vLLM | Cần GPU. AI Gateway giữ sẵn chỗ để chuyển sang khi có. |
| Kubernetes | Một máy chủ chạy Docker Compose là đủ cho quy mô này. |
| Qdrant, Milvus | pgvector đáp ứng được và cho phép lọc quyền bằng SQL trong cùng một truy vấn. |
| Open WebUI | Phân quyền tài liệu và quy trình duyệt cần giao diện riêng. |
| Cloud LLM | Trái với yêu cầu giữ dữ liệu nội bộ. Nếu công ty cần, thêm qua AI Gateway và tắt mặc định. |
| Quản lý cụm nhiều server | Triển khai trên một máy chủ. |
| Trình tạo quy trình, kho quy trình mẫu | Ba quy trình cố định đủ cho nhu cầu hiện tại, và viết bằng code thì test được. |
| Agent tự chọn công cụ, MCP | Việc đổi quyền và dữ liệu cần quy tắc cố định và người duyệt. |
| Trợ lý lập trình, hỏi đáp SQL, tích hợp CRM/ERP/SharePoint | Ngoài phạm vi, chỉ xét lại sau giai đoạn 8. |

## Tài liệu sẽ có trong `docs/`

- `INSTALL.md`: cài đặt trên server mới từ đầu
- `ADMIN_GUIDE.md`: quản trị người dùng, phòng ban, tài liệu
- `USER_GUIDE.md`: hướng dẫn nhân viên sử dụng
- `RUNBOOK.md`: xử lý sự cố (model không phản hồi, hết RAM, DB đầy...)
- `BACKUP_RESTORE.md`: quy trình backup và khôi phục
- `SECURITY.md`: mô hình bảo mật, các rủi ro và cách giảm thiểu
- `BENCHMARK.md`: hiệu năng các model trên các cấu hình phần cứng
