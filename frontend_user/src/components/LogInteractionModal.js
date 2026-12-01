import React, { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import apiClient from '../services/debtCollectionApi';
import { apiUrl } from '../services/apiConfig';
import { getAuthToken } from '../services/authStorage';

const interactionTypes = [
  ['phone_off', 'Phone off / client unreachable'],
  ['no_answer', 'Phone ringing / nobody answered'],
  ['negotiation', 'Negotiation'],
  ['wrong_number', 'Wrong Number'],
  ['promise_to_pay', 'Promise to Pay'],
  ['callback_requested', 'Client requested a callback'],
  ['full_payment', 'Full Payment'],
  ['partial_payment', 'Partial Payment'],
];
const dispositionByOutcome = {
  phone_off: 'PHONE_OFF_UNREACHABLE',
  no_answer: 'RINGING_NO_ANSWER',
  wrong_number: 'WRONG_NUMBER',
  negotiation: 'NEGOTIATION',
  promise_to_pay: 'PROMISE_TO_PAY',
  callback_requested: 'CALLBACK_REQUESTED',
  partial_payment: 'PARTIAL_PAYMENT',
  full_payment: 'FULL_PAYMENT',
};

const formatMoney = (value) => new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 2,
}).format(Number(value) || 0);

const displayValue = (value) => value || 'Not provided';

const deliveryStatusLabel = (status) => ({
  PENDING: 'Pending',
  QUEUED: 'Queued for sending',
  SENDING: 'Sending',
  SENT: 'Sent successfully',
  FAILED: 'Failed',
  SKIPPED: 'Skipped',
}[status] || String(status || 'Unknown').replace(/_/g, ' '));

