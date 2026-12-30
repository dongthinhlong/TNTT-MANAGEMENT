/**
 * =================================================================
 * TNTT MANAGEMENT - BACKEND (Google Apps Script)
 * Support: Multi-year database, role-based access
 * =================================================================
 */

// ================================================================
// 1. CONFIGURATION
// ================================================================

var DEFAULT_SHEET_ID = "YOUR_SPREADSHEET_ID_HERE";
var ADMIN_EMAIL = "YOUR_ADMIN_EMAIL_HERE";

// PHẢI trùng với GOOGLE_CLIENT_ID trong constants.ts của frontend.
// Nếu chưa cấu hình, backend sẽ từ chối mọi lượt đăng nhập.
var GOOGLE_CLIENT_ID = "YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com";

// Thời hạn một phiên đăng nhập (giờ)
var SESSION_HOURS = 12;

const SCORE_TYPES = ['GK1', 'HK1', 'GK2', 'HK2'];

const SHEET_STUDENTS = 'Students';
const SHEET_GRADES = 'Grades';
const SHEET_USERS = 'Users';
const SHEET_NOTIFICATIONS = 'Notifications';
const SHEET_ATTENDANCE = 'Attendance';

function computeDefaultYear() {
  var now = new Date();
  var y = now.getFullYear();
  var m = now.getMonth() + 1;
  return (m >= 7) ? (y + "-" + (y + 1)) : ((y - 1) + "-" + y);
}

var DEFAULT_YEAR = computeDefaultYear();

// ================================================================
// 2. DATABASE MAP (PropertiesService)
// ================================================================

function getDatabaseMap() {
  var props = PropertiesService.getScriptProperties();
  var mapStr = props.getProperty('TNTT_DB_MAP');
  
  if (!mapStr) {
    var defaultMap = {};
    defaultMap[DEFAULT_YEAR] = DEFAULT_SHEET_ID;
    props.setProperty('TNTT_DB_MAP', JSON.stringify(defaultMap));
    return defaultMap;
  }
  
  var map = JSON.parse(mapStr);
  
  // Auto-add current year if missing
  if (!map[DEFAULT_YEAR]) {
    map[DEFAULT_YEAR] = DEFAULT_SHEET_ID;
    props.setProperty('TNTT_DB_MAP', JSON.stringify(map));
  }
  
  return map;
}

// ================================================================
// 3. GLOBAL STATE (per-request)
// ================================================================

var _CURRENT_ACADEMIC_YEAR = DEFAULT_YEAR;
var _SS_INSTANCE = null;
var _SHEET_VALS_CACHE = {};
var _CURRENT_USER_EMAIL = "";
var _USER_ROLE_CACHE = null;
var _SHEET_OBJ_CACHE = {};

// ================================================================
// 4. API GATEWAY (doPost)
// ================================================================

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    const functionName = data.functionName;
    const args = data.args || [];

    // Danh tính CHỈ lấy từ sessionToken do server ký, không tin email client gửi lên.
    _CURRENT_USER_EMAIL = verifySessionToken(data.sessionToken) || "";
    if (data.academicYear) _CURRENT_ACADEMIC_YEAR = data.academicYear;

    // Các hàm gọi được khi chưa đăng nhập
    const publicFunctions = [
      'login', 'getAcademicYears', 'getStudentPublicProfile', 'getStudentAttendanceSummary'
    ];

    const whitelist = [
      'login', 'getRole', 'getCurrentUserEmail', 'getInitialAppData',
      'getAllStudentsWithPermission', 'getAllClassesWithPermission', 'getAllClasses',
      'findStudentById', 'getStudentScores', 'getMultipleStudentScores',
      'recordScoresBatch', 'getClassSummariesFast',
      'addStudent', 'updateStudent', 'deleteStudent',
      'getAllUsers', 'findUserByEmail', 'addUser', 'updateUser', 'deleteUser',
      'exportStudentList', 'exportGradesList',
      'sendSupportTicket', 'getNotifications', 'deleteNotification',
      'getAttendanceRoster', 'getAttendanceReport', 'recordAttendance', 'getTodayScannedIds',
      'exportAttendanceReport',
      'getAcademicYears', 'addAcademicYear', 'deleteAcademicYear',
      'getStudentPublicProfile', 'getStudentAttendanceSummary'
    ];

    if (!_CURRENT_USER_EMAIL && !publicFunctions.includes(functionName)) {
      throw new Error('SESSION_EXPIRED');
    }

    if (whitelist.includes(functionName) && typeof this[functionName] === 'function') {
      const result = this[functionName].apply(this, args);
      return ContentService
        .createTextOutput(JSON.stringify(result))
        .setMimeType(ContentService.MimeType.JSON);
    }
    throw new Error('Hàm không tồn tại hoặc bị từ chối: ' + functionName);
  } catch (error) {
    return ContentService
      .createTextOutput(JSON.stringify({ error: error.message }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

// ================================================================
// 5. CORE HELPERS
// ================================================================

function getSS() {
  if (!_SS_INSTANCE) {
    var dbMap = getDatabaseMap();
    var targetId = dbMap[_CURRENT_ACADEMIC_YEAR];
    if (!targetId) {
      throw new Error("Chưa cấu hình CSDL cho năm học " + _CURRENT_ACADEMIC_YEAR);
    }
    _SS_INSTANCE = SpreadsheetApp.openById(targetId);
  }
  return _SS_INSTANCE;
}

function getValues(sheetName) {
  if (_SHEET_VALS_CACHE[sheetName]) return _SHEET_VALS_CACHE[sheetName];
  var sheet = getSS().getSheetByName(sheetName);
  if (!sheet) return [];
  var vals = sheet.getDataRange().getValues();
  _SHEET_VALS_CACHE[sheetName] = vals;
  return vals;
}

function getValuesTail(sheetName, count) {
  var sheet = getSS().getSheetByName(sheetName);
  if (!sheet) return [];
  var lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];
  var numRows = Math.min(count, lastRow - 1);
  var startRow = lastRow - numRows + 1;
  return sheet.getRange(startRow, 1, numRows, sheet.getLastColumn()).getValues();
}

function safeSheet(name) {
  if (_SHEET_OBJ_CACHE[name]) return _SHEET_OBJ_CACHE[name];
  var sheet = getSS().getSheetByName(name);
  if (!sheet) {
    sheet = getSS().insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    if (name === SHEET_NOTIFICATIONS) sheet.appendRow(['ID', 'Email', 'Subject', 'Message', 'Date']);
    if (name === SHEET_USERS) sheet.appendRow(['Email', 'Role', 'FullName', 'AssignedClasses']);
    if (name === SHEET_STUDENTS) sheet.appendRow(['ID', 'TenThanh', 'HoDem', 'Ten', 'Lop', 'NgaySinh', 'NgayRuaToi', 'PhuHuynh', 'GiaoKhu', 'SDT']);
    if (name === SHEET_GRADES) sheet.appendRow(['StudentID', 'Type', 'Score', 'Timestamp', 'Teacher']);
    if (name === SHEET_ATTENDANCE) sheet.appendRow(['Timestamp', 'StudentID', 'FullName', 'Class', 'Teacher']);
  }
  _SHEET_OBJ_CACHE[name] = sheet;
  return sheet;
}

function getCurrentUserEmail() { return _CURRENT_USER_EMAIL || "anonymous@gmail.com"; }

/**
 * Chuẩn bị chuỗi để ghi vào Sheet dưới dạng văn bản.
 * Dấu nháy đơn ở đầu giúp: (1) giữ số 0 đầu của SĐT/mã, (2) chặn chèn công thức (=IMPORTXML...).
 */
function txt(v) {
  var s = (v === null || v === undefined) ? '' : String(v);
  return /^[=+\-@']|^0\d/.test(s) ? "'" + s : s;
}

function nowVN() {
  return Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd HH:mm:ss');
}

function formatDateVN(val) {
  if (!val || val === '') return '';
  try {
    // Ô dạng văn bản đã ở định dạng ngày/tháng/năm thì giữ nguyên (new Date sẽ đảo ngày và tháng)
    if (!(val instanceof Date) && /^\d{1,2}\/\d{1,2}\/\d{4}/.test(String(val))) return String(val);
    var d = (val instanceof Date) ? val : new Date(val);
    if (isNaN(d.getTime())) return String(val);
    return Utilities.formatDate(d, 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy');
  } catch (e) {
    return String(val);
  }
}

// ================================================================
// 6. AUTH & ROLE
// ================================================================

function getSessionSecret() {
  var props = PropertiesService.getScriptProperties();
  var secret = props.getProperty('TNTT_SESSION_SECRET');
  if (secret) return secret;

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    secret = props.getProperty('TNTT_SESSION_SECRET');
    if (!secret) {
      secret = Utilities.getUuid() + Utilities.getUuid();
      props.setProperty('TNTT_SESSION_SECRET', secret);
    }
    return secret;
  } finally {
    lock.releaseLock();
  }
}

function signSessionPayload(payload) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(payload, getSessionSecret()));
}

function createSessionToken(email) {
  var payload = Utilities.base64EncodeWebSafe(JSON.stringify({
    email: email,
    exp: Date.now() + SESSION_HOURS * 3600 * 1000
  }));
  return payload + '.' + signSessionPayload(payload);
}

/** Trả về email nếu token hợp lệ và còn hạn, ngược lại trả về null. */
function verifySessionToken(token) {
  if (!token) return null;
  var parts = String(token).split('.');
  if (parts.length !== 2 || signSessionPayload(parts[0]) !== parts[1]) return null;
  try {
    var data = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString());
    return data.exp > Date.now() ? data.email : null;
  } catch (e) { return null; }
}

