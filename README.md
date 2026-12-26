# Private AI Platform

Nền tảng AI nội bộ cho doanh nghiệp, chạy trên hạ tầng của công ty: chat với LLM, hỏi đáp trên tài liệu nội bộ có phân quyền theo phòng ban, quản trị và giám sát cho bộ phận IT.

Dự án mô phỏng việc bộ phận IT của một công ty 200 nhân viên tự triển khai AI, từ hạ tầng đến bàn giao cho người dùng.

- Kiến trúc và lý do chọn công nghệ: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Lộ trình: [docs/ROADMAP.md](docs/ROADMAP.md)
- Thiết kế giao diện: [Figma](https://www.figma.com/design/syQdfvp0yRYEu9fXfr136D)

## Trạng thái

Đã có:

- Docker Compose: Nginx, Backend (FastAPI), Ollama, Postgres + pgvector
- API chat streaming (SSE), health check từng thành phần
- Trang chat thử
- Backend, model và cơ sở dữ liệu nằm trong mạng không có đường ra internet, có script kiểm tra
- Thiết kế giao diện trên Figma

Đang làm: đăng nhập, phòng ban, phân quyền và nhật ký kiểm tra (giai đoạn 1). Hỏi đáp tài liệu (RAG) thuộc giai đoạn 2.

## Cách chạy

Yêu cầu: Docker Desktop hoặc Docker Engine, 16GB RAM, còn trống khoảng 4GB cho model.

```powershell
Copy-Item .env.example .env        # đổi POSTGRES_PASSWORD
docker compose run --rm model-pull # tải model khai báo ở CHAT_MODEL
docker compose up -d --build
```

- Chat thử: http://localhost:8080
- Tình trạng hệ thống: http://localhost:8080/health

Ollama không có internet khi vận hành, nên mọi model đều tải qua service `model-pull`. Tải model khác: `docker compose run --rm model-pull <tên model>`.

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
docs/           kiến trúc, lộ trình
docker-compose.yml
```
