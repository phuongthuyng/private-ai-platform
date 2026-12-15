# Kiến trúc hệ thống – Private AI Platform

## 1. Bài toán

Một công ty 50–300 nhân viên muốn dùng AI (chat, hỏi đáp tài liệu, tóm tắt, soạn thảo) nhưng:

- **Dữ liệu không được rời khỏi hạ tầng công ty** (hợp đồng, HR, tài chính, mã nguồn).
- Mỗi phòng ban chỉ được thấy tài liệu của mình.
- IT phải quản trị được: ai dùng, dùng bao nhiêu, hệ thống có khỏe không, backup và khôi phục ra sao.
- Ngân sách phần cứng có hạn, chạy được từ một máy chủ đơn lẻ, mở rộng dần sau.

## 2. Sơ đồ tổng thể

```
                    Mạng nội bộ công ty (LAN / VPN)
                                │
                        ┌───────▼────────┐
                        │  Nginx (HTTPS) │  reverse proxy, rate limit, TLS
                        └───┬────────┬───┘
                 /          │        │  /api
          ┌─────────────────▼┐   ┌───▼──────────────────┐
          │ Frontend (Next.js)│   │  Backend API (FastAPI)│
          │ chat, tài liệu,   │   │  auth, RBAC, RAG,     │
          │ trang admin       │   │  audit log, metrics   │
          └───────────────────┘   └───┬──────┬───────┬────┘
                                      │      │       │
                     ┌────────────────▼┐ ┌───▼────┐ ┌▼──────────────┐
                     │ Ollama (LLM +   │ │Postgres│ │ Worker (ingest│
                     │ embedding model)│ │+pgvector│ │ tài liệu, OCR)│
                     └─────────────────┘ └────────┘ └───────────────┘

          Giám sát: Prometheus ← /metrics (backend, node, postgres) → Grafana
          Vận hành: backup định kỳ Postgres + tài liệu, log tập trung
```

Chỉ **Nginx** mở cổng ra ngoài. Ollama, Postgres, Backend nằm trong mạng Docker nội bộ, không ai gọi thẳng vào được.

## 3. Các thành phần và lý do chọn

| Thành phần | Lựa chọn | Lý do |
|---|---|---|
| Chạy LLM | **Ollama** | Cài nhanh, chạy được cả CPU lẫn GPU, API đơn giản. Khi có GPU NVIDIA và nhiều người dùng đồng thời thì chuyển sang vLLM (API tương thích OpenAI). |
| Model chat | Qwen 2.5 (3B cho máy yếu, 7B/14B cho server) | Tiếng Việt tốt, giấy phép cho dùng thương mại. |
| Model embedding | bge-m3 | Đa ngôn ngữ, tốt với tiếng Việt. |
| Backend | **FastAPI (Python)** | Hệ sinh thái AI/RAG mạnh nhất là Python; async, tự sinh OpenAPI docs. |
| Cơ sở dữ liệu | **PostgreSQL + pgvector** | Một DB cho cả người dùng, phân quyền, audit log và vector. Lọc tài liệu theo quyền bằng SQL ngay trong câu truy vấn vector nên không rò rỉ tài liệu giữa phòng ban. Ít container hơn so với thêm Qdrant. |
| Frontend | **Next.js** | Một codebase cho trang chat và trang admin. |
| Reverse proxy | **Nginx** | TLS, rate limit, một cổng duy nhất. |
| Giám sát | **Prometheus + Grafana** | Chuẩn ngành, có sẵn dashboard. |
| Đăng nhập | Tài khoản nội bộ (JWT) ở giai đoạn đầu, sau đó **Keycloak / LDAP / Active Directory** | Doanh nghiệp thật thường đã có AD, nên SSO là yêu cầu bắt buộc. |

## 4. Luồng hỏi đáp tài liệu (RAG)

1. Admin hoặc trưởng phòng upload tài liệu (PDF, DOCX, XLSX) và gắn phòng ban, mức bảo mật.
2. Worker trích văn bản, chia thành đoạn ~500 token, tạo embedding, lưu vào `document_chunks` kèm `department_id`.
3. Người dùng hỏi. Backend tạo embedding cho câu hỏi, tìm các đoạn gần nhất **chỉ trong những phòng ban người đó được xem**.
4. Ghép các đoạn tìm được vào prompt, LLM trả lời và trích dẫn nguồn (tên file, trang).
5. Ghi audit log: ai hỏi, lúc nào, đã dùng tài liệu nào (nội dung câu hỏi có thể bật/tắt theo chính sách công ty).

## 5. Bảo mật

- Không cổng nào ngoài 443 (và 80 để chuyển hướng) mở ra mạng.
- Mật khẩu băm bằng argon2, JWT ngắn hạn kèm refresh token.
- RBAC: `admin`, `dept_manager`, `user`; quyền tài liệu theo phòng ban.
- Rate limit theo người dùng để một người không chiếm hết CPU/GPU.
- Bí mật (mật khẩu DB, khóa JWT) đặt trong `.env`, không commit vào git.
- Audit log chỉ được thêm vào, không sửa.

## 6. Định cỡ phần cứng (đề xuất cho doanh nghiệp)

| Quy mô | Phần cứng | Model | Ghi chú |
|---|---|---|---|
| Demo / PoC | Laptop 16GB RAM, không GPU | Qwen2.5 3B | 5–10 token/giây, 1–2 người dùng |
| 20–50 người | Server 32–64GB RAM, GPU 16–24GB VRAM (RTX 4090 / L4) | Qwen2.5 7B–14B | Đủ cho dùng hằng ngày |
| 100–300 người | 1–2 GPU 48–80GB (L40S / A100), chuyển sang vLLM | 14B–32B | Batching, nhiều người dùng đồng thời |

Môi trường phát triển của dự án: Ryzen 5 7530U, 16GB RAM, không GPU rời, tương ứng mức PoC.