/** Xác minh Google ID token với Google, trả về email đã được xác thực. */
function verifyGoogleIdToken(idToken) {
  if (!GOOGLE_CLIENT_ID || GOOGLE_CLIENT_ID.indexOf('YOUR_') === 0) {
    throw new Error('Backend chưa cấu hình GOOGLE_CLIENT_ID.');
  }
  if (!idToken) throw new Error('Thiếu thông tin đăng nhập Google.');

  var res = UrlFetchApp.fetch(
    'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken),
    { muteHttpExceptions: true }
  );
  if (res.getResponseCode() !== 200) throw new Error('Đăng nhập Google không hợp lệ hoặc đã hết hạn.');

  var info = JSON.parse(res.getContentText());
  var validIssuer = info.iss === 'accounts.google.com' || info.iss === 'https://accounts.google.com';
  if (info.aud !== GOOGLE_CLIENT_ID || !validIssuer || String(info.email_verified) !== 'true' || !info.email) {
    throw new Error('Đăng nhập Google không hợp lệ.');
  }
  return String(info.email).toLowerCase();
}

function login(idToken) {
  _CURRENT_USER_EMAIL = verifyGoogleIdToken(idToken);
  _USER_ROLE_CACHE = null;
  var data = getInitialAppData();
  data.sessionToken = createSessionToken(_CURRENT_USER_EMAIL);
  return data;
}

function getRole() {
  if (_USER_ROLE_CACHE) return _USER_ROLE_CACHE;
  try {
    var email = getCurrentUserEmail().toLowerCase();
    
    // Hardcoded admin bypass
    if (ADMIN_EMAIL && email === ADMIN_EMAIL.toLowerCase()) {
      _USER_ROLE_CACHE = 'ADMIN';
      return _USER_ROLE_CACHE;
    }

    // Lookup in Users sheet
    try {
      var rows = getValues(SHEET_USERS);
      for (var i = 1; i < rows.length; i++) {
        if (rows[i][0] && String(rows[i][0]).toLowerCase().trim() === email) {
          _USER_ROLE_CACHE = String(rows[i][1] || 'GUEST').toUpperCase().trim();
          return _USER_ROLE_CACHE;
        }
      }
    } catch (sheetErr) {
      // Users sheet may not exist yet - that's OK
    }
    
    return 'GUEST';
  } catch (e) { return 'GUEST'; }
}

function requireRole() {
  var allowedRoles = Array.prototype.slice.call(arguments);
  var role = getRole();
  if (role === 'ADMIN') return;
  if (!allowedRoles.includes(role)) {
    throw new Error('Từ chối truy cập: Quyền ' + role + ' không được phép.');
  }
}

/** Chuỗi phân lớp của người dùng hiện tại ("ALL" với Admin). */
function getAssignedClasses() {
  if (getRole() === 'ADMIN') return 'ALL';
  var email = getCurrentUserEmail().toLowerCase();
  try {
    var users = getValues(SHEET_USERS);
    for (var i = 1; i < users.length; i++) {
      if (users[i][0] && String(users[i][0]).toLowerCase().trim() === email) {
        return String(users[i][3] || '');
      }
    }
  } catch (e) {}
  return '';
}

