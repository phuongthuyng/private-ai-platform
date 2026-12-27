# Màn hình, API, dữ liệu, quyền và test

Mỗi giai đoạn có một bảng, viết trước khi code và cập nhật khi xong. Số màn hình theo [Figma](https://www.figma.com/design/syQdfvp0yRYEu9fXfr136D).

Vai trò: `admin` quản trị toàn hệ thống, `dept_manager` chỉ xem phòng ban của mình, `user` chỉ dùng các chức năng cá nhân.

## Giai đoạn 1: lõi hệ thống

| Màn hình | API | Bảng dữ liệu | Quyền | Test |
|---|---|---|---|---|
| 01 Đăng nhập | `POST /api/auth/login`, `POST /api/auth/logout` | `users`, `sessions`, `audit_log` | Mọi người | `test_auth.py` |
| 02 Trò chuyện | `POST /api/chat` | `llm_requests`, `model_routes` | Đã đăng nhập | `test_gateway.py` |
| 06, 29 Người dùng | `GET`, `POST /api/admin/users`, `PATCH /api/admin/users/{id}`, `POST /api/admin/users/{id}/reset-password` | `users`, `sessions` | `admin`; `dept_manager` chỉ xem phòng mình | `test_permissions.py` |
| 20 Hồ sơ và bảo mật | `GET /api/me`, `POST /api/me/password`, `GET /api/me/sessions`, `DELETE /api/me/sessions/{id}` | `users`, `sessions` | Chính người đó | `test_auth.py` |
| 23 Phòng ban | `GET`, `POST /api/admin/departments`, `PATCH /api/admin/departments/{id}` | `departments` | `admin` | `test_permissions.py` |
| 24, 32 Model và Gateway | `GET /api/admin/models`, `PUT /api/admin/routes/{purpose}` | `model_routes` | `admin` | `test_gateway.py` |
| 28 Nhật ký kiểm tra | `GET /api/admin/audit` | `audit_log` | `admin` | `test_permissions.py` |
| 33 Mức sử dụng | `GET /api/admin/usage`, hạn mức sửa qua `PATCH /api/admin/departments/{id}` | `llm_requests`, `departments` | `admin`; `dept_manager` chỉ xem phòng mình | `test_gateway.py`, `test_permissions.py` |

Chưa làm trong giai đoạn 1: xác thực hai bước và quên mật khẩu (21, 22, cùng Keycloak ở giai đoạn 7), thông báo khi đạt 80% hạn mức.

## Giai đoạn 2: tri thức nội bộ

| Màn hình | API | Bảng dữ liệu | Quyền | Test |
|---|---|---|---|---|
| 02 Trò chuyện, hỏi tài liệu | `POST /api/chat` với `use_documents: true` | `chunks`, `documents`, `llm_requests`, `audit_log` | Chỉ tìm trong tài liệu người hỏi được đọc | `test_documents.py` |
| Danh sách tài liệu | `GET /api/documents`, `GET /api/documents/{id}`, `GET /api/documents/{id}/file` | `documents` | Tài liệu được đọc; `admin` thấy tên và trạng thái của mọi tài liệu nhưng không mở được nội dung ngoài quyền của mình | `test_documents.py` |
| 12 Tải lên tài liệu | `POST /api/documents`, `PATCH /api/documents/{id}`, `POST /api/documents/{id}/retry`, `DELETE /api/documents/{id}` | `documents`, `chunks`, `audit_log` | `admin`; `dept_manager` với tài liệu của phòng mình | `test_documents.py`, `test_extract.py` |
| 23 Phòng ban, quyền đọc tài liệu | `PUT /api/admin/departments/{id}/readable` | `department_access` | `admin` | `test_documents.py` |
| 34 Nguồn tài liệu | `GET`, `POST /api/admin/sources`, `POST /api/admin/sources/{id}/sync`, `DELETE /api/admin/sources/{id}` | `document_sources`, `documents` | `admin` | `test_documents.py` |

## Giai đoạn 3: giao diện

Các trang gọi API của giai đoạn 1 và 2. Bảng này liệt kê phần API thêm mới hoặc thay đổi.

| Màn hình | Đường dẫn | API thêm hoặc đổi | Quyền | Test |
|---|---|---|---|---|
| 01 Đăng nhập | `/login` | `GET /api/me` trả thêm phòng được đọc, model và các giới hạn | Mọi người | `test_auth.py` |
| 02, 03, 08, 10 Trò chuyện | `/`, `/?c={id}` | `POST /api/chat` nhận `message`, `conversation_id`, `use_documents`; `GET /api/conversations`, `GET`, `PATCH`, `DELETE /api/conversations/{id}` | Chỉ chủ cuộc trò chuyện, `admin` cũng không xem được của người khác | `test_conversations.py`, `chat.test.tsx` |
| 04, 12 Tài liệu | `/documents`, `/documents/view?id={id}` | `GET /api/documents/{id}/text` | Người được đọc tài liệu | `test_documents.py` |
| 20 Hồ sơ | `/profile` | | Chính người đó | `test_auth.py` |
| 05 Tổng quan | `/admin` | `GET /api/admin/overview` | `admin` | `test_permissions.py` |
| 06, 29 Người dùng | `/admin/users` | | `admin`; `dept_manager` chỉ xem phòng mình | `test_permissions.py`, `lib.test.ts` |
| 23 Phòng ban | `/admin/departments` | | `admin` | `test_permissions.py` |
| 24 Model và Gateway | `/admin/models` | | `admin` | `test_gateway.py` |
| 34 Nguồn tài liệu | `/admin/sources` | | `admin` | `test_documents.py` |
| 33 Mức sử dụng | `/admin/usage` | | `admin`; `dept_manager` chỉ xem phòng mình | `test_permissions.py`, `lib.test.ts` |
| 28 Nhật ký kiểm tra | `/admin/audit` | `GET /api/admin/audit` lọc theo nhóm hành động, trả thêm tên người thực hiện | `admin` | `test_permissions.py`, `lib.test.ts` |

Khác với thiết kế:

- Trang tổng quan không liệt kê câu hỏi chưa có câu trả lời, chỉ có tỷ lệ, vì quản trị viên không được đọc câu hỏi của nhân viên. Thay vào đó là danh sách việc cần xử lý.
- Tải model mới bằng lệnh trên máy chủ, vì máy chủ model không có internet.
- Đăng nhập SSO, quên mật khẩu, xác thực hai bước, thông báo và các ứng dụng phòng ban chưa hiện trên giao diện vì chưa có chức năng phía sau.

## Giai đoạn 4: ứng dụng phòng ban

Quyền dùng ứng dụng gán cho phòng ban (`department_apps`), không gắn với tên phòng. `admin` không tự có quyền xem hóa đơn hay bảng tính.

| Màn hình | Đường dẫn | API | Bảng dữ liệu | Quyền | Test |
|---|---|---|---|---|---|
| 11 Trợ lý phòng ban | `/apps` | `GET /api/me` trả thêm `apps`, `hr_documents`; `PUT /api/admin/departments/{id}/apps` | `department_apps` | Mọi người; đổi quyền: `admin` | `test_apps.py` |
| Trợ lý Nhân sự | `/?a=hr` | `POST /api/chat` với `assistant: "hr"` | `conversations.assistant` | Mọi người, chỉ tìm trong tài liệu của phòng Nhân sự mà người hỏi được đọc | `test_apps.py` |
| 13, M3 Hỗ trợ IT | `/support` | `POST /api/chat` với `assistant: "it"`; `GET`, `POST /api/tickets`, `GET /api/tickets/summary` | `tickets` | Mọi người, chỉ thấy yêu cầu của mình | `test_tickets.py`, `apps.test.tsx` |
| 14 Hàng đợi | `/support/queue` | `GET /api/tickets?scope=queue` | `tickets` | Phòng có ứng dụng `helpdesk` | `test_tickets.py` |
| 15 Chi tiết yêu cầu | `/support/view?id={id}` | `GET`, `PATCH /api/tickets/{id}`, `POST /api/tickets/{id}/messages`, `POST /api/tickets/{id}/draft` | `tickets`, `ticket_messages` | Người gửi và phòng `helpdesk`; ghi chú nội bộ, gợi ý và bản nháp của AI chỉ `helpdesk` thấy | `test_tickets.py` |
| 16 Hóa đơn | `/invoices` | `GET`, `POST /api/invoices`, `GET /api/invoices/export` | `invoices` | Phòng có ứng dụng `invoices`, chỉ hóa đơn của phòng mình | `test_invoices.py`, `apps.test.tsx` |
| 17 Kiểm tra hóa đơn | `/invoices/view?id={id}` | `GET`, `PATCH`, `DELETE /api/invoices/{id}`, `POST /api/invoices/{id}/approve`, `/return`, `/retry`, `GET /api/invoices/{id}/file`, `/pages/{n}` | `invoices` | Như trên | `test_invoices.py` |
| 30 Kiểm tra dữ liệu bảng tính | `/sheets`, `/sheets/view?id={id}` | `GET`, `POST /api/sheets`, `GET`, `PATCH`, `DELETE /api/sheets/{id}` | `sheets` | Phòng có ứng dụng `sheets` và mọi `dept_manager`; chỉ người tải lên xem được file của mình | `test_sheets.py` |
| 31 Báo cáo bảng tính | `/sheets/view?id={id}` | `POST /api/sheets/{id}/report`, `/summary`, `/ask`, `GET /api/sheets/{id}/rows`, `/export` | `sheets` | Như trên | `test_sheets.py` |

`GET /api/invoices` không kèm tháng trả về mọi hóa đơn chưa duyệt; kèm `?month=YYYY-MM` thì trả về hóa đơn của tháng đó.

Khác với thiết kế:

- Hóa đơn không có phần trăm tin cậy cho từng trường, vì con số model tự chấm không đáng tin. Thay vào đó, code kiểm tra giá trị có xuất hiện trên hóa đơn không và tiền hàng cộng thuế có bằng tổng tiền không.
- Hóa đơn được duyệt ngay trong ứng dụng, không qua trang Phê duyệt.
- Báo cáo bảng tính so với tháng liền trước trong cùng file, không so với ngân sách vì hệ thống chưa có dữ liệu ngân sách.
- Nhận xét trong báo cáo do code lập. AI chỉ viết đoạn tóm tắt ngắn, câu nào không khớp với kết quả tính thì bị loại.

## Giai đoạn 5: tự động hóa

| Màn hình | Đường dẫn | API | Bảng dữ liệu | Quyền | Test |
|---|---|---|---|---|---|
| 19 Nhân viên mới | `/onboarding`, `/onboarding/view?id={id}` | `POST /api/onboarding`, `PUT /api/onboarding/{id}`, `POST /api/onboarding/{id}/submit`, `GET /api/workflows?scope=onboarding`, `GET /api/workflows/{id}`, `POST /api/workflows/{id}/retry`, `/skip`, `/stop` | `workflows`, `workflow_steps` | Phòng có ứng dụng `onboarding` | `test_workflows.py`, `workflows.test.ts` |
| 35, 36, 37 Nhân viên nghỉ việc | `/offboarding`, `/offboarding/view?id={id}` | `GET /api/offboarding/people`, `POST /api/offboarding`, `PUT /api/offboarding/{id}`, `GET /api/workflows?scope=offboarding`, `GET /api/workflows/{id}`, `POST /api/workflows/{id}/retry`, `/stop` | `workflows`, `workflow_steps` | Phòng có ứng dụng `onboarding`, trừ quy trình của chính mình | `test_offboarding.py`, `offboarding.test.tsx` |
| 18, M4 Phê duyệt | `/approvals` | `GET /api/workflows?scope=waiting`, `?scope=decided`, `GET /api/workflows/summary`, `POST /api/workflows/{id}/decision` | `workflows`, `workflow_steps` | Trưởng phòng được hỏi, trừ người gửi và người nhận quyền; không có ai thì `admin` | `test_workflows.py`, `approvals.test.tsx` |
| Quyền đang cấp | `/approvals` | `GET /api/grants`, `DELETE /api/grants/{id}` | `document_grants` | `dept_manager` của phòng giữ tài liệu, `admin` | `test_workflows.py` |
| Đề nghị cấp quyền | `/support/view?id={id}` | `GET`, `POST /api/tickets/{id}/access` | `workflows` | Phòng `helpdesk`, trừ yêu cầu do chính mình gửi | `test_workflows.py` |

Người không liên quan nhận 404, không biết quy trình có tồn tại. `GET /api/me` trả thêm `document_grants` để hiện quyền đọc thêm ở trang hồ sơ.

Khác với thiết kế:

- Bước tạo tài khoản tạo tài khoản của nền tảng này, chưa tạo trong AD.
- Nút "Hỏi thêm" được thay bằng từ chối kèm ghi chú. Nhân sự sửa rồi gửi lại, phiên bản tăng thêm một.
- Nhân sự kiểm tra danh sách AI đề xuất trước khi gửi duyệt.
- Có thêm mục xem và gỡ quyền đã cấp.

## Giai đoạn 6: vận hành

| Màn hình | Đường dẫn | API | Bảng dữ liệu | Quyền | Test |
|---|---|---|---|---|---|
| 07 Giám sát hệ thống | `/admin/monitoring` | `GET /api/admin/monitoring`, `GET /api/admin/logs?service=&problems=` | Prometheus, Loki | `admin` | `test_monitoring.py`, `monitoring.test.tsx` |
| 38 Danh sách sự cố | `/admin/incidents` | `GET /api/admin/incidents`, `/summary` | `incidents` | `admin` | `test_monitoring.py` |
| 26 Sự cố và tóm tắt của AI | `/admin/incidents/view?id={id}` | `GET /api/admin/incidents/{id}`, `POST /api/admin/incidents/{id}/close` | `incidents` | `admin` | `test_monitoring.py`, `monitoring.test.tsx` |
| Grafana, hộp thư thử, n8n | `/grafana/`, `/mail/`, cổng 5678 | `GET /api/admin/session` do Nginx gọi | | `admin` | `test_monitoring.py` |

API giữa các dịch vụ, Nginx không chuyển từ ngoài vào:

| API | Ai gọi | Test |
|---|---|---|
| `POST /internal/alerts` | Alertmanager, khóa `ALERT_TOKEN` | `test_monitoring.py` |
| `GET /api/automation/approvals`, `/tickets`, `/invoices`, `/first-days`, `/grants`, `/idle-accounts`, `/weekly-report` | n8n, khóa `AUTOMATION_TOKEN` | `test_automation_api.py` |
| `GET /metrics` | Prometheus | `test_monitoring.py` |

Khác với thiết kế ban đầu:

- Không có nút tạm dừng hàng đợi. Trang giám sát và AI chỉ đọc, việc sửa làm trên máy chủ theo các bước gợi ý.
- Các bước nên kiểm tra là danh sách soạn sẵn cho từng loại cảnh báo, không do AI nghĩ ra.
- Không hiện số người bị ảnh hưởng vì hệ thống không đo được.
- Danh sách model ở trang Model & Gateway, không lặp lại ở trang giám sát.
