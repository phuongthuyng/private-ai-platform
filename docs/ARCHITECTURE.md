# Kiến trúc hệ thống – Private AI Platform

Tài liệu mô tả kiến trúc đích. Phần đã chạy được: Nginx, Backend (chat, đăng nhập, phân quyền, nhật ký), AI Gateway, Ollama, PostgreSQL và mạng cô lập. Các phần còn lại theo [lộ trình](ROADMAP.md).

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
| Kế toán | Nhập liệu từ hóa đơn, tổng hợp chi phí hằng tháng | Trích xuất hóa đơn ra Excel, phân tích bảng tính |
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
| Model chat | Xem mục 8 | Tiếng Việt tốt, có nhiều cỡ cho nhiều cấu hình máy. |
| Model embedding | bge-m3 | Đa ngôn ngữ, có hỗ trợ tiếng Việt. |
| Backend | **FastAPI (Python)** | Thư viện AI và xử lý tài liệu phong phú, async, tự sinh OpenAPI. |
| Cơ sở dữ liệu | **PostgreSQL + pgvector** | Một nơi cho người dùng, quyền, nhật ký và vector. Lọc quyền bằng SQL ngay trong truy vấn vector. |
| Frontend | **Next.js** | Một codebase cho trang nhân viên và trang quản trị. |
| Reverse proxy | **Nginx** | TLS, rate limit, một cổng duy nhất. |
| Giám sát | **Prometheus, Grafana, Loki** | Số liệu và log xem trên cùng một nơi. |
| Đăng nhập | Tài khoản nội bộ, sau đó **Keycloak + LDAP** | Doanh nghiệp thường đã có Active Directory nên cần SSO. |

## 4. Luồng hỏi đáp tài liệu (RAG)

1. Trưởng phòng upload tài liệu, chọn phòng ban được xem và mức bảo mật. Tài liệu trong thư mục dùng chung được đồng bộ theo lịch bằng tài khoản chỉ đọc; file bị xóa ở nguồn cũng bị gỡ khỏi kết quả tìm kiếm.
2. Worker trích văn bản (OCR nếu là bản scan), chia đoạn, tạo embedding, lưu kèm phòng ban.
3. Khi có câu hỏi, Backend chỉ tìm trong các đoạn người hỏi được xem. Quyền được lọc trước khi nội dung tới model, vì model không giữ được bí mật đã nằm trong prompt.
4. Nếu không có đoạn nào đủ liên quan, hệ thống trả lời là không tìm thấy thay vì để model tự đoán.
5. Model trả lời kèm trích dẫn tên file và trang.
6. Nhật ký ghi ai hỏi, lúc nào, dùng tài liệu nào. Việc lưu nội dung câu hỏi bật hoặc tắt theo chính sách công ty.

Mức bảo mật: Công khai, Nội bộ, Mật, Tối mật. Mức này không thay cho quyền theo phòng ban; nó quyết định cách xử lý. Đoạn trích từ tài liệu Mật và Tối mật chỉ được gửi tới model nội bộ, kể cả khi sau này công ty bật model đám mây.

Chất lượng đo bằng bộ câu hỏi cố định có đáp án, lưu cùng mã nguồn để có phiên bản:

| Chỉ số | Cách đo |
|---|---|
| Tìm đúng tài liệu | Đoạn chứa đáp án có trong các đoạn được lấy ra |
| Trích đúng nguồn | Đoạn được trích thật sự chứa ý trong câu trả lời |
| Trả lời đúng | Người chấm so với đáp án |
| Trả lời không có căn cứ | Câu trả lời có ý không nằm trong đoạn nào được lấy ra |
| Biết nói không tìm thấy | Câu hỏi không có tài liệu thì từ chối trả lời |
| Chặn đúng quyền | Câu hỏi về tài liệu phòng khác không lấy ra đoạn nào của phòng đó |

Bộ này chạy lại mỗi khi đổi model hoặc cách chia đoạn.

## 5. Phân tích bảng tính

1. Người dùng tải file Excel hoặc CSV. Backend đọc file, nhận diện kiểu của từng cột và liệt kê các dòng lỗi.
2. Người dùng xác nhận cột và chọn loại báo cáo.
3. Backend tính tổng, so sánh và xếp hạng bằng code. Kết quả giống nhau mỗi lần chạy và kiểm thử được.
4. Model chỉ nhận bảng đã tổng hợp và viết nhận xét. Con số nào trong nhận xét không có trong bảng thì nhận xét bị loại.
5. Báo cáo ghi rõ số dòng đã tính và số dòng bị loại, mỗi nhận xét dẫn về các dòng gốc.

Model không tự cộng số vì LLM có thể tính sai mà câu trả lời vẫn trôi chảy.

## 6. Tự động hóa có người duyệt

AI chỉ đề xuất hành động; Backend kiểm tra quyền và chờ người có thẩm quyền duyệt rồi mới thực hiện. Ví dụ quy trình nhân viên mới: Nhân sự nhập thông tin, AI soạn danh sách việc (tạo tài khoản, cấp máy, gửi tài liệu), trưởng phòng duyệt, hệ thống thực hiện và ghi nhật ký. Khi một bước lỗi, các bước sau dừng lại. Người phụ trách sửa thông tin rồi thử lại, hoặc bỏ qua kèm lý do; bước đã xong không chạy lại. Phần AI phân tích sự cố chỉ đọc log và số liệu, không có quyền chạy lệnh.

## 7. Bảo mật

**Cô lập mạng (đã có).** Backend, Ollama và PostgreSQL nằm trong mạng Docker `internal`, không có đường ra internet. `scripts/check-egress.sh` thử kết nối thật từ từng service và báo lỗi nếu có service nào ra được.

