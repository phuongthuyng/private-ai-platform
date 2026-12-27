# Kiến trúc hệ thống – Private AI Platform

Tài liệu mô tả kiến trúc đích. Phần đã chạy được: Nginx, giao diện web, Backend (chat, hỏi đáp tài liệu, ứng dụng phòng ban, đăng nhập, phân quyền, nhật ký), Worker, AI Gateway, Ollama, PostgreSQL và mạng cô lập. Các phần còn lại theo [lộ trình](ROADMAP.md).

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
                       │     Nginx      │  TLS, rate limit, cổng duy nhất,
                       │                │  phục vụ giao diện Next.js đã build
                       └───────┬────────┘
 ──────────────────────────────┼────────────────────────────────────
 mạng internal                 │  /api
 (không có              ┌──────▼──────────────────────┐
  internet)             │      Backend (FastAPI)      │
                        │      auth, RBAC, RAG,       │
                        │      quy trình, audit       │
                        └───────────┬───────────────┬─┘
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
| Frontend | **Next.js**, xuất ra file tĩnh | Một codebase cho trang nhân viên và trang quản trị. Mọi trang đều cần đăng nhập và lấy dữ liệu qua API nên không cần render ở server. File tĩnh do Nginx phục vụ, bớt được một tiến trình Node.js. |
| Reverse proxy | **Nginx** | TLS, rate limit, một cổng duy nhất. |
| Giám sát | **Prometheus, Grafana, Loki** | Số liệu và log xem trên cùng một nơi. |
| Đăng nhập | Tài khoản nội bộ, sau đó **Keycloak + LDAP** | Doanh nghiệp thường đã có Active Directory nên cần SSO. |

## 4. Luồng hỏi đáp tài liệu (RAG)

1. Trưởng phòng tải tài liệu lên cho phòng mình, chọn mức bảo mật và có dùng cho toàn công ty hay không. Admin khai báo thư mục trên ổ chung của công ty; ổ này được gắn chỉ đọc và kiểm tra lại mỗi ngày hai lần (`SYNC_TIMES`).
2. Worker đọc file trong một tiến trình riêng, có giới hạn bộ nhớ và thời gian, để file hỏng hoặc file độc không làm dừng hệ thống. Trang PDF không có chữ được đọc bằng OCR (Tesseract, tiếng Việt và tiếng Anh).
3. Văn bản được chia theo tiêu đề và điều khoản, mỗi đoạn tối đa khoảng 900 ký tự và giữ lại tiêu đề. Bảng tính lặp lại tên cột ở từng dòng.
4. Khi có câu hỏi, Backend chỉ tìm trong các đoạn người hỏi được đọc. Quyền nằm ngay trong câu truy vấn, vì model không giữ được bí mật đã nằm trong prompt.
5. Nếu không có đoạn nào đủ giống câu hỏi (`RAG_MIN_SCORE`), hệ thống trả lời không tìm thấy mà không gọi model.
6. Backend đối chiếu câu trả lời với các đoạn trích để chọn nguồn hiển thị, và cảnh báo nếu có con số không nằm trong đoạn nào. Việc này làm bằng code vì model nhỏ hay ghi nhầm nguồn.
7. Nhật ký ghi ai hỏi, lúc nào, dùng tài liệu nào, và số đoạn bị chặn vì không có quyền. Người hỏi chỉ thấy "không tìm thấy", nên không biết tài liệu đó có tồn tại hay không. Nhật ký không chứa nội dung câu hỏi; nội dung chỉ nằm trong lịch sử trò chuyện của người hỏi (mục 7).

**Quyền đọc.** Một người đọc được tài liệu của phòng mình, tài liệu dùng cho toàn công ty, và tài liệu của phòng khác nếu admin đã mở quyền cho phòng của họ. Quyền được đọc lại ở mỗi câu hỏi nên thay đổi có hiệu lực ngay. Admin quản lý được mọi tài liệu nhưng không hỏi hay tải được nội dung ngoài quyền của phòng mình. Giới hạn: người có quyền vào máy chủ vẫn đọc được file gốc trên ổ đĩa.

