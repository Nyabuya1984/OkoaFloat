import React, { useEffect, useRef, useState } from 'react';
import { Archive, ArrowLeft, ArrowRight, Check, Clock3, Eye, Phone, Search, Siren, Trash2, UserRound } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { customerCareRequest } from '../services/customerCareApi';
import { isGeneralManagerUser } from '../navigation';
import ClientProfileLookup from './ClientProfileLookup';
import MFloatTableTools, { filterMFloatRows } from './MFloatTableTools';
import SalesDailyReportForm from './SalesDailyReportForm';
import './CustomerCare.css';

const categories = ['Billing', 'Technical', 'Complaint', 'General Inquiry', 'Account', 'Other'];
const statuses = ['Resolved', 'Pending Follow-up', 'Escalated'];
const priorities = ['Low', 'Normal', 'Urgent'];
const callerTypes = [
  ['agent', 'M-Pesa Agent / Dealer'],
  ['sub_agent', 'Sub-Agent'],
  ['sales_rep', 'Okoa Float Sales & Marketing Representative'],
  ['potential_client', 'Potential Client'],
];
const inboundConcerns = [
  ['INFORMATION_INQUIRY', 'Okoa Float service overview'],
  ['REPAYMENT_PERIOD', 'Repayment period'],
  ['ELIGIBILITY', 'Eligibility'],
  ['LIMITS_MIN_MAX', 'Minimum / maximum float amount'],
  ['USAGE_FREQUENCY', 'Usage frequency'],
  ['TRANSFER_CHARGES', 'M-Pesa float transfer charges'],
  ['TRANSACTIONAL_CHARGES', 'Other transactional charges'],
  ['REGISTRATION_DOCS', 'Registration documents'],
  ['LOAN_BALANCE', 'Loan balance inquiry'],
  ['LOAN_LIMIT', 'Loan limit inquiry'],
  ['LOAN_INCREASE_REQUEST', 'Loan limit increase request'],
  ['REGISTRATION_PROCESS', 'Registration process'],
  ['CALLER_READY_TO_REGISTER', 'Caller ready to register'],
  ['RECONCILIATION', 'Payment reconciliation dispute'],
  ['PAYMENT_METHOD', 'Payment method'],
  ['ACCOUNT_STATUS', 'Account / loan status'],
  ['PRODUCT_INFO', 'Product information'],
  ['GENERAL_INQUIRY', 'General inquiry'],
  ['SALES_REG_VERIFICATION', 'Sales registration verification'],
];
const outboundReasons = [
  ['VERIFY_DOCS', 'Verify registration documents'],
  ['VERIFY_REGISTRATION', 'Verify new registration'],
  ['POST_LIMIT_SET', 'Follow-up after limit set'],
  ['POST_LIMIT_INCREASE', 'Follow-up after limit increase'],
  ['LIMIT_STATUS_ACCEPTED', 'Follow-up after limit accepted'],
  ['LIMIT_STATUS_REJECTED', 'Follow-up after limit rejected'],
];
const escalatedConcerns = new Set(['RECONCILIATION', 'LOAN_INCREASE_REQUEST', 'PAYMENT_METHOD']);

const formatDateTime = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
};

const labelizeCustomer = (value) => value
  ? String(value).replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
  : 'Not provided';

function PageHeading({ eyebrow = 'CUSTOMER CARE', title, detail, action }) {
  return (
    <header className="care-page-heading">
      <div>
        <p className="care-eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        {detail && <p className="care-page-description">{detail}</p>}
      </div>
      {action}
    </header>
  );
}

function CareNotice({ error, success }) {
  if (!error && !success) return null;
  return (
    <div className={`care-notice ${error ? 'is-error' : 'is-success'}`} role={error ? 'alert' : 'status'}>
      {error || success}
    </div>
  );
}

function Pagination({ page, pages, onChange }) {
  if (pages <= 1) return null;
  return (
    <div className="care-pagination" aria-label="Pagination">
      <button type="button" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        <ArrowLeft size={15} aria-hidden="true" /> Previous
      </button>
      <span>Page {page} of {pages}</span>
      <button type="button" disabled={page >= pages} onClick={() => onChange(page + 1)}>
        Next <ArrowRight size={15} aria-hidden="true" />
      </button>
    </div>
  );
}

