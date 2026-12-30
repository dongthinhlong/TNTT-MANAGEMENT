import React, { useState, useEffect, lazy, Suspense } from 'react';
import Layout from './components/Layout';
import Login from './components/Login';
import StudentProfile from './components/StudentProfile'; // Import new component
import StudentSearch from './components/StudentSearch'; // New Search Component
import LandingPage from './components/LandingPage'; // Landing Page Import
import Hub from './components/Hub';
import { api, session, SESSION_EXPIRED_EVENT } from './services/gasApi';
import { Toaster, toast } from 'react-hot-toast';

// Tải từng màn hình khi cần để phụ huynh tra cứu trên điện thoại không phải tải cả thư viện biểu đồ, PDF...
const StudentList = lazy(() => import('./components/StudentList'));
const GradeInput = lazy(() => import('./components/GradeInput'));
const Dashboard = lazy(() => import('./components/Dashboard'));
const Export = lazy(() => import('./components/Export'));
const UserManagement = lazy(() => import('./components/UserManagement'));
const RoleRequest = lazy(() => import('./components/RoleRequest'));
const AdminNotifications = lazy(() => import('./components/AdminNotifications'));
const AttendanceScanner = lazy(() => import('./components/AttendanceScanner'));
const QRManager = lazy(() => import('./components/QRManager'));
const BadgePrinter = lazy(() => import('./components/BadgePrinter'));
const AcademicYearManager = lazy(() => import('./components/AcademicYearManager'));

const LoadingScreen = () => (
  <div className="h-screen flex items-center justify-center text-gray-500">Đang tải dữ liệu...</div>
);

