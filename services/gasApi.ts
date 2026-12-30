import { ApiResponse, ClassSummary, OverallStats } from '../types';
import { getDefaultAcademicYear } from '../constants';

// IMPORTANT: Replace this with your deployed Google Apps Script Web App URL
// Deploy Instructions: Deploy as Web App -> Execute as Me -> Access: Anyone

// Link GAS Hoạt động (Ưu tiên từ biến môi trường, fallback về URL mặc định)
const GAS_API_URL = import.meta.env.VITE_GAS_API_URL || 'YOUR_GOOGLE_APPS_SCRIPT_URL_HERE';

const SESSION_KEY = 'tntt_session_token';

/** Phiên đăng nhập do backend cấp. Backend chỉ tin token này, không tin email client gửi lên. */
export const session = {
  get: () => localStorage.getItem(SESSION_KEY) || '',
  set: (token: string) => localStorage.setItem(SESSION_KEY, token),
  clear: () => localStorage.removeItem(SESSION_KEY),
};

/** Phát trên window khi backend báo phiên đã hết hạn. */
export const SESSION_EXPIRED_EVENT = 'tntt-session-expired';

async function callGasApi<T>(functionName: string, ...args: any[]): Promise<T> {
  // Ensure URL is configured
  if (GAS_API_URL === 'YOUR_GOOGLE_APPS_SCRIPT_URL_HERE') {
    throw new Error("API URL is not configured. Please set VITE_GAS_API_URL in .env or update services/gasApi.ts");
  }

  // Năm Học hiện tại (động dựa trên thời gian thực)
  const academicYear = localStorage.getItem('tntt_academic_year') || getDefaultAcademicYear();

  try {
    const response = await fetch(GAS_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        functionName,
        args,
        sessionToken: session.get(),
        academicYear // Gửi năm học lên backend
      }),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const text = await response.text();
    let json;

    try {
      json = JSON.parse(text);
    } catch (e) {
      console.error("Non-JSON API response:", text);
      // Trích xuất thông báo lỗi từ HTML nếu có
      if (text.includes('script.google.com/macros/s/')) {
        throw new Error("Lỗi phía Backend: Dịch vụ Google tạm thời bận hoặc hàm đã hết hạn (Quota).");
      }
      throw new Error("Phản hồi từ Server không hợp lệ (Không phải định dạng JSON). Đang trích xuất Excel...");
    }

    if (json && json.error === 'SESSION_EXPIRED') {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
      throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
    }

    if (json && json.error) {
      throw new Error(`Máy chủ báo lỗi: ${json.error}`);
    }

    return json;

  } catch (error: any) {
    console.error(`API Error (${functionName}):`, error);
    throw error;
  }
}

export const api = {
  login: (googleIdToken: string) => callGasApi<any>('login', googleIdToken),
  getRole: () => callGasApi<string>('getRole'),
  getCurrentUserEmail: () => callGasApi<string>('getCurrentUserEmail'),
  getInitialAppData: () => callGasApi<any>('getInitialAppData'),
  getAllStudentsWithPermission: () => callGasApi<any[]>('getAllStudentsWithPermission'),
  getAllClassesWithPermission: () => callGasApi<string[]>('getAllClassesWithPermission'),
  getAllClasses: () => callGasApi<string[]>('getAllClasses'),
  findStudentById: (id: string) => callGasApi<any[]>('findStudentById', id),
  getStudentScores: (id: string) => callGasApi<any>('getStudentScores', id),
  getMultipleStudentScores: (ids: string[]) => callGasApi<any>('getMultipleStudentScores', ids),
  recordScoresBatch: (scores: any[]) => callGasApi<ApiResponse<any>>('recordScoresBatch', scores),
  getClassSummariesFast: () => callGasApi<any>('getClassSummariesFast'),
  addStudent: (data: any) => callGasApi<ApiResponse<any>>('addStudent', data),
  updateStudent: (id: string, data: any) => callGasApi<ApiResponse<any>>('updateStudent', id, data),
  deleteStudent: (id: string) => callGasApi<ApiResponse<any>>('deleteStudent', id),
  getAllUsers: () => callGasApi<any[]>('getAllUsers'),
  findUserByEmail: (email: string) => callGasApi<any>('findUserByEmail', email),
  addUser: (user: any) => callGasApi<ApiResponse<any>>('addUser', user),
  updateUser: (email: string, user: any) => callGasApi<ApiResponse<any>>('updateUser', email, user),
  deleteUser: (email: string) => callGasApi<ApiResponse<any>>('deleteUser', email),

  // FIX: Map to getAllClasses to ensure compatibility if backend permission function is missing
  getExportableClasses: () => callGasApi<string[]>('getAllClasses'),

  exportStudentList: (type: string, className?: string) => callGasApi<ApiResponse<any>>('exportStudentList', type, className),
  exportGradesList: (type: string, className?: string) => callGasApi<ApiResponse<any>>('exportGradesList', type, className),
  exportAttendanceReport: (startDate?: string, endDate?: string) => callGasApi<ApiResponse<any>>('exportAttendanceReport', startDate, endDate),
  getAttendanceRoster: () => callGasApi<any[][]>('getAttendanceRoster'),
  getAttendanceReport: (startDate?: string, endDate?: string) => callGasApi<any[][]>('getAttendanceReport', startDate, endDate),
  getTodayScannedIds: () => callGasApi<string[]>('getTodayScannedIds'),
  recordAttendance: (studentId: string) => callGasApi<any>('recordAttendance', studentId),
  sendSupportTicket: (data: { subject: string, message: string }) => callGasApi<ApiResponse<any>>('sendSupportTicket', data),
  getNotifications: () => callGasApi<any[]>('getNotifications'),
  deleteNotification: (id: string) => callGasApi<ApiResponse<any>>('deleteNotification', id),

  // Academic Year Management
  getAcademicYears: () => callGasApi<Record<string, string>>('getAcademicYears'),
  addAcademicYear: (year: string, sheetId: string) => callGasApi<ApiResponse<any>>('addAcademicYear', year, sheetId),
  deleteAcademicYear: (year: string) => callGasApi<ApiResponse<any>>('deleteAcademicYear', year),

  // Attendance Summary
  getStudentAttendanceSummary: (studentId: string) =>
    callGasApi<{ present: number; totalLessons: number; percentage: string }>('getStudentAttendanceSummary', studentId),

  // Public API - An toàn cho Guest, chỉ trả về 1 học viên
  getStudentPublicProfile: (studentId: string) =>
    callGasApi<{ student: any[]; scores: any; attendance: { present: number; totalLessons: number; percentage: string } }>('getStudentPublicProfile', studentId),
};