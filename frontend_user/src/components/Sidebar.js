import React, { useEffect, useMemo, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  accessibleNavSections,
  dashboardRouteItems,
  isGeneralManagerUser,
  isSuperAdminUser,
} from '../navigation';
import { organizationApi } from '../services/organizationApi';

const leavePages = [
  'apply-leave',
  'my-leave',
  'history',
  'leave-reports',
  'delegations',
  'approvals',
  'calendar',
];

const customerCareAgentPages = new Set([
  'customer-care-logs',
  'customer-care-new',
  'customer-care-customers',
  'customer-care-follow-ups',
  'okia-overview',
  'okia-escalations',
]);
const customerCareSupervisorPages = new Set([
  'okia-shifts',
  'okia-shift-coverage',
  'okia-concerns',
  'okia-gm-resolution',
  'okia-gm-attention',
  'okia-agent-shift-matrix',
  'okia-concern-report',
  'okia-escalation-report',
]);
const customerCareReportPages = new Set([
  'okia-gm-resolution',
  'okia-gm-attention',
  'okia-agent-shift-matrix',
  'okia-concern-report',
  'okia-escalation-report',
]);

const getDepartmentPages = (name) => {
  const department = String(name || '').toLowerCase();
  if (/sales|marketing/.test(department)) return ['client-registration', 'sales-reports', 'telesales', 'organization-live', 'sales-live-tracking'];
  if (/debt|collection/.test(department)) return ['debt-collection'];
  if (/customer|care/.test(department)) {
    return [
      'customer-care-logs',
      'customer-care-new',
      'customer-care-customers',
      'customer-care-follow-ups',
      'okia-overview',
      'okia-escalations',
      'okia-shifts',
      'okia-shift-coverage',
      'okia-concerns',
      'okia-gm-resolution',
      'okia-gm-attention',
      'okia-agent-shift-matrix',
      'okia-concern-report',
      'okia-escalation-report',
    ];
  }
  return [];
};