// Giữ đồng bộ với utils/permissions.ts
function normalizeClass(name) {
  return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'D')
    .toUpperCase().trim().replace(/^(LOP|KHOI)\s+/, '').replace(/[^A-Z0-9]/g, '');
}

/** Trả về hàm kiểm tra người dùng hiện tại có được truy cập một lớp hay không. */
function getClassAccessChecker() {
  var role = getRole();
  if (role === 'ADMIN') return function () { return true; };
  if (role !== 'TEACHER') return function () { return false; };

  var assigned = getAssignedClasses().toUpperCase().trim();
  if (['ALL', 'ADMIN', 'TOTAL'].includes(assigned)) return function () { return true; };
  var allowed = assigned.split(',').map(normalizeClass).filter(Boolean);
  return function (className) { return allowed.includes(normalizeClass(className)); };
}

// ================================================================
// 7. STUDENTS
// ================================================================

function getAllStudents() {
  var CACHE_KEY = "STUDENTS_LIST_CACHE_V3_" + _CURRENT_ACADEMIC_YEAR;
  var cache = CacheService.getScriptCache();
  var cached = cache.get(CACHE_KEY);
  if (cached) return JSON.parse(cached);

  var rows = getValues(SHEET_STUDENTS).slice(1).filter(function (r) { return r[0]; });
  var tz = rows.length ? getSS().getSpreadsheetTimeZone() : '';
  var values = rows.map(function (r) {
    return r.map(function (v) {
      // Ngày trả về dạng yyyy-MM-dd để không bị lệch ngày do múi giờ
      if (v instanceof Date) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
      return String(v || '');
    });
  });

  try { cache.put(CACHE_KEY, JSON.stringify(values), 300); } catch (e) { }
  return values;
}

/** Danh sách học sinh thuộc các lớp mà người dùng hiện tại được phân công. */
function getAccessibleStudents() {
  var canAccess = getClassAccessChecker();
  return getAllStudents().filter(function (s) { return canAccess(s[4]); });
}

function uniqueClasses(students) {
  var classes = students.map(function (s) { return s[4]; });
  return [...new Set(classes)].filter(function (c) { return c; }).sort();
}

function getAllClasses() {
  requireRole('ADMIN', 'TEACHER');
  return uniqueClasses(getAllStudents());
}

function getAllStudentsWithPermission() {
  requireRole('ADMIN', 'TEACHER');
  return getAccessibleStudents();
}

function getAllClassesWithPermission() {
  requireRole('ADMIN', 'TEACHER');
  return uniqueClasses(getAccessibleStudents());
}

function findStudentById(id) {
  requireRole('ADMIN', 'TEACHER');
  return getAccessibleStudents().find(function (s) { return s[0] === String(id); }) || null;
}

function studentRowValues(o) {
  return [
    o.tenThanh, o.hoDem, o.ten, o.lop, o.ngaySinh, o.ngayRuaToi, o.phuHuynh, o.giaoKhu, o.sdt
  ].map(txt);
}

function addStudent(o) {
  requireRole('ADMIN');
  var id = "HS" + Date.now();
  safeSheet(SHEET_STUDENTS).appendRow([id].concat(studentRowValues(o)));
  
  try {
    var notiSheet = safeSheet(SHEET_NOTIFICATIONS);
    var teacherEmail = getCurrentUserEmail();
    var notiId = "NT" + Date.now();
    var subject = "Thêm học sinh mới - " + (o.hoDem + " " + o.ten);
    var message = "Tài khoản " + teacherEmail + " đã thêm học sinh " + (o.tenThanh + " " + o.hoDem + " " + o.ten).trim() + " vào lớp " + (o.lop || "??");
    notiSheet.appendRow([notiId, teacherEmail, subject, message, nowVN()]);
  } catch (e) {}

  clearDashboardCache();
  return { success: true, uniqueID: id };
}

function updateStudent(id, o) {
  requireRole('ADMIN');
  var sheet = safeSheet(SHEET_STUDENTS);
  var data = getValues(SHEET_STUDENTS);
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(id)) {
      sheet.getRange(i + 1, 2, 1, 9).setValues([studentRowValues(o)]);

      try {
        var notiSheet = safeSheet(SHEET_NOTIFICATIONS);
        var teacherEmail = getCurrentUserEmail();
        var notiId = "NT" + Date.now();
        var subject = "Cập nhật hồ sơ - " + (o.hoDem + " " + o.ten);
        var message = "Tài khoản " + teacherEmail + " đã chỉnh sửa thông tin học sinh " + (o.tenThanh + " " + o.hoDem + " " + o.ten).trim();
        notiSheet.appendRow([notiId, teacherEmail, subject, message, nowVN()]);
      } catch (e) {}

      clearDashboardCache();
      return { success: true };
    }
  }
  return { success: false, message: "Không tìm thấy học sinh ID: " + id };
}

function deleteStudent(id) {
  requireRole('ADMIN');
  var sheet = safeSheet(SHEET_STUDENTS);
  var data = getValues(SHEET_STUDENTS);
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(id)) {
      sheet.deleteRow(i + 1);
      clearDashboardCache();
      return { success: true };
    }
  }
  return { success: false, message: "Không tìm thấy học sinh ID: " + id };
}

// ================================================================
// 8. GRADES
// ================================================================

function calculateRank(avg) {
  if (avg === 'N/A' || avg === '') return '---';
  var a = Math.round(parseFloat(avg) * 10) / 10;
  if (a >= 9.0) return 'Xuất sắc';
  if (a >= 8.0) return 'Giỏi';
  if (a >= 6.5) return 'Khá';
  if (a >= 5.0) return 'Trung bình';
  return 'Yếu';
}

/**
 * Điểm mới nhất theo từng học sinh và loại điểm: { id: { GK1: {score, time, date} } }.
 * Sheet Grades chỉ ghi thêm dòng; dòng có điểm trống nghĩa là điểm đó đã bị xoá.
 */
