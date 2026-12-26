# Kiến trúc hệ thống – Private AI Platform

Tài liệu mô tả kiến trúc đích. Phần đã chạy được: Nginx, Backend (chat streaming), Ollama, PostgreSQL và mạng cô lập. Các phần còn lại theo [lộ trình](ROADMAP.md).

## 1. Bài toán

Công ty mô phỏng ABC có 200 nhân viên: IT 30, Nhân sự 20, Kế toán 25, Kinh doanh 80, Quản lý 45. Công ty muốn dùng AI để hỏi đáp tài liệu, soạn thảo và xử lý việc lặp lại, với các ràng buộc:

- Hợp đồng, hồ sơ nhân sự và số liệu tài chính không được gửi ra dịch vụ bên ngoài.
- Mỗi phòng ban chỉ thấy tài liệu của mình và tài liệu chung.
- IT quản trị được: ai dùng, dùng bao nhiêu, hệ thống có khỏe không, backup và khôi phục ra sao.
- Bắt đầu từ một máy chủ, mở rộng dần sau.

| Phòng ban | Nhu cầu chính | Ứng dụng |
|---|---|---|
| Nhân sự | Trả lời câu hỏi lặp lại về nghỉ phép, lương thưởng | Trợ lý nhân sự |
| IT | Giảm yêu cầu hỗ trợ đơn giản | IT Helpdesk |
| Kế toán | Nhập liệu từ hóa đơn | Trích xuất hóa đơn ra Excel, có bước kiểm tra |
| Kinh doanh | Tìm chính sách, mẫu hợp đồng | Hỏi đáp tài liệu |
| Quản lý | Duyệt việc, theo dõi sử dụng | Phê duyệt, trang tổng quan |

## 2. Sơ đồ tổng thể

```
                  Mạng nội bộ công ty (LAN / VPN)
                               │
 mạng edge             ┌───────▼────────┐
                       │     Nginx      │  TLS, rate limit, cổng duy nhất
                       └───┬────────┬───┘
 ──────────────────────────┼────────┼───────────────────────────────
 mạng internal         /   │        │  /api
 (không có       ┌─────────▼───┐ ┌──▼───────────────────┐
  internet)      │  Frontend   │ │  Backend (FastAPI)   │
                 │  (Next.js)  │ │  auth, RBAC, RAG,    │
                 └─────────────┘ │  quy trình, audit    │
                                 └──┬───────────────┬───┘
                                    │               │
                          ┌─────────▼────────┐  ┌───▼────────┐
                          │   AI Gateway     │  │ PostgreSQL │
                          │ chọn model, quota│  │ + pgvector │
                          │ nhật ký          │  └───▲────────┘
                          └─────────┬────────┘      │
                          ┌─────────▼────────┐  ┌───┴────────┐
                          │     Ollama       │◄─┤   Worker   │
                          │ LLM + embedding  │  │ tách chữ,  │
                          └──────────────────┘  │ OCR, chunk │
                                                └────────────┘

 Giám sát: Prometheus (số liệu) + Loki (log) → Grafana → cảnh báo
```

## 3. Các thành phần và lý do chọn

| Thành phần | Lựa chọn | Lý do |
|---|---|---|
| Chạy LLM | **Ollama** | Chạy được cả CPU lẫn GPU, API đơn giản. Khi có GPU và nhiều người dùng đồng thời thì chuyển sang vLLM. |
| AI Gateway | Module trong Backend | Ứng dụng gọi theo mục đích sử dụng, không gọi thẳng tên model. Đổi model hoặc đổi Ollama sang vLLM không phải sửa ứng dụng. Quota và nhật ký tập trung một chỗ. |
| Model chat | Xem mục 7 | Tiếng Việt tốt, có nhiều cỡ cho nhiều cấu hình máy. |
| Model embedding | bge-m3 | Đa ngôn ngữ, có hỗ trợ tiếng Việt. |
| Backend | **FastAPI (Python)** | Thư viện AI và xử lý tài liệu phong phú, async, tự sinh OpenAPI. |
| Cơ sở dữ liệu | **PostgreSQL + pgvector** | Một nơi cho người dùng, quyền, nhật ký và vector. Lọc quyền bằng SQL ngay trong truy vấn vector. |
| Frontend | **Next.js** | Một codebase cho trang nhân viên và trang quản trị. |
| Reverse proxy | **Nginx** | TLS, rate limit, một cổng duy nhất. |
| Giám sát | **Prometheus, Grafana, Loki** | Số liệu và log xem trên cùng một nơi. |
| Đăng nhập | Tài khoản nội bộ, sau đó **Keycloak + LDAP** | Doanh nghiệp thường đã có Active Directory nên cần SSO. |