const AppContent: React.FC = () => {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [activeTab, setActiveTab] = useState('hub');
  const [userRole, setUserRole] = useState('GUEST');
  const [assignedClasses, setAssignedClasses] = useState('');
  const [userEmail, setUserEmail] = useState('');
  const [isLoginVisible, setIsLoginVisible] = useState(false); // New state to toggle Login view
  const [isDashboardActive, setIsDashboardActive] = useState(false); // New state to control entering the dashboard
  const [loading, setLoading] = useState(false);

  // Guest Mode State
  const [guestProfileId, setGuestProfileId] = useState<string | null>(null);
  const [isSearchMode, setIsSearchMode] = useState(false);

  // Internal Search State (for logged-in users)
  const [searchResultId, setSearchResultId] = useState<string | null>(null);

  // Check for existing session on load & URL Params for Guest Mode
  useEffect(() => {
    // 1. Check URL for Guest Profile Access (QR Scan)
    const params = new URLSearchParams(window.location.search);
    const viewParam = params.get('view');
    const idParam = params.get('id');

    if (viewParam === 'profile' && idParam) {
      setGuestProfileId(idParam);
      return; // Stop further auth checks if in Guest Mode
    }

    // ⚡ QR mới dạng /?id=HS001 (không có view=profile)
    if (idParam && !viewParam) {
      setGuestProfileId(idParam);
      return;
    }

    if (viewParam === 'search') {
      setIsSearchMode(true);
      return;
    }

    // 2. Normal Auth Check
    // Dọn dữ liệu đăng nhập của phiên bản cũ (không còn được backend chấp nhận)
    localStorage.removeItem('tntt_auth_token');
    localStorage.removeItem('tntt_user_email');
    if (session.get()) {
      startSession(() => api.getInitialAppData());
    }

    // 3. Background fetch available years for the layout dropdown
    api.getAcademicYears().then(years => {
      if (years) {
        localStorage.setItem('tntt_available_years', JSON.stringify(Object.keys(years)));
        // If current year is not set or not in list, set it to the latest
        const current = localStorage.getItem('tntt_academic_year');
        if (!current || !(current in years)) {
          const latestYear = Object.keys(years).sort().pop();
          if (latestYear) localStorage.setItem('tntt_academic_year', latestYear);
        }
      }
    }).catch(e => console.error("Could not fetch academic years", e));
  }, []);

  const startSession = async (loadAppData: () => Promise<any>) => {
    setLoading(true);
    try {
      // Optimized: Fetch all necessary startup data in one single request
      const initialData = await loadAppData();
      const role = (initialData.role || 'GUEST').toUpperCase();
      setUserEmail(initialData.email);
      setUserRole(role);
      setAssignedClasses(initialData.assignedClasses || '');
      setIsAuthenticated(true);

      // Finalize login flow
      setIsDashboardActive(true);
      setIsLoginVisible(false); // Close login modal if open
      setActiveTab(role === 'GUEST' ? 'search' : 'hub');
    } catch (e: any) {
      console.error("Login processing error", e);
      toast.error(e.message || 'Đăng nhập thất bại');
    } finally {
      setLoading(false);
    }
  };

  const handleLoginSuccess = (credential: string) => startSession(async () => {
    const data = await api.login(credential);
    session.set(data.sessionToken);
    return data;
  });

  const handleLogout = () => {
    session.clear();
    setIsAuthenticated(false);
    setIsDashboardActive(false); // Exit dashboard
    setUserEmail('');
    setUserRole('GUEST');
    setAssignedClasses('');
    setSearchResultId(null);

    // Reset Google Sign-In state if needed
    if (window.google) {
      window.google.accounts.id.disableAutoSelect();
    }
  };

  // Phiên hết hạn giữa chừng: đưa về màn hình đăng nhập
  useEffect(() => {
    const onExpired = () => {
      handleLogout();
      setIsLoginVisible(true);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  // RENDER: Guest Profile View (No Login Required)
  if (guestProfileId) {
    return <StudentProfile studentId={guestProfileId} isGuestView={true} />;
  }

  // RENDER: Guest Search View
  if (isSearchMode) {
    return <StudentSearch />;
  }

  // RENDER: Loading
  if (loading) {
    return <LoadingScreen />;
  }

  // RENDER: Login Screen Overlay
  if (isLoginVisible && !isAuthenticated) {
    return (
      <div className="relative">
        <button
          onClick={() => setIsLoginVisible(false)}
          className="absolute top-6 left-6 z-50 p-2 bg-white/50 hover:bg-white rounded-full backdrop-blur-md transition-all text-slate-500 hover:text-slate-800"
        >
          ← Quay lại trang chủ
        </button>
        <Login onLoginSuccess={handleLoginSuccess} onLoginFailure={() => toast.error('Đăng nhập thất bại')} />
      </div>
    );
  }

  // RENDER: Landing Page (Entry Point for EVERYONE)
  // If authenticated, we pass props to show "Go to Dashboard" button
  if (!isDashboardActive) {
    return (
      <LandingPage
        onLoginClick={() => setIsLoginVisible(true)}
        isAuthenticated={isAuthenticated}
        onGoToDashboard={() => setIsDashboardActive(true)}
      />
    );
  }

  const renderContent = () => {
    switch (activeTab) {
      case 'hub': return <Hub userRole={userRole} onTabChange={setActiveTab} />;
      case 'students': return <StudentList userRole={userRole} assignedClasses={assignedClasses} />;
      case 'attendance': return <AttendanceScanner userRole={userRole} />;
      case 'qrcodes': return <QRManager userRole={userRole} assignedClasses={assignedClasses} />;
      case 'badges': return <BadgePrinter userRole={userRole} assignedClasses={assignedClasses} />;
      case 'scores': return <GradeInput userRole={userRole} assignedClasses={assignedClasses} />;
      case 'summaries': return <Dashboard userRole={userRole} />;
      case 'export': return <Export userRole={userRole} assignedClasses={assignedClasses} />;
      case 'users': return <UserManagement />;
      case 'database': return <AcademicYearManager userRole={userRole} />;
      case 'notifications': return <AdminNotifications />;
      case 'profile': return <RoleRequest userEmail={userEmail} currentRole={userRole} />;
      case 'search':
        if (searchResultId) {
          return (
            <div className="w-full max-w-4xl mx-auto">
              <button
                onClick={() => setSearchResultId(null)}
                className="mb-4 px-4 py-2 bg-slate-200 text-slate-700 rounded-xl font-bold hover:bg-slate-300 transition-colors"
              >
                ← Quay lại tìm kiếm
              </button>
              <StudentProfile
                studentId={searchResultId}
                isGuestView={false}
                onClose={() => setSearchResultId(null)}
              />
            </div>
          );
        }
        return (
          <div className="h-full flex flex-col items-center justify-center pt-10">
            <StudentSearch
              isEmbedded={true}
              onSearch={(id) => setSearchResultId(id)}
            />
          </div>
        );
      default: return <div>Tab not found</div>;
    }
  };

  return (
    <Layout
      activeTab={activeTab}
      onTabChange={setActiveTab}
      userRole={userRole}
      userEmail={userEmail}
      onLogout={handleLogout}
    >
      <Suspense fallback={<LoadingScreen />}>{renderContent()}</Suspense>
    </Layout>
  );
};

// Toaster đặt ngoài cùng để thông báo lỗi hiện được cả ở trang chủ và trang đăng nhập
const App: React.FC = () => (
  <>
    <Toaster position="top-right" toastOptions={{ duration: 3000, style: { background: '#333', color: '#fff', fontWeight: 'bold' } }} />
    <AppContent />
  </>
);

export default App;
