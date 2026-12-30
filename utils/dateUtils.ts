/** Đọc ngày từ backend. Hiểu yyyy-MM-dd, dd/MM/yyyy và các chuỗi Date khác, theo giờ địa phương. */
export function parseDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return isNaN(value.getTime()) ? null : value;

  const text = String(value).trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return new Date(+iso[1], +iso[2] - 1, +iso[3]);
  const vn = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (vn) return new Date(+vn[3], +vn[2] - 1, +vn[1]);

  const date = new Date(text);
  return isNaN(date.getTime()) ? null : date;
}

/** yyyy-MM-dd theo giờ địa phương (toISOString() dùng giờ UTC nên lệch ngày ở Việt Nam). */
export function toISODate(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** Ngày hiển thị kiểu Việt Nam; trả về nguyên văn nếu không đọc được. */
export function formatDate(value: unknown): string {
  if (!value) return '';
  const date = parseDate(value);
  return date ? date.toLocaleDateString('vi-VN') : String(value);
}
