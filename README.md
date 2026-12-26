# Private AI Platform

Nền tảng AI nội bộ cho doanh nghiệp, chạy trên hạ tầng của công ty: chat với LLM, hỏi đáp trên tài liệu nội bộ có phân quyền theo phòng ban, quản trị và giám sát cho bộ phận IT.

Dự án mô phỏng việc bộ phận IT của một công ty 200 nhân viên tự triển khai AI, từ hạ tầng đến bàn giao cho người dùng.

- Kiến trúc và lý do chọn công nghệ: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Lộ trình: [docs/ROADMAP.md](docs/ROADMAP.md)
- Màn hình, API, quyền và test: [docs/API_MAP.md](docs/API_MAP.md)
- Thiết kế giao diện: [Figma](https://www.figma.com/design/syQdfvp0yRYEu9fXfr136D)

## Trạng thái

Đã có:

- Docker Compose: Nginx, Backend (FastAPI), Ollama, Postgres + pgvector
- Đăng nhập, phòng ban, ba vai trò, khóa tài khoản có hiệu lực ngay
- AI Gateway: chọn model theo mục đích, hạn mức theo người và phòng ban, hàng đợi, ghi lại mọi lượt gọi
- Nhật ký kiểm tra chỉ ghi thêm
- Ước tính model có vừa bộ nhớ máy chủ không
- API chat streaming (SSE), health check từng thành phần, trang chat thử
- Test tự động chạy trên PostgreSQL thật
- Backend, model và cơ sở dữ liệu nằm trong mạng không có đường ra internet, có script kiểm tra
- Thiết kế giao diện trên Figma

Tiếp theo: hỏi đáp trên tài liệu nội bộ có phân quyền (giai đoạn 2). Trang quản trị thuộc giai đoạn 3, hiện quản trị qua API.

## Cách chạy

Yêu cầu: Docker Desktop hoặc Docker Engine, 16GB RAM, còn trống khoảng 4GB cho model.

```powershell
Copy-Item .env.example .env        # đổi POSTGRES_PASSWORD
docker compose run --rm model-pull # tải model khai báo ở CHAT_MODEL
docker compose up -d --build
docker compose exec backend python -m app.cli create-admin --email it@congty.vn --name "IT Admin"
```

Thêm phòng ban và người dùng mẫu, mật khẩu tạm được in ra màn hình:

```powershell
docker compose exec backend python -m app.cli seed-demo
```

- Chat thử: http://localhost:8080
- Tình trạng hệ thống: http://localhost:8080/health

Ollama không có internet khi vận hành, nên mọi model đều tải qua service `model-pull`. Tải model khác: `docker compose run --rm model-pull <tên model>`.

Chạy lint và test:

```powershell
docker compose -f docker-compose.test.yml run --rm --build tests
```

Kiểm tra cô lập mạng (Linux, macOS hoặc Git Bash):

```sh
sh scripts/check-egress.sh
```

Script thử kết nối ra internet từ từng service giữ dữ liệu và báo lỗi nếu có service nào kết nối được.

## Cấu trúc thư mục

```
backend/        API FastAPI
infra/nginx/    reverse proxy và trang chat thử
scripts/        script kiểm tra và vận hành
docs/           kiến trúc, lộ trình, bảng API
docker-compose.yml
docker-compose.test.yml
```