**Mức bảo mật.** Công khai, Nội bộ, Mật, Tối mật. Mức này không thay cho quyền theo phòng ban. Tài liệu Mật và Tối mật không thể mở cho toàn công ty; nếu sau này công ty bật model đám mây, đoạn trích từ hai mức này chỉ được gửi tới model nội bộ.

**Phiên bản và đồng bộ.** Tải lên file trùng tên trong cùng phòng tạo phiên bản mới; bản cũ vẫn tìm được cho tới khi bản mới xử lý xong. File bị xóa trên ổ chung cũng bị gỡ khỏi tìm kiếm, trừ khi cả thư mục trống hoặc mất kết nối, vì trường hợp đó thường là lỗi ổ mạng.

**Vì sao không dùng index vector gần đúng.** Index gần đúng của pgvector lọc quyền sau khi đã chọn các đoạn gần nhất, nên người có ít tài liệu có thể không nhận được kết quả nào. Quét toàn bộ cho kết quả chính xác. Khi dữ liệu lớn tới mức chậm mới cần xét lại.

**Chất lượng.** Đo bằng bộ câu hỏi cố định có đáp án trong `samples/questions.json`. Cách đo và kết quả nằm trong [EVALUATION.md](EVALUATION.md).

## 5. Ứng dụng phòng ban

Quyền dùng ứng dụng gán cho phòng ban ở trang Quản trị, không gắn với tên phòng. Quản trị viên không tự có quyền xem hóa đơn hay bảng tính. Mọi lượt gọi model vẫn đi qua AI Gateway, nên hạn mức và nhật ký áp dụng như khi trò chuyện.

Nguyên tắc chung: model đọc và viết, code tính và kiểm tra, người dùng quyết định.

**Trợ lý nhân sự và trợ lý IT.** Dùng lại luồng ở mục 4 nhưng chỉ tìm trong tài liệu của phòng phụ trách, để câu hỏi về lỗi máy tính không bị trả lời bằng nội quy lao động.

**Hỗ trợ IT.** Khi có yêu cầu mới, worker nhờ model gợi ý loại, mức ưu tiên và soạn bản nháp trả lời.

- Gợi ý chỉ có hiệu lực khi người xử lý chấp nhận. Bản nháp không tự gửi.
- Bản nháp chỉ dùng tài liệu mà người gửi yêu cầu được đọc, vì nội dung sẽ gửi cho họ.
- Câu nào nhận là đã làm hoặc hứa thời hạn bị loại khỏi bản nháp.
- Hạn xử lý tính theo giờ làm việc: cao 1 giờ, trung bình 8 giờ, thấp 24 giờ.
- Model lỗi thì yêu cầu vẫn được tạo và xử lý bằng tay.

**Hóa đơn.**

1. Worker lấy chữ từ PDF, hoặc OCR với bản scan và ảnh chụp.
2. Model điền các trường theo một JSON schema cố định.
3. Code đối chiếu từng giá trị với chữ trên hóa đơn, kiểm tra tiền hàng cộng thuế bằng tổng tiền, số kiểm tra của mã số thuế và hóa đơn trùng. Khi số tiền model chọn không khớp, code tìm lại theo nhãn trên hóa đơn.
4. Người duyệt xem ảnh gốc cạnh các trường, sửa nếu cần rồi duyệt. Còn thiếu thông tin hoặc lệch tiền thì không duyệt được.
5. Chỉ hóa đơn đã duyệt được xuất ra Excel.

**Phân tích bảng tính.**

1. Worker đọc file Excel hoặc CSV, nhận diện kiểu của từng cột và liệt kê các dòng lỗi.
2. Người dùng xác nhận cột và chọn kỳ báo cáo.
3. Code tính tổng, so sánh, xếp hạng và lập nhận xét. Kết quả giống nhau mỗi lần chạy và kiểm thử được.
4. Model chỉ nhận các nhận xét đã tính để viết đoạn tóm tắt. Câu nào có con số, đối tượng hoặc chiều tăng giảm không khớp với một nhận xét thì bị loại; câu suy đoán nguyên nhân cũng vậy.
5. Báo cáo ghi rõ dòng không tính được và lý do. Mỗi nhận xét dẫn về các dòng gốc.

