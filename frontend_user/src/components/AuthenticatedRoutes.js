import React, { useEffect, useState } from 'react';
import { Navigate, Outlet, Route, Routes, useOutletContext } from 'react-router-dom';
import {
  CallLogDetailPage,
  CustomerCarePage,
  CustomerCareSettingsPage,
  CustomerProfilePage,
} from './CustomerCarePages';
import LeaveDashboard from './LeaveDashboard';
import { EscalationDetailPage, ConcernCategoryDetailPage, OkoaOperationsPage } from './OkoaOperationsPages';
import AppShell from './AppShell';
import LiveLocationContext from './LiveLocationContext';
import ProtectedRoute from './ProtectedRoute';
import SalesLeadWorkspace from './sales/SalesLeadWorkspace';
import MFloatModule from './MFloatModule';
import SalesDocumentFollowUpPage from './SalesDocumentFollowUpPage';
import CombinedLiveTrackingDashboard from '../modules/sales-live-tracking/CombinedLiveTrackingDashboard';
import InternalMemoPage from './InternalMemoPage';
import {
  dashboardRouteItems,
  effectiveOrganizationalRoles,
  GENERAL_MANAGER_PAGES,
  isGeneralManagerUser,
  canAccessDashboardFeature,
  isSuperAdminUser,
  normalizeRole,
  resolveActiveAssignment,
  ROLES,
} from '../navigation';
import { getAuthToken, refreshAuthToken } from '../services/authStorage';
import { apiUrl, readJsonResponse } from '../services/apiConfig';
import { organizationApi } from '../services/organizationApi';
import {
  ActiveAssignmentGuard,
  AgentLocationTracker,
  ClientRegistrationPage,
  DepartmentTransferPage,
  HistoricalReportsPage,
} from './OrganizationPages';

