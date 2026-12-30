/**
 * Chuẩn hoá tên lớp để so sánh: bỏ dấu, bỏ tiền tố "LỚP"/"KHỐI" và ký tự đặc biệt.
 * Giữ đồng bộ với normalizeClass() trong gas/backend.js.
 */
export function normalizeClass(name: string): string {
  return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'D')
    .toUpperCase().trim().replace(/^(LOP|KHOI)\s+/, '').replace(/[^A-Z0-9]/g, '');
}

/** Người dùng có được xem/sửa dữ liệu của lớp này không (backend cũng kiểm tra lại). */
export function canAccessClass(userRole: string, assignedClasses: string, className: string): boolean {
  if (userRole === 'ADMIN') return true;
  if (userRole !== 'TEACHER') return false;

  const assigned = String(assignedClasses || '').toUpperCase().trim();
  if (['ALL', 'ADMIN', 'TOTAL'].includes(assigned)) return true;
  return assigned.split(',').map(normalizeClass).filter(Boolean).includes(normalizeClass(className));
}
