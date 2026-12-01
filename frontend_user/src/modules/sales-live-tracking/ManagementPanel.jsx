import React, { useMemo } from 'react';
import { Activity, MapPin, UserPlus, Users, UserX } from 'lucide-react';
import './salesLiveTracking.css';

const employeeName = (person) => person.name || person.full_name || 'Unnamed employee';
const employeeCoordinates = (person) => {
  const latitude = Number(person.latitude ?? person.lat);
  const longitude = Number(person.longitude ?? person.lng);
  return Number.isFinite(latitude) && Number.isFinite(longitude)
    ? `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`
    : null;
};
const uniqueOptions = (items, getter) => [...new Set(items.map(getter).filter(Boolean))]
  .sort((a, b) => String(a).localeCompare(String(b)));
const EMPTY_TERRITORIES = [];

export default function ManagementPanel({
  employees = [],
  territories = EMPTY_TERRITORIES,
  metrics = {},
  filters,
  onFiltersChange,
}) {
  const territoryItems = useMemo(() => {
    if (Array.isArray(territories)) return territories;
    if (territories?.type === 'FeatureCollection') return territories.features || [];
    if (territories?.type === 'Feature') return [territories];
    return [];
  }, [territories]);
  const options = useMemo(() => ({
    teams: uniqueOptions(employees, (person) => person.team || person.team_name),
    territories: uniqueOptions([
      ...employees,
      ...territoryItems.map((territory) => ({
        territory: territory.properties?.name || territory.name,
      })),
    ], (person) => person.territory || person.territory_name),
    statuses: uniqueOptions(employees, (person) => person.status),
  }), [employees, territoryItems]);
  const filteredEmployees = useMemo(() => employees.filter((person) => {
    const name = employeeName(person).toLowerCase();
    return (!filters.name || name.includes(filters.name.toLowerCase()))
      && (!filters.team || (person.team || person.team_name) === filters.team)
      && (!filters.territory || (person.territory || person.territory_name) === filters.territory)
      && (!filters.status || person.status === filters.status);
  }), [employees, filters]);
  const teams = useMemo(() => {
    const grouped = new Map();
    employees.forEach((person) => {
      const name = person.team || person.team_name || 'Unassigned';
      if (!grouped.has(name)) grouped.set(name, { name, total: 0, active: 0, visits: 0 });
      const team = grouped.get(name);
      team.total += 1;
      if (!/offline|inactive/i.test(person.status || '')) team.active += 1;
      team.visits += Number(person.visit_count || 0);
    });
    return [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [employees]);
  const alerts = useMemo(() => employees.filter((person) => (
    person.out_of_zone || /idle/i.test(person.status || person.activity_status || '')
  )), [employees]);
  const counts = {
    total: metrics.total_reps ?? filteredEmployees.length,
    active: metrics.active_reps ?? filteredEmployees.filter((person) => (
      !/offline|inactive/i.test(person.status || '')
    )).length,
    offline: filteredEmployees.filter((person) => /offline|inactive/i.test(person.status || '')).length,
    visits: metrics.total_client_visits ?? filteredEmployees.reduce(
      (sum, person) => sum + Number(person.visit_count || 0),
      0,
    ),
    registrations: metrics.total_registrations ?? 0,
  };

  const updateFilter = (key) => (event) => onFiltersChange({ ...filters, [key]: event.target.value });

  return (
    <aside className="sl sl-management-panel" aria-label="Team filters and summary">
      <div className="sl-panel-heading">
        <div>
          <p className="sl-eyebrow">MANAGEMENT VIEW</p>
          <h2>Team overview</h2>
        </div>
        <Activity size={20} aria-hidden="true" />
      </div>
      <div className="sl-kpis">
        <div className="sl-kpi"><Users /><span>Team members</span><strong>{counts.total}</strong></div>
        <div className="sl-kpi"><Activity /><span>Active</span><strong>{counts.active}</strong></div>
        <div className="sl-kpi"><UserX /><span>Offline</span><strong>{counts.offline}</strong></div>
        <div className="sl-kpi"><MapPin /><span>Visits today</span><strong>{counts.visits}</strong></div>
        <div className="sl-kpi"><UserPlus /><span>Registrations</span><strong>{counts.registrations}</strong></div>
      </div>
      {!!alerts.length && (
        <section className="sl-alerts" aria-label="Field activity alerts">
          <h3>Field alerts <span>{alerts.length}</span></h3>
          <ul>
            {alerts.slice(0, 8).map((person) => (
              <li key={person.id || person.rep_id}>
                <strong>{employeeName(person)}</strong>
                <small>{person.out_of_zone ? 'Outside assigned territory' : 'Idle'}</small>
              </li>
            ))}
            {alerts.length > 8 && <li className="sl-alert-overflow">+{alerts.length - 8} more</li>}
          </ul>
        </section>
      )}
      <details className="sl-team-comparison">
        <summary>Team comparison ({teams.length})</summary>
        <ul>
          {teams.map((team) => (
            <li key={team.name}>
              <button
                type="button"
                onClick={() => onFiltersChange({ ...filters, team: team.name === 'Unassigned' ? '' : team.name })}
              >
                <strong>{team.name}</strong>
                <span>{team.active}/{team.total} active · {team.visits} visits</span>
              </button>
            </li>
          ))}
          {!teams.length && <li className="sl-empty-list">No teams available.</li>}
        </ul>
      </details>
      <div className="sl-filters">
        <label>
          Search employee
          <input value={filters.name} onChange={updateFilter('name')} placeholder="Name" />
        </label>
        <label>
          Team
          <select value={filters.team} onChange={updateFilter('team')}>
            <option value="">All teams</option>
            {options.teams.map((team) => <option key={team} value={team}>{team}</option>)}
          </select>
        </label>
        <label>
          Territory
          <select value={filters.territory} onChange={updateFilter('territory')}>
            <option value="">All territories</option>
            {options.territories.map((territory) => <option key={territory} value={territory}>{territory}</option>)}
          </select>
        </label>
        <label>
          Status
          <select value={filters.status} onChange={updateFilter('status')}>
            <option value="">All statuses</option>
            {options.statuses.map((status) => <option key={status} value={status}>{status}</option>)}
          </select>
        </label>
      </div>
      <ul className="sl-team-list">
        {filteredEmployees.map((person) => (
          <li key={person.id || person.user_id || employeeName(person)}>
            <span className={`sl-status-dot ${/offline|inactive/i.test(person.status || '') ? 'is-offline' : ''}`} />
            <span className="sl-team-person">
              <strong>{employeeName(person)}</strong>
              <small>{person.team || person.team_name || 'Sales & Marketing'} · {person.status || 'Active'}</small>
              <small className="sl-team-location">
                {person.territory || person.territory_name || person.zone_name || 'Area not configured'}
                {' · GPS: '}
                {employeeCoordinates(person) || 'Location unavailable'}
              </small>
            </span>
          </li>
        ))}
        {!filteredEmployees.length && <li className="sl-empty-list">No team members match these filters.</li>}
      </ul>
      <div className="sl-panel-footer">
        Showing {filteredEmployees.length} of {employees.length} team members
      </div>
    </aside>
  );
}
