import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import Landing from './pages/Landing';
import AuthPage from './pages/AuthPage';
import AppDashboard from './pages/AppDashboard';
import BursarHome from './pages/BursarHome';
import PWABanner from './PWABanner';
import './index.css';

/** Bursars get their own accounting workspace; everyone else gets the school dashboard. */
function Home() {
  const { userProfile } = useAuth();
  return userProfile?.role === 'bursar' ? <BursarHome profile={userProfile} /> : <AppDashboard />;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        {/* PWABanner lives outside Routes so it persists across all pages */}
        <PWABanner />
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/login" element={<AuthPage defaultTab="login" />} />
          <Route path="/signup" element={<AuthPage defaultTab="signup" />} />
          <Route path="/app" element={<ProtectedRoute><Home /></ProtectedRoute>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}