function getLatestScores() {
  var latest = {};
  getValues(SHEET_GRADES).slice(1).forEach(function (r) {
    var id = String(r[0]);
    var type = String(r[1]);
    if (!id || !type) return;

    var cleared = String(r[2]).trim() === '';
    var score = parseFloat(r[2]);
    if (!cleared && isNaN(score)) return;

    var time = (r[3] instanceof Date ? r[3] : new Date(r[3])).getTime() || 0;
    if (!latest[id]) latest[id] = {};
    // ">=": hai lần lưu trong cùng một giây thì dòng ghi sau được ưu tiên
    if (!latest[id][type] || time >= latest[id][type].time) {
      latest[id][type] = { score: cleared ? null : score, time: time, date: r[3] };
    }
  });

  Object.keys(latest).forEach(function (id) {
    Object.keys(latest[id]).forEach(function (type) {
      if (latest[id][type].score === null) delete latest[id][type];
    });
    if (Object.keys(latest[id]).length === 0) delete latest[id];
  });
  return latest;
}

function getGradesMap() {
  var CACHE_KEY = "GRADES_MAP_CACHE_V3_" + _CURRENT_ACADEMIC_YEAR;
  var cache = CacheService.getScriptCache();
  var cached = cache.get(CACHE_KEY);
  if (cached) return JSON.parse(cached);

  var latest = getLatestScores();
  var finalMap = {};
  Object.keys(latest).forEach(function (id) {
    var vals = Object.values(latest[id]).map(function (s) { return s.score; });
    // Làm tròn giống calculateRank để điểm hiển thị luôn khớp xếp loại
    var avg = (Math.round(vals.reduce(function (a, b) { return a + b; }, 0) / vals.length * 10) / 10).toFixed(1);
    finalMap[id] = { scores: latest[id], average: avg, rank: calculateRank(avg) };
  });

  try { cache.put(CACHE_KEY, JSON.stringify(finalMap), 300); } catch (e) { }
  return finalMap;
}

function getStudentScores(studentId) {
  return getMultipleStudentScores([studentId])[studentId];
}

function getMultipleStudentScores(ids) {
  requireRole('ADMIN', 'TEACHER');
  var map = getGradesMap();
  var accessible = new Set(getAccessibleStudents().map(function (s) { return s[0]; }));
  var res = {};
  ids.forEach(function (id) {
    res[id] = (accessible.has(String(id)) && map[id]) || { scores: {}, average: 'N/A', rank: '---' };
  });
  return res;
}

function recordScoresBatch(dataList) {
  requireRole('ADMIN', 'TEACHER');
  var sheet = safeSheet(SHEET_GRADES);
  var timestamp = nowVN();
  var teacherEmail = getCurrentUserEmail();
  var accessible = new Set(getAccessibleStudents().map(function (s) { return s[0]; }));

  // Kiểm tra toàn bộ trước khi ghi: một mục sai thì không ghi mục nào
  var rows = dataList.map(function (d) {
    var id = String(d.id);
    if (!accessible.has(id)) throw new Error('Bạn không có quyền nhập điểm cho học sinh ' + id);
    if (!SCORE_TYPES.includes(d.type)) throw new Error('Loại điểm không hợp lệ: ' + d.type);

    // Điểm trống = xoá điểm (ghi một dòng trống để vẫn giữ lịch sử)
    var cleared = d.score === null || d.score === undefined || d.score === '';
    var score = cleared ? '' : Number(d.score);
    if (!cleared && !(score >= 0 && score <= 10)) throw new Error('Điểm phải từ 0 đến 10: ' + d.score);
    return [txt(id), d.type, score, timestamp, teacherEmail];
  });
  
  if (rows.length) {
    // Khoá để hai giáo viên lưu cùng lúc không ghi đè dòng của nhau
    var lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, 5).setValues(rows);
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
    
    try {
      var notiSheet = safeSheet(SHEET_NOTIFICATIONS);
      var notiId = "NT" + Date.now();
      var firstItem = dataList[0];
      var studentInfo = findStudentById(firstItem.id);
      var studentName = studentInfo ? (studentInfo[1] + " " + studentInfo[3]).trim() : firstItem.id;
      
      var subject = "Cập nhật điểm số - " + teacherEmail;
      var message = "Giáo viên " + teacherEmail + " đã cập nhật điểm cho " + rows.length + " mục. " +
                    "Học sinh điển hình: " + studentName + " (Lớp " + (studentInfo ? studentInfo[4] : "??") + ")";
      
      notiSheet.appendRow([notiId, teacherEmail, subject, message, timestamp]);
    } catch (e) {}
    
    clearDashboardCache();
  }
  return { success: true };
}

// ================================================================
// 9. DASHBOARD
// ================================================================

function getClassSummariesFast() {
  try {
    requireRole('ADMIN', 'TEACHER');
    var DASH_CACHE_KEY = "TNTT_DASHBOARD_V7_" + _CURRENT_ACADEMIC_YEAR;
    var cache = CacheService.getScriptCache();
    var cached = cache.get(DASH_CACHE_KEY);
    if (cached) return JSON.parse(cached);

    var students = getAllStudents();
    var scoresMap = getLatestScores();

    var summaries = {};
    var overall = {
      totalStudents: students.length, studentsWithScores: 0,
      rankings: { 'Xuất sắc': 0, 'Giỏi': 0, 'Khá': 0, 'Trung bình': 0, 'Yếu': 0 },
      averageScore: '0.0'
    };
    var totalSum = 0;

    students.forEach(function (s) {
      var sId = String(s[0]);
      var sLop = s[4] || 'N/A';
      if (!summaries[sLop]) {
        summaries[sLop] = {
          className: sLop, totalStudents: 0, studentsWithScores: 0,
          averageScore: '0.0', rankings: { 'Xuất sắc': 0, 'Giỏi': 0, 'Khá': 0, 'Trung bình': 0, 'Yếu': 0 }, _scores: []
        };
      }
      summaries[sLop].totalStudents++;
      var sGrades = scoresMap[sId];
      if (sGrades) {
        var vals = Object.values(sGrades).map(function (v) { return v.score; });
        if (vals.length > 0) {
          var avg = vals.reduce(function (a, b) { return a + b; }, 0) / vals.length;
          var rank = calculateRank(avg);
          summaries[sLop].studentsWithScores++;
          summaries[sLop].rankings[rank]++;
          summaries[sLop]._scores.push(avg);
          overall.studentsWithScores++;
          overall.rankings[rank]++;
          totalSum += avg;
        }
      }
    });

    Object.keys(summaries).forEach(function (k) {
      var s = summaries[k];
      s.averageScore = s._scores.length ? (s._scores.reduce(function (a, b) { return a + b; }, 0) / s._scores.length).toFixed(1) : 'N/A';
      delete s._scores;
    });

    overall.averageScore = overall.studentsWithScores ? (totalSum / overall.studentsWithScores).toFixed(1) : 'N/A';
    var result = { summaries: summaries, overallStats: overall };
    cache.put(DASH_CACHE_KEY, JSON.stringify(result), 300);
    return result;
  } catch (e) { return { error: e.message }; }
}