export const ShellRoute = ({ currentUser, onLogout, children, rolePreview, canPreviewRole, onRolePreviewChange, onClearRolePreview, onStartUserAccess, onStopUserAccess, canAccessUserAccounts }) => {
  const [dashboardFeatures, setDashboardFeatures] = useState(() => ({
    sales_reports: isGeneralManagerUser(currentUser),
    debt_collection: isGeneralManagerUser(currentUser),
    customer_care: isGeneralManagerUser(currentUser),
  }));
  const [featureError, setFeatureError] = useState('');
  const [activeAssignment, setActiveAssignment] = useState(null);
  const [assignmentError, setAssignmentError] = useState('');
  const [departmentPages, setDepartmentPages] = useState(null);
  const [departmentPagesError, setDepartmentPagesError] = useState('');
  const [liveLocationEnabled, setLiveLocationEnabled] = useState(true);
  const isGeneralManager = isGeneralManagerUser(currentUser);

  useEffect(() => {
    setLiveLocationEnabled(true);
  }, [currentUser?.id]);

  useEffect(() => {
    let active = true;
    const refreshFeatures = async () => {
      try {
        const request = () => fetch(apiUrl('/api/admin/dashboard-features'), {
          headers: { Authorization: `Bearer ${getAuthToken()}` },
        });
        let response = await request();
        if (response.status === 401 && await refreshAuthToken()) response = await request();
        const payload = await readJsonResponse(
          response,
          'Unable to load dashboard navigation features. The server returned an invalid response.',
        );
        if (!response.ok) throw new Error(payload.error?.message || 'Unable to load dashboard navigation features.');
        if (active && payload.data?.features) {
          const generalManagerFeatures = isGeneralManager
            ? { sales_reports: true, debt_collection: true, customer_care: true }
            : {};
          setDashboardFeatures({ sales_reports: true, debt_collection: true, customer_care: true, ...payload.data.features, ...generalManagerFeatures });
          setFeatureError('');
        }
      } catch (error) {
        if (active) setFeatureError(error.message || 'Unable to load dashboard navigation features.');
      }
    };
    refreshFeatures();
    window.addEventListener('focus', refreshFeatures);
    window.addEventListener('dashboard-feature-access-denied', refreshFeatures);
    return () => {
      active = false;
      window.removeEventListener('focus', refreshFeatures);
      window.removeEventListener('dashboard-feature-access-denied', refreshFeatures);
    };
  }, [isGeneralManager]);

  useEffect(() => {
    let active = true;
    const refreshDepartmentPages = (assignment) => {
      const request = isGeneralManagerUser(currentUser, assignment)
        ? organizationApi.getDepartments().then((rows) => ({
          pages: rows.flatMap((department) => Array.isArray(department.pages) ? department.pages : []),
        }))
        : organizationApi.getMyDepartmentPages();
      request
        .then((result) => {
          if (active) {
            setDepartmentPages(Array.isArray(result?.pages) ? result.pages : []);
            setDepartmentPagesError('');
          }
        })
        .catch((error) => {
          if (active) setDepartmentPagesError(error.message || 'Unable to load department pages.');
        });
    };
    const refreshAssignment = () => organizationApi.getMyAssignment()
      .then((assignment) => {
        if (active) {
          setActiveAssignment(assignment);
          setAssignmentError('');
          refreshDepartmentPages(assignment);
        }
      })
      .catch((error) => {
        if (active) {
          setAssignmentError(error.message || 'Unable to load active department access.');
          refreshDepartmentPages(null);
        }
      });
    refreshAssignment();
    window.addEventListener('focus', refreshAssignment);
    window.addEventListener('departments-updated', refreshAssignment);
    return () => {
      active = false;
      window.removeEventListener('focus', refreshAssignment);
      window.removeEventListener('departments-updated', refreshAssignment);
    };
  }, [currentUser]);

  const resolvedAssignment = resolveActiveAssignment(currentUser, activeAssignment);
  const departmentName = String(
    resolvedAssignment?.department_name
    || resolvedAssignment?.department
    || currentUser?.department_name
    || currentUser?.department
    || '',
  ).toLowerCase();
  const isSalesFieldAgent = resolvedAssignment?.organizational_role === 'field_agent'
    && (departmentName.includes('sales') || departmentName.includes('marketing'));
  const assignmentWithDepartmentPages = resolvedAssignment
    ? { ...resolvedAssignment, department_pages: departmentPages ?? resolvedAssignment.department_pages }
    : resolvedAssignment;

  return (
    <LiveLocationContext.Provider value={liveLocationEnabled}>
      <AppShell
        currentUser={{ ...currentUser, department_pages: departmentPages, active_assignment: assignmentWithDepartmentPages }}
        onLogout={onLogout}
        dashboardFeatures={dashboardFeatures}
        featureError={featureError || assignmentError || departmentPagesError}
        rolePreview={rolePreview}
        canPreviewRole={canPreviewRole}
        onRolePreviewChange={onRolePreviewChange}
        onClearRolePreview={onClearRolePreview}
        canAccessUserAccounts={canAccessUserAccounts}
        onStartUserAccess={onStartUserAccess}
        onStopUserAccess={onStopUserAccess}
        isFieldAgent={isSalesFieldAgent}
        liveLocationEnabled={liveLocationEnabled}
        onToggleLiveLocation={() => setLiveLocationEnabled((enabled) => !enabled)}
      >
        <>
          <AgentLocationTracker
            isFieldAgent={isSalesFieldAgent}
            enabled={liveLocationEnabled}
            userId={currentUser?.id}
          />
          {children || <Outlet context={{ dashboardFeatures, setDashboardFeatures, activeAssignment: assignmentWithDepartmentPages }} />}
        </>
      </AppShell>
    </LiveLocationContext.Provider>
  );
};

