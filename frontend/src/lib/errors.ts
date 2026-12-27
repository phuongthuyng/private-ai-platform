/** Every code the API can return, in words that say what to do next. */
const MESSAGES: Record<string, string> = {
  not_authenticated: "Phiên đăng nhập đã hết. Hãy đăng nhập lại.",
  invalid_credentials: "Email hoặc mật khẩu không đúng, hoặc tài khoản đã bị khóa.",
  too_many_attempts: "Sai mật khẩu quá nhiều lần. Hãy thử lại sau {retry_after_minutes} phút.",
  wrong_password: "Mật khẩu hiện tại không đúng.",
  password_unchanged: "Mật khẩu mới phải khác mật khẩu hiện tại.",
  passwords_differ: "Hai lần nhập mật khẩu mới không giống nhau.",
  password_change_required: "Cần đổi mật khẩu trước khi tiếp tục.",
  forbidden: "Bạn không có quyền thực hiện việc này.",
  not_found: "Không tìm thấy. Nội dung có thể đã bị xóa hoặc bạn không còn quyền xem.",
  question_too_long: "Câu hỏi về tài liệu dài tối đa {max_length} ký tự.",
  daily_limit_reached: "Bạn đã dùng hết số câu hỏi hôm nay. Dùng lại được từ {resets_at}.",
  department_quota_reached: "Phòng ban đã dùng hết hạn mức tháng. Dùng lại được từ {resets_at}.",
  model_unavailable: "Model AI chưa phản hồi. Hãy thử lại, nếu vẫn lỗi thì liên hệ IT.",
  model_busy: "Hệ thống đang bận trả lời người khác. Hãy thử lại sau ít phút.",
  model_not_installed: "Model này chưa được tải về máy chủ.",
  insufficient_memory: "Máy chủ không đủ bộ nhớ cho model này.",
  file_too_large: "File quá lớn. Dung lượng tối đa là {max_mb} MB.",
  unsupported_file: "Không hỗ trợ định dạng này. Dùng file {supported}.",
  file_unchanged: "File này giống hệt bản đang có.",
  upload_in_progress: "File cùng tên đang được tải lên. Hãy đợi một lát.",
  confidential_cannot_be_company_wide: "Tài liệu Mật và Tối mật không thể mở cho toàn công ty.",
  managed_by_source: "Tài liệu được đồng bộ từ thư mục {source}. Hãy xóa file trong thư mục đó.",
  not_failed: "Tài liệu này không ở trạng thái lỗi.",
  folder_overlaps: "Thư mục trùng hoặc lồng với nguồn đã có: {path}.",
  unknown_department: "Phòng ban không còn tồn tại.",
  department_exists: "Đã có phòng ban mang tên này.",
  email_exists: "Email này đã có tài khoản.",
  last_admin: "Đây là quản trị viên cuối cùng, không thể khóa hoặc đổi vai trò.",
  answer_too_long: "Câu trả lời của model dài quá giới hạn. Hãy thử lại.",
  not_an_agent: "Người này không thuộc bộ phận hỗ trợ.",
  still_reading: "Hệ thống đang đọc file. Hãy đợi một lát.",
  invoice_already_uploaded: "Hóa đơn này đã được tải lên trước đó.",
  invoice_approved: "Hóa đơn đã duyệt nên không sửa được nữa.",
  invoice_incomplete: "Hóa đơn còn thiếu thông tin bắt buộc.",
  amounts_differ: "Tiền hàng cộng thuế không bằng tổng tiền.",
  duplicate_invoice: "Đã có hóa đơn cùng số của nhà cung cấp này.",
  nothing_approved: "Tháng này chưa có hóa đơn nào được duyệt.",
  wrong_columns: "Cột đã chọn không phù hợp. Hãy chọn lại.",
  no_report: "Chưa có báo cáo cho file này.",
  no_approver: "Không có ai duyệt được. Phòng này cần một trưởng phòng khác người gửi.",
  workflow_changed: "Yêu cầu đã thay đổi từ lúc mở trang. Hãy tải lại trang.",
  still_planning: "AI đang đọc ghi chú. Hãy đợi một lát.",
  reason_required: "Cần ghi lý do khi từ chối.",
  already_requested: "Yêu cầu này đã có một đề nghị cấp quyền đang mở.",
  own_request: "Đây là yêu cầu của bạn. Người khác trong bộ phận hỗ trợ cần kiểm tra và gửi.",
  own_leaving: "Người khác trong phòng Nhân sự cần lập quy trình nghỉ việc của bạn.",
  already_leaving: "Người này đã có một quy trình nghỉ việc đang mở.",
  already_left: "Tài khoản đã khóa nên không hủy được nữa. IT cần làm xong phần còn lại.",
  date_passed: "Ngày nghỉ việc không được ở trong quá khứ.",
  user_inactive: "Tài khoản này đã bị khóa.",
  helpdesk_confirms: "IT đóng yêu cầu này sau khi thu hồi xong.",
  incident_open: "Cảnh báo vẫn còn nên chưa đóng được sự cố.",
  monitoring_unavailable:
    "Hệ thống giám sát chưa phản hồi. Ứng dụng vẫn chạy, hãy kiểm tra Prometheus và Loki.",
  too_many_requests: "Thao tác quá nhanh. Hãy đợi vài giây rồi thử lại.",
  invalid_input: "Thông tin nhập chưa hợp lệ. Hãy kiểm tra lại.",
  network: "Không kết nối được tới máy chủ. Hãy kiểm tra mạng rồi thử lại.",
};