function clearDashboardCache() {
  var suffix = _CURRENT_ACADEMIC_YEAR;
  var cache = CacheService.getScriptCache();
  cache.remove("TNTT_DASHBOARD_V7_" + suffix);
  cache.remove("STUDENTS_LIST_CACHE_V3_" + suffix);
  cache.remove("GRADES_MAP_CACHE_V3_" + suffix);
  cache.remove(todayScannedKey());
  _SHEET_VALS_CACHE = {};
}

// ================================================================
// 10. INITIAL APP DATA (login endpoint)
// ================================================================

function getInitialAppData() {
  return {
    role: getRole(),
    email: getCurrentUserEmail().toLowerCase(),
    assignedClasses: getAssignedClasses(),
    academicYear: _CURRENT_ACADEMIC_YEAR
  };
}

// ================================================================
// 11. USER MANAGEMENT
// ================================================================

function getAllUsers() {
  requireRole('ADMIN');
  var rows = getValues(SHEET_USERS).slice(1);
  var uniqueUsers = {};
  
  rows.forEach(function (r) {
    if (!r[0]) return;
    var email = String(r[0]).toLowerCase().trim();
    if (!uniqueUsers[email]) {
      uniqueUsers[email] = { 
        email: String(r[0]), 
        role: String(r[1]), 
        fullName: String(r[2] || ''), 
        assignedClasses: String(r[3] || '') 
      };
    }
  });
  
  return Object.values(uniqueUsers);
}

function findUserByEmail(email) {
  if (!email) return null;
  var role = getRole();
  var currentUserEmail = getCurrentUserEmail().toLowerCase();
  var targetEmail = String(email).toLowerCase().trim();

  if (role !== 'ADMIN' && currentUserEmail !== targetEmail) {
    throw new Error('Từ chối truy cập: Bạn chỉ có thể tra cứu thông tin của chính mình.');
  }

  var rows = getValues(SHEET_USERS);
  for (var i = 1; i < rows.length; i++) {
    var checkEmail = String(rows[i][0]).toLowerCase().trim();
    if (checkEmail === targetEmail) {
      return { email: String(rows[i][0]), role: String(rows[i][1]), fullName: String(rows[i][2] || ''), assignedClasses: String(rows[i][3] || '') };
    }
  }
  return null;
}

function addUser(u) {
  requireRole('ADMIN');
  var email = String(u.email).toLowerCase().trim();
  
  var existing = findUserByEmail(email);
  if (existing) {
    return updateUser(email, u);
  }
  
  safeSheet(SHEET_USERS).appendRow([email, u.role, u.fullName, u.assignedClasses].map(txt));
  return { success: true };
}

function updateUser(email, u) {
  requireRole('ADMIN');
  var sheet = safeSheet(SHEET_USERS);
  var data = getValues(SHEET_USERS);
  var targetEmail = String(email).toLowerCase().trim();
  var firstFoundIndex = -1;
  var rowsToDelete = [];

  for (var i = 1; i < data.length; i++) {
    if (data[i][0] && String(data[i][0]).toLowerCase().trim() === targetEmail) {
      if (firstFoundIndex === -1) {
        firstFoundIndex = i;
      } else {
        rowsToDelete.push(i + 1);
      }
    }
  }

  if (firstFoundIndex !== -1) {
    sheet.getRange(firstFoundIndex + 1, 1, 1, 4).setValues([[email, u.role, u.fullName, u.assignedClasses].map(txt)]);
    
    if (rowsToDelete.length > 0) {
      for (var j = rowsToDelete.length - 1; j >= 0; j--) {
        sheet.deleteRow(rowsToDelete[j]);
      }
    }
    
    clearDashboardCache();
    return { success: true };
  }
  return { success: false, message: "Không tìm thấy tài khoản: " + email };
}

function deleteUser(email) {
  requireRole('ADMIN');
  var sheet = safeSheet(SHEET_USERS);
  var data = getValues(SHEET_USERS);
  var target = String(email).toLowerCase().trim();
  var deleted = false;
  // Xoá mọi dòng trùng email (từ dưới lên), nếu không tài khoản vẫn còn quyền
  for (var i = data.length - 1; i >= 1; i--) {
    if (String(data[i][0]).toLowerCase().trim() === target) {
      sheet.deleteRow(i + 1);
      deleted = true;
    }
  }
  if (deleted) return { success: true };
  return { success: false, message: "Không tìm thấy tài khoản: " + email };
}

// ================================================================
// 12. NOTIFICATIONS
// ================================================================

function sendSupportTicket(d) {
  var sheet = safeSheet(SHEET_NOTIFICATIONS);
  var id = "NT" + Date.now();
  var email = getCurrentUserEmail();
  sheet.appendRow([id, email, txt(d.subject), txt(d.message), nowVN()]);
  return { success: true };
}

function getNotifications() {
  requireRole('ADMIN');
  return getValues(SHEET_NOTIFICATIONS).slice(1)
    .filter(function (r) { return r[0]; })
    .map(function (r) { return { id: String(r[0]), email: String(r[1]), subject: String(r[2]), message: String(r[3]), date: String(r[4]) }; }).reverse();
}

function deleteNotification(id) {
  requireRole('ADMIN');
  var sheet = safeSheet(SHEET_NOTIFICATIONS);
  var data = getValues(SHEET_NOTIFICATIONS);
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(id)) {
      sheet.deleteRow(i + 1);
      return { success: true };
    }
  }
  return { success: false, message: "Không tìm thấy thông báo" };
}

// ================================================================
// 13. ATTENDANCE
// ================================================================

/**
 * Danh bạ tối thiểu (mã, tên, lớp) của toàn bộ học sinh để máy quét hiện tên.
 * Giáo viên trực điểm danh quét cả lớp không phụ trách, nên không lọc theo phân lớp.
 */