export const RolePageRoute = ({ currentUser, onUserUpdated, handleLogout, page, roles, organizationalRoles = [] }) => {
  const { dashboardFeatures = {}, activeAssignment } = useOutletContext() || {};
  const assignment = resolveActiveAssignment(currentUser, activeAssignment) || {};
  const role = normalizeRole(currentUser?.role);
  const elevated = isSuperAdminUser(role, currentUser?.is_superuser === true);
  const mfloatRoles = currentUser?.mfloat_roles || [];
  const isGeneralManager = isGeneralManagerUser(currentUser, assignment);
  const departmentPages = Array.isArray(assignment?.department_pages)
    ? assignment.department_pages
    : Array.isArray(currentUser?.department_pages)
      ? currentUser.department_pages
      : [];
  const hasDepartmentPageAccess = departmentPages.includes(page)
    || (page === 'sales-document-followup' && departmentPages.includes('sales-reports'))
    || (['client-registration', 'telesales'].includes(page) && departmentPages.includes('sales-reports'));
  const effectiveRoles = effectiveOrganizationalRoles(assignment);
  const isTrackingPage = ['organization-live', 'sales-live-tracking'].includes(page);
  const hasTrackingRole = elevated || isGeneralManager || effectiveRoles.some((position) => (
    ['team_leader', 'department_manager', 'general_manager'].includes(position)
  ));
  const requiredFeature = ['sales-reports', 'client-registration', 'telesales', 'sales-document-followup'].includes(page)
    ? 'sales_reports'
    : page === 'debt-collection'
      ? 'debt_collection'
      : page.startsWith('customer-care-') || page.startsWith('okia-')
        ? 'customer_care'
        : null;
  const hasAccess = (
    roles.includes(role)
    || organizationalRoles.some((position) => effectiveRoles.includes(position))
    || (isGeneralManager && GENERAL_MANAGER_PAGES.has(page))
    || hasDepartmentPageAccess
    || (elevated && roles.some((allowedRole) => [ROLES.SYSTEM_ADMIN, ROLES.SUPER_ADMIN].includes(allowedRole)))
    || (page === 'dashboard' && roles.includes(ROLES.EMPLOYEE) && roles.includes(ROLES.SUPER_ADMIN))
  ) && (!isTrackingPage || hasTrackingRole);
  const hasMFloatAccess = page === 'mfloat' && (elevated || mfloatRoles.length > 0);

  if (
    requiredFeature
    && !hasDepartmentPageAccess
    && !canAccessDashboardFeature(currentUser, requiredFeature, dashboardFeatures, assignment)
  ) {
    return <Navigate to="/dashboard" replace />;
  }
  if (page === 'organization-history') return <HistoricalReportsPage />;

  if (page === 'dashboard' && isGeneralManager) return <GeneralManagerDashboard />;
  if (!hasAccess && !hasMFloatAccess) {
    const home = elevated
      ? '/dashboard/admin'
      : isGeneralManager
        ? '/okia/dashboard'
        : [ROLES.EMPLOYEE, ROLES.MANAGER].includes(role)
            ? '/dashboard/employee-home'
            : '/dashboard';
    return <Navigate to={home} replace />;
  }
  if (page === 'client-registration') {
    return (
      <ActiveAssignmentGuard roles={['sales']}>
        <ClientRegistrationPage />
      </ActiveAssignmentGuard>
    );
  }
  if (page === 'telesales') {
    const canManage = elevated || isGeneralManager || effectiveRoles.some((position) => (
      ['team_leader', 'department_manager'].includes(position)
    ));
    return (
      <main className="leave-main dashboard-page">
        <header className="leave-header">
          <div>
            <p className="leave-kicker">SALES &amp; MARKETING</p>
            <h1>Telesales</h1>
            <p className="leave-muted">Manage your calling queue and follow up with assigned clients.</p>
          </div>
        </header>
        <SalesLeadWorkspace canManage={canManage} />
      </main>
    );
  }
  if (page === 'department-transfers') return <DepartmentTransferPage currentUser={currentUser} />;
  if (page === 'organization-live' || page === 'sales-live-tracking') return <CombinedLiveTrackingDashboard />;
  if (page === 'sales-document-followup') return <SalesDocumentFollowUpPage />;
  if (page === 'internal-memos') return <InternalMemoPage />;
  if (page === 'customer-care-customer-profile') return <CustomerProfilePage />;
  if (page === 'customer-care-log-detail') return <CallLogDetailPage />;
  if (page === 'customer-care-settings') return <CustomerCareSettingsPage />;
  if (page === 'mfloat') return <MFloatModule currentUser={currentUser} />;
  if (page.startsWith('okia-')) return <OkoaOperationsPage page={page} />;
  if (page.startsWith('customer-care-')) return <CustomerCarePage page={page} currentUser={currentUser} />;
  return <LeaveDashboard page={page} currentUser={{ ...currentUser, active_assignment: assignment }} onUserUpdated={onUserUpdated} handleLogout={handleLogout} />;
};