const Sidebar = ({ isOpen, isCollapsed, onClose, onToggleCollapse, currentUser, onLogout }) => {
  const location = useLocation();
  const mfloatRoles = currentUser?.mfloat_roles
    || currentUser?.active_assignment?.mfloat_roles
    || [];
  const mfloatDepartment = [
    currentUser?.department,
    currentUser?.department_name,
    currentUser?.active_assignment?.department,
    currentUser?.active_assignment?.department_name,
  ].some((value) => /m[\s-]?float/i.test(String(value || '')));
  const isMFloatContext = location.pathname === '/dashboard/mfloat'
    || mfloatRoles.length > 0
    || mfloatDepartment;
  const isSuperAdmin = isSuperAdminUser(currentUser?.role, currentUser?.is_superuser === true);
  const canConfigureDepartmentPages = String(currentUser?.role || '').toLowerCase() === 'system_admin'
    || currentUser?.is_superuser === true;
  const isGeneralManager = isGeneralManagerUser(currentUser);
  const assignment = currentUser?.active_assignment || {};
  const organizationalRole = assignment.organizational_role || '';
  const isDepartmentManager = organizationalRole === 'department_manager';
  const isTeamLeader = organizationalRole === 'team_leader';
  const sections = accessibleNavSections(
    currentUser?.role || 'employee',
    isSuperAdmin,
    currentUser?.dashboard_features || {},
    {
      ...currentUser?.active_assignment,
      mfloat_roles: currentUser?.mfloat_roles || [],
      department: currentUser?.active_assignment?.department || currentUser?.department,
      department_name: currentUser?.active_assignment?.department_name || currentUser?.department_name,
    },
  );
  const allItems = useMemo(
    () => sections.flatMap((section) => section.items).filter((item) => item.action !== 'logout'),
    [sections],
  );
  const pageItem = (page) => (
    isSuperAdmin
      ? dashboardRouteItems.find((item) => item.page === page)
      : allItems.find((item) => item.page === page)
  );
  const canViewTracking = isGeneralManager
    || isDepartmentManager
    || isTeamLeader
    || isSuperAdmin
    || canConfigureDepartmentPages;
  const trackingPages = new Set(['organization-live', 'sales-live-tracking']);
  const trackingItems = canViewTracking
    ? [pageItem('organization-live')].filter(Boolean)
    : [];
  const trackingGroup = trackingItems.length
    ? [{ title: 'Live Tracking', items: trackingItems }]
    : [];
  const [expandedGroup, setExpandedGroup] = useState('');
  const [departments, setDepartments] = useState([]);
  const [departmentsLoading, setDepartmentsLoading] = useState(false);
  const [departmentsError, setDepartmentsError] = useState('');
  const logoutItem = sections.flatMap((section) => section.items).find((item) => item.action === 'logout');
  const LogoutIcon = logoutItem?.icon;

  useEffect(() => {
    if (!isSuperAdmin && !isGeneralManager) {
      setDepartments([]);
      setDepartmentsLoading(false);
      setDepartmentsError('');
      return undefined;
    }

    let active = true;
    const refreshDepartments = () => {
      setDepartmentsLoading(true);
      setDepartments([]);
      setDepartmentsError('');
      const request = canConfigureDepartmentPages
        ? organizationApi.getDepartmentPageConfigurations()
        : organizationApi.getDepartments();
      request
        .then((rows) => {
          if (!Array.isArray(rows)) throw new Error('Department data returned an invalid response.');
          if (active) setDepartments(rows.filter((department) => department && typeof department.name === 'string'));
        })
        .catch((error) => {
          if (active) setDepartmentsError(error.message || 'Unable to load departments.');
        })
        .finally(() => {
          if (active) setDepartmentsLoading(false);
        });
    };
    refreshDepartments();
    window.addEventListener('departments-updated', refreshDepartments);

    return () => {
      active = false;
      window.removeEventListener('departments-updated', refreshDepartments);
    };
  }, [canConfigureDepartmentPages, currentUser?.id, isGeneralManager, isSuperAdmin]);

  const getBadge = (badgeType) => {
    if (badgeType === 'pendingApprovals') return currentUser?.pending_approval_count;
    return null;
  };

  let menuGroups;
  const leaveItems = leavePages.map(pageItem).filter(Boolean);
  if (isGeneralManager) {
    const departmentGroups = departments.map((department) => {
        const configuredPages = Array.isArray(department.pages) && department.pages.length
          ? department.pages
          : getDepartmentPages(department.name);
        const pages = configuredPages.includes('sales-reports')
          && /sales|marketing/i.test(department.name)
          ? [...new Set([...configuredPages, 'client-registration', 'telesales'])]
          : configuredPages;
        const visiblePages = pages.filter((page) => (
          !trackingPages.has(page)
          && (page !== 'client-registration' || isSuperAdmin)
        ));
        const items = visiblePages.map((page) => dashboardRouteItems.find((item) => item.page === page)).filter(Boolean).map((item) => (
          (isSuperAdmin || isGeneralManager) && item.page === 'sales-reports'
            ? { ...item, label: 'Sales & Marketing Performance' }
            : item
        ));
        if (/sales|marketing/i.test(department.name) && visiblePages.includes('sales-reports')) {
          const followUpItem = dashboardRouteItems.find((item) => item.page === 'sales-document-followup');
          if (followUpItem) items.push(followUpItem);
        }
        return {
          key: `department-${department.id}`,
          title: department.name,
          items,
          emptyMessage: 'No department pages are configured.',
        };
      });

    menuGroups = [
      { title: 'Leave', items: leaveItems },
      ...departmentGroups,
      ...trackingGroup,
      {
        title: 'Users',
        items: ['dashboard', 'employees', 'organization-history', 'department-transfers'].map(pageItem).filter(Boolean),
      },
      { title: 'Communications', items: [pageItem('internal-memos')].filter(Boolean) },
      ...(isSuperAdmin ? [{
        title: 'Settings',
        items: ['dashboard-settings', 'departments', 'customer-care-settings'].map(pageItem).filter(Boolean),
      }] : []),
    ].filter((group) => group.items.length || group.emptyMessage);
  } else {
    const assignedDepartment = assignment.department_name
      || assignment.department
      || currentUser?.department_name
      || currentUser?.department
      || '';
    const configuredDepartment = isSuperAdmin
      ? departments.find((department) => department.name.toLowerCase() === String(assignedDepartment).toLowerCase())
      : null;
    const configuredPages = currentUser?.department_pages
      ?? assignment.department_pages
      ?? (configuredDepartment && Array.isArray(configuredDepartment.pages) && configuredDepartment.pages.length
        ? configuredDepartment.pages
        : getDepartmentPages(assignedDepartment));
    const salesPages = /sales|marketing/i.test(assignedDepartment) && configuredPages.includes('sales-reports')
      ? ['client-registration', 'telesales']
      : [];
    const departmentPages = [...new Set([
      ...configuredPages,
      ...salesPages,
      ...(isDepartmentManager || isTeamLeader ? ['employees'] : []),
    ])];
    const isCustomerCareDepartment = /customer|care/i.test(assignedDepartment);
    const canManageCustomerCare = isSuperAdmin
      || isGeneralManager
      || isDepartmentManager
      || isTeamLeader
      || String(currentUser?.role || '').toLowerCase() === 'manager';
    const visibleDepartmentPages = isCustomerCareDepartment
      ? departmentPages.filter((page) => (
        customerCareAgentPages.has(page)
        || (canManageCustomerCare && customerCareSupervisorPages.has(page))
      ))
      : departmentPages;
    const hasConfiguredPages = Array.isArray(currentUser?.department_pages)
      || Array.isArray(assignment.department_pages)
      || (Array.isArray(configuredDepartment?.pages) && configuredDepartment.pages.length > 0);
    if (
      /sales|marketing/i.test(assignedDepartment)
      && departmentPages.includes('sales-reports')
      && (isDepartmentManager || isTeamLeader)
    ) {
      departmentPages.push('sales-document-followup');
    }
    const departmentItems = visibleDepartmentPages.filter((page) => (
      !trackingPages.has(page)
      && (page !== 'client-registration' || (!isDepartmentManager && !isTeamLeader) || isSuperAdmin)
      && !(isCustomerCareDepartment && !isSuperAdmin && customerCareReportPages.has(page))
    )).map((page) => (
      hasConfiguredPages && (
        !isCustomerCareDepartment
        || !customerCareReportPages.has(page)
      )
        ? dashboardRouteItems.find((item) => item.page === page)
        : pageItem(page)
    )).filter(Boolean).map((item) => (
      isSuperAdmin && item.page === 'sales-reports'
        ? { ...item, label: 'Sales & Marketing Performance' }
        : item.page === 'sales-reports'
          && ['department_manager', 'team_leader'].includes(organizationalRole)
          ? { ...item, label: 'Sales Performance' }
          : item
    ));
    const departmentGroup = assignedDepartment
      ? [{
        title: assignedDepartment,
        items: departmentItems,
        emptyMessage: 'No department pages are configured.',
      }]
      : [];
    const customerCareReportItems = isCustomerCareDepartment && !isSuperAdmin
      ? visibleDepartmentPages
      .filter((page) => customerCareReportPages.has(page))
      .map(pageItem)
      .filter(Boolean)
      : [];

    menuGroups = [
      { title: 'Leave', items: leaveItems },
      ...departmentGroup,
      ...(customerCareReportItems.length ? [{
      title: 'Customer Care Reports',
      items: customerCareReportItems,
      }] : []),
      ...trackingGroup,
      ...(isSuperAdmin ? [{
        title: 'Users',
        items: ['dashboard', 'admin', 'employees', 'organization-history', 'department-transfers'].map(pageItem).filter(Boolean),
      }, {
        title: 'Settings',
        items: ['dashboard-settings', 'departments', 'customer-care-settings'].map(pageItem).filter(Boolean),
      }] : []),
      { title: 'Communications', items: [pageItem('internal-memos')].filter(Boolean) },
    ].filter((group) => group.items.length || group.emptyMessage);
  }

  const activeGroupTitle = menuGroups.find((group) => group.items?.some((item) => item.path === location.pathname)
    || group.children?.some((child) => child.items.some((item) => item.path === location.pathname)))?.title;

  useEffect(() => {
    if (activeGroupTitle) setExpandedGroup(activeGroupTitle);
  }, [activeGroupTitle]);

  const renderLink = (item) => {
    const { label, icon: Icon, path, badge } = item;
    const count = getBadge(badge);
    return <NavLink
      key={path}
      to={path}
      end={!['/dashboard/customer-care/customers', '/dashboard/customer-care/logs', '/dashboard/customer-care/settings'].includes(path)}
      className={({ isActive }) => `sidebar-link ${isActive || (item.page === 'dashboard' && location.pathname === '/dashboard/employee-home') ? 'active' : ''}`}
      onClick={onClose}
      aria-label={label}
      title={isCollapsed ? label : undefined}
    >
      <Icon size={16} aria-hidden="true" />
      <span>{label}</span>
      {count ? <span className="sidebar-badge" aria-label={`${count} pending`}>{count}</span> : null}
    </NavLink>;
  };

  return (
    <>
      <button className={`shell-backdrop ${isOpen ? 'visible' : ''}`} aria-label="Close navigation" onClick={onClose} type="button" />
      <aside className={`app-sidebar ${isOpen ? 'open' : ''} ${isCollapsed ? 'collapsed' : ''} ${isMFloatContext ? 'mfloat-sidebar' : ''}`} aria-label="Primary navigation">
        <div className="sidebar-brand">
          <button className="sidebar-collapse-toggle" type="button" onClick={onToggleCollapse} aria-label="Toggle sidebar">
            <span aria-hidden="true">◀</span>
          </button>
          <div className="brand-mark">
            <img
              src={isMFloatContext ? '/M-Float_Logo.png' : '/Okoa-Float-Logo.png'}
              alt={isMFloatContext ? 'M-Float' : 'Okoa Float'}
              className="brand-logo"
            />
          </div>
        </div>
        <nav className="sidebar-nav" aria-label="Sidebar navigation">
          {(departmentsLoading || departmentsError || (isGeneralManager && departments.length === 0)) && (
            <div className={departmentsError ? 'sidebar-nav-alert' : 'sidebar-nav-status'} role={departmentsError ? 'alert' : 'status'}>
              {departmentsError || (departmentsLoading ? 'Loading departments…' : 'No departments have been created.')}
            </div>
          )}
          {menuGroups.map((group) => (
            <section className="sidebar-menu-group" key={group.key || group.title}>
              {!isCollapsed && !group.hideTitle && <button
                type="button"
                className={`sidebar-group-toggle ${expandedGroup === group.title ? 'is-expanded' : ''}`}
                aria-expanded={expandedGroup === group.title}
                onClick={() => setExpandedGroup((current) => current === group.title ? '' : group.title)}
              >
                <span>{group.title}</span><span aria-hidden="true">{expandedGroup === group.title ? '−' : '+'}</span>
              </button>}
              {(isCollapsed || group.hideTitle || expandedGroup === group.title) && <div className="sidebar-group-items">
                {group.items?.map(renderLink)}
                {group.emptyMessage && !group.items.length && <span className="sidebar-group-note">{group.emptyMessage}</span>}
                {group.children?.map((child) => (
                  <details className="sidebar-subgroup" key={child.title}
                    open={child.items.some((item) => item.path === location.pathname)}>
                    <summary>{child.title}</summary>
                    <div>{child.items.map(renderLink)}</div>
                  </details>
                ))}
              </div>}
            </section>
          ))}
        </nav>
        {logoutItem && (
          <div className="sidebar-footer">
            <button type="button" className="sidebar-link sidebar-button sidebar-logout" onClick={onLogout} aria-label={logoutItem.label}><LogoutIcon size={16} aria-hidden="true" /><span>{logoutItem.label}</span></button>
          </div>
        )}
      </aside>
    </>
  );
};

export default Sidebar;