function getAttendanceRoster() {
  requireRole('ADMIN', 'TEACHER');
  return getAllStudents().map(function (s) { return s.slice(0, 5); });
}

function recordAttendance(studentId) {
  requireRole('ADMIN', 'TEACHER');
  if (!studentId) return { success: false, message: 'Thiếu mã học sinh' };

  var studentIdStr = String(studentId).trim();
  var timestamp = nowVN();
  var teacherEmail = getCurrentUserEmail();

  var allStudents = getAllStudents();
  var student = allStudents.find(function (s) { return s[0] === studentIdStr; });

  if (!student) {
    return { success: false, message: "Mã học sinh không tồn tại trong hệ thống" };
  }

  var studentName = (student[1] + ' ' + student[2] + ' ' + student[3]).trim();
  var studentClass = student[4] || '---';

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);

    var todayIds = getTodayScannedIds();
    if (todayIds.indexOf(studentIdStr) !== -1) {
      lock.releaseLock();
      return { 
        success: false, 
        message: "Học sinh " + studentName + " đã điểm danh hôm nay rồi!", 
        isDuplicate: true, 
        studentName: studentName, 
        studentClass: studentClass 
      };
    }

    var logSheet = safeSheet(SHEET_ATTENDANCE);
    logSheet.appendRow([timestamp, txt(studentIdStr), txt(studentName), txt(studentClass), teacherEmail]);
    SpreadsheetApp.flush();
    
    updateTodayScannedCache(studentIdStr);

    lock.releaseLock();
    return { success: true, timestamp: timestamp, studentName: studentName, studentClass: studentClass };
  } catch (e) {
    if (lock.hasLock()) lock.releaseLock();
    return { success: false, message: "Hệ thống bận hoặc lỗi: " + e.message };
  }
}

// Khoá cache có kèm ngày để danh sách hôm qua không chặn lượt điểm danh hôm nay
function todayScannedKey() {
  return "TODAY_SCANNED_" + _CURRENT_ACADEMIC_YEAR + "_" + nowVN().split(' ')[0];
}

function updateTodayScannedCache(newId) {
  var cache = CacheService.getScriptCache();
  var CACHE_KEY = todayScannedKey();
  var cached = cache.get(CACHE_KEY);
  var ids = cached ? JSON.parse(cached) : null;
  
  if (ids) {
    ids.push(newId);
    cache.put(CACHE_KEY, JSON.stringify(ids), 21600);
  }
}