export function GeneralManagerDashboard() {
  return <OkoaOperationsPage page="okia-overview" />;
}

const pageRouteComponents = new Map(dashboardRouteItems.map(({ path, page, roles, organizationalRoles }) => {
  const DashboardRoutePage = (props) => (
    <RolePageRoute {...props} page={page} roles={roles} organizationalRoles={organizationalRoles} />
  );
  DashboardRoutePage.displayName = `${page}DashboardRoute`;
  return [path, DashboardRoutePage];
}));

const AuthenticatedRoutes = ({ currentUser, onUserUpdated, handleLogout, rolePreview, canPreviewRole, onRolePreviewChange, onClearRolePreview, onStartUserAccess, onStopUserAccess, canAccessUserAccounts }) => (
  <Routes>
    <Route path="/403" element={<Navigate to="/dashboard" replace />} />
    <Route element={<ProtectedRoute currentUser={currentUser} />}>
      <Route element={<ShellRoute currentUser={currentUser} onLogout={handleLogout} rolePreview={rolePreview} canPreviewRole={canPreviewRole} onRolePreviewChange={onRolePreviewChange} onClearRolePreview={onClearRolePreview} onStartUserAccess={onStartUserAccess} onStopUserAccess={onStopUserAccess} canAccessUserAccounts={canAccessUserAccounts} />}>
        {dashboardRouteItems.map(({ path }) => {
          const PageRoute = pageRouteComponents.get(path);
          return (
            <Route
              key={path}
              path={path}
              element={<PageRoute currentUser={currentUser} onUserUpdated={onUserUpdated} handleLogout={handleLogout} />}
            />
          );
        })}
        <Route path="/okia/escalations/:escalationId" element={<EscalationDetailPage />} />
        <Route path="/okia/concerns/:code" element={<ConcernCategoryDetailPage />} />
        <Route
          path="/dashboard/customer-care/customers/:customerId"
          element={(
            <RolePageRoute
              currentUser={currentUser}
              page="customer-care-customer-profile"
              roles={[ROLES.EMPLOYEE, ROLES.MANAGER, ROLES.SYSTEM_ADMIN, ROLES.SUPER_ADMIN]}
            />
          )}
        />
        <Route
          path="/dashboard/customer-care/logs/:logId"
          element={(
            <RolePageRoute
              currentUser={currentUser}
              page="customer-care-log-detail"
              roles={[ROLES.EMPLOYEE, ROLES.MANAGER, ROLES.SYSTEM_ADMIN, ROLES.SUPER_ADMIN]}
            />
          )}
        />
        <Route
          path="/dashboard/employee-home"
          element={(
            <RolePageRoute
              currentUser={currentUser}
              onUserUpdated={onUserUpdated}
              handleLogout={handleLogout}
              page="dashboard"
              roles={[ROLES.EMPLOYEE, ROLES.MANAGER]}
            />
          )}
        />
        <Route path="/manager" element={<Navigate to="/dashboard" replace />} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Route>
    </Route>
  </Routes>
);

export default AuthenticatedRoutes;
