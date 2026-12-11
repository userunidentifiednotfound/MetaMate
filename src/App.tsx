/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AppProvider } from './context/AppContext';
import { ToastContainer } from './components/ToastContainer';
import { LandingPage } from './pages/LandingPage';
import { DashboardLayout } from './components/dashboard/DashboardLayout';
import { OverviewPage } from './pages/dashboard/OverviewPage';
import { AgentPage } from './pages/dashboard/AgentPage';
import { MeetingsPage } from './pages/dashboard/MeetingsPage';
import { ProductIntelligencePage } from './pages/dashboard/ProductIntelligencePage';
import { LeadsPage } from './pages/dashboard/LeadsPage';
import { SalesIntelligencePage } from './pages/dashboard/SalesIntelligencePage';
import { ReportsPage } from './pages/dashboard/ReportsPage';
import { IntegrationsPage } from './pages/dashboard/IntegrationsPage';
import { SettingsPage } from './pages/dashboard/SettingsPage';
import { LiveMonitorPage } from './pages/dashboard/LiveMonitorPage';
import { DemoControlCenterPage } from './pages/dashboard/DemoControlCenterPage';
import { TeamPerformancePage } from './pages/dashboard/TeamPerformancePage';
import { AgentAnalyticsPage } from './pages/dashboard/AgentAnalyticsPage';
import { BusinessIntelligencePage } from './pages/dashboard/BusinessIntelligencePage';
import { AlertsPage } from './pages/dashboard/AlertsPage';
import { ReportSchedulerPage } from './pages/dashboard/ReportSchedulerPage';
import { AuditLogsPage } from './pages/dashboard/AuditLogsPage';
import { LiveMeetingConsolePage } from './pages/dashboard/LiveMeetingConsolePage';
import { MeetRoomPage } from './pages/MeetRoomPage';
import { PromoVideoStudioPage } from './pages/PromoVideoStudioPage';
import { evaluateMeetRouteGuestMode, markOperatorSession } from './utils/guestRoomGuard';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [pathname]);
  return null;
}

function GuestRouteGuard({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const evaluation = evaluateMeetRouteGuestMode(location.pathname, location.search);
    if (evaluation.shouldRedirect && evaluation.redirectTarget) {
      navigate(evaluation.redirectTarget, { replace: true });
    } else if (!evaluation.isExternalGuest) {
      markOperatorSession();
    }
  }, [location.pathname, location.search, navigate]);

  const evaluation = evaluateMeetRouteGuestMode(location.pathname, location.search);
  if (evaluation.shouldRedirect && evaluation.redirectTarget) {
    return <Navigate to={evaluation.redirectTarget} replace />;
  }

  return <>{children}</>;
}

export default function App() {
  return (
    <AppProvider>
      <BrowserRouter>
        <ScrollToTop />
        <GuestRouteGuard>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/meet/:roomCode" element={<MeetRoomPage />} />
            <Route path="/meet/:roomCode/*" element={<MeetRoomPage />} />
            <Route path="/promo-video" element={<PromoVideoStudioPage />} />
            <Route path="/dashboard" element={<DashboardLayout />}>
              <Route index element={<OverviewPage />} />
              <Route path="live-console" element={<LiveMeetingConsolePage />} />
              <Route path="live-monitor" element={<LiveMonitorPage />} />
              <Route path="agent" element={<AgentPage />} />
              <Route path="meetings" element={<MeetingsPage />} />
              <Route path="demo-center" element={<DemoControlCenterPage />} />
              <Route path="product-intelligence" element={<ProductIntelligencePage />} />
              <Route path="leads" element={<LeadsPage />} />
              <Route path="sales-intelligence" element={<SalesIntelligencePage />} />
              <Route path="reports" element={<ReportsPage />} />
              <Route path="team-performance" element={<TeamPerformancePage />} />
              <Route path="agent-analytics" element={<AgentAnalyticsPage />} />
              <Route path="business-intelligence" element={<BusinessIntelligencePage />} />
              <Route path="alerts" element={<AlertsPage />} />
              <Route path="report-scheduler" element={<ReportSchedulerPage />} />
              <Route path="audit-logs" element={<AuditLogsPage />} />
              <Route path="integrations" element={<IntegrationsPage />} />
              <Route path="settings" element={<SettingsPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </GuestRouteGuard>
        <ToastContainer />
      </BrowserRouter>
    </AppProvider>
  );
}