Model không tự cộng số vì LLM có thể tính sai mà câu trả lời vẫn trôi chảy. Bảng tính chỉ người tải lên xem được và tự xóa sau một ngày nếu không lưu.

**Giới hạn.** Trên máy không có GPU, mỗi hóa đơn mất khoảng 1 đến 2 phút, và câu hỏi gửi trong lúc đó phải chờ tới lượt vì model xử lý từng yêu cầu một. Câu trả lời ở ô hỏi thêm về báo cáo chỉ được kiểm tra con số, không kiểm tra được con số có gắn đúng đối tượng hay không, nên giao diện hiện kèm số liệu để đối chiếu.

## 6. Tự động hóa có người duyệt

AI chỉ đề xuất. Người phụ trách kiểm tra, trưởng phòng duyệt, rồi code mới thực hiện. Có ba quy trình, chạy trên cùng một bộ máy:

| Quy trình | Người gửi | Người duyệt | Các bước |
|---|---|---|---|
| Nhân viên mới | Phòng Nhân sự | Trưởng phòng nhận người | Tạo tài khoản, xin quyền đọc tài liệu phòng khác, gửi yêu cầu cho IT, soạn thư chào mừng |
| Nhân viên nghỉ việc (không dùng AI) | Phòng Nhân sự | Trưởng phòng của người nghỉ | Đến ngày nghỉ: khóa tài khoản, gỡ quyền cấp riêng, gửi yêu cầu thu hồi cho IT, chuyển việc đang chờ, chờ IT xác nhận |
| Cấp quyền đọc tài liệu | Bộ phận IT, hoặc một bước của quy trình nhân viên mới | Trưởng phòng giữ tài liệu | Cấp quyền cho một người, có thời hạn; trả lời và đóng yêu cầu IT |

**Tool calling.** Model đọc ghi chú của Nhân sự hoặc yêu cầu IT rồi gọi công cụ như `prepare_equipment`, `request_documents`. Lời gọi không thực hiện gì, chỉ trở thành đề xuất. Code bỏ những gì văn bản không nêu: thiết bị có từ không nằm trong ghi chú, phòng ban không được nhắc tên, công cụ không có trong danh sách. Mỗi lần chỉ đưa một công cụ, vì khi có hai công cụ model nhỏ thường gọi một và quên cái còn lại. Thử 10 câu với `qwen3:1.7b`, model đúng 8 câu, sót một thiết bị và đề xuất thừa một phòng ban. Vì vậy Nhân sự phải kiểm tra danh sách trước khi gửi duyệt.

**Thư chào mừng.** Khi model viết cả thư, nó bỏ sót thông tin và có lần viết như thể nhân viên mới là người gửi. Vì vậy code điền ngày, vị trí, người quản lý và email; model chỉ viết một, hai câu chào. Câu có con số, lời hứa hoặc xưng "tôi" bị loại.

**Không chạy khi chưa duyệt.** Ràng buộc trong cơ sở dữ liệu không cho quy trình sang trạng thái chạy khi thiếu người duyệt, và không cho người gửi tự duyệt. Người được cấp quyền cũng không duyệt được cho mình. Phòng không có trưởng phòng nào khác thì quản trị viên duyệt. Người duyệt gửi kèm số phiên bản đang xem, nên không thể duyệt nhầm bản đã sửa.

**Không lặp lại bước đã xong.** Mỗi bước và trạng thái của bước đó được lưu trong cùng một giao dịch. Worker dừng đột ngột thì hoặc cả hai đã lưu, hoặc chưa có gì.

**Khi một bước lỗi.** Model không trả lời thì thử lại tối đa 3 lần. Lỗi khác dừng ngay. Các bước sau chờ đến khi người phụ trách sửa rồi thử lại, bỏ qua kèm lý do, hoặc dừng quy trình. Sau khi duyệt chỉ sửa được email của tài khoản; nhật ký ghi cả email cũ và mới.

**Nhân viên nghỉ việc.** Quy trình đã duyệt nằm ở trạng thái chờ đến ngày; worker chuyển sang chạy khi ngày nghỉ bắt đầu theo múi giờ của công ty.

- Khóa tài khoản đứng đầu, để lỗi ở bước sau không làm người đã nghỉ còn vào được hệ thống.
- Đổi ngày là một yêu cầu mới và phải duyệt lại. Hủy được cho đến khi tài khoản bị khóa.
- Quản trị viên cuối cùng không bị khóa. Hệ thống kiểm tra lúc gửi và kiểm tra lại lúc chạy.
- Yêu cầu đang chờ người nghỉ duyệt chuyển cho trưởng phòng khác hoặc quản trị viên. Không còn ai duyệt được thì quy trình báo lỗi và chờ bổ sung người.
- Không bỏ qua được bước nào. Chỉ bộ phận IT đóng được yêu cầu thu hồi, và quy trình chỉ kết thúc sau đó.
- Lý do nghỉ chỉ phòng Nhân sự và người duyệt đọc được, không ghi vào yêu cầu IT hay nhật ký.

**Giới hạn.** Email và VPN do IT khóa tay theo yêu cầu thu hồi. Tài khoản được tạo trong nền tảng này, chưa phải trong Active Directory; việc đó thuộc giai đoạn 7. Hệ thống chưa có máy chủ email nên Nhân sự tự gửi thư chào mừng. Mật khẩu ban đầu không ai biết, IT cấp mật khẩu tạm khi bàn giao máy.

## 7. Bảo mật

**Cô lập mạng (đã có).** Backend, Worker, Ollama và PostgreSQL nằm trong mạng Docker `internal`, không có đường ra internet. `scripts/check-egress.sh` thử kết nối thật từ từng service và báo lỗi nếu có service nào ra được.

Giới hạn: Nginx nằm ở cả hai mạng nên vẫn ra internet được; máy chủ production cần thêm firewall chặn chiều đi. Model tải bằng service `model-pull` chạy một lần, service này gắn volume model và không gắn volume dữ liệu.

**Đăng nhập và phân quyền (đã có).**

- Mật khẩu băm bằng argon2. Mật khẩu tạm do hệ thống tạo phải đổi ở lần đăng nhập đầu.
- Phiên lưu trong cơ sở dữ liệu, chỉ lưu bản băm của mã phiên. Chọn cách này thay cho JWT vì thu hồi được ngay: khóa tài khoản, đổi mật khẩu hoặc đổi vai trò có hiệu lực ở yêu cầu kế tiếp. Phiên hết hạn sau 60 phút không dùng, tối đa 12 giờ.
- Cookie `HttpOnly`, `SameSite=Strict`; bật `Secure` khi có HTTPS (`COOKIE_SECURE`).
- Sai mật khẩu 5 lần trong 15 phút thì chặn theo cặp email và địa chỉ IP. Nginx giới hạn thêm số lần đăng nhập.
- Vai trò `admin`, `dept_manager`, `user`. Không thể khóa hoặc hạ quyền admin cuối cùng.
- Quyền đọc tài liệu của phòng khác cấp cho cả phòng ở trang Quản trị, hoặc cho một người có thời hạn qua phê duyệt. Quyền hết hạn hoặc bị gỡ có hiệu lực ở yêu cầu kế tiếp.
- Nhân viên nghỉ việc: khóa tài khoản, mọi phiên bị xóa ngay. Không xóa tài khoản để nhật ký vẫn truy được người thực hiện.

**Giao diện web (đã có).**