const DATE = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" });

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    detail: Record<string, unknown> = {},
  ) {
    super(messageFor(code, detail));
  }
}

export function messageFor(code: string, detail: Record<string, unknown> = {}): string {
  const text = MESSAGES[code] ?? "Có lỗi xảy ra. Hãy thử lại, nếu vẫn lỗi thì liên hệ IT.";
  return text.replace(/\{(\w+)\}/g, (_, key: string) => {
    const value = detail[key];
    if (key === "resets_at") return DATE.format(new Date(String(value)));
    if (Array.isArray(value)) return value.join(", ").replaceAll(".", "").toUpperCase();
    return String(value ?? "");
  });
}

export function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : messageFor("unknown");
}

/** Why a file or a folder could not be read, as reported by the worker. */
const FILE_ERRORS: Record<string, string> = {
  no_text_found: "Không tìm thấy chữ trong file",
  unreadable_file: "File bị hỏng hoặc không đúng định dạng",
  password_protected: "File có đặt mật khẩu",
  too_many_pages: "File quá nhiều trang (tài liệu tối đa 500, hóa đơn tối đa 5)",
  too_many_rows: "Bảng tính quá nhiều dòng (tối đa 20.000)",
  file_too_large: "File quá lớn sau khi giải nén",
  took_too_long: "Xử lý quá lâu",
  ocr_failed: "Không nhận dạng được chữ trong bản scan",
  model_unavailable: "Model AI chưa phản hồi",
  model_busy: "Model AI đang bận",
  answer_too_long: "Câu trả lời của model dài quá giới hạn",
  department_quota_reached: "Phòng ban đã dùng hết hạn mức tháng",
  no_table_found: "Không tìm thấy bảng dữ liệu trong file",
  no_amount_column: "Không tìm thấy cột số tiền trong bảng",
  folder_empty: "Thư mục trống bất thường, có thể ổ mạng đã mất kết nối",
  folder_not_found: "Không tìm thấy thư mục trong ổ chung",
  path_outside_share: "Thư mục nằm ngoài ổ chung",
  email_exists: "Email này đã có người dùng, chưa tạo tài khoản nào",
  no_account: "Chưa có tài khoản để cấp quyền",
  no_approver: "Phòng này chưa có trưởng phòng để duyệt",
  user_inactive: "Tài khoản của người nhận quyền đã bị khóa",
  last_admin: "Đây là quản trị viên cuối cùng. Hãy thêm một quản trị viên khác rồi thử lại",
  no_approver_left:
    "Có yêu cầu đang chờ mà không còn ai duyệt được. Hãy thêm trưởng phòng hoặc quản trị viên rồi thử lại",
  internal_error: "Lỗi xử lý, xem nhật ký của worker",
};

export function fileError(code: string | null): string {
  return (code && FILE_ERRORS[code]) || code || "Lỗi không xác định";
}
