# Màn hình, API, dữ liệu, quyền và test

Mỗi giai đoạn có một bảng, viết trước khi code và cập nhật khi xong. Số màn hình theo [Figma](https://www.figma.com/design/syQdfvp0yRYEu9fXfr136D).

Vai trò: `admin` quản trị toàn hệ thống, `dept_manager` chỉ xem phòng ban của mình, `user` chỉ dùng các chức năng cá nhân.

## Giai đoạn 1: lõi hệ thống

API đã chạy và có test. Giao diện Next.js làm ở giai đoạn 3.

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

Chưa làm trong giai đoạn 1: xác thực hai bước và quên mật khẩu (21, 22, cùng Keycloak ở giai đoạn 7), thông báo khi đạt 80% hạn mức (giai đoạn 6).

## Giai đoạn 2: tri thức nội bộ

| Màn hình | API | Bảng dữ liệu | Quyền | Test |
|---|---|---|---|---|
| 02 Trò chuyện, hỏi tài liệu | `POST /api/chat` với `use_documents: true` | `chunks`, `documents`, `llm_requests`, `audit_log` | Chỉ tìm trong tài liệu người hỏi được đọc | `test_documents.py` |
| Danh sách tài liệu | `GET /api/documents`, `GET /api/documents/{id}`, `GET /api/documents/{id}/file` | `documents` | Tài liệu được đọc; `admin` thấy tên và trạng thái của mọi tài liệu nhưng không mở được nội dung ngoài quyền của mình | `test_documents.py` |
| 12 Tải lên tài liệu | `POST /api/documents`, `PATCH /api/documents/{id}`, `POST /api/documents/{id}/retry`, `DELETE /api/documents/{id}` | `documents`, `chunks`, `audit_log` | `admin`; `dept_manager` với tài liệu của phòng mình | `test_documents.py`, `test_extract.py` |
| 23 Phòng ban, quyền đọc tài liệu | `PUT /api/admin/departments/{id}/readable` | `department_access` | `admin` | `test_documents.py` |
| 34 Nguồn tài liệu | `GET`, `POST /api/admin/sources`, `POST /api/admin/sources/{id}/sync`, `DELETE /api/admin/sources/{id}` | `document_sources`, `documents` | `admin` | `test_documents.py` |
