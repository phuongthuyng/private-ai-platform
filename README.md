# Private AI Platform

Nền tảng AI nội bộ cho doanh nghiệp, chạy trên hạ tầng của công ty: chat với LLM, hỏi đáp trên tài liệu nội bộ có phân quyền theo phòng ban, quản trị và giám sát cho bộ phận IT.

Dự án mô phỏng việc bộ phận IT của một công ty 200 nhân viên tự triển khai AI, từ hạ tầng đến bàn giao cho người dùng.

- Kiến trúc và lý do chọn công nghệ: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Lộ trình: [docs/ROADMAP.md](docs/ROADMAP.md)
- Điểm chất lượng hỏi đáp tài liệu: [docs/EVALUATION.md](docs/EVALUATION.md)
- Màn hình, API, quyền và test: [docs/API_MAP.md](docs/API_MAP.md)
- Thiết kế giao diện: [Figma](https://www.figma.com/design/syQdfvp0yRYEu9fXfr136D)

## Trạng thái

Đã có:

- Docker Compose: Nginx, Backend (FastAPI), Ollama, Postgres + pgvector
- Đăng nhập, phòng ban, ba vai trò, khóa tài khoản có hiệu lực ngay
- AI Gateway: chọn model theo mục đích, hạn mức theo người và phòng ban, hàng đợi, ghi lại mọi lượt gọi
- Hỏi đáp trên tài liệu nội bộ, có trích nguồn và lọc theo quyền của phòng ban: PDF (kể cả bản scan), DOCX, XLSX, CSV, TXT, MD
- Đồng bộ tài liệu từ ổ chung của công ty, bốn mức bảo mật
- Bộ câu hỏi chấm điểm chất lượng câu trả lời
- Nhật ký kiểm tra chỉ ghi thêm
- Ước tính model có vừa bộ nhớ máy chủ không
- Giao diện web cho nhân viên và quản trị, dùng được trên điện thoại: trò chuyện có lịch sử và nguồn trích dẫn, thư viện tài liệu, người dùng, phòng ban, model, nguồn tài liệu, mức sử dụng, nhật ký
- Lịch sử trò chuyện chỉ người hỏi xem được, tự xóa sau 90 ngày không dùng
- Trợ lý nhân sự và trợ lý IT, mỗi trợ lý chỉ dùng tài liệu của phòng phụ trách
- Hỗ trợ IT: gửi yêu cầu, hàng đợi có hạn xử lý theo giờ làm việc, AI gợi ý phân loại và soạn bản nháp
- Đọc hóa đơn PDF, ảnh chụp: đối chiếu số tiền, người duyệt xác nhận, xuất Excel
- Báo cáo từ file Excel, CSV: code tính số, AI viết tóm tắt, dòng lỗi được liệt kê kèm lý do
- Quy trình nhân viên mới: AI đọc ghi chú và đề xuất việc cần làm, trưởng phòng duyệt, hệ thống chạy từng bước; bước lỗi sửa rồi chạy tiếp, bước đã xong không lặp lại
- Quy trình nhân viên nghỉ việc: trưởng phòng duyệt, đến ngày thì khóa tài khoản, gỡ quyền, chuyển việc đang chờ và báo IT thu hồi; chỉ kết thúc khi IT xác nhận
- Cấp quyền đọc tài liệu cho từng người, có thời hạn, do trưởng phòng giữ tài liệu duyệt
- API chat streaming (SSE), health check từng thành phần
- Test tự động chạy trên PostgreSQL thật
- Backend, worker, model và cơ sở dữ liệu nằm trong mạng không có đường ra internet, có script kiểm tra

Tiếp theo: giám sát, cảnh báo, CI/CD và thông báo tự động bằng n8n (giai đoạn 6).

| Trò chuyện | Quản trị |
|---|---|
| ![Câu trả lời kèm nguồn và đoạn trích](docs/images/chat.jpg) | ![Trang tổng quan hệ thống](docs/images/overview.jpg) |
| ![Đoạn được trích trong tài liệu](docs/images/document.jpg) | ![Quyền xem tài liệu giữa các phòng ban](docs/images/departments.jpg) |

| Hóa đơn, bảng tính | Hỗ trợ IT |
|---|---|
| ![Kiểm tra hóa đơn cạnh ảnh gốc](docs/images/invoice.jpg) | ![Yêu cầu hỗ trợ với gợi ý và bản nháp của AI](docs/images/ticket.jpg) |
| ![Báo cáo chi phí theo nhóm](docs/images/report.jpg) | ![Trợ lý IT hướng dẫn từng bước](docs/images/support.jpg) |

| Quy trình nhân viên mới | Phê duyệt |
|---|---|
| ![Quy trình dừng ở bước lỗi, chờ sửa](docs/images/onboarding.jpg) | ![Trưởng phòng xem việc sẽ chạy trước khi duyệt](docs/images/approval.jpg) |

| Quy trình nghỉ việc | Duyệt nghỉ việc |
|---|---|
| ![Quy trình đã duyệt, chờ đến ngày nghỉ](docs/images/offboarding.jpg) | ![Trưởng phòng xem việc sẽ chạy vào ngày nghỉ](docs/images/offboarding-approval.jpg) |

## Cách chạy

Yêu cầu: Docker Desktop hoặc Docker Engine, 16GB RAM, còn trống khoảng 6GB cho model.

```powershell
Copy-Item .env.example .env        # đổi POSTGRES_PASSWORD
docker compose run --rm model-pull # tải model khai báo ở CHAT_MODEL
docker compose run --rm model-pull bge-m3
docker compose up -d --build
docker compose exec backend python -m app.cli create-admin --email it@congty.vn --name "IT Admin"
```

Thêm phòng ban, người dùng và tài liệu mẫu trong `samples/documents`, mật khẩu tạm được in ra màn hình:

```powershell
docker compose exec backend python -m app.cli seed-demo
```

- Giao diện web: http://localhost:8080
- Tình trạng hệ thống: http://localhost:8080/health

Ollama không có internet khi vận hành, nên mọi model đều tải qua service `model-pull`. Tải model khác: `docker compose run --rm model-pull <tên model>`.

Chạy lint và test của backend:

```powershell
docker compose -f docker-compose.test.yml run --rm --build tests
```

Phát triển và kiểm tra giao diện (Node.js 22), API lấy từ hệ thống đang chạy ở cổng 8080:

```powershell
cd frontend
npm ci
npm run dev
npm run lint; npm run typecheck; npm test; npm run build
```

Chấm điểm câu trả lời trên tài liệu mẫu, dùng cơ sở dữ liệu tạm:

```powershell
docker compose run --rm evaluate
```

Kiểm tra cô lập mạng (Linux, macOS hoặc Git Bash):

```sh
sh scripts/check-egress.sh
```

Script thử kết nối ra internet từ từng service giữ dữ liệu và báo lỗi nếu có service nào kết nối được.

## Cấu trúc thư mục

```
backend/        API FastAPI và worker xử lý tài liệu
frontend/       giao diện Next.js
samples/        tài liệu, hóa đơn, bảng tính mẫu và bộ câu hỏi chấm điểm
infra/nginx/    cấu hình reverse proxy và web server
scripts/        script kiểm tra và vận hành
docs/           kiến trúc, lộ trình, bảng API
docker-compose.yml
docker-compose.test.yml
```