export default function LogInteractionModal({
  loan,
  onClose,
  onSave,
  onSendReminder,
  smsDeliveryRefreshKey = 0,
}) {
  const [submitError, setSubmitError] = useState('');
  const [smsDeliveries, setSmsDeliveries] = useState([]);
  const [smsDeliveryLoading, setSmsDeliveryLoading] = useState(true);
  const [smsDeliveryError, setSmsDeliveryError] = useState('');
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm({
    defaultValues: { outcome: '', follow_up_at: '', amount_paid: '', promised_amount: '', notes: '' },
  });
  const outcome = watch('outcome');
  const amountPaid = Number(watch('amount_paid') || 0);
  const remainingBalance = Math.max(0, Number(loan.loan_balance || 0) - amountPaid);
  const needsFollowUp = ['promise_to_pay', 'callback_requested'].includes(outcome);
  const followUpDateTime = watch('follow_up_at');
  const followUpDay = followUpDateTime
    ? new Intl.DateTimeFormat('en-KE', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(followUpDateTime))
    : '';
  const history = loan.history || [];
  const auditTrail = [
    ...history.map((entry) => ({
      id: `interaction-${entry.id}`,
      kind: 'interaction',
      occurredAt: entry.called_at,
      entry,
    })),
    ...smsDeliveries.map((delivery) => ({
      id: `sms-${delivery.id}`,
      kind: 'sms',
      occurredAt: delivery.sent_at || delivery.created_at,
      delivery,
    })),
  ].sort((first, second) => new Date(first.occurredAt) - new Date(second.occurredAt));
  const latestHistory = history[history.length - 1];
  const latestPromise = [...history]
    .reverse()
    .find((entry) => entry.disposition === 'PROMISE_TO_PAY');

  const loadSmsDeliveries = useCallback(async (silent = false) => {
    if (!silent) setSmsDeliveryLoading(true);
    try {
      const response = await apiClient.request({
        url: apiUrl(`/api/debt-collection/loans/${loan.id}/sms-deliveries`),
        method: 'GET',
        headers: { Authorization: `Bearer ${getAuthToken()}` },
      });
      if (response.data?.error) {
        throw new Error(response.data.error.message || 'Unable to load SMS delivery history.');
      }
      setSmsDeliveries(Array.isArray(response.data?.data) ? response.data.data : []);
      setSmsDeliveryError('');
    } catch (error) {
      setSmsDeliveryError(error.response?.data?.error?.message || error.message || 'Unable to load SMS delivery history.');
    } finally {
      if (!silent) setSmsDeliveryLoading(false);
    }
  }, [loan.id]);

  useEffect(() => {
    loadSmsDeliveries();
  }, [loadSmsDeliveries, smsDeliveryRefreshKey]);

  const hasPendingSmsDelivery = smsDeliveries.some((delivery) => (
    ['PENDING', 'QUEUED', 'SENDING'].includes(delivery.status)
  ));
  useEffect(() => {
    if (!hasPendingSmsDelivery) return undefined;
    const timer = window.setInterval(() => loadSmsDeliveries(true), 5000);
    return () => window.clearInterval(timer);
  }, [hasPendingSmsDelivery, loadSmsDeliveries]);

  const submit = async (values) => {
    setSubmitError('');
    const payload = {
      disposition: dispositionByOutcome[values.outcome],
      notes: values.notes.trim(),
    };
    if (needsFollowUp) {
      const [followUpDate, followUpTime] = values.follow_up_at.split('T');
      if (outcome === 'promise_to_pay') {
        payload.promised_date = followUpDate;
        payload.promised_time = followUpTime;
        payload.promised_amount = values.promised_amount;
      } else if (outcome === 'callback_requested') {
        payload.next_followup_at = values.follow_up_at;
      }
    }
    if (outcome === 'partial_payment') payload.amount_paid_reported = values.amount_paid;

    try {
      await onSave(payload);
      onClose();
    } catch (error) {
      setSubmitError(error.message || 'Unable to save this interaction.');
    }
  };

  return (
    <div className="debt-modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !isSubmitting) onClose();
    }}>
      <section className="debt-interaction-modal" role="dialog" aria-modal="true" aria-labelledby="log-interaction-title">
        <div className="debt-modal-heading">
          <div>
            <p className="leave-kicker">COLLECTOR WORKSPACE</p>
            <h2 id="log-interaction-title">Log interaction</h2>
            <p className="leave-muted">{loan.business_name} · {loan.agent_name}</p>
          </div>
          <button type="button" className="leave-text-button" onClick={onClose} disabled={isSubmitting} aria-label="Close interaction dialog">Close</button>
        </div>

        <div className="debt-current-balance">
          <span>Outstanding balance</span>
          <strong>{formatMoney(loan.outstanding_amount ?? loan.loan_balance)}</strong>
        </div>
        {onSendReminder && (
          <div className="debt-interaction-sms-notification">
            <p className="leave-kicker">SMS NOTIFICATION</p>
            <button
              type="button"
              className="leave-primary-button debt-interaction-reminder-button"
              onClick={onSendReminder}
            >
              Send SMS Reminder · {formatMoney(loan.outstanding_amount ?? loan.loan_balance)}
            </button>
          </div>
        )}

        <section className="debt-sms-delivery-history" aria-label="SMS delivery history">
          <div className="debt-sms-delivery-heading">
            <div>
              <p className="leave-kicker">SMS DELIVERY</p>
              <strong>Recent repayment reminders</strong>
            </div>
            <button
              type="button"
              className="leave-text-button"
              onClick={() => loadSmsDeliveries()}
              disabled={smsDeliveryLoading}
            >
              {smsDeliveryLoading ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
          {smsDeliveryError && <p className="debt-reminder-error" role="alert">{smsDeliveryError}</p>}
          {smsDeliveryLoading && !smsDeliveries.length
            ? <p className="leave-empty" role="status">Loading SMS delivery history…</p>
            : smsDeliveries.length === 0
              ? <p className="leave-empty">No SMS reminders sent for this account.</p>
              : (
                <div className="debt-sms-delivery-list">
                  {smsDeliveries.map((delivery) => (
                    <article key={delivery.id}>
                      <div className="debt-sms-delivery-summary">
                        <strong>{deliveryStatusLabel(delivery.status)}</strong>
                        <span>{delivery.campaign_name} · {delivery.phone}</span>
                        <time>{new Date(delivery.sent_at || delivery.created_at).toLocaleString()}</time>
                      </div>
                      <span>Balance in message: {formatMoney(delivery.outstanding_balance)}</span>
                      <p>{delivery.message}</p>
                      {delivery.attempts > 0 && <span>Send attempts: {delivery.attempts}</span>}
                      {delivery.provider_reference && <span>Provider reference: {delivery.provider_reference}</span>}
                      {delivery.last_error && <span className="debt-reminder-error">Details: {delivery.last_error}</span>}
                    </article>
                  ))}
                </div>
              )}
          <p className="debt-sms-delivery-note">
            “Sent successfully” means the SMS provider accepted the message; carrier delivery receipts are not available in this view.
          </p>
        </section>

        <section className="debt-pre-call-history" aria-label="Pre-call collection history">
          <div className="debt-pre-call-summary">
            <strong>Pre-call history</strong>
            {latestHistory ? (
              <>
                <span>Last contacted: {new Date(latestHistory.called_at).toLocaleString()}</span>
                <span>Previous collector: {latestHistory.collector_name || 'Not recorded'}</span>
                <span>Last disposition: {latestHistory.disposition.replace(/_/g, ' ')}</span>
                {latestHistory.notes && <span>Notes: {latestHistory.notes}</span>}
                {latestPromise && ['PROMISE_TO_PAY_ACTIVE', 'BROKEN_PROMISE'].includes(loan.collection_stage) && (
                  <span className={loan.collection_stage === 'BROKEN_PROMISE' ? 'debt-promise-broken' : 'debt-promise-active'}>
                    {loan.collection_stage === 'BROKEN_PROMISE' ? 'Broken promise' : 'Promise to pay'} ·
                    {' '}{latestPromise.promised_date || 'Date not recorded'}
                    {latestPromise.promised_amount
                      ? ` · ${formatMoney(latestPromise.promised_amount)}`
                      : ''}
                  </span>
                )}
              </>
            ) : <span>No prior collection attempts.</span>}
          </div>
          {auditTrail.length > 0 && (
            <details>
              <summary>View full chronological interaction history ({auditTrail.length})</summary>
              <div className="debt-pre-call-log">
                {auditTrail.map((item) => item.kind === 'sms' ? (
                  <article key={item.id}>
                    <strong>SMS reminder · {deliveryStatusLabel(item.delivery.status)}</strong>
                    <span>{new Date(item.occurredAt).toLocaleString()} · {item.delivery.phone}</span>
                    <p>{item.delivery.message}</p>
                    {item.delivery.last_error && <span className="debt-reminder-error">{item.delivery.last_error}</span>}
                  </article>
                ) : (
                  <article key={item.id}>
                    <strong>{item.entry.disposition.replace(/_/g, ' ')}</strong>
                    <span>{new Date(item.entry.called_at).toLocaleString()} · {item.entry.collector_name || 'Unknown collector'}</span>
                    {item.entry.notes && <p>{item.entry.notes}</p>}
                    {item.entry.promised_date && <span className={item.entry.id === latestPromise?.id && loan.collection_stage === 'BROKEN_PROMISE' ? 'debt-promise-broken' : 'debt-promise-active'}>
                      Promise due {item.entry.promised_date}
                      {item.entry.promised_amount ? ` · ${formatMoney(item.entry.promised_amount)}` : ''}
                    </span>}
                    {item.entry.next_followup_at && <span>Follow-up: {new Date(item.entry.next_followup_at).toLocaleString()}</span>}
                    {item.entry.amount_paid_reported && <span>Payment reported: {formatMoney(item.entry.amount_paid_reported)}</span>}
                  </article>
                ))}
              </div>
            </details>
          )}
        </section>

        <section className="debt-call-context" aria-label="Client and loan details">
          <div className="debt-call-context-heading">
            <div>
              <h3>Client details</h3>
              <p>Reference information for your call</p>
            </div>
            <span className="debt-call-status">{String(loan.status || 'unknown').replace(/_/g, ' ')}</span>
          </div>
          <dl className="debt-call-contact-grid">
            <div><dt>Debtor's first name</dt><dd>{displayValue(loan.first_name || loan.agent_name?.split(' ')[0])}</dd></div>
            <div><dt>Middle and last names</dt><dd>{displayValue(loan.other_names || loan.agent_name?.split(' ').slice(1).join(' '))}</dd></div>
            <div><dt>Primary phone number of the agent</dt><dd>{(loan.primary_phone || loan.agent_msisdn || loan.agent_number) ? <a href={`tel:${loan.primary_phone || loan.agent_msisdn || loan.agent_number}`}>{loan.primary_phone || loan.agent_msisdn || loan.agent_number}</a> : 'Not provided'}</dd></div>
            <div><dt>Phone number of the business owner</dt><dd>{loan.owner_msisdn ? <a href={`tel:${loan.owner_msisdn}`}>{loan.owner_msisdn}</a> : 'Not provided'}</dd></div>
            <div><dt>Phone number of the business operator</dt><dd>{loan.operator_msisdn ? <a href={`tel:${loan.operator_msisdn}`}>{loan.operator_msisdn}</a> : 'Not provided'}</dd></div>
            <div><dt>Agent number</dt><dd>{displayValue(loan.agent_number || loan.agent_no)}</dd></div>
            <div><dt>Store number</dt><dd>{displayValue(loan.store_number)}</dd></div>
            <div><dt>Registered name of the business</dt><dd>{displayValue(loan.business_name)}</dd></div>
            <div><dt>Physical location of the business</dt><dd>{displayValue(loan.business_location || loan.location)}</dd></div>
          </dl>

          <h3 className="debt-call-loan-heading">Loan summary</h3>
          <dl className="debt-call-financial-grid">
            <div><dt>Principal amount (original loan)</dt><dd>{formatMoney(loan.principal_amount ?? loan.loan_amount)}</dd></div>
            <div><dt>Total payments received to date</dt><dd>{formatMoney(loan.total_payments_received ?? loan.amount_paid)}</dd></div>
            <div><dt>Outstanding amount remaining</dt><dd>{formatMoney(loan.outstanding_amount ?? loan.loan_balance)}</dd></div>
            <div><dt>Number of loans borrowed</dt><dd>{loan.loans_borrowed ?? 'Not available'}</dd></div>
          </dl>
          <dl className="debt-call-loan-meta">
            <div><dt>Date the loan was disbursed</dt><dd>{displayValue(loan.disbursement_date || loan.loan_date)}</dd></div>
            <div><dt>Days since loan was issued</dt><dd>{loan.days_since_disbursed ?? loan.no_of_days ?? 'Not available'}</dd></div>
          </dl>
        </section>

        {submitError && <div className="leave-alert error" role="alert">{submitError}</div>}
        <form className="debt-modal-form" onSubmit={handleSubmit(submit)} noValidate>
          <fieldset className="debt-interaction-options">
            <legend>How did the call go?</legend>
            <input type="hidden" {...register('outcome', { required: 'Choose an interaction type.' })} />
            {interactionTypes.map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={`debt-interaction-option outcome-${value} ${outcome === value ? 'selected' : ''}`}
                aria-pressed={outcome === value}
                onClick={() => setValue('outcome', value, { shouldValidate: true, shouldDirty: true, shouldTouch: true })}
                aria-label={label}
              >
                <span>{label}</span>
                {outcome === value && <span className="debt-option-selected-mark" aria-hidden="true">✓</span>}
              </button>
            ))}
            {errors.outcome && <span className="debt-field-error">{errors.outcome.message}</span>}
          </fieldset>

          {needsFollowUp && (
            <>
              <label>
                {outcome === 'promise_to_pay'
                  ? 'Promised payment date and time'
                  : 'Preferred callback date and time'}
              <input
                type="datetime-local"
                {...register('follow_up_at', { required: 'Choose a follow-up date and time.' })}
                aria-invalid={Boolean(errors.follow_up_at)}
              />
              {errors.follow_up_at && <span className="debt-field-error">{errors.follow_up_at.message}</span>}
              {followUpDay && <span className="debt-follow-up-preview">Scheduled for {followUpDay}</span>}
              </label>
              {outcome !== 'callback_requested' && (
                <label>
                  Promised payment amount
                  <input
                    type="number"
                    min="0.01"
                    max={loan.outstanding_amount ?? loan.loan_balance}
                    step="0.01"
                    {...register('promised_amount', {
                      required: 'Enter the promised payment amount.',
                      min: { value: 0.01, message: 'Amount must be greater than zero.' },
                      max: { value: Number(loan.outstanding_amount ?? loan.loan_balance), message: 'Amount cannot exceed the outstanding balance.' },
                    })}
                    aria-invalid={Boolean(errors.promised_amount)}
                  />
                  {errors.promised_amount && <span className="debt-field-error">{errors.promised_amount.message}</span>}
                </label>
              )}
            </>
          )}

          {outcome === 'partial_payment' && (
            <label>
              Payment amount
              <input
                type="number"
                min="0.01"
                max={loan.outstanding_amount ?? loan.loan_balance}
                step="0.01"
                {...register('amount_paid', {
                  required: 'Enter the amount received.',
                  valueAsNumber: true,
                  min: { value: 0.01, message: 'Payment must be greater than zero.' },
                  max: { value: Number(loan.outstanding_amount ?? loan.loan_balance), message: 'Payment cannot exceed the outstanding balance.' },
                })}
                aria-invalid={Boolean(errors.amount_paid)}
              />
              {errors.amount_paid && <span className="debt-field-error">{errors.amount_paid.message}</span>}
              <span className="debt-remaining-balance">Remaining balance: {formatMoney(remainingBalance)}</span>
            </label>
          )}

          {outcome === 'full_payment' && (
            <p className="debt-full-payment-note">
              Confirm receipt of {formatMoney(loan.loan_balance)}. Saving this response will clear the outstanding balance.
            </p>
          )}

          <label>
            Notes
            <textarea rows="4" {...register('notes', { maxLength: { value: 2000, message: 'Notes must be 2,000 characters or fewer.' } })} />
            {errors.notes && <span className="debt-field-error">{errors.notes.message}</span>}
          </label>

          <div className="debt-modal-actions">
            <button type="button" className="leave-secondary-button" onClick={onClose} disabled={isSubmitting}>Cancel</button>
            <button type="submit" className="leave-primary-button" disabled={isSubmitting}>{isSubmitting ? 'Saving…' : 'Save interaction'}</button>
          </div>
        </form>
      </section>
    </div>
  );
}
