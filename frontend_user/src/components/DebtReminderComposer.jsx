import React, { useCallback, useEffect, useMemo, useState } from 'react';
import apiClient from '../services/debtCollectionApi';
import { apiUrl } from '../services/apiConfig';
import { getAuthToken } from '../services/authStorage';

const defaultTemplate = 'Hello {{debtor_name}}, our records show an outstanding balance of Ksh {{outstanding_balance}} for {{business_name}}. Kindly repay this amount at your earliest convenience. If you have already paid, please disregard this reminder.';

const request = async (path, method = 'GET', data) => {
  const response = await apiClient.request({
    url: apiUrl(path),
    method,
    data,
    headers: {
      Authorization: `Bearer ${getAuthToken()}`,
      ...(data ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (response.data?.error) {
    throw new Error(response.data.error.message || 'The reminder request failed.');
  }
  return response.data?.data;
};

const formatMoney = (value) => new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 2,
}).format(Number(value) || 0);

const statusLabel = (status) => String(status || '').toLowerCase().replace(/_/g, ' ');

export default function DebtReminderComposer({ loanIds, loans, onClose, onSent }) {
  const [activeTab, setActiveTab] = useState('compose');
  const [phoneField, setPhoneField] = useState('agent');
  const [messageTemplate, setMessageTemplate] = useState(defaultTemplate);
  const [campaignName, setCampaignName] = useState('');
  const [schedule, setSchedule] = useState(false);
  const [scheduledAt, setScheduledAt] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [templates, setTemplates] = useState([]);
  const [campaigns, setCampaigns] = useState([]);
  const [preview, setPreview] = useState(null);
  const [expandedCampaign, setExpandedCampaign] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const selectedLoans = useMemo(
    () => loans.filter((loan) => loanIds.includes(loan.id)),
    [loanIds, loans],
  );
  const selectionTooLarge = selectedLoans.length > 500;
  const selectedLabel = selectedLoans.length === 1
    ? `${selectedLoans[0].agent_name || selectedLoans[0].first_name} · ${selectedLoans[0].business_name || 'Account'}`
    : `${selectedLoans.length} selected accounts`;

  const loadTemplates = useCallback(async () => {
    const data = await request('/api/debt-collection/reminder-templates');
    setTemplates(Array.isArray(data) ? data : []);
  }, []);

  const loadCampaigns = useCallback(async () => {
    const data = await request('/api/debt-collection/reminder-campaigns?limit=20');
    setCampaigns(Array.isArray(data) ? data : []);
  }, []);

  useEffect(() => {
    Promise.all([loadTemplates(), loadCampaigns()]).catch((loadError) => {
      setError(loadError.message || 'Unable to load reminder templates and campaign history.');
    });
  }, [loadCampaigns, loadTemplates]);

  const updateMessage = (value) => {
    setMessageTemplate(value);
    setPreview(null);
  };

  const previewMessages = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const data = await request('/api/debt-collection/reminder-preview', 'POST', {
        loan_ids: selectedLoans.map((loan) => loan.id),
        phone_field: phoneField,
        message_template: messageTemplate,
      });
      setPreview(data);
    } catch (previewError) {
      setError(previewError.message || 'Unable to prepare reminder previews.');
      setPreview(null);
    } finally {
      setBusy(false);
    }
  };

  const saveTemplate = async () => {
    if (!templateName.trim()) {
      setError('Enter a name for the saved template.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await request('/api/debt-collection/reminder-templates', 'POST', {
        name: templateName.trim(),
        message_template: messageTemplate,
      });
      setTemplates((current) => [...current, saved].sort((first, second) => first.name.localeCompare(second.name)));
      setTemplateName('');
      setNotice(`Template “${saved.name}” saved.`);
    } catch (saveError) {
      setError(saveError.message || 'Unable to save this template.');
    } finally {
      setBusy(false);
    }
  };

  const confirmCampaign = async () => {
    if (!preview?.eligible_count) return;
    if (selectionTooLarge) {
      setError('A campaign can include up to 500 accounts. Reduce the selection and try again.');
      return;
    }
    if (schedule && !scheduledAt) {
      setError('Choose the date and time for dispatch.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const campaign = await request('/api/debt-collection/reminder-campaigns', 'POST', {
        name: campaignName.trim() || undefined,
        loan_ids: selectedLoans.map((loan) => loan.id),
        phone_field: phoneField,
        message_template: messageTemplate,
        scheduled_at: schedule ? scheduledAt : null,
      });
      const skippedNotice = campaign.skipped_count
        ? ` ${campaign.skipped_count} account(s) were skipped because their balance or phone changed.`
        : '';
      setNotice(campaign.status === 'SCHEDULED'
        ? `Reminder campaign scheduled for ${new Date(`${campaign.scheduled_at}Z`).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} EAT.${skippedNotice}`
        : `Reminder campaign queued for dispatch.${skippedNotice}`);
      setCampaigns((current) => [campaign, ...current.filter((item) => item.id !== campaign.id)].slice(0, 20));
      setPreview(null);
      onSent?.(campaign);
      loadCampaigns().catch((loadError) => {
        setError(`Campaign created successfully, but campaign history could not be refreshed: ${loadError.message}`);
      });
    } catch (sendError) {
      setError(sendError.message || 'Unable to create the reminder campaign.');
    } finally {
      setBusy(false);
    }
  };

  const toggleCampaign = async (campaignId) => {
    if (expandedCampaign?.id === campaignId) {
      setExpandedCampaign(null);
      return;
    }
    setBusy(true);
    setError('');
    try {
      setExpandedCampaign(await request(`/api/debt-collection/reminder-campaigns/${campaignId}`));
    } catch (historyError) {
      setError(historyError.message || 'Unable to load campaign details.');
    } finally {
      setBusy(false);
    }
  };

  const cancelCampaign = async (campaignId) => {
    setBusy(true);
    setError('');
    try {
      const cancelled = await request(`/api/debt-collection/reminder-campaigns/${campaignId}`, 'DELETE');
      setNotice('Scheduled campaign cancelled.');
      setExpandedCampaign(null);
      setCampaigns((current) => current.map((campaign) => (
        campaign.id === campaignId ? cancelled : campaign
      )));
    } catch (cancelError) {
      setError(cancelError.message || 'Unable to cancel this campaign.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="debt-modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !busy) onClose();
    }}>
      <section className="debt-interaction-modal debt-reminder-modal" role="dialog" aria-modal="true" aria-labelledby="debt-reminder-title">
        <div className="debt-modal-heading">
          <div>
            <p className="leave-kicker">REPAYMENT REMINDERS</p>
            <h2 id="debt-reminder-title">{activeTab === 'compose' ? 'Compose SMS campaign' : 'Campaign history'}</h2>
            <p className="leave-muted">{selectedLabel}</p>
          </div>
          <button type="button" className="debt-modal-close" aria-label="Close reminder composer" onClick={onClose} disabled={busy}>×</button>
        </div>

        <div className="debt-reminder-tabs" role="tablist" aria-label="Reminder campaign views">
          <button type="button" role="tab" aria-selected={activeTab === 'compose'} onClick={() => setActiveTab('compose')}>Compose</button>
          <button type="button" role="tab" aria-selected={activeTab === 'history'} onClick={() => { setActiveTab('history'); loadCampaigns().catch((loadError) => setError(loadError.message)); }}>Campaign history</button>
        </div>

        {error && <div className="leave-alert error" role="alert">{error}</div>}
        {notice && <div className="leave-alert info" role="status">{notice}</div>}

        {activeTab === 'compose' ? (
          <div className="debt-modal-form">
            {selectionTooLarge && <div className="leave-alert error" role="alert">A campaign can include up to 500 accounts. Reduce your selection before continuing.</div>}
            <label>
              Message template
              <select value="" onChange={(event) => {
                const template = templates.find((item) => String(item.id) === event.target.value);
                if (template) updateMessage(template.message_template);
              }}>
                <option value="">Write a custom message or choose a saved template</option>
                {templates.map((template) => <option value={template.id} key={template.id}>{template.name}</option>)}
              </select>
            </label>

            <label>
              SMS recipient phone
              <select value={phoneField} onChange={(event) => { setPhoneField(event.target.value); setPreview(null); }}>
                <option value="agent">Agent / primary phone</option>
                <option value="owner">Business owner phone</option>
                <option value="operator">Business operator phone</option>
              </select>
            </label>

            <label>
              Message
              <textarea
                rows="5"
                maxLength="1000"
                value={messageTemplate}
                onChange={(event) => updateMessage(event.target.value)}
                aria-label="Reminder message"
              />
              <span className="debt-reminder-hint">
                Use {'{{debtor_name}}'}, {'{{business_name}}'}, {'{{outstanding_balance}}'}, {'{{loan_id}}'}, or {'{{agent_number}}'}.
                Balance is refreshed before dispatch. {messageTemplate.length}/1000
              </span>
            </label>

            <div className="debt-reminder-save-template">
              <label>
                Save this message as a template
                <input value={templateName} maxLength="120" onChange={(event) => setTemplateName(event.target.value)} placeholder="e.g. Standard repayment reminder" />
              </label>
              <button type="button" className="leave-secondary-button" onClick={saveTemplate} disabled={busy}>Save template</button>
            </div>

            <label>
              Campaign name (optional)
              <input value={campaignName} maxLength="160" onChange={(event) => setCampaignName(event.target.value)} placeholder="e.g. Monday overdue account reminders" />
            </label>

            <label className="debt-reminder-schedule-toggle">
              <input type="checkbox" checked={schedule} onChange={(event) => setSchedule(event.target.checked)} />
              Schedule dispatch instead of sending now
            </label>
            {schedule && (
              <label>
                Dispatch date and time (Africa/Nairobi, EAT)
                <input type="datetime-local" value={scheduledAt} onChange={(event) => setScheduledAt(event.target.value)} />
              </label>
            )}

            <div className="debt-reminder-actions">
              <button type="button" className="leave-secondary-button" onClick={previewMessages} disabled={busy || selectedLoans.length === 0 || selectionTooLarge}>
                {busy ? 'Please wait…' : 'Preview personalized messages'}
              </button>
              <button type="button" className="leave-text-button" onClick={onClose} disabled={busy}>Close</button>
            </div>

            {preview && (
              <section className="debt-reminder-preview" aria-label="Personalized reminder preview">
                <div className="debt-reminder-preview-heading">
                  <strong>{preview.eligible_count} message{preview.eligible_count === 1 ? '' : 's'} ready</strong>
                  {preview.skipped_count > 0 && <span>{preview.skipped_count} account{preview.skipped_count === 1 ? '' : 's'} will be skipped (no active balance or valid phone).</span>}
                </div>
                {preview.previews.map((item) => (
                  <article key={item.loan_id}>
                    <strong>{item.name || 'Customer'} · {item.business_name || 'Business'}</strong>
                    <span>{item.phone} · Outstanding: {formatMoney(item.outstanding_balance)}</span>
                    <p>{item.message}</p>
                  </article>
                ))}
                {preview.eligible_count > preview.previews.length && <p className="debt-reminder-hint">Showing the first {preview.previews.length} messages. Each selected account gets its own current balance and personalized text.</p>}
                <div className="debt-reminder-actions">
                  <button type="button" className="leave-secondary-button" onClick={() => setPreview(null)} disabled={busy}>Edit message</button>
                  <button type="button" className="leave-primary-button" onClick={confirmCampaign} disabled={busy}>
                    {busy ? 'Processing…' : schedule ? `Schedule ${preview.eligible_count} reminders` : `Confirm and send ${preview.eligible_count} reminders`}
                  </button>
                </div>
              </section>
            )}
          </div>
        ) : (
          <div className="debt-reminder-campaign-list">
            {campaigns.length === 0 ? <p className="leave-empty">No reminder campaigns yet.</p> : campaigns.map((campaign) => (
              <article className="debt-reminder-campaign" key={campaign.id}>
                <div>
                  <strong>{campaign.name}</strong>
                  <span>{statusLabel(campaign.status)} · {campaign.recipient_count} recipients · {campaign.sent_count} sent · {campaign.failed_count} failed</span>
                  {campaign.scheduled_at && <time>{new Date(`${campaign.scheduled_at}Z`).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} EAT</time>}
                </div>
                <div className="debt-reminder-campaign-actions">
                  <button type="button" className="leave-text-button" onClick={() => toggleCampaign(campaign.id)} disabled={busy}>
                    {expandedCampaign?.id === campaign.id ? 'Hide details' : 'Details'}
                  </button>
                  {campaign.status === 'SCHEDULED' && <button type="button" className="leave-text-button" onClick={() => cancelCampaign(campaign.id)} disabled={busy}>Cancel</button>}
                </div>
                {expandedCampaign?.id === campaign.id && (
                  <div className="debt-reminder-deliveries">
                    {expandedCampaign.recipients?.map((recipient) => (
                      <article key={recipient.id}>
                        <strong>{recipient.name || 'Customer'} · {formatMoney(recipient.outstanding_balance)}</strong>
                        <span>{recipient.phone} · {statusLabel(recipient.status)}</span>
                        {recipient.last_error && <span className="debt-reminder-error">{recipient.last_error}</span>}
                      </article>
                    ))}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
