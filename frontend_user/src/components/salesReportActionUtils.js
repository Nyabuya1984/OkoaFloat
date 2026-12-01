export const reportValue = (report, field) => report?.[field] ?? report?.client_record?.[field] ?? '';

export const appointmentDateOf = (report) => reportValue(report, 'appointment_date')
  || report?.client_record?.new?.appointmentDate
  || '';

export const appointmentTimeOf = (report) => reportValue(report, 'appointment_time')
  || report?.client_record?.new?.appointmentTime
  || '';

export const isAppointmentReport = (report) => reportValue(report, 'outcome') === 'appointment'
  || reportValue(report, 'interest_next_step') === 'appointment'
  || report?.client_record?.new?.interestedOutcome === 'appointment';

export const appointmentStatusOf = (report, now = new Date()) => {
  if (!isAppointmentReport(report)) return 'none';
  const savedStatus = reportValue(report, 'appointment_status');
  if (savedStatus === 'completed' || savedStatus === 'cancelled') return savedStatus;
  const date = appointmentDateOf(report);
  const time = appointmentTimeOf(report);
  if (!date || !time) return 'unscheduled';
  const scheduledAt = new Date(`${date}T${time}`);
  if (!Number.isFinite(scheduledAt.getTime())) return 'unscheduled';
  return scheduledAt < now ? 'overdue' : 'upcoming';
};

export const reportHasReferral = (report) => reportValue(report, 'referral_agreed') === 'yes'
  || Number(reportValue(report, 'referral_count')) > 0
  || Boolean(
    reportValue(report, 'referral_name')
    || reportValue(report, 'referral_contact_number')
    || reportValue(report, 'referral_details')
    || report?.client_record?.existing?.referralDetails,
  );

export const referralFollowUpStatusOf = (report) => {
  const status = reportValue(report, 'referral_follow_up')?.status;
  if (status === 'completed') return 'completed';
  return reportHasReferral(report) ? 'open' : 'none';
};