function CareTable({ children, headings, className = '' }) {
  return (
    <div className="care-table-scroll">
      <table className={`care-table ${className}`.trim()}>
        <thead><tr>{headings.map((heading) => <th key={heading}>{heading}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function SearchField({ value, onChange, placeholder = 'Search name or phone number' }) {
  return (
    <label className="care-search">
      <Search size={17} aria-hidden="true" />
      <span className="visually-hidden">Search customers</span>
      <input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} />
    </label>
  );
}

export function CallLogsPage({ currentUser }) {
  const isGeneralManager = isGeneralManagerUser(currentUser);
  const [logs, setLogs] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0 });
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [category, setCategory] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [confirmingResolutionId, setConfirmingResolutionId] = useState(null);
  const [resolvingId, setResolvingId] = useState(null);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ page: String(page), per_page: '25' });
      if (search.trim()) params.set('q', search.trim());
      if (status) params.set('status', status);
      if (category) params.set('category', category);
      setLoading(true);
      customerCareRequest(`/api/customer-care/logs?${params}`)
        .then((payload) => {
          if (!active) return;
          setLogs(payload.data || []);
          setPagination(payload.pagination || { page, pages: 1, total: 0 });
          setError('');
        })
        .catch((loadError) => active && setError(loadError.message))
        .finally(() => active && setLoading(false));
    }, search ? 250 : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [page, search, status, category]);

  const changeFilter = (setter) => (value) => {
    setter(value);
    setPage(1);
  };

  const resolveEscalation = async (log) => {
    setResolvingId(log.id);
    setActionError('');
    setActionMessage('');
    try {
      await customerCareRequest(`/api/calls/${log.id}/resolve-escalation`, {
        method: 'PATCH',
        body: JSON.stringify({}),
      });
      setLogs((items) => items.map((item) => item.id === log.id
        ? { ...item, status: 'Resolved', escalation_resolved: true }
        : item));
      setConfirmingResolutionId(null);
      setActionMessage(`${log.reference_number || `Call #${log.id}`} was marked resolved.`);
    } catch (requestError) {
      setActionError(requestError.message);
    } finally {
      setResolvingId(null);
    }
  };

  const openEscalationCount = logs.filter(
    (log) => log.requires_escalation && !log.escalation_resolved,
  ).length;

  return (
    <section className="care-page">
      <PageHeading
        title="Call logs"
        detail={isGeneralManager
          ? 'Review customer cases, open escalation briefs, and record decisions.'
          : "Search and review your team's phone conversations, outcomes, and next steps."}
        action={!isGeneralManager && <Link className="care-primary-button" to="/dashboard/customer-care/new"><Phone size={16} /> Log a call</Link>}
      />
      {isGeneralManager && (
        <div className="care-gm-call-review">
          <div className="care-gm-call-review-icon"><Siren size={19} /></div>
          <div className="care-gm-call-review-copy">
            <strong>Executive case review</strong>
            <span>{openEscalationCount
              ? `${openEscalationCount} open escalation${openEscalationCount === 1 ? '' : 's'} in the results below ${openEscalationCount === 1 ? 'needs' : 'need'} a decision.`
              : 'No open escalations in the results below.'}</span>
          </div>
          <Link className="care-secondary-button" to="/okia/escalations">Open escalation queue <ArrowRight size={14} /></Link>
        </div>
      )}
      <CareNotice error={error || actionError} success={actionMessage} />
      <div className="care-card">
        <div className="care-filter-row">
          <SearchField value={search} onChange={changeFilter(setSearch)} placeholder="Search customer or phone number" />
          <label className="care-filter">
            <span>Status</span>
            <select value={status} onChange={(event) => changeFilter(setStatus)(event.target.value)}>
              <option value="">All statuses</option>
              {statuses.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          <label className="care-filter">
            <span>Category</span>
            <select value={category} onChange={(event) => changeFilter(setCategory)(event.target.value)}>
              <option value="">All categories</option>
              {categories.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          <span className="care-result-count">{pagination.total} calls</span>
        </div>
        {loading ? <div className="care-state">Loading call logs…</div> : logs.length ? (
          <CareTable headings={[
            'Date / time', 'Customer', 'Phone number', 'Category', 'Call type', 'Priority', 'Status', 'Staff',
            ...(isGeneralManager ? ['GM actions'] : []),
          ]}>
            {logs.map((log) => (
              <tr key={log.id}>
                <td>{isGeneralManager
                  ? formatDateTime(log.created_at)
                  : <Link className="care-table-link" to={`/dashboard/customer-care/logs/${log.id}`}>{formatDateTime(log.created_at)}</Link>}
                </td>
                <td>{isGeneralManager
                  ? log.customer.name
                  : <Link className="care-table-link" to={`/dashboard/customer-care/customers/${log.customer.id}`}>{log.customer.name}</Link>}
                </td>
                <td>{log.customer.phone_number}</td>
                <td>{log.concern_category || log.outbound_reason || log.category}</td>
                <td>{log.call_type}</td>
                <td><span className={`care-badge priority-${log.priority.toLowerCase()}`}>{log.priority}</span></td>
                <td><span className={`care-badge status-${log.status.toLowerCase().replaceAll(' ', '-')}`}>{log.status}</span></td>
                <td>{log.staff_name}</td>
                {isGeneralManager && (
                  <td className="care-gm-log-actions">
                    <Link
                      className="care-secondary-button care-gm-action-button"
                      to={`/dashboard/customer-care/logs/${log.id}`}
                      aria-label={`View call ${log.reference_number || log.id}`}
                    >
                      <Eye size={14} /> View call
                    </Link>
                    <Link
                      className="care-secondary-button care-gm-action-button"
                      to={`/dashboard/customer-care/customers/${log.customer.id}`}
                      aria-label={`View customer profile for ${log.customer.name}`}
                    >
                      <UserRound size={14} /> Customer profile
                    </Link>
                    {log.requires_escalation && log.escalation_id && (
                      <Link
                        className="care-secondary-button care-gm-action-button"
                        to={`/okia/escalations/${log.escalation_id}`}
                        aria-label={`Review escalation ${log.reference_number || log.id}`}
                      >
                        <Siren size={14} /> Review escalation
                      </Link>
                    )}
                    {log.requires_escalation && !log.escalation_resolved && (
                      confirmingResolutionId === log.id ? (
                        <span className="care-gm-resolution-confirm" role="group" aria-label={`Confirm resolution for call ${log.id}`}>
                          <small>Confirm resolving this escalation?</small>
                          <button
                            className="care-primary-button care-gm-action-button"
                            type="button"
                            disabled={resolvingId === log.id}
                            onClick={() => resolveEscalation(log)}
                          >
                            <Check size={14} /> {resolvingId === log.id ? 'Saving…' : 'Confirm resolve'}
                          </button>
                          <button
                            className="care-secondary-button care-gm-action-button"
                            type="button"
                            disabled={resolvingId === log.id}
                            onClick={() => setConfirmingResolutionId(null)}
                          >
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <button
                          className="care-secondary-button care-gm-action-button"
                          type="button"
                          onClick={() => {
                            setActionError('');
                            setActionMessage('');
                            setConfirmingResolutionId(log.id);
                          }}
                          aria-label={`Resolve escalation for ${log.reference_number || log.id}`}
                        >
                          <Check size={14} /> Resolve
                        </button>
                      )
                    )}
                  </td>
                )}
              </tr>
            ))}
          </CareTable>
        ) : <div className="care-state"><Phone size={24} /><strong>No call logs found</strong><span>Try changing the filters or log the first call.</span></div>}
        <Pagination page={pagination.page || page} pages={pagination.pages || 1} onChange={setPage} />
      </div>
    </section>
  );
}

function NewCallLogPage() {
  const navigate = useNavigate();
  const [form, setForm] = useState({
    customer_name: '',
    phone_number: '',
    email: '',
    company: '',
    caller_type: 'agent',
    location: '',
    agent_name: '',
    agent_number: '',
    store_number: '',
    call_type: 'Incoming',
    category: 'General Inquiry',
    concern_category: 'GENERAL_INQUIRY',
    outbound_reason: '',
    priority: 'Normal',
    summary: '',
    status: 'Pending Follow-up',
    follow_up_date: '',
    follow_up_notes: '',
  });
  const [saving, setSaving] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupMessage, setLookupMessage] = useState('');
  const [error, setError] = useState('');
  const [shiftCode, setShiftCode] = useState('');
  const [selectedClientProfile, setSelectedClientProfile] = useState(null);
  const [clientProfileConfirmed, setClientProfileConfirmed] = useState(false);
  const [registrationComplete, setRegistrationComplete] = useState(false);
  const [clientAddedMessage, setClientAddedMessage] = useState('');
  const callSummaryRef = useRef(null);
  const requiresClientRegistration = (
    form.call_type === 'Incoming'
    && form.concern_category === 'CALLER_READY_TO_REGISTER'
  );

  const setField = (field) => (event) => {
    setClientProfileConfirmed(false);
    if (
      (field === 'concern_category' && event.target.value !== 'CALLER_READY_TO_REGISTER')
      || (field === 'call_type' && event.target.value !== 'Incoming')
    ) {
      setRegistrationComplete(false);
      setClientAddedMessage('');
    }
    setForm((value) => ({ ...value, [field]: event.target.value }));
  };
  const requiresAgentDetails = ['agent', 'sub_agent'].includes(form.caller_type);
  const selectedReason = form.call_type === 'Incoming' ? form.concern_category : form.outbound_reason;
  const shouldShowEscalation = form.priority === 'Urgent' || escalatedConcerns.has(selectedReason);

  useEffect(() => {
    let active = true;
    customerCareRequest('/api/shifts/current')
      .then((payload) => {
        if (active) setShiftCode(payload.data?.code || payload.data?.shift_code || '');
      })
      .catch(() => {
        if (active) setShiftCode('');
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!requiresClientRegistration || !registrationComplete || !callSummaryRef.current) return;
    callSummaryRef.current.focus({ preventScroll: true });
    callSummaryRef.current.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }, [registrationComplete, requiresClientRegistration]);

  const lookupCustomer = async () => {
    const phone = form.phone_number.trim();
    if (!phone) return;
    setLookingUp(true);
    setLookupMessage('');
    try {
      const params = new URLSearchParams({ q: phone, per_page: '5' });
      const payload = await customerCareRequest(`/api/customer-care/customers?${params}`);
      const customer = (payload.data || []).find((row) => row.phone_number === phone);
      if (customer) {
        setForm((value) => ({
          ...value,
          customer_name: customer.name,
          email: customer.email || value.email,
          company: customer.company || value.company,
          caller_type: customer.caller_type || value.caller_type,
          location: customer.location || value.location,
          agent_name: customer.agent_name || value.agent_name,
          agent_number: customer.agent_number || value.agent_number,
          store_number: customer.store_number || value.store_number,
        }));
        setLookupMessage('Existing customer profile found. This call will be added to their history.');
      } else {
        setLookupMessage('No profile found. A new customer record will be created with this call.');
      }
    } catch (lookupError) {
      setError(lookupError.message);
    } finally {
      setLookingUp(false);
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    if (selectedClientProfile && !clientProfileConfirmed) {
      setError('Confirm the selected client profile before saving this call.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = await customerCareRequest('/api/customer-care/logs', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          category: form.call_type === 'Incoming' ? form.concern_category : form.outbound_reason,
          concern_category: form.call_type === 'Incoming' ? form.concern_category : null,
          outbound_reason: form.call_type === 'Outgoing' ? form.outbound_reason : null,
          call_started_at: new Date().toISOString(),
        }),
      });
      navigate(`/dashboard/customer-care/logs/${payload.data.id}`);
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  const confirmClientProfile = (match) => {
    const normalizedCategory = String(match.category || '').toLowerCase();
    setForm((value) => ({
      ...value,
      customer_name: match.agent_name || value.customer_name,
      phone_number: match.phone_number || value.phone_number,
      company: match.agent_name || value.company,
      caller_type: normalizedCategory.includes('sub') ? 'sub_agent' : 'agent',
      location: match.business_location || value.location,
      agent_name: match.agent_name || value.agent_name,
      agent_number: match.agent_number || value.agent_number,
      store_number: match.store_number || value.store_number,
    }));
    setSelectedClientProfile(match);
    setClientProfileConfirmed(true);
    setError('');
  };

  return (
    <section className="care-page">
      <PageHeading
        title="Log a phone call"
        detail="Capture the customer's details and conversation while the call is fresh."
        action={<Link className="care-secondary-button" to="/dashboard/customer-care/logs"><ArrowLeft size={16} /> All call logs</Link>}
      />
      <CareNotice error={error} />
      <form className="care-card care-form" onSubmit={submit}>
        <div className="care-form-section">
          <div className="care-section-title"><span className="care-step">01</span><div><h2>Customer details</h2><p>Enter the caller's phone number to find an existing profile.</p></div></div>
          <ClientProfileLookup onConfirm={confirmClientProfile} />
          <div className="care-form-grid">
            <label className="care-field"><span>Caller type <b>*</b></span><select required value={form.caller_type} onChange={setField('caller_type')}>{callerTypes.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
            <label className="care-field">
              <span>Phone number <b>*</b></span>
              <div className="care-phone-control">
                <input required maxLength="40" value={form.phone_number} onChange={setField('phone_number')} placeholder="+254 700 000 000" autoComplete="tel" />
                <button type="button" onClick={lookupCustomer} disabled={!form.phone_number.trim() || lookingUp}>{lookingUp ? 'Looking…' : 'Look up'}</button>
              </div>
              {lookupMessage && <small className="care-help">{lookupMessage}</small>}
            </label>
            <label className="care-field"><span>Customer name <b>*</b></span><input required maxLength="160" value={form.customer_name} onChange={setField('customer_name')} placeholder="Full name" autoComplete="name" /></label>
            <label className="care-field"><span>Email address</span><input type="email" maxLength="255" value={form.email} onChange={setField('email')} placeholder="name@example.com" autoComplete="email" /></label>
            <label className="care-field"><span>Company</span><input maxLength="160" value={form.company} onChange={setField('company')} placeholder="Company or organization" /></label>
            {requiresAgentDetails && (
              <>
                <label className="care-field"><span>Location <b>*</b></span><input required maxLength="160" value={form.location} onChange={setField('location')} placeholder="Town, area, or market" /></label>
                <label className="care-field"><span>Agent name <b>*</b></span><input required maxLength="160" value={form.agent_name} onChange={setField('agent_name')} placeholder="Registered agent name" /></label>
                <label className="care-field"><span>Agent number <b>*</b></span><input required maxLength="40" value={form.agent_number} onChange={setField('agent_number')} placeholder="M-Pesa agent number" /></label>
                <label className="care-field"><span>Store number <b>*</b></span><input required maxLength="40" value={form.store_number} onChange={setField('store_number')} placeholder="M-Pesa store number" /></label>
              </>
            )}
          </div>
        </div>
        <div className="care-form-section">
          <div className="care-section-title"><span className="care-step">02</span><div><h2>Call details</h2><p>Record the reason for the call and the outcome.</p></div></div>
          <div className="care-form-grid care-form-grid-three">
            <label className="care-field"><span>Call type <b>*</b></span><select value={form.call_type} onChange={setField('call_type')}><option>Incoming</option><option>Outgoing</option></select></label>
            {form.call_type === 'Incoming' ? (
              <label className="care-field"><span>Concern category <b>*</b></span><select required value={form.concern_category} onChange={setField('concern_category')}>{inboundConcerns.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
            ) : (
              <label className="care-field"><span>Outbound reason <b>*</b></span><select required value={form.outbound_reason} onChange={setField('outbound_reason')}><option value="">Choose a reason</option>{outboundReasons.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
            )}
            <label className="care-field"><span>Priority <b>*</b></span><select value={form.priority} onChange={setField('priority')}>{priorities.map((item) => <option key={item}>{item}</option>)}</select></label>
            <label className="care-field"><span>Status <b>*</b></span><select value={form.status} onChange={setField('status')}>{statuses.map((item) => <option key={item}>{item}</option>)}</select></label>
            <div className="care-call-context"><span className="care-shift-chip">Shift {shiftCode || '…'}</span><small>Shift is assigned by the server using the call start time in Africa/Nairobi.</small></div>
            {shouldShowEscalation && <div className="care-escalation-alert" role="status">⚠ This concern will be escalated to {form.concern_category === 'RECONCILIATION' ? 'IT Support and the General Manager' : 'the General Manager'}.</div>}
            {(!requiresClientRegistration || registrationComplete) && <>
            <label className="care-field care-field-wide"><span>Call summary <b>*</b></span><textarea ref={callSummaryRef} required maxLength="10000" rows="5" value={form.summary} onChange={setField('summary')} placeholder="What did the customer call about? What was discussed or agreed?" /><small className="care-help">Include enough detail so another team member can pick up the conversation.</small></label>
            </>}
          </div>
        </div>
        {(!requiresClientRegistration || registrationComplete) && <>
        <div className="care-form-section care-followup-form">
          <div className="care-section-title"><span className="care-step">03</span><div><h2>Follow-up <span className="care-optional">Optional</span></h2><p>Schedule a callback or action for yourself.</p></div></div>
          <div className="care-form-grid">
            <label className="care-field"><span>Follow-up date</span><input type="date" value={form.follow_up_date} onChange={setField('follow_up_date')} /></label>
            <label className="care-field"><span>Follow-up notes</span><input maxLength="5000" value={form.follow_up_notes} onChange={setField('follow_up_notes')} placeholder="What needs to happen next?" /></label>
          </div>
        </div>
        <div className="care-form-actions">
          <Link className="care-secondary-button" to="/dashboard/customer-care/logs">Cancel</Link>
          <button className="care-primary-button" type="submit" disabled={saving || lookingUp}>{saving ? 'Saving call…' : 'Save call log'}</button>
        </div>
        </>}
      </form>
      {requiresClientRegistration && !registrationComplete && (
        <div className="care-client-registration-workflow">
          <SalesDailyReportForm
            initialStatus="ready_to_register"
            draftStorageKey="okoa_customer_care_new_client_draft"
            submitButtonLabel="Submit"
            headingTitle="Register A Client"
            showHeadingEyebrow={false}
            showHeadingSubtitle={false}
            onSubmitted={() => {
              setRegistrationComplete(true);
              setClientAddedMessage('Client registration submitted. Complete and save the Customer Care call log below.');
            }}
          />
        </div>
      )}
      {requiresClientRegistration && registrationComplete && (
        <CareNotice success={clientAddedMessage} />
      )}
    </section>
  );
}

const defaultCustomerSmsMessage = 'Hello {{customer_name}}, thank you for being an Okoa Float client. For help, contact Customer Care (24/7): +254 703 777 555 | info@okoafloat.com | www.okoafloat.com.';

function CustomerCareSmsComposer({ customerIds, onClose }) {
  const [message, setMessage] = useState(defaultCustomerSmsMessage);
  const [preview, setPreview] = useState(null);
  const [campaign, setCampaign] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const campaignId = campaign?.id;
  const campaignStatus = campaign?.status;

  useEffect(() => {
    if (!campaignId || !['QUEUED', 'PROCESSING'].includes(campaignStatus)) return undefined;
    let active = true;
    const refresh = () => {
      customerCareRequest(`/api/customer-care/customers/sms-campaigns/${campaignId}`)
        .then((payload) => active && setCampaign(payload.data))
        .catch((loadError) => active && setError(loadError.message));
    };
    const timer = window.setInterval(refresh, 3000);
    refresh();
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [campaignId, campaignStatus]);

  const reviewMessage = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const payload = await customerCareRequest('/api/customer-care/customers/sms-preview', {
        method: 'POST',
        body: JSON.stringify({ customer_ids: customerIds, message_template: message }),
      });
      setPreview(payload.data);
    } catch (requestError) {
      setError(requestError.message);
      setPreview(null);
    } finally {
      setBusy(false);
    }
  };

  const sendMessages = async () => {
    if (!preview?.recipient_count) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const payload = await customerCareRequest('/api/customer-care/customers/sms-campaigns', {
        method: 'POST',
        body: JSON.stringify({ customer_ids: customerIds, message_template: message }),
      });
      setCampaign(payload.data);
      setPreview(null);
      setNotice(`SMS campaign queued for ${payload.data.recipient_count} opted-in client${payload.data.recipient_count === 1 ? '' : 's'}.`);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="care-sms-backdrop" role="presentation">
      <section className="care-sms-dialog" role="dialog" aria-modal="true" aria-labelledby="care-sms-title">
        <header className="care-sms-dialog-heading">
          <div><p className="care-eyebrow">CUSTOMER CARE · BULK SMS</p><h2 id="care-sms-title">Review and send SMS</h2><span>{customerIds.length} selected client{customerIds.length === 1 ? '' : 's'}</span></div>
          <button type="button" className="care-secondary-button" onClick={onClose} disabled={busy}>Close</button>
        </header>
        {error && <CareNotice error={error} />}
        {notice && <CareNotice success={notice} />}
        {!campaign && (
          <>
            <label className="care-field">
              <span>Message</span>
              <textarea
                rows="5"
                maxLength="1000"
                value={message}
                onChange={(event) => {
                  setMessage(event.target.value);
                  setPreview(null);
                }}
                aria-label="Customer Care SMS message"
              />
            </label>
            <p className="care-sms-hint">Placeholders: {'{{customer_name}}'}, {'{{customer_id}}'}, {'{{customer_phone}}'}. Only clients with SMS consent and a valid phone are eligible.</p>
            <div className="care-sms-actions">
              <button type="button" className="care-secondary-button" onClick={reviewMessage} disabled={busy || !message.trim()}>
                {busy ? 'Reviewing…' : 'Review messages'}
              </button>
            </div>
            {preview && (
              <section className="care-sms-preview" aria-label="SMS message review">
                <strong>{preview.recipient_count} eligible · {preview.skipped_count} skipped</strong>
                {preview.previews.map((item) => (
                  <article key={item.customer_id}>
                    <b>{item.name} · {item.phone}</b>
                    <p>{item.message}</p>
                  </article>
                ))}
                {preview.recipient_count > preview.previews.length && <span>Showing {preview.previews.length} of {preview.recipient_count} personalized messages.</span>}
                {preview.skipped?.map((item) => (
                  <span className="care-sms-skipped" key={item.customer_id}>{item.name}: {item.reason}</span>
                ))}
                <button type="button" className="care-primary-button" onClick={sendMessages} disabled={busy || !preview.recipient_count}>
                  {busy ? 'Sending…' : `Send SMS to ${preview.recipient_count} clients`}
                </button>
              </section>
            )}
          </>
        )}
        {campaign && (
          <section className="care-sms-campaign-status" aria-label="SMS campaign delivery status">
            <strong>{campaign.status} · {campaign.recipient_count} recipients · {campaign.sent_count} sent · {campaign.failed_count} failed</strong>
            <div className="care-sms-preview">
              {(campaign.recipients || []).map((recipient) => (
                <article key={recipient.id}>
                  <b>{recipient.name} · {recipient.phone} · {recipient.status}</b>
                  <p>{recipient.message}</p>
                  {recipient.last_error && <span className="care-sms-skipped">{recipient.last_error}</span>}
                </article>
              ))}
            </div>
          </section>
        )}
      </section>
    </div>
  );
}

const customerSegmentColumns = [
  { label: 'Name', value: (segment) => segment.name },
  { label: 'Description', value: (segment) => segment.description },
  { label: 'Rules', value: (segment) => segment.rules },
  { label: 'Recipients', value: (segment) => segment.recipient_count },
  { label: 'Updated', value: (segment) => segment.updated_at },
];

const customerDirectoryColumns = [
  { label: 'Customer ID', value: (customer) => customer.id },
  { label: 'Name', value: (customer) => customer.name },
  { label: 'Phone number', value: (customer) => customer.phone_number },
  { label: 'Alternative phone', value: (customer) => customer.alternative_phone },
  { label: 'Email', value: (customer) => customer.email },
  { label: 'Company', value: (customer) => customer.company },
  { label: 'Caller type', value: (customer) => customer.caller_type },
  { label: 'Category', value: (customer) => customer.customer_category },
  { label: 'Status', value: (customer) => customer.customer_status },
  { label: 'Location', value: (customer) => customer.location },
  { label: 'Agent name', value: (customer) => customer.agent_name },
  { label: 'Agent number', value: (customer) => customer.agent_number },
  { label: 'Store number', value: (customer) => customer.store_number },
  { label: 'Tags', value: (customer) => customer.customer_tags },
  { label: 'SMS consent', value: (customer) => customer.messaging_consent },
];

const emptyCustomerForm = () => ({
  id: null,
  name: '',
  phone_number: '',
  alternative_phone: '',
  email: '',
  company: '',
  caller_type: '',
  customer_category: '',
  customer_status: 'Active',
  location: '',
  agent_name: '',
  agent_number: '',
  store_number: '',
  customer_tags: '',
});

function CustomerCareSegmentsPanel({ onMessageRecipients }) {
  const [segments, setSegments] = useState([]);
  const [search, setSearch] = useState('');
  const [form, setForm] = useState({
    id: null,
    name: '',
    description: '',
    customer_status: 'Active',
    caller_type: '',
    category: '',
    location: '',
    messaging_consent: 'true',
    tags: '',
  });
  const [recipients, setRecipients] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadSegments = async () => {
    setLoading(true);
    try {
      const payload = await customerCareRequest('/api/customer-care/segments');
      setSegments(payload.data || []);
      setError('');
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadSegments(); }, []);

  const resetForm = () => setForm({
    id: null,
    name: '',
    description: '',
    customer_status: 'Active',
    caller_type: '',
    category: '',
    location: '',
    messaging_consent: 'true',
    tags: '',
  });

  const saveSegment = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    const rules = {
      customer_status: form.customer_status || null,
      caller_type: form.caller_type || null,
      category: form.category || null,
      location: form.location || null,
      messaging_consent: form.messaging_consent === 'any'
        ? null
        : form.messaging_consent === 'true',
      tags: form.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
    };
    try {
      const editing = Boolean(form.id);
      await customerCareRequest(
        editing
          ? `/api/customer-care/segments/${form.id}`
          : '/api/customer-care/segments',
        {
          method: editing ? 'PATCH' : 'POST',
          body: JSON.stringify({ name: form.name, description: form.description, rules }),
        },
      );
      resetForm();
      setNotice(editing ? 'Customer segment updated.' : 'Customer segment saved.');
      await loadSegments();
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  const importSegments = async (rows) => {
    const payload = await customerCareRequest('/api/customer-care/segments/import', {
      method: 'POST',
      body: JSON.stringify({ rows }),
    });
    await loadSegments();
    const result = payload.data || {};
    setNotice(`${result.imported || 0} segments imported; ${result.errors?.length || 0} rows need attention.`);
    if (result.errors?.length) {
      setError(result.errors.slice(0, 3).map((item) => `Row ${item.row}: ${item.message}`).join(' '));
    }
  };

  const deleteSegment = async (segment) => {
    if (!window.confirm(`Delete the "${segment.name}" segment?`)) return;
    setError('');
    try {
      await customerCareRequest(`/api/customer-care/segments/${segment.id}`, { method: 'DELETE' });
      setSegments((items) => items.filter((item) => item.id !== segment.id));
      if (recipients?.segmentId === segment.id) setRecipients(null);
      setNotice('Customer segment deleted.');
    } catch (deleteError) {
      setError(deleteError.message);
    }
  };

  const previewRecipients = async (segment) => {
    setError('');
    setRecipients(null);
    try {
      const payload = await customerCareRequest(
        `/api/customer-care/segments/${segment.id}/recipients`,
      );
      setRecipients({ segmentId: segment.id, data: payload.data || [] });
    } catch (previewError) {
      setError(previewError.message);
    }
  };

  const visibleSegments = segments.filter((segment) => (
    `${segment.name} ${segment.description || ''}`.toLowerCase().includes(search.toLowerCase())
  ));
  const activeSegment = segments.find((segment) => segment.id === form.id);

  return (
    <div className="care-crm-workspace">
      <CareNotice error={error} success={notice} />
      <div className="care-crm-layout">
        <form className="care-card care-form care-crm-editor" onSubmit={saveSegment}>
          <div className="care-section-title"><div><p className="care-eyebrow">AUDIENCE BUILDER</p><h2>{activeSegment ? 'Edit saved segment' : 'Create customer segment'}</h2></div></div>
          <label className="care-field"><span>Segment name</span><input value={form.name} maxLength="160" onChange={(event) => setForm((value) => ({ ...value, name: event.target.value }))} required /></label>
          <label className="care-field"><span>Description</span><input value={form.description} maxLength="500" onChange={(event) => setForm((value) => ({ ...value, description: event.target.value }))} /></label>
          <div className="care-form-grid">
            <label className="care-field"><span>Customer status</span><select value={form.customer_status} onChange={(event) => setForm((value) => ({ ...value, customer_status: event.target.value }))}><option value="">Any status</option><option>Active</option><option>Inactive</option></select></label>
            <label className="care-field"><span>Caller type</span><select value={form.caller_type} onChange={(event) => setForm((value) => ({ ...value, caller_type: event.target.value }))}><option value="">Any caller type</option>{callerTypes.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
            <label className="care-field"><span>Concern category</span><input value={form.category} onChange={(event) => setForm((value) => ({ ...value, category: event.target.value }))} placeholder="Optional" /></label>
            <label className="care-field"><span>Location</span><input value={form.location} onChange={(event) => setForm((value) => ({ ...value, location: event.target.value }))} placeholder="Any location" /></label>
          </div>
          <label className="care-field"><span>SMS consent</span><select value={form.messaging_consent} onChange={(event) => setForm((value) => ({ ...value, messaging_consent: event.target.value }))}><option value="true">Opted in only</option><option value="false">Opted out only</option><option value="any">Any consent status</option></select></label>
          <label className="care-field"><span>Tags (comma separated)</span><input value={form.tags} onChange={(event) => setForm((value) => ({ ...value, tags: event.target.value }))} placeholder="e.g. reconciliation, follow-up" /></label>
          <div className="care-form-actions">
            {activeSegment && <button className="care-secondary-button" type="button" onClick={resetForm}>Cancel edit</button>}
            <button className="care-primary-button" type="submit" disabled={saving}>{saving ? 'Saving…' : activeSegment ? 'Save segment' : 'Create segment'}</button>
          </div>
        </form>

        <section className="care-card care-crm-list">
          <div className="care-filter-row">
            <span className="care-result-count">{segments.length} segments</span>
          </div>
          <MFloatTableTools
            tableName="Customer Care segments"
            rows={visibleSegments}
            columns={customerSegmentColumns}
            searchValue={search}
            onSearch={setSearch}
            onImportRows={importSegments}
            onError={(importError) => setError(importError.message)}
            importConfig={{
              templateColumns: [
                { label: 'name', key: 'name' },
                { label: 'description', key: 'description' },
                { label: 'customer_status', key: 'customer_status' },
                { label: 'caller_type', key: 'caller_type' },
                { label: 'category', key: 'category' },
                { label: 'location', key: 'location' },
                { label: 'messaging_consent', key: 'messaging_consent' },
                { label: 'tags', key: 'tags' },
              ],
              templateRow: {
                name: '',
                description: '',
                customer_status: 'Active',
                caller_type: '',
                category: '',
                location: '',
                messaging_consent: 'true',
                tags: '',
              },
            }}
          />
          {loading ? <div className="care-state">Loading saved segments…</div> : visibleSegments.length ? (
            <div className="care-segment-list">
              {visibleSegments.map((segment) => (
                <article className="care-segment-card" key={segment.id}>
                  <div><strong>{segment.name}</strong><p>{segment.description || 'No description'}</p><span>{segment.recipient_count} matching customers</span></div>
                  <div className="care-segment-actions">
                    <button className="care-secondary-button" type="button" onClick={() => previewRecipients(segment)}>Preview</button>
                    <button className="care-secondary-button" type="button" onClick={() => setForm({
                      id: segment.id,
                      name: segment.name,
                      description: segment.description || '',
                      customer_status: segment.rules?.customer_status || '',
                      caller_type: segment.rules?.caller_type || '',
                      category: segment.rules?.category || '',
                      location: segment.rules?.location || '',
                      messaging_consent: segment.rules?.messaging_consent === null
                        || segment.rules?.messaging_consent === undefined
                        ? 'any'
                        : String(segment.rules.messaging_consent),
                      tags: (segment.rules?.tags || []).join(', '),
                    })}>Edit</button>
                    <button className="care-secondary-button" type="button" onClick={() => deleteSegment(segment)}>Delete</button>
                  </div>
                </article>
              ))}
            </div>
          ) : <div className="care-state">{segments.length ? 'No segments match this search.' : 'No saved segments yet.'}</div>}
          {recipients && (
            <section className="care-segment-preview">
              <div className="care-section-title"><h3>Segment recipients</h3><span>{recipients.data.length} customers</span></div>
              {recipients.data.length ? (
                <>
                  <CareTable headings={['Customer', 'Phone', 'Status', 'SMS consent']}>
                    {recipients.data.slice(0, 20).map((customer) => (
                      <tr key={customer.id}><td>{customer.name}</td><td>{customer.phone_number}</td><td>{customer.customer_status || 'Active'}</td><td>{customer.messaging_consent ? 'Opted in' : 'Opted out'}</td></tr>
                    ))}
                  </CareTable>
                  {recipients.data.length > 20 && <p className="care-sms-hint">Showing 20 of {recipients.data.length} matching customers.</p>}
                  <button
                    className="care-primary-button"
                    type="button"
                    disabled={recipients.data.length > 500}
                    onClick={() => onMessageRecipients(recipients.data.map((customer) => customer.id))}
                  >
                    {recipients.data.length > 500 ? 'More than 500 recipients' : 'Review SMS for this segment'}
                  </button>
                </>
              ) : <p className="care-state">No customers match this segment.</p>}
            </section>
          )}
        </section>
      </div>
    </div>
  );
}

const customerCareTemplateColumns = [
  { label: 'Name', value: (template) => template.name },
  { label: 'Channel', value: (template) => template.channel },
  { label: 'Message', value: (template) => template.body },
  { label: 'Updated', value: (template) => template.updated_at },
];

function CustomerCareTemplatesPanel() {
  const [templates, setTemplates] = useState([]);
  const [form, setForm] = useState({ id: null, name: '', body: '' });
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadTemplates = async () => {
    setLoading(true);
    try {
      const payload = await customerCareRequest('/api/customer-care/templates');
      setTemplates(payload.data || []);
      setError('');
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadTemplates(); }, []);

  const saveTemplate = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    const editing = Boolean(form.id);
    try {
      await customerCareRequest(
        editing ? `/api/customer-care/templates/${form.id}` : '/api/customer-care/templates',
        {
          method: editing ? 'PATCH' : 'POST',
          body: JSON.stringify({ name: form.name, body: form.body, channel: 'SMS' }),
        },
      );
      setForm({ id: null, name: '', body: '' });
      setNotice(editing ? 'SMS template updated.' : 'SMS template saved.');
      await loadTemplates();
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  const importTemplates = async (rows) => {
    const payload = await customerCareRequest('/api/customer-care/templates/import', {
      method: 'POST',
      body: JSON.stringify({ rows }),
    });
    const result = payload.data || {};
    setNotice(`${result.imported || 0} templates imported; ${result.errors?.length || 0} rows need attention.`);
    if (result.errors?.length) {
      setError(result.errors.slice(0, 3).map((item) => `Row ${item.row}: ${item.message}`).join(' '));
    }
    await loadTemplates();
  };

  const deleteTemplate = async (template) => {
    if (!window.confirm(`Delete the "${template.name}" template?`)) return;
    setError('');
    try {
      await customerCareRequest(`/api/customer-care/templates/${template.id}`, { method: 'DELETE' });
      setTemplates((items) => items.filter((item) => item.id !== template.id));
      setNotice('SMS template deleted.');
    } catch (deleteError) {
      setError(deleteError.message);
    }
  };

  const visibleTemplates = templates.filter((template) => (
    `${template.name} ${template.body}`.toLowerCase().includes(search.toLowerCase())
  ));

  return (
    <div className="care-crm-workspace">
      <CareNotice error={error} success={notice} />
      <div className="care-crm-layout">
        <form className="care-card care-form care-crm-editor" onSubmit={saveTemplate}>
          <div className="care-section-title"><div><p className="care-eyebrow">SMS TEMPLATE</p><h2>{form.id ? 'Edit template' : 'Create reusable message'}</h2></div></div>
          <label className="care-field"><span>Template name</span><input value={form.name} maxLength="160" onChange={(event) => setForm((value) => ({ ...value, name: event.target.value }))} required /></label>
          <label className="care-field"><span>Message</span><textarea rows="6" maxLength="1000" value={form.body} onChange={(event) => setForm((value) => ({ ...value, body: event.target.value }))} required /></label>
          <p className="care-sms-hint">Placeholders: {'{{customer_name}}'}, {'{{customer_id}}'}, {'{{customer_phone}}'}</p>
          <div className="care-form-actions">
            {form.id && <button className="care-secondary-button" type="button" onClick={() => setForm({ id: null, name: '', body: '' })}>Cancel edit</button>}
            <button className="care-primary-button" type="submit" disabled={saving}>{saving ? 'Saving…' : form.id ? 'Save template' : 'Create template'}</button>
          </div>
        </form>
        <section className="care-card care-crm-list">
          <div className="care-filter-row"><span className="care-result-count">{templates.length} templates</span></div>
          <MFloatTableTools
            tableName="Customer Care templates"
            rows={visibleTemplates}
            columns={customerCareTemplateColumns}
            searchValue={search}
            onSearch={setSearch}
            onImportRows={importTemplates}
            onError={(importError) => setError(importError.message)}
            importConfig={{
              templateColumns: [
                { label: 'name', key: 'name' },
                { label: 'channel', key: 'channel' },
                { label: 'body', key: 'body' },
              ],
              templateRow: { name: '', channel: 'SMS', body: '' },
            }}
          />
          {loading ? <div className="care-state">Loading SMS templates…</div> : visibleTemplates.length ? (
            <div className="care-segment-list">
              {visibleTemplates.map((template) => (
                <article className="care-segment-card" key={template.id}>
                  <div><strong>{template.name}</strong><p>{template.body}</p><span>SMS · updated {formatDateTime(template.updated_at)}</span></div>
                  <div className="care-segment-actions">
                    <button className="care-secondary-button" type="button" onClick={() => setForm({ id: template.id, name: template.name, body: template.body })}>Edit</button>
                    <button className="care-secondary-button" type="button" onClick={() => deleteTemplate(template)}>Delete</button>
                  </div>
                </article>
              ))}
            </div>
          ) : <div className="care-state">{templates.length ? 'No templates match this search.' : 'No SMS templates saved yet.'}</div>}
        </section>
      </div>
    </div>
  );
}

function CustomerCareCampaignsPanel() {
  const [campaigns, setCampaigns] = useState([]);
  const [segments, setSegments] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [form, setForm] = useState({
    name: '',
    message_template: defaultCustomerSmsMessage,
    segment_id: '',
    recipient_ids: '',
    scheduled_at: '',
  });
  const [preview, setPreview] = useState(null);
  const [deliveries, setDeliveries] = useState(null);
  const [campaignSearch, setCampaignSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadWorkspace = async () => {
    setLoading(true);
    try {
      const [campaignPayload, segmentPayload, templatePayload] = await Promise.all([
        customerCareRequest('/api/customer-care/campaigns'),
        customerCareRequest('/api/customer-care/segments'),
        customerCareRequest('/api/customer-care/templates'),
      ]);
      setCampaigns(campaignPayload.data || []);
      setSegments(segmentPayload.data || []);
      setTemplates(templatePayload.data || []);
      setError('');
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadWorkspace(); }, []);

  const selectedIds = form.recipient_ids
    ? form.recipient_ids.split(',').map((id) => id.trim()).filter(Boolean)
    : [];
  const visibleCampaigns = campaigns.filter((campaign) => (
    `${campaign.name} ${campaign.status} ${campaign.message_template}`.toLowerCase().includes(campaignSearch.toLowerCase())
  ));

  const previewCampaign = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    setPreview(null);
    try {
      const draft = await customerCareRequest('/api/customer-care/campaigns', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          message_template: form.message_template,
          segment_id: form.segment_id ? Number(form.segment_id) : null,
          recipient_ids: selectedIds,
        }),
      });
      const result = await customerCareRequest(`/api/customer-care/campaigns/${draft.data.id}/preview`, {
        method: 'POST',
        body: JSON.stringify({ recipient_ids: selectedIds }),
      });
      setPreview({ campaignId: draft.data.id, ...result.data });
    } catch (previewError) {
      setError(previewError.message);
    } finally {
      setSaving(false);
    }
  };

  const confirmCampaign = async () => {
    if (!preview?.campaignId) return;
    setSaving(true);
    setError('');
    try {
      const result = await customerCareRequest(`/api/customer-care/campaigns/${preview.campaignId}/confirm`, {
        method: 'POST',
        body: JSON.stringify({ recipient_ids: selectedIds, scheduled_at: form.scheduled_at || null }),
      });
      setCampaigns((items) => [result.data, ...items.filter((item) => item.id !== result.data.id)]);
      setPreview(null);
      setForm({
        name: '',
        message_template: defaultCustomerSmsMessage,
        segment_id: '',
        recipient_ids: '',
        scheduled_at: '',
      });
      setNotice(form.scheduled_at ? 'Campaign scheduled.' : 'Campaign confirmed and queued.');
    } catch (confirmError) {
      setError(confirmError.message);
    } finally {
      setSaving(false);
    }
  };

  const campaignAction = async (campaign, action) => {
    if (action === 'cancel' && !window.confirm(`Cancel the "${campaign.name}" campaign?`)) return;
    setError('');
    try {
      const result = await customerCareRequest(`/api/customer-care/campaigns/${campaign.id}/${action}`, {
        method: 'POST',
        body: action === 'cancel' ? JSON.stringify({ reason: 'Cancelled by Customer Care staff' }) : undefined,
      });
      setCampaigns((items) => items.map((item) => item.id === campaign.id ? result.data : item));
      setNotice(`Campaign ${action === 'pause' ? 'paused' : 'cancelled'}.`);
    } catch (actionError) {
      setError(actionError.message);
    }
  };

  const loadDeliveries = async (campaign) => {
    setError('');
    try {
      const result = await customerCareRequest(`/api/customer-care/campaigns/${campaign.id}/deliveries`);
      setDeliveries({ campaignName: campaign.name, data: result.data || [] });
    } catch (deliveryError) {
      setError(deliveryError.message);
    }
  };

  const importCampaigns = async (rows) => {
    const payload = await customerCareRequest('/api/customer-care/campaigns/import', {
      method: 'POST',
      body: JSON.stringify({ rows }),
    });
    const result = payload.data || {};
    setNotice(`${result.imported || 0} campaign drafts imported; ${result.errors?.length || 0} rows need attention.`);
    if (result.errors?.length) {
      setError(result.errors.slice(0, 3).map((item) => `Row ${item.row}: ${item.message}`).join(' '));
    }
    await loadWorkspace();
  };

  return (
    <div className="care-crm-workspace">
      <CareNotice error={error} success={notice} />
      <div className="care-crm-layout care-campaign-layout">
        <section className="care-card care-form care-crm-editor">
          <div className="care-section-title"><div><p className="care-eyebrow">BULK MESSAGING</p><h2>Create campaign</h2></div></div>
          <form className="care-campaign-form" onSubmit={previewCampaign}>
            <label className="care-field"><span>Campaign name</span><input value={form.name} maxLength="160" onChange={(event) => setForm((value) => ({ ...value, name: event.target.value }))} required /></label>
            <label className="care-field"><span>Saved template</span><select value="" onChange={(event) => {
              const template = templates.find((item) => String(item.id) === event.target.value);
              if (template) setForm((value) => ({ ...value, message_template: template.body }));
            }}><option value="">Choose template</option>{templates.map((template) => <option value={template.id} key={template.id}>{template.name}</option>)}</select></label>
            <label className="care-field"><span>Message</span><textarea rows="5" maxLength="1000" value={form.message_template} onChange={(event) => setForm((value) => ({ ...value, message_template: event.target.value }))} required /></label>
            <label className="care-field"><span>Saved segment</span><select value={form.segment_id} onChange={(event) => setForm((value) => ({ ...value, segment_id: event.target.value, recipient_ids: '' }))}><option value="">Select a saved segment</option>{segments.map((segment) => <option value={segment.id} key={segment.id}>{segment.name} ({segment.recipient_count})</option>)}</select></label>
            <label className="care-field"><span>Specific customer IDs</span><input value={form.recipient_ids} onChange={(event) => setForm((value) => ({ ...value, recipient_ids: event.target.value, segment_id: '' }))} placeholder="Comma-separated customer IDs" /></label>
            <label className="care-field"><span>Schedule (Africa/Nairobi time)</span><input type="datetime-local" value={form.scheduled_at} onChange={(event) => setForm((value) => ({ ...value, scheduled_at: event.target.value }))} /></label>
            <button className="care-primary-button" type="submit" disabled={saving}>{saving ? 'Preparing preview…' : 'Preview and select recipients'}</button>
          </form>
          {preview && (
            <section className="care-campaign-preview" aria-label="Customer Care campaign preview">
              <strong>{preview.recipient_count} eligible · {preview.skipped_count || 0} skipped · {preview.estimated_sms_segments || 0} SMS segments</strong>
              {(preview.previews || []).map((item) => <article key={item.customer_id}><b>{item.name} · {item.phone}</b><p>{item.message}</p></article>)}
              {preview.previews?.length < preview.recipient_count && <span>Showing {preview.previews.length} of {preview.recipient_count} personalized messages.</span>}
              <button className="care-primary-button" type="button" onClick={confirmCampaign} disabled={saving || !preview.recipient_count}>{saving ? 'Confirming…' : form.scheduled_at ? 'Schedule campaign' : 'Confirm and send now'}</button>
            </section>
          )}
        </section>
        <section className="care-card care-crm-list">
          <div className="care-filter-row"><span>SMS campaign history</span><span className="care-result-count">{campaigns.length} campaigns</span></div>
          <MFloatTableTools
            tableName="Customer Care campaigns"
            rows={visibleCampaigns}
            columns={[
              { label: 'Name', value: (campaign) => campaign.name },
              { label: 'Status', value: (campaign) => campaign.status },
              { label: 'Recipients', value: (campaign) => campaign.recipient_count },
              { label: 'Sent', value: (campaign) => campaign.sent_count },
              { label: 'Failed', value: (campaign) => campaign.failed_count },
              { label: 'Scheduled', value: (campaign) => campaign.scheduled_at },
              { label: 'Message', value: (campaign) => campaign.message_template },
            ]}
            searchValue={campaignSearch}
            onSearch={setCampaignSearch}
            onImportRows={importCampaigns}
            onError={(importError) => setError(importError.message)}
            importConfig={{
              templateColumns: [
                { label: 'name', key: 'name' },
                { label: 'message_template', key: 'message_template' },
                { label: 'segment_id', key: 'segment_id' },
              ],
              templateRow: { name: '', message_template: '', segment_id: '' },
            }}
          />
          {loading ? <div className="care-state">Loading campaign history…</div> : visibleCampaigns.length ? (
            <div className="care-segment-list">
              {visibleCampaigns.map((campaign) => (
                <article className="care-segment-card" key={campaign.id}>
                  <div><strong>{campaign.name}</strong><p>{campaign.status} · {campaign.recipient_count} recipients · {campaign.sent_count} sent · {campaign.failed_count} failed</p><span>{campaign.scheduled_at ? `Scheduled ${formatDateTime(campaign.scheduled_at)}` : `Created ${formatDateTime(campaign.created_at)}`}</span></div>
                  <div className="care-segment-actions">
                    {['SCHEDULED', 'QUEUED', 'PROCESSING'].includes(campaign.status) && <button className="care-secondary-button" type="button" onClick={() => campaignAction(campaign, 'pause')}>Pause</button>}
                    {!['COMPLETED', 'FAILED', 'PARTIALLY_COMPLETED', 'CANCELLED'].includes(campaign.status) && <button className="care-secondary-button" type="button" onClick={() => campaignAction(campaign, 'cancel')}>Cancel</button>}
                    <button className="care-secondary-button" type="button" onClick={() => loadDeliveries(campaign)}>Delivery details</button>
                  </div>
                </article>
              ))}
            </div>
          ) : <div className="care-state">{campaigns.length ? 'No campaigns match this search.' : 'No SMS campaigns yet.'}</div>}
          {deliveries && <section className="care-segment-preview"><div className="care-section-title"><h3>{deliveries.campaignName} deliveries</h3><span>{deliveries.data.length} recipients</span></div><CareTable headings={['Client', 'Phone', 'Status', 'Provider detail']}>{deliveries.data.map((item) => <tr key={item.id}><td>{item.name || item.snapshot_name}</td><td>{item.phone || item.phone_number || item.snapshot_phone}</td><td>{item.status}</td><td>{item.error_message || item.last_error || item.provider_reference || '—'}</td></tr>)}</CareTable></section>}
        </section>
      </div>
    </div>
  );
}

function CustomerDirectoryPage() {
  const [customers, setCustomers] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0 });
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [tableSearch, setTableSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [archivedView, setArchivedView] = useState(false);
  const [consentFilter, setConsentFilter] = useState('');
  const [locationFilter, setLocationFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selectedCustomerIds, setSelectedCustomerIds] = useState([]);
  const [smsComposerOpen, setSmsComposerOpen] = useState(false);
  const [directoryTab, setDirectoryTab] = useState('customers');
  const [consentSavingId, setConsentSavingId] = useState(null);
  const [consentError, setConsentError] = useState('');
  const [customerForm, setCustomerForm] = useState(emptyCustomerForm);
  const [customerFormOpen, setCustomerFormOpen] = useState(false);
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const visibleCustomers = filterMFloatRows(customers, tableSearch);
  const pageSelected = visibleCustomers.length > 0
    && visibleCustomers.every((customer) => selectedCustomerIds.includes(customer.id));

  const updateSmsConsent = async (customer, consent) => {
    let reason = '';
    if (!consent || !customer.messaging_consent) {
      reason = window.prompt(
        consent
          ? 'Record the reason for renewed SMS consent:'
          : 'Record the reason for opting this customer out of SMS:',
      )?.trim() || '';
      if (!reason) return;
    }
    if (consent && !customer.messaging_consent
      && !window.confirm('Has the customer explicitly renewed consent to receive SMS messages?')) return;
    setConsentSavingId(customer.id);
    setConsentError('');
    try {
      const payload = await customerCareRequest(
        `/api/customer-care/customers/${customer.id}/sms-consent`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            messaging_consent: consent,
            reason,
            ...(consent && !customer.messaging_consent ? { renewed_consent: true } : {}),
          }),
        },
      );
      setCustomers((current) => current.map((item) => (
        item.id === customer.id ? payload.data : item
      )));
      if (!consent) {
        setSelectedCustomerIds((current) => current.filter((id) => id !== customer.id));
      }
    } catch (requestError) {
      setConsentError(requestError.message);
    } finally {
      setConsentSavingId(null);
    }
  };

  const saveCustomer = async (event) => {
    event.preventDefault();
    setSavingCustomer(true);
    setError('');
    setNotice('');
    const { id, customer_tags, ...fields } = customerForm;
    const payload = {
      ...fields,
      caller_type: fields.caller_type || null,
      customer_category: fields.customer_category || null,
      customer_tags: customer_tags.split(',').map((tag) => tag.trim()).filter(Boolean),
    };
    try {
      await customerCareRequest(
        id ? `/api/customer-care/customers/${id}` : '/api/customer-care/customers',
        { method: id ? 'PATCH' : 'POST', body: JSON.stringify(payload) },
      );
      setCustomerFormOpen(false);
      setCustomerForm(emptyCustomerForm());
      setNotice(id ? 'Customer profile updated.' : 'Customer profile created.');
      setRefreshKey((value) => value + 1);
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSavingCustomer(false);
    }
  };

  const editCustomer = (customer) => {
    setCustomerForm({
      ...emptyCustomerForm(),
      ...customer,
      customer_tags: (customer.customer_tags || []).join(', '),
    });
    setCustomerFormOpen(true);
  };

  const runBulkAction = async (action, tags, customerIds = selectedCustomerIds) => {
    if (!customerIds.length) return;
    if (action === 'archive' && !window.confirm(`Archive ${customerIds.length} customer profiles? You can restore them later.`)) return;
    if (action === 'permanent_delete' && !window.confirm(`Permanently delete ${customerIds.length} customer profiles and their phone support history? This cannot be undone.`)) return;
    setBulkSaving(true);
    setError('');
    setNotice('');
    try {
      const payload = await customerCareRequest('/api/customer-care/customers/bulk', {
        method: 'POST',
        body: JSON.stringify({ customer_ids: customerIds, action, ...(tags ? { tags } : {}) }),
      });
      const actionLabel = {
        archive: 'archived',
        permanent_delete: 'permanently deleted',
        restore: 'restored',
      }[action] || 'updated';
      setNotice(`${payload.data.updated} customer profiles ${actionLabel}.`);
      setSelectedCustomerIds((current) => current.filter((id) => !customerIds.includes(id)));
      setRefreshKey((value) => value + 1);
    } catch (bulkError) {
      setError(bulkError.message);
    } finally {
      setBulkSaving(false);
    }
  };

  const importCustomers = async (rows) => {
    const payload = await customerCareRequest('/api/customer-care/customers/import', {
      method: 'POST',
      body: JSON.stringify({ rows }),
    });
    const result = payload.data || {};
    setNotice(`${result.imported || 0} customer profiles imported; ${result.skipped || 0} duplicates skipped.`);
    if (result.errors?.length) {
      setError(result.errors.slice(0, 3).map((item) => `Row ${item.row}: ${item.message}`).join(' '));
    }
    setRefreshKey((value) => value + 1);
  };

  const exportCustomers = async () => {
    const params = new URLSearchParams({ page: '1', per_page: '25' });
    if (search.trim()) params.set('q', search.trim());
    if (statusFilter) params.set('customer_status', statusFilter);
    if (consentFilter) params.set('messaging_consent', consentFilter);
    if (locationFilter.trim()) params.set('location', locationFilter.trim());
    params.set('archived', String(archivedView));
    const firstPage = await customerCareRequest(`/api/customer-care/customers?${params}`);
    const rows = [...(firstPage.data || [])];
    for (let currentPage = 2; currentPage <= (firstPage.pagination?.pages || 1); currentPage += 1) {
      params.set('page', String(currentPage));
      const payload = await customerCareRequest(`/api/customer-care/customers?${params}`);
      rows.push(...(payload.data || []));
    }
    return rows;
  };

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ page: String(page), per_page: '25' });
      if (search.trim()) params.set('q', search.trim());
      if (statusFilter) params.set('customer_status', statusFilter);
      if (consentFilter) params.set('messaging_consent', consentFilter);
      if (locationFilter.trim()) params.set('location', locationFilter.trim());
      params.set('archived', String(archivedView));
      setLoading(true);
      customerCareRequest(`/api/customer-care/customers?${params}`)
        .then((payload) => {
          if (!active) return;
          setCustomers(payload.data || []);
          setPagination(payload.pagination || { page, pages: 1, total: 0 });
          setError('');
        })
        .catch((loadError) => active && setError(loadError.message))
        .finally(() => active && setLoading(false));
    }, search ? 250 : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [page, search, statusFilter, archivedView, consentFilter, locationFilter, refreshKey]);

  return (
    <section className="care-page">
      <PageHeading
        title="Customer directory"
        detail="Every customer profile, together with their complete phone support history."
        action={(
          <div className="care-page-actions">
            <button type="button" className="care-primary-button" onClick={() => {
              setCustomerForm(emptyCustomerForm());
              setCustomerFormOpen(true);
            }}>Add customer</button>
            <Link className="care-secondary-button" to="/dashboard/customer-care/new"><Phone size={16} /> Log a call</Link>
          </div>
        )}
      />
      <CareNotice error={error} success={notice} />
      <nav className="care-workspace-tabs" aria-label="Customer Care CRM">
        {[
          ['customers', 'Customers'],
          ['segments', 'Saved segments'],
          ['templates', 'Message templates'],
          ['campaigns', 'SMS campaigns'],
        ].map(([tab, label]) => (
          <button type="button" className={directoryTab === tab ? 'is-active' : ''} onClick={() => setDirectoryTab(tab)} key={tab}>{label}</button>
        ))}
      </nav>
      {customerFormOpen && (
        <div className="care-sms-backdrop" role="presentation">
          <form className="care-sms-dialog care-customer-editor" role="dialog" aria-modal="true" aria-labelledby="care-customer-editor-title" onSubmit={saveCustomer}>
            <header className="care-sms-dialog-heading">
              <div><p className="care-eyebrow">CUSTOMER PROFILE</p><h2 id="care-customer-editor-title">{customerForm.id ? 'Edit customer' : 'Add customer'}</h2></div>
              <button type="button" className="care-secondary-button" onClick={() => setCustomerFormOpen(false)} disabled={savingCustomer}>Close</button>
            </header>
            <CareNotice error={error} />
            <div className="care-form-grid">
              <label className="care-field"><span>Full name *</span><input required maxLength="160" value={customerForm.name} onChange={(event) => setCustomerForm((value) => ({ ...value, name: event.target.value }))} /></label>
              <label className="care-field"><span>Phone number *</span><input required maxLength="40" value={customerForm.phone_number} onChange={(event) => setCustomerForm((value) => ({ ...value, phone_number: event.target.value }))} /></label>
              <label className="care-field"><span>Alternative phone</span><input maxLength="40" value={customerForm.alternative_phone || ''} onChange={(event) => setCustomerForm((value) => ({ ...value, alternative_phone: event.target.value }))} /></label>
              <label className="care-field"><span>Email</span><input type="email" maxLength="255" value={customerForm.email || ''} onChange={(event) => setCustomerForm((value) => ({ ...value, email: event.target.value }))} /></label>
              <label className="care-field"><span>Company</span><input maxLength="160" value={customerForm.company || ''} onChange={(event) => setCustomerForm((value) => ({ ...value, company: event.target.value }))} /></label>
              <label className="care-field"><span>Caller type</span><select value={customerForm.caller_type || ''} onChange={(event) => setCustomerForm((value) => ({ ...value, caller_type: event.target.value }))}><option value="">Not specified</option>{callerTypes.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
              <label className="care-field"><span>Category</span><input maxLength="80" value={customerForm.customer_category || ''} onChange={(event) => setCustomerForm((value) => ({ ...value, customer_category: event.target.value }))} /></label>
              <label className="care-field"><span>Status</span><select value={customerForm.customer_status} onChange={(event) => setCustomerForm((value) => ({ ...value, customer_status: event.target.value }))}><option>Active</option><option>Inactive</option></select></label>
              <label className="care-field"><span>Location</span><input maxLength="255" value={customerForm.location || ''} onChange={(event) => setCustomerForm((value) => ({ ...value, location: event.target.value }))} /></label>
              <label className="care-field"><span>Agent name</span><input maxLength="160" value={customerForm.agent_name || ''} onChange={(event) => setCustomerForm((value) => ({ ...value, agent_name: event.target.value }))} /></label>
              <label className="care-field"><span>Agent number</span><input maxLength="80" value={customerForm.agent_number || ''} onChange={(event) => setCustomerForm((value) => ({ ...value, agent_number: event.target.value }))} /></label>
              <label className="care-field"><span>Store number</span><input maxLength="80" value={customerForm.store_number || ''} onChange={(event) => setCustomerForm((value) => ({ ...value, store_number: event.target.value }))} /></label>
              <label className="care-field care-customer-tags"><span>Tags (comma separated)</span><input value={customerForm.customer_tags} onChange={(event) => setCustomerForm((value) => ({ ...value, customer_tags: event.target.value }))} /></label>
            </div>
            <div className="care-form-actions">
              <button className="care-primary-button" type="submit" disabled={savingCustomer}>{savingCustomer ? 'Saving…' : customerForm.id ? 'Save changes' : 'Create customer'}</button>
            </div>
          </form>
        </div>
      )}
      {directoryTab === 'segments' ? (
        <CustomerCareSegmentsPanel
          onMessageRecipients={(ids) => {
            setSelectedCustomerIds(ids);
            setSmsComposerOpen(true);
          }}
        />
      ) : directoryTab === 'templates' ? <CustomerCareTemplatesPanel />
        : directoryTab === 'campaigns' ? <CustomerCareCampaignsPanel />
          : (
      <div className="care-card">
        <div className="care-filter-row">
          <SearchField value={search} onChange={(value) => { setSearch(value); setPage(1); }} />
          <label className="care-filter"><span>Status</span><select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }}><option value="">All statuses</option><option>Active</option><option>Inactive</option></select></label>
          <label className="care-filter"><span>Profiles</span><select value={String(archivedView)} onChange={(event) => { setArchivedView(event.target.value === 'true'); setSelectedCustomerIds([]); setPage(1); }}><option value="false">Current</option><option value="true">Archived</option></select></label>
          <label className="care-filter"><span>SMS consent</span><select value={consentFilter} onChange={(event) => { setConsentFilter(event.target.value); setPage(1); }}><option value="">All consent statuses</option><option value="true">Opted in</option><option value="false">Opted out</option></select></label>
          <label className="care-filter"><span>Location</span><input value={locationFilter} onChange={(event) => { setLocationFilter(event.target.value); setPage(1); }} placeholder="Filter location" /></label>
          <span className="care-result-count">{pagination.total} customers</span>
        </div>
        {consentError && <CareNotice error={consentError} />}
        <MFloatTableTools
          tableName="Customer Care customers"
          rows={customers}
          columns={customerDirectoryColumns}
          searchValue={tableSearch}
          onSearch={setTableSearch}
          getExportRows={exportCustomers}
          onImportRows={importCustomers}
          onError={(importError) => setError(importError.message)}
          importConfig={{
            templateColumns: [
              { label: 'name', key: 'name' },
              { label: 'phone_number', key: 'phone_number' },
              { label: 'alternative_phone', key: 'alternative_phone' },
              { label: 'email', key: 'email' },
              { label: 'company', key: 'company' },
              { label: 'caller_type', key: 'caller_type' },
              { label: 'customer_category', key: 'customer_category' },
              { label: 'customer_status', key: 'customer_status' },
              { label: 'location', key: 'location' },
              { label: 'agent_name', key: 'agent_name' },
              { label: 'agent_number', key: 'agent_number' },
              { label: 'store_number', key: 'store_number' },
              { label: 'tags', key: 'tags' },
            ],
            templateRow: { name: '', phone_number: '', customer_status: 'Active', caller_type: '', location: '', tags: '' },
          }}
        />
        <div className="care-sms-selection-toolbar">
          <label>
            <input
              type="checkbox"
              aria-label="Select all visible customers on this page"
              checked={pageSelected}
              onChange={(event) => setSelectedCustomerIds((current) => (
                event.target.checked
                  ? [...new Set([...current, ...visibleCustomers.map((customer) => customer.id)])]
                  : current.filter((id) => !visibleCustomers.some((customer) => customer.id === id))
              ))}
            />
            Select visible · {selectedCustomerIds.length} selected
          </label>
          {!archivedView && <button
            type="button"
            className="care-primary-button"
            disabled={!selectedCustomerIds.length || bulkSaving}
            onClick={() => setSmsComposerOpen(true)}
          >
            Send message ({selectedCustomerIds.length})
          </button>}
          <button type="button" className="care-secondary-button" onClick={() => setSelectedCustomerIds([])} disabled={!selectedCustomerIds.length || bulkSaving}>Clear selection</button>
        </div>
        {selectedCustomerIds.length > 0 && (
          <div className="care-bulk-actions">
            {!archivedView && <>
              <button type="button" className="care-secondary-button" disabled={bulkSaving} onClick={() => runBulkAction('activate')}>Activate</button>
              <button type="button" className="care-secondary-button" disabled={bulkSaving} onClick={() => runBulkAction('deactivate')}>Deactivate</button>
              <button type="button" className="care-secondary-button" disabled={bulkSaving} onClick={() => {
                const tags = window.prompt('Tags to add (comma separated):');
                if (tags?.trim()) runBulkAction('add_tags', tags.split(',').map((tag) => tag.trim()).filter(Boolean));
              }}>Add tags</button>
              <button type="button" className="care-secondary-button" disabled={bulkSaving} onClick={() => {
                const tags = window.prompt('Tags to remove (comma separated):');
                if (tags?.trim()) runBulkAction('remove_tags', tags.split(',').map((tag) => tag.trim()).filter(Boolean));
              }}>Remove tags</button>
              <button type="button" className="care-secondary-button" disabled={bulkSaving} onClick={() => runBulkAction('archive')}><Archive size={14} /> Archive selected</button>
            </>}
            {archivedView && <button type="button" className="care-secondary-button" disabled={bulkSaving} onClick={() => runBulkAction('restore')}><ArrowLeft size={14} /> Restore selected</button>}
            <button type="button" className="care-secondary-button care-danger-button" disabled={bulkSaving} onClick={() => runBulkAction('permanent_delete')}><Trash2 size={14} /> Delete permanently</button>
          </div>
        )}
        {loading ? <div className="care-state">Loading customer directory…</div> : visibleCustomers.length ? (
          <CareTable className="care-customer-directory-table" headings={['Select', 'Customer', 'Caller type', 'Phone number', 'Agent / store', 'Location', 'Interactions', 'SMS consent', 'Customer since', 'Action']}>
            {visibleCustomers.map((customer) => (
              <tr key={customer.id}>
                <td><input
                  type="checkbox"
                  aria-label={`Select ${customer.name} for SMS`}
                  checked={selectedCustomerIds.includes(customer.id)}
                  onChange={(event) => setSelectedCustomerIds((current) => (
                    event.target.checked
                      ? [...new Set([...current, customer.id])]
                      : current.filter((id) => id !== customer.id)
                  ))}
                /></td>
                <td>{archivedView ? (
                  <span className="care-customer-name"><span className="care-avatar"><UserRound size={17} /></span>{customer.name}</span>
                ) : (
                  <Link className="care-customer-name" to={`/dashboard/customer-care/customers/${customer.id}`}><span className="care-avatar"><UserRound size={17} /></span>{customer.name}</Link>
                )}</td>
                <td>{(customer.caller_type || '—').replaceAll('_', ' ')}</td>
                <td>{customer.phone_number}</td>
                <td>{[customer.agent_name, customer.agent_number, customer.store_number].filter(Boolean).join(' · ') || '—'}</td>
                <td>{customer.location || '—'}</td>
                <td><span className="care-count-pill">{customer.interaction_count}</span></td>
                <td><label className="care-sms-consent">
                  <input
                    type="checkbox"
                    aria-label={`SMS consent for ${customer.name}`}
                    checked={Boolean(customer.messaging_consent)}
                    disabled={archivedView || consentSavingId === customer.id}
                    onChange={(event) => updateSmsConsent(customer, event.target.checked)}
                  />
                  {customer.messaging_consent ? 'Opted in' : 'Opted out'}
                </label></td>
                <td>{formatDateTime(customer.created_at)}</td>
                <td><div className="care-row-actions">
                  {archivedView ? (
                    <>
                      <button type="button" className="care-row-action" title="Restore customer" aria-label={`Restore ${customer.name}`} onClick={() => runBulkAction('restore', undefined, [customer.id])}>Restore</button>
                      <button type="button" className="care-row-action care-danger-text" title="Delete permanently" aria-label={`Delete ${customer.name} permanently`} onClick={() => runBulkAction('permanent_delete', undefined, [customer.id])}>Delete</button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="care-row-action" title="Edit customer" aria-label={`Edit ${customer.name}`} onClick={() => editCustomer(customer)}>Edit</button>
                      <Link className="care-row-action" title="View customer" aria-label={`View ${customer.name}`} to={`/dashboard/customer-care/customers/${customer.id}`}>View</Link>
                      <button type="button" className="care-row-action" title="Send message" aria-label={`Send message to ${customer.name}`} onClick={() => {
                        setSelectedCustomerIds([customer.id]);
                        setSmsComposerOpen(true);
                      }}>Message</button>
                      <button type="button" className="care-row-action" title="Archive customer" aria-label={`Archive ${customer.name}`} onClick={() => runBulkAction('archive', undefined, [customer.id])}>Archive</button>
                      <button type="button" className="care-row-action care-danger-text" title="Delete permanently" aria-label={`Delete ${customer.name} permanently`} onClick={() => runBulkAction('permanent_delete', undefined, [customer.id])}>Delete</button>
                    </>
                  )}
                </div></td>
              </tr>
            ))}
          </CareTable>
        ) : <div className="care-state"><UserRound size={24} /><strong>No customers found</strong><span>Create a profile or log a call to add a customer.</span></div>}
        <Pagination page={pagination.page || page} pages={pagination.pages || 1} onChange={setPage} />
      </div>
      )}
      {smsComposerOpen && (
        <CustomerCareSmsComposer
          customerIds={selectedCustomerIds}
          onClose={() => setSmsComposerOpen(false)}
        />
      )}
    </section>
  );
}