- Menu ẩn theo vai trò chỉ để dễ dùng. Quyền được kiểm tra ở API trong mọi yêu cầu.
- Câu trả lời của model không được hiện liên kết, hình ảnh hay HTML. Tài liệu chứa lệnh đánh lừa có thể dùng chúng để gửi dữ liệu ra ngoài.
- Content-Security-Policy chỉ cho trang kết nối tới chính máy chủ này. Giới hạn: vẫn phải cho phép script nội tuyến vì Next.js dùng khi khởi động trang.
- File CSV xuất ra được chặn công thức, để tên tài liệu hay tên người không chạy thành lệnh trong Excel.

**Lịch sử trò chuyện (đã có).** Chỉ người hỏi xem được, quản trị viên cũng nhận 404. Đoạn trích không lưu kèm câu trả lời mà đọc lại theo quyền hiện tại, nên người mất quyền không mở lại được đoạn trích cũ; phần chữ model đã trả lời thì vẫn còn. Cuộc trò chuyện tự xóa sau 90 ngày không có tin nhắn mới (`CONVERSATION_DAYS`). Giới hạn: người có mật khẩu cơ sở dữ liệu vẫn đọc được.

**Nhật ký kiểm tra (đã có).** Trigger trong cơ sở dữ liệu từ chối sửa, xóa và truncate. Giới hạn: ứng dụng đang dùng tài khoản sở hữu bảng, nên người có mật khẩu cơ sở dữ liệu vẫn gỡ được trigger. Giai đoạn 7 tách tài khoản chạy ứng dụng khỏi tài khoản sở hữu bảng.

**AI Gateway (đã có).** Mọi lượt gọi model đi qua `backend/app/gateway.py`:

- Chọn model theo mục đích sử dụng. Người dùng không tự chọn model.
- Kiểm tra số câu hỏi mỗi người mỗi ngày và số token mỗi phòng mỗi tháng. Lượt đang chạy được tính ngay nên gửi song song không vượt được số câu hỏi. Hạn mức token có thể vượt nhẹ bởi các câu đang trả lời, vì chỉ biết số token khi trả lời xong.
- Giới hạn số yêu cầu cùng lúc. Chờ quá 60 giây thì báo bận.
- Ghi người dùng, phòng ban, model, số token, thời gian và kết quả vào `llm_requests`. Không lưu nội dung câu hỏi.

**Lệnh đánh lừa trong tài liệu (đã có).** Đoạn trích được đánh dấu là dữ liệu và ký tự `<`, `>` bị thay thế để tài liệu không giả được phần hướng dẫn. Model nhỏ vẫn bị lừa ở một câu trong bộ đo ([EVALUATION.md](EVALUATION.md)), nên lớp bảo vệ chính là quyền: model chỉ nhận nội dung người hỏi vốn được đọc và khi trò chuyện không có công cụ nào. Ở mục 6 model có công cụ, nhưng lời gọi chỉ là đề xuất chờ người duyệt.

**Theo lộ trình:**

- Bí mật đặt trong `.env`, không commit.

**Mục tiêu khôi phục (giai đoạn 7).** Mất tối đa 24 giờ dữ liệu (RPO), chạy lại trong 4 giờ (RTO). Backup mỗi đêm lên NAS, kèm một bản mã hóa để ngoài NAS và không ghi đè được, phòng khi NAS hỏng hoặc bị mã hóa tống tiền. Hai con số này là mục tiêu, chưa phải kết quả đo.

## 8. Model và phần cứng

| Quy mô | Phần cứng dự kiến | Model |
|---|---|---|
| Demo | Laptop 16GB RAM, không GPU | Qwen3 1.7B |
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

**Giấy phép.** Qwen3 dùng Apache 2.0, được dùng trong doanh nghiệp. Qwen2.5 3B dùng Qwen Research License, chỉ cho nghiên cứu và phi thương mại, nên không còn là model mặc định. Chế độ suy nghĩ của Qwen3 được tắt để trả lời nhanh.

Máy phát triển: Ryzen 5 7530U, 16GB RAM, không GPU rời. Qwen3 1.7B đạt khoảng 12–16 token/giây khi máy còn đủ RAM trống.