## 4. Luồng hỏi đáp tài liệu (RAG)

1. Trưởng phòng upload tài liệu và chọn phòng ban được xem.
2. Worker trích văn bản (OCR nếu là bản scan), chia đoạn, tạo embedding, lưu kèm phòng ban.
3. Khi có câu hỏi, Backend chỉ tìm trong các đoạn người hỏi được xem. Quyền được lọc trước khi nội dung tới model, vì model không giữ được bí mật đã nằm trong prompt.
4. Nếu không có đoạn nào đủ liên quan, hệ thống trả lời là không tìm thấy thay vì để model tự đoán.
5. Model trả lời kèm trích dẫn tên file và trang.
6. Nhật ký ghi ai hỏi, lúc nào, dùng tài liệu nào. Việc lưu nội dung câu hỏi bật hoặc tắt theo chính sách công ty.

Chất lượng đo bằng bộ câu hỏi cố định có đáp án: tìm đúng tài liệu, trả lời đúng, trích đúng nguồn, biết nói không tìm thấy. Bộ này chạy lại mỗi khi đổi model hoặc cách chia đoạn.

## 5. Tự động hóa có người duyệt

AI chỉ đề xuất hành động; Backend kiểm tra quyền và chờ người có thẩm quyền duyệt rồi mới thực hiện. Ví dụ quy trình nhân viên mới: Nhân sự nhập thông tin, AI soạn danh sách việc (tạo tài khoản, cấp máy, gửi tài liệu), trưởng phòng duyệt, hệ thống thực hiện và ghi nhật ký. Phần AI phân tích sự cố chỉ đọc log và số liệu, không có quyền chạy lệnh.

## 6. Bảo mật

**Cô lập mạng (đã có).** Backend, Ollama và PostgreSQL nằm trong mạng Docker `internal`, không có đường ra internet. `scripts/check-egress.sh` thử kết nối thật từ từng service và báo lỗi nếu có service nào ra được.

Giới hạn: Nginx nằm ở cả hai mạng nên vẫn ra internet được; máy chủ production cần thêm firewall chặn chiều đi. Model tải bằng service `model-pull` chạy một lần, service này gắn volume model và không gắn volume dữ liệu.

**Theo lộ trình:**

- Mật khẩu băm bằng argon2, phiên đăng nhập ngắn hạn có làm mới.
- Vai trò `admin`, `dept_manager`, `user`; quyền tài liệu theo phòng ban.
- Nội dung tài liệu được coi là dữ liệu, không phải lệnh. Có bộ kiểm thử prompt injection và vượt quyền.
- Rate limit và quota theo người dùng, phòng ban.
- Nhật ký kiểm tra chỉ thêm, không sửa.
- Bí mật đặt trong `.env`, không commit.

## 7. Model và phần cứng

| Quy mô | Phần cứng dự kiến | Model |
|---|---|---|
| Demo | Laptop 16GB RAM, không GPU | Qwen2.5 3B |
| 20–50 người | GPU 16–24GB VRAM | Qwen3 8B hoặc 14B |
| 100–300 người | 1–2 GPU từ 48GB, vLLM | Qwen3 14B hoặc 32B |

Hai dòng server là ước lượng ban đầu, cần kiểm thử tải trước khi mua phần cứng.

**Giấy phép.** Qwen2.5 3B dùng Qwen Research License, chỉ cho nghiên cứu và phi thương mại, nên chỉ dùng để demo. Triển khai trong doanh nghiệp dùng Qwen3 (Apache 2.0).

Máy phát triển: Ryzen 5 7530U, 16GB RAM, không GPU rời. Qwen2.5 3B đạt khoảng 10 token/giây khi máy còn đủ RAM trống.