export function CustomerProfilePage() {
  const { customerId } = useParams();
  const [customer, setCustomer] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    customerCareRequest(`/api/customer-care/customers/${customerId}`)
      .then((payload) => active && setCustomer(payload.data))
      .catch((loadError) => active && setError(loadError.message))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [customerId]);

  if (loading) return <section className="care-page"><div className="care-state">Loading customer profile…</div></section>;
  if (error || !customer) return <section className="care-page"><CareNotice error={error || 'Customer not found.'} /><Link className="care-secondary-button" to="/dashboard/customer-care/customers"><ArrowLeft size={16} /> Customer directory</Link></section>;

  return (
    <section className="care-page">
      <Link className="care-back-link" to="/dashboard/customer-care/customers"><ArrowLeft size={16} /> Customer directory</Link>
      <PageHeading title={customer.name} detail="Customer profile and complete phone support history." action={<Link className="care-primary-button" to="/dashboard/customer-care/new"><Phone size={16} /> Log a call</Link>} />
      <div className="care-profile-card care-card">
        <span className="care-profile-avatar"><UserRound size={27} /></span>
        <div><p className="care-eyebrow">CUSTOMER PROFILE</p><h2>{customer.name}</h2><p>{customer.phone_number}</p></div>
        <div className="care-profile-metadata"><span>Email</span><strong>{customer.email || 'Not provided'}</strong></div>
        <div className="care-profile-metadata"><span>Company</span><strong>{customer.company || 'Not provided'}</strong></div>
        <div className="care-profile-metadata"><span>Caller type</span><strong>{labelizeCustomer(customer.caller_type)}</strong></div>
        <div className="care-profile-metadata"><span>Location</span><strong>{customer.location || 'Not provided'}</strong></div>
        <div className="care-profile-metadata"><span>Agent / store</span><strong>{[customer.agent_name, customer.agent_number, customer.store_number].filter(Boolean).join(' · ') || 'Not provided'}</strong></div>
        <div className="care-profile-metadata"><span>Calls logged</span><strong>{customer.interaction_count}</strong></div>
      </div>
      {customer.call_logs?.length > 0 && (
        <div className="care-card care-okia-detail">
          <h2>Concerns history</h2>
          <CareTable headings={['Concern', 'Calls', 'Most recent']}>
            {Object.entries(customer.call_logs.reduce((counts, log) => {
              const code = log.concern_category || log.outbound_reason || log.category || 'Uncategorized';
              if (!counts[code]) counts[code] = { count: 0, latest: log.created_at };
              counts[code].count += 1;
              if (new Date(log.created_at) > new Date(counts[code].latest)) counts[code].latest = log.created_at;
              return counts;
            }, {})).map(([concern, summary]) => <tr key={concern}><td>{concern.replaceAll('_', ' ')}</td><td>{summary.count}</td><td>{formatDateTime(summary.latest)}</td></tr>)}
          </CareTable>
        </div>
      )}
      {customer.call_logs?.some((log) => log.requires_escalation && !log.escalation_resolved) && (
        <div className="care-card care-okia-detail">
          <h2>Open escalations</h2>
          {customer.call_logs.filter((log) => log.requires_escalation && !log.escalation_resolved).map((log) => (
            <p key={log.id}><Link className="care-table-link" to={`/okia/escalations/${log.escalation_id || log.id}`}>{log.reference_number || `Call #${log.id}`}</Link> · {log.escalation_reason || 'Requires attention'} · {log.escalated_to || 'General Manager'}</p>
          ))}
        </div>
      )}
      <div className="care-section-heading"><div><p className="care-eyebrow">CUSTOMER HISTORY</p><h2>Phone interactions</h2></div></div>
      {customer.call_logs?.length ? (
        <div className="care-history-list">
          {customer.call_logs.map((log) => (
            <article className="care-history-card care-card" key={log.id}>
              <div className="care-history-icon"><Phone size={18} /></div>
              <div className="care-history-content">
                <div className="care-history-title"><div><Link className="care-table-link" to={`/dashboard/customer-care/logs/${log.id}`}>{log.concern_category || log.outbound_reason || log.category}</Link><span className="care-history-date">{formatDateTime(log.created_at)}</span></div><span className={`care-badge status-${log.status.toLowerCase().replaceAll(' ', '-')}`}>{log.status}</span></div>
                <p className="care-history-summary">{log.summary}</p>
                <div className="care-history-meta"><span>{log.call_type} call</span><span>{log.priority} priority</span><span>Handled by {log.staff_name}</span>{log.shift_code && <span>Shift {log.shift_code}</span>}{log.reference_number && <span>{log.reference_number}</span>}</div>
                {log.follow_ups?.length > 0 && <div className="care-followup-note"><Clock3 size={15} /> {log.follow_ups.map((item) => `${item.is_completed ? 'Completed' : 'Due'} ${item.due_date}`).join(' · ')}</div>}
              </div>
            </article>
          ))}
        </div>
      ) : <div className="care-card care-state">No calls have been logged for this customer yet.</div>}
    </section>
  );
}

