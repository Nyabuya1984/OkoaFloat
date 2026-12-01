export const DEBT_COLLECTION_IMPORT_FIELDS = [
  'loan_id',
  'first_name',
  'middle_last_name',
  'primary_phone',
  'business_owner_phone',
  'business_operator_phone',
  'agent_number',
  'store_number',
  'registered_business_name',
  'business_location',
  'secondary_contact_notes',
  'principal_amount',
  'total_payments_received',
  'outstanding_amount',
  'disbursement_date',
  'status',
];

export const downloadDebtCollectionTemplate = () => {
  const csv = `\ufeff${DEBT_COLLECTION_IMPORT_FIELDS.join(',')}\r\n`;
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'debt-collection-import-template.csv';
  link.click();
  URL.revokeObjectURL(url);
};