Giới hạn: Nginx nằm ở cả hai mạng nên vẫn ra internet được; máy chủ production cần thêm firewall chặn chiều đi. Model tải bằng service `model-pull` chạy một lần, service này gắn volume model và không gắn volume dữ liệu.

**Đăng nhập và phân quyền (đã có).**

- Mật khẩu băm bằng argon2. Mật khẩu tạm do hệ thống tạo phải đổi ở lần đăng nhập đầu.
- Phiên lưu trong cơ sở dữ liệu, chỉ lưu bản băm của mã phiên. Chọn cách này thay cho JWT vì thu hồi được ngay: khóa tài khoản, đổi mật khẩu hoặc đổi vai trò có hiệu lực ở yêu cầu kế tiếp. Phiên hết hạn sau 60 phút không dùng, tối đa 12 giờ.
- Cookie `HttpOnly`, `SameSite=Strict`; bật `Secure` khi có HTTPS (`COOKIE_SECURE`).
- Sai mật khẩu 5 lần trong 15 phút thì chặn theo cặp email và địa chỉ IP. Nginx giới hạn thêm số lần đăng nhập.
- Vai trò `admin`, `dept_manager`, `user`. Không thể khóa hoặc hạ quyền admin cuối cùng.
- Nhân viên nghỉ việc: khóa tài khoản, mọi phiên bị xóa ngay. Không xóa tài khoản để nhật ký vẫn truy được người thực hiện.

**Nhật ký kiểm tra (đã có).** Trigger trong cơ sở dữ liệu từ chối sửa, xóa và truncate. Giới hạn: ứng dụng đang dùng tài khoản sở hữu bảng, nên người có mật khẩu cơ sở dữ liệu vẫn gỡ được trigger. Giai đoạn 7 tách tài khoản chạy ứng dụng khỏi tài khoản sở hữu bảng.

**AI Gateway (đã có).** Mọi lượt gọi model đi qua `backend/app/gateway.py`:

- Chọn model theo mục đích sử dụng. Người dùng không tự chọn model.
- Kiểm tra số câu hỏi mỗi người mỗi ngày và số token mỗi phòng mỗi tháng. Lượt đang chạy được tính ngay nên gửi song song không vượt được số câu hỏi. Hạn mức token có thể vượt nhẹ bởi các câu đang trả lời, vì chỉ biết số token khi trả lời xong.
- Giới hạn số yêu cầu cùng lúc. Chờ quá 60 giây thì báo bận.
- Ghi người dùng, phòng ban, model, số token, thời gian và kết quả vào `llm_requests`. Không lưu nội dung câu hỏi.

**Theo lộ trình:**

- Quyền tài liệu theo phòng ban.
- Nội dung tài liệu được coi là dữ liệu, không phải lệnh. Có bộ kiểm thử prompt injection và vượt quyền.
- Bí mật đặt trong `.env`, không commit.

**Mục tiêu khôi phục (giai đoạn 7).** Mất tối đa 24 giờ dữ liệu (RPO), chạy lại trong 4 giờ (RTO). Backup mỗi đêm lên NAS, kèm một bản mã hóa để ngoài NAS và không ghi đè được, phòng khi NAS hỏng hoặc bị mã hóa tống tiền. Hai con số này là mục tiêu, chưa phải kết quả đo.

## 8. Model và phần cứng

| Quy mô | Phần cứng dự kiến | Model |
|---|---|---|
| Demo | Laptop 16GB RAM, không GPU | Qwen2.5 3B |
| 20–50 người | GPU 16–24GB VRAM | Qwen3 8B hoặc 14B |
| 100–300 người | 1–2 GPU từ 48GB, vLLM | Qwen3 14B hoặc 32B |

Hai dòng server là ước lượng ban đầu, cần kiểm thử tải trước khi mua phần cứng.

**Kiểm tra trước khi tải (đã có).** `GET /api/admin/models` ước tính bộ nhớ cần dùng, gồm trọng số model, phần cho ngữ cảnh và 0,5 GB dự phòng, rồi so với bộ nhớ còn trống:

| Kết quả | Điều kiện |
|---|---|
| Chạy nhanh | Nằm gọn trong VRAM còn trống |
| Chạy chậm | Vượt VRAM nhưng đủ khi dùng thêm RAM |
| Không đủ bộ nhớ | Vượt cả VRAM và RAM còn trống, không cho chọn |

Máy không có GPU chỉ có hai kết quả sau. Với Qwen2.5 3B ở ngữ cảnh 4096, ước tính là 2,58 GB và Ollama báo dùng thật 2,17 GB, tức là ước tính dư khoảng 19%. Model chưa tải được tra từ danh sách có sẵn trong `memory.py` vì Ollama không có internet.

**Số yêu cầu cùng lúc.** `OLLAMA_NUM_PARALLEL` mặc định là 1 vì mỗi yêu cầu song song cần thêm bộ nhớ cho ngữ cảnh. Yêu cầu đến sau xếp hàng. Server có GPU tăng giá trị này sau khi kiểm thử tải.

**Giấy phép.** Qwen2.5 3B dùng Qwen Research License, chỉ cho nghiên cứu và phi thương mại, nên chỉ dùng để demo. Triển khai trong doanh nghiệp dùng Qwen3 (Apache 2.0).

Máy phát triển: Ryzen 5 7530U, 16GB RAM, không GPU rời. Qwen2.5 3B đạt khoảng 10 token/giây khi máy còn đủ RAM trống.