function FollowUpsPage() {
  const [followUps, setFollowUps] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [completingId, setCompletingId] = useState(null);

  const loadFollowUps = () => {
    setLoading(true);
    customerCareRequest('/api/customer-care/follow-ups')
      .then((payload) => {
        setFollowUps(payload.data || []);
        setError('');
      })
      .catch((loadError) => setError(loadError.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => { loadFollowUps(); }, []);

  const complete = async (id) => {
    setCompletingId(id);
    setError('');
    try {
      await customerCareRequest(`/api/customer-care/follow-ups/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_completed: true }),
      });
      setFollowUps((items) => items.filter((item) => item.id !== id));
    } catch (completeError) {
      setError(completeError.message);
    } finally {
      setCompletingId(null);
    }
  };

  return (
    <section className="care-page">
      <PageHeading title="Pending follow-ups" detail="Callbacks and customer actions assigned to you, ordered by due date." action={<Link className="care-secondary-button" to="/dashboard/customer-care/logs"><ArrowLeft size={16} /> Call logs</Link>} />
      <CareNotice error={error} />
      {loading ? <div className="care-card care-state">Loading your follow-ups…</div> : followUps.length ? (
        <div className="care-task-list">
          {followUps.map((item) => {
            const now = new Date();
            const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
            const overdue = item.due_date < today;
            return (
              <article className={`care-task-card care-card ${overdue ? 'is-overdue' : ''}`} key={item.id}>
                <div className={`care-task-date ${overdue ? 'is-overdue' : ''}`}><span>{new Date(`${item.due_date}T00:00:00`).toLocaleDateString(undefined, { month: 'short' })}</span><strong>{new Date(`${item.due_date}T00:00:00`).getDate()}</strong></div>
                <div className="care-task-main">
                  <div className="care-task-title-row"><div><h2>{item.call_log.customer.name}</h2><span className={`care-badge ${overdue ? 'status-escalated' : 'status-pending-follow-up'}`}>{overdue ? 'Overdue' : 'Due'} {formatDateTime(`${item.due_date}T00:00:00`)}</span></div><a href={`tel:${item.call_log.customer.phone_number}`} className="care-secondary-button care-call-button"><Phone size={15} /> {item.call_log.customer.phone_number}</a></div>
                  <p>{item.notes || item.call_log.summary}</p>
                  <div className="care-task-meta"><span>{item.call_log.category}</span><span>Call #{item.call_log.id}</span><Link to={`/dashboard/customer-care/customers/${item.call_log.customer.id}`}>Customer history <ArrowRight size={13} /></Link></div>
                </div>
                <button type="button" className="care-complete-button" disabled={completingId === item.id} onClick={() => complete(item.id)}><Check size={16} /> {completingId === item.id ? 'Saving…' : 'Complete'}</button>
              </article>
            );
          })}
        </div>
      ) : <div className="care-card care-state"><Check size={25} /><strong>You're all caught up</strong><span>No pending follow-up tasks are assigned to you.</span></div>}
    </section>
  );
}

export function CustomerCareSettingsPage() {
  const [roles, setRoles] = useState({});
  const [loading, setLoading] = useState(true);
  const [savingRole, setSavingRole] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    let active = true;
    customerCareRequest('/api/admin/dashboard-features')
      .then((payload) => {
        if (active) setRoles(payload.data?.roles || {});
      })
      .catch((loadError) => active && setError(loadError.message))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  const toggleRole = async (roleName, enabled) => {
    setSavingRole(roleName);
    setError('');
    setSuccess('');
    try {
      await customerCareRequest('/api/admin/dashboard-features', {
        method: 'PATCH',
        body: JSON.stringify({ role: roleName, feature: 'customer_care', enabled }),
      });
      setRoles((current) => ({
        ...current,
        [roleName]: { ...current[roleName], customer_care: enabled },
      }));
      setSuccess(`Customer Care ${enabled ? 'enabled' : 'disabled'} for ${roleName.replace('_', ' ').toLowerCase()} users.`);
      window.dispatchEvent(new Event('dashboard-feature-access-denied'));
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSavingRole('');
    }
  };

  return (
    <section className="care-page">
      <PageHeading
        eyebrow="ADMINISTRATION"
        title="Customer Care settings"
        detail="Control which staff roles can access customer call logs, customer histories, and follow-up tasks."
      />
      <CareNotice error={error} success={success} />
      <div className="care-card care-settings-card">
        <div className="care-settings-heading"><div><h2>Role access</h2><p>Changes take effect on the next navigation or API request.</p></div><span className="care-settings-pill">ROLE BASED</span></div>
        {loading ? <div className="care-state">Loading Customer Care settings…</div> : (
          <div className="care-settings-list">
            {Object.entries(roles).map(([roleName, features]) => {
              const enabled = features.customer_care !== false;
              return (
                <div className="care-settings-row" key={roleName}>
                  <div><strong>{roleName.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase())}</strong><span>{roleName === 'SUPER_ADMIN' ? 'Full system access' : 'Staff access to Customer Care'}</span></div>
                  <label className="care-toggle">
                    <input
                      type="checkbox"
                      checked={enabled}
                      disabled={savingRole === roleName}
                      onChange={(event) => toggleRole(roleName, event.target.checked)}
                      aria-label={`Customer Care access for ${roleName}`}
                    />
                    <span>{savingRole === roleName ? 'Saving…' : enabled ? 'Enabled' : 'Disabled'}</span>
                  </label>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="care-settings-note"><strong>What this controls</strong><span>When disabled, the role no longer sees Customer Care navigation and its authenticated API requests are denied. Existing call logs and customer records are retained.</span></div>
    </section>
  );
}

export function CallLogDetailPage() {
  const { logId } = useParams();
  const [log, setLog] = useState(null);
  const [form, setForm] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [escalationDepartment, setEscalationDepartment] = useState('general_manager');
  const [escalationReason, setEscalationReason] = useState('');
  const [escalationSaving, setEscalationSaving] = useState(false);

  useEffect(() => {
    let active = true;
    customerCareRequest(`/api/customer-care/logs/${logId}`)
      .then((payload) => {
        if (!active) return;
        setLog(payload.data);
        setForm({ summary: payload.data.summary, category: payload.data.category, status: payload.data.status });
      })
      .catch((loadError) => active && setError(loadError.message))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [logId]);

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const payload = await customerCareRequest(`/api/customer-care/logs/${logId}`, {
        method: 'PATCH',
        body: JSON.stringify(form),
      });
      setLog(payload.data);
      setForm({ summary: payload.data.summary, category: payload.data.category, status: payload.data.status });
      setSuccess('Call log updated.');
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  const updateEscalation = async (action, payload = {}) => {
    setEscalationSaving(true);
    setError('');
    setSuccess('');
    try {
      const result = await customerCareRequest(`/api/calls/${logId}/${action}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      if (result.data) setLog((current) => ({ ...current, ...result.data }));
      setSuccess(action === 'escalate' ? 'Call escalated successfully.' : 'Escalation resolved.');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setEscalationSaving(false);
    }
  };

  if (loading) return <section className="care-page"><div className="care-state">Loading call details…</div></section>;
  if (!log || !form) return <section className="care-page"><CareNotice error={error || 'Call log not found.'} /><Link className="care-secondary-button" to="/dashboard/customer-care/logs"><ArrowLeft size={16} /> All call logs</Link></section>;

  return (
    <section className="care-page">
      <Link className="care-back-link" to="/dashboard/customer-care/logs"><ArrowLeft size={16} /> All call logs</Link>
      <PageHeading title="Call details" detail={`${log.reference_number || `Call #${log.id}`} · ${formatDateTime(log.call_started_at || log.created_at)}`} action={<Link className="care-secondary-button" to={`/dashboard/customer-care/customers/${log.customer.id}`}>Customer profile <ArrowRight size={15} /></Link>} />
      <CareNotice error={error} success={success} />
      <div className="care-detail-layout">
        <form className="care-card care-form care-detail-form" onSubmit={save}>
          <div className="care-section-title"><span className="care-step"><Phone size={17} /></span><div><h2>Conversation</h2><p>Handled by {log.staff_name} · {log.call_type} call · {log.priority} priority</p></div></div>
          <label className="care-field"><span>Category</span><select value={form.category} onChange={(event) => setForm((value) => ({ ...value, category: event.target.value }))}>{[...new Set([...categories, form.category])].map((item) => <option key={item}>{item}</option>)}</select></label>
          <label className="care-field"><span>Status</span><select value={form.status} onChange={(event) => setForm((value) => ({ ...value, status: event.target.value }))}>{statuses.map((item) => <option key={item}>{item}</option>)}</select></label>
          <label className="care-field"><span>Call summary</span><textarea rows="8" maxLength="10000" value={form.summary} onChange={(event) => setForm((value) => ({ ...value, summary: event.target.value }))} required /></label>
          <div className="care-form-actions"><button className="care-primary-button" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button></div>
        </form>
        <aside className="care-card care-detail-customer">
          <p className="care-eyebrow">CUSTOMER</p>
          <h2>{log.customer.name}</h2>
          <a className="care-phone-link" href={`tel:${log.customer.phone_number}`}><Phone size={15} />{log.customer.phone_number}</a>
          <p>{log.customer.email || 'No email on file'}</p>
          <div className="care-call-attributes">
            <span><small>Concern</small><strong>{log.concern_category || log.outbound_reason || log.category}</strong></span>
            <span><small>Shift</small><strong>{log.shift_code ? `Shift ${log.shift_code}` : 'Not assigned'}</strong></span>
            <span><small>Caller</small><strong>{labelizeCustomer(log.customer.caller_type)}</strong></span>
          </div>
          {log.requires_escalation && (
            <div className="care-escalation-panel">
              <div className="care-escalation-panel-heading"><strong>Escalation</strong><span className={`care-badge ${log.escalation_resolved ? 'status-resolved' : 'status-escalated'}`}>{log.escalation_resolved ? 'Resolved' : 'Needs attention'}</span></div>
              <p>{log.escalation_reason || 'Escalation required'} · {labelizeCustomer(log.escalated_to || 'general_manager')}</p>
              {log.escalation_resolved ? <small>Resolved {formatDateTime(log.escalated_at)}</small> : <button className="care-secondary-button" type="button" disabled={escalationSaving} onClick={() => updateEscalation('resolve-escalation')}>{escalationSaving ? 'Saving…' : 'Resolve escalation'}</button>}
            </div>
          )}
          {!log.requires_escalation && (
            <form className="care-escalation-form" onSubmit={(event) => { event.preventDefault(); updateEscalation('escalate', { to_dept: escalationDepartment, reason: escalationReason }); }}>
              <h3>Escalate this call</h3>
              <label className="care-field"><span>Route to</span><select value={escalationDepartment} onChange={(event) => setEscalationDepartment(event.target.value)}><option value="general_manager">General Manager</option><option value="it_support">IT Support</option><option value="supervisor">Supervisor</option></select></label>
              <label className="care-field"><span>Reason</span><textarea required maxLength="2000" rows="3" value={escalationReason} onChange={(event) => setEscalationReason(event.target.value)} /></label>
              <button className="care-secondary-button" type="submit" disabled={escalationSaving || !escalationReason.trim()}>{escalationSaving ? 'Escalating…' : 'Escalate call'}</button>
            </form>
          )}
          <Link className="care-inline-link" to={`/dashboard/customer-care/customers/${log.customer.id}`}>View customer history <ArrowRight size={14} /></Link>
          {log.follow_ups?.length > 0 && <div className="care-detail-followups"><h3>Follow-ups</h3>{log.follow_ups.map((item) => <p key={item.id}><span className={`care-badge ${item.is_completed ? 'status-resolved' : 'status-pending-follow-up'}`}>{item.is_completed ? 'Completed' : 'Pending'}</span> Due {item.due_date}{item.notes ? ` · ${item.notes}` : ''}</p>)}</div>}
        </aside>
      </div>
    </section>
  );
}

export function CustomerCarePage({ page, currentUser }) {
  if (page === 'customer-care-logs') return <CallLogsPage currentUser={currentUser} />;
  if (page === 'customer-care-new') return <NewCallLogPage />;
  if (page === 'customer-care-customers') return <CustomerDirectoryPage />;
  if (page === 'customer-care-follow-ups') return <FollowUpsPage />;
  return null;
}