function getTodayScannedIds() {
  requireRole('ADMIN', 'TEACHER');
  var CACHE_KEY = todayScannedKey();
  var cache = CacheService.getScriptCache();
  var cached = cache.get(CACHE_KEY);
  if (cached) return JSON.parse(cached);

  var data = getValuesTail(SHEET_ATTENDANCE, 1000);
  if (data.length === 0) return [];

  var now = new Date();
  var todayStr = Utilities.formatDate(now, 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
  var ids = [];

  for (var i = data.length - 1; i >= 0; i--) {
    if (!data[i][0]) continue;
    var rowDateStr = "";
    try {
      if (data[i][0] instanceof Date) {
        rowDateStr = Utilities.formatDate(data[i][0], 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
      } else {
        var rawStr = String(data[i][0]);
        if (rawStr.indexOf('-') !== -1) rowDateStr = rawStr.split(' ')[0];
        else if (rawStr.indexOf('/') !== -1) {
          var parts = rawStr.split(' ')[0].split('/');
          if (parts.length === 3) rowDateStr = parts[2] + '-' + parts[1] + '-' + parts[0];
        }
      }
    } catch (e) { continue; }

    if (rowDateStr === todayStr) ids.push(String(data[i][1]).trim());
    else break;
  }
  
  cache.put(CACHE_KEY, JSON.stringify(ids), 600); 
  return ids;
}

function getAttendanceReport(startDateStr, endDateStr, limit) {
  requireRole('ADMIN', 'TEACHER');
  
  var header = ['Timestamp', 'StudentID', 'FullName', 'Class', 'Teacher'];
  var fetchLimit = limit || 50000;
  
  if (!startDateStr && !endDateStr) {
    var tailRows = getValuesTail(SHEET_ATTENDANCE, limit || 500);
    return [header].concat(tailRows);
  }

  var dataRows = getValuesTail(SHEET_ATTENDANCE, fetchLimit); 
  if (dataRows.length === 0) return [header];

  var filtered = dataRows.filter(function (row) {
    if (!row[0]) return false;
    var rowDateStr = "";
    try {
      if (row[0] instanceof Date) {
        rowDateStr = Utilities.formatDate(row[0], 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
      } else {
        var rawStr = String(row[0]);
        var vnMatch = rawStr.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
        if (vnMatch) rowDateStr = vnMatch[3] + "-" + vnMatch[2] + "-" + vnMatch[1];
        else rowDateStr = rawStr.split(' ')[0];
      }
    } catch (e) { return false; }

    if (startDateStr && rowDateStr < startDateStr) return false;
    if (endDateStr && rowDateStr > endDateStr) return false;
    return true;
  });

  return [header].concat(filtered);
}

// ================================================================
// 14. EXPORT
// ================================================================

function getExportFolder() {
  var folderName = "TNTT_EXPORTS_" + _CURRENT_ACADEMIC_YEAR;
  var it = DriveApp.getFoldersByName(folderName);
  var folder = it.hasNext() ? it.next() : DriveApp.createFolder(folderName);
  // Thu hồi chế độ "ai có link cũng xem được" mà phiên bản cũ đã bật cho thư mục
  if (folder.getSharingAccess() !== DriveApp.Access.PRIVATE) {
    folder.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.VIEW);
  }
  return folder;
}

/** Chuyển file vào thư mục xuất, chỉ chia sẻ cho người vừa yêu cầu, trả về link tải xlsx. */
function publishExport(fileId) {
  var file = DriveApp.getFileById(fileId);
  file.moveTo(getExportFolder());
  var email = getCurrentUserEmail().toLowerCase();
  var owner = file.getOwner();
  if (!owner || owner.getEmail().toLowerCase() !== email) file.addViewer(email);
  return "https://docs.google.com/spreadsheets/d/" + fileId + "/export?format=xlsx&authuser=" + encodeURIComponent(email);
}

function exportStudentList(scope, className) {
  try {
    requireRole('ADMIN', 'TEACHER');
    var students = getAccessibleStudents();
    var target = (scope === 'CLASS' && className) ? students.filter(function (s) { return s[4] === className; }) : students;
    if (target.length === 0) return { success: false, message: "Không có học sinh nào để xuất." };

    var header = ["Mã HS", "Tên Thánh", "Họ Đệm", "Tên", "Lớp", "Ngày Sinh", "Ngày Rửa Tội", "Phụ Huynh", "Giáo Khu", "SĐT"];
    var timestamp = Utilities.formatDate(new Date(), "GMT+7", "dd-MM-yyyy_HHmm");
    var fileName = "DS_HocSinh_" + (className || "ToanTruong") + "_" + timestamp;

    var newFile = SpreadsheetApp.create(fileName);
    var fileId = newFile.getId();
    var ws = newFile.getSheets()[0];
    ws.setName("Danh Sách Học Sinh");

    ws.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight("bold").setBackground("#1a73e8").setFontColor("#ffffff");
    var rows = target.map(function (s) { return [s[0], s[1], s[2], s[3], s[4], formatDateVN(s[5]), formatDateVN(s[6]), s[7], s[8], s[9]].map(txt); });
    if (rows.length > 0) ws.getRange(2, 1, rows.length, header.length).setValues(rows);
    ws.setFrozenRows(1);
    ws.autoResizeColumns(1, header.length);

    return { success: true, downloadUrl: publishExport(fileId) };
  } catch (e) { return { success: false, message: "Lỗi xuất danh sách: " + e.toString() }; }
}

function exportGradesList(scope, className) {
  try {
    requireRole('ADMIN', 'TEACHER');
    var students = getAccessibleStudents();
    var target = (scope === 'CLASS' && className) ? students.filter(function (s) { return s[4] === className; }) : students;
    if (target.length === 0) return { success: false, message: "Không có học sinh nào để xuất." };

    var header = ["Mã HS", "Tên Thánh", "Họ Đệm", "Tên", "Lớp", "GK1", "HK1", "GK2", "HK2", "Điểm TB", "Xếp Loại"];
    var timestamp = Utilities.formatDate(new Date(), "GMT+7", "dd-MM-yyyy_HHmm");
    var fileName = "BangDiem_" + (className || "ToanTruong") + "_" + timestamp;

    var gradesMap = getGradesMap();
    var exportData = target.map(function (s) {
      var scoreData = gradesMap[s[0]] || { scores: {}, average: 'N/A', rank: '---' };
      var sc = scoreData.scores || {};
      return [
        txt(s[0]), txt(s[1]), txt(s[2]), txt(s[3]), txt(s[4]),
        sc["GK1"] ? sc["GK1"].score : "", sc["HK1"] ? sc["HK1"].score : "",
        sc["GK2"] ? sc["GK2"].score : "", sc["HK2"] ? sc["HK2"].score : "",
        scoreData.average !== 'N/A' ? scoreData.average : "",
        scoreData.rank !== '---' ? scoreData.rank : ""
      ];
    });

    var newFile = SpreadsheetApp.create(fileName);
    var fileId = newFile.getId();
    var ws = newFile.getSheets()[0];
    ws.setName("Bảng Điểm");

    ws.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight("bold").setBackground("#0f9d58").setFontColor("#ffffff");
    if (exportData.length > 0) ws.getRange(2, 1, exportData.length, header.length).setValues(exportData);
    ws.setFrozenRows(1);
    ws.autoResizeColumns(1, header.length);

    return { success: true, downloadUrl: publishExport(fileId) };
  } catch (e) { return { success: false, message: "Lỗi xuất bảng điểm: " + e.toString() }; }
}

function exportAttendanceReport(startDateStr, endDateStr) {
  try {
    requireRole('ADMIN', 'TEACHER');
    var attendanceData = getAttendanceReport(startDateStr, endDateStr, 50000);
    if (attendanceData.length <= 1) return { success: false, message: "Không có dữ liệu điểm danh trong khoảng thời gian này." };

    var countMap = {};
    for (var i = 1; i < attendanceData.length; i++) {
      var row = attendanceData[i];
      var sid = String(row[1]).trim();
      if (!sid) continue;
      countMap[sid] = (countMap[sid] || 0) + 1;
    }

    var students = getAllStudents();
    var reportRows = students.map(function(s) {
      var sid = String(s[0]).trim();
      var count = countMap[sid] || 0;
      return [
        txt(sid), 
        txt((s[1] + " " + s[2] + " " + s[3]).trim()),
        txt(s[4] || '---'),
        count
      ];
    });

    reportRows.sort(function(a, b) { 
      if (a[2] !== b[2]) return a[2].localeCompare(b[2]);
      return b[3] - a[3];
    });

    var header = ["Mã Học Sinh", "Họ Và Tên", "Phân Lớp", "Tổng Số Buổi Có Mặt"];
    var timestamp = Utilities.formatDate(new Date(), "GMT+7", "dd-MM-yyyy_HHmm");
    var rangeText = (startDateStr || "Dau") + "_den_" + (endDateStr || "Cuoi");
    var fileName = "ThongKe_DiemDanh_" + rangeText + "_" + timestamp;

    var newFile = SpreadsheetApp.create(fileName);
    var fileId = newFile.getId();
    var ws = newFile.getSheets()[0];
    ws.setName("Thống Kê Điểm Danh");

    ws.getRange(1, 1).setValue("BÁO CÁO THỐNG KÊ ĐIỂM DANH").setFontSize(14).setFontWeight("bold");
    ws.getRange(2, 1).setValue("Thời gian: " + (startDateStr || "Toàn bộ") + " đến " + (endDateStr || "Hiện tại"));
    
    var startRow = 4;
    ws.getRange(startRow, 1, 1, header.length).setValues([header]).setFontWeight("bold").setBackground("#f4b400").setFontColor("#ffffff");
    
    if (reportRows.length > 0) {
      ws.getRange(startRow + 1, 1, reportRows.length, header.length).setValues(reportRows);
      ws.getRange(startRow, 1, reportRows.length + 1, header.length).setBorder(true, true, true, true, true, true);
    }
    
    ws.setFrozenRows(startRow);
    ws.autoResizeColumns(1, header.length);

    return { success: true, downloadUrl: publishExport(fileId) };
  } catch (e) { return { success: false, message: "Lỗi xuất báo cáo: " + e.toString() }; }
}

// ================================================================
// 15. ACADEMIC YEAR MANAGEMENT
// ================================================================

function getAcademicYears() {
  var map = getDatabaseMap();
  if (getRole() === 'ADMIN') return map;
  // Hàm công khai: chỉ Admin mới thấy ID của Google Sheet
  var years = {};
  Object.keys(map).forEach(function (y) { years[y] = ''; });
  return years;
}

function addAcademicYear(year, sheetId) {
  requireRole('ADMIN');
  if (!year || !sheetId) throw new Error("Thiếu thông tin năm học hoặc ID.");

  try {
    SpreadsheetApp.openById(sheetId);
  } catch (e) {
    throw new Error("ID Google Sheet không hợp lệ hoặc Tài khoản Server không có quyền truy cập file này.");
  }

  var map = getDatabaseMap();
  map[year] = sheetId;
  PropertiesService.getScriptProperties().setProperty('TNTT_DB_MAP', JSON.stringify(map));
  return { success: true, message: "Đã thêm năm học " + year };
}

function deleteAcademicYear(year) {
  requireRole('ADMIN');
  var map = getDatabaseMap();
  if (!map[year]) throw new Error("Không tìm thấy năm học " + year);
  if (year === DEFAULT_YEAR) throw new Error("Không thể xoá năm học mặc định.");

  delete map[year];
  PropertiesService.getScriptProperties().setProperty('TNTT_DB_MAP', JSON.stringify(map));
  return { success: true, message: "Đã xoá năm học " + year };
}

// ================================================================
// 16. ATTENDANCE MAP (with cache)
// ================================================================

function getAttendanceMap() {
  var CACHE_KEY = "ATTENDANCE_MAP_V2_" + _CURRENT_ACADEMIC_YEAR;
  var cache = CacheService.getScriptCache();
  var cached = cache.get(CACHE_KEY);
  if (cached) return JSON.parse(cached);

  var data = getValues(SHEET_ATTENDANCE).slice(1);
  var presentCount = {};
  var uniqueDates = {};
  
  for (var i = 0; i < data.length; i++) {
    if (!data[i][0]) continue;
    
    var dateStr = '';
    try {
      if (data[i][0] instanceof Date) {
        dateStr = Utilities.formatDate(data[i][0], 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
      } else {
        var raw = String(data[i][0]);
        dateStr = raw.split(' ')[0];
        var vnMatch = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
        if (vnMatch) dateStr = vnMatch[3] + '-' + vnMatch[2] + '-' + vnMatch[1];
      }
    } catch(e) { continue; }
    
    uniqueDates[dateStr] = true;
    
    var sid = String(data[i][1]);
    if (sid) {
      presentCount[sid] = (presentCount[sid] || 0) + 1;
    }
  }

  var totalLessons = Object.keys(uniqueDates).length;
  var result = { present: presentCount, totalLessons: totalLessons };
  
  try { cache.put(CACHE_KEY, JSON.stringify(result), 300); } catch(e) {}
  return result;
}

function getStudentAttendanceSummary(studentId) {
  if (!studentId) return { present: 0, totalLessons: 0, percentage: '0%' };
  var map = getAttendanceMap();
  var present = map.present[studentId] || 0;
  var total = map.totalLessons;
  var pct = total > 0 ? Math.round(present / total * 100) : 0;
  return { present: present, totalLessons: total, percentage: pct + '%' };
}

// ================================================================
// 17. PUBLIC APIs
// ================================================================

function getStudentPublicProfile(studentId) {
  if (!studentId) return { error: 'Thiếu mã học viên' };
  
  var allStudents = getAllStudents();
  var student = null;
  for (var i = 0; i < allStudents.length; i++) {
    if (String(allStudents[i][0]) === String(studentId)) {
      student = allStudents[i];
      break;
    }
  }
  
  if (!student) return { error: 'Không tìm thấy học viên' };
  
  var gradesMap = getGradesMap();
  var scores = gradesMap[studentId] || { scores: {}, average: 'N/A', rank: '---' };
  var attendance = getStudentAttendanceSummary(studentId);
  
  // Hồ sơ công khai không kèm số điện thoại, trừ người phụ trách lớp
  if (!getClassAccessChecker()(student[4])) {
    student = student.slice();
    student[9] = '';
  }
  
  return {
    student: student,
    scores: scores,
    attendance: attendance
  };
}

// ================================================================
// 18. DEBUG: TEST DB CONNECTION (chỉ chạy trong Apps Script editor)
// ================================================================

function testDbConnection() {
  var result = {
    status: 'OK', timestamp: new Date().toISOString(),
    academicYear: _CURRENT_ACADEMIC_YEAR,
    currentUserEmail: _CURRENT_USER_EMAIL || '(empty)',
    dbMap: null, targetSpreadsheetId: null, spreadsheetName: null,
    sheets: [], usersSheetPreview: [], role: null, errors: []
  };
  try {
    var dbMap = getDatabaseMap(); result.dbMap = dbMap;
    result.targetSpreadsheetId = dbMap[_CURRENT_ACADEMIC_YEAR];
    if (!result.targetSpreadsheetId) {
      result.status = 'ERROR';
      result.errors.push('Khong tim thay Spreadsheet ID cho nam hoc ' + _CURRENT_ACADEMIC_YEAR);
      return result;
    }
    try {
      var ss = SpreadsheetApp.openById(result.targetSpreadsheetId);
      result.spreadsheetName = ss.getName();
      result.sheets = ss.getSheets().map(function(s) { return s.getName(); });
    } catch(e) {
      result.status='ERROR';
      result.errors.push('Khong the mo Spreadsheet: '+e.message);
      return result;
    }
    try {
      var us = ss.getSheetByName('Users');
      if (us && us.getLastRow()>0) {
        result.usersSheetPreview = us.getRange(1,1,Math.min(6,us.getLastRow()),4).getValues();
      } else {
        result.errors.push('Sheet Users khong ton tai hoac trong!');
      }
    } catch(e) { result.errors.push('Loi doc sheet Users: '+e.message); }
    try { result.role = getRole(); } catch(e) { result.errors.push('Loi getRole: '+e.message); }
  } catch(e) { result.status='ERROR'; result.errors.push('Loi chung: '+e.message); }
  return result;
}
