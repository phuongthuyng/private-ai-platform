# Private AI Platform

Nền tảng AI nội bộ cho doanh nghiệp, chạy hoàn toàn trên hạ tầng của công ty: chat với LLM, hỏi đáp trên tài liệu nội bộ có phân quyền theo phòng ban, quản trị và giám sát cho bộ phận IT. **Dữ liệu không rời khỏi mạng công ty.**

- Kiến trúc và lý do chọn công nghệ: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Lộ trình: [docs/ROADMAP.md](docs/ROADMAP.md)

## Trạng thái: Giai đoạn 0 – Nền móng

- [x] Docker Compose: Nginx, Backend (FastAPI), Ollama, Postgres + pgvector
- [x] API chat streaming (SSE), health check từng thành phần
- [x] Trang chat thử
- [ ] Người dùng & phân quyền (giai đoạn 1)
- [ ] RAG tài liệu (giai đoạn 2)

## Chạy thử

Yêu cầu: Docker Desktop (hoặc Docker Engine), tối thiểu 16GB RAM.

```powershell
Copy-Item .env.example .env        # rồi đổi POSTGRES_PASSWORD
docker compose up -d --build
docker compose exec ollama ollama pull qwen2.5:3b
```

Mở http://localhost:8080 để chat thử. Kiểm tra sức khỏe hệ thống: http://localhost:8080/health

## Cấu trúc thư mục

```
backend/        API FastAPI (chat, sau này: auth, RAG, admin)
infra/nginx/    reverse proxy và trang thử
docs/           kiến trúc, lộ trình, hướng dẫn vận hành
docker-compose.yml
```
