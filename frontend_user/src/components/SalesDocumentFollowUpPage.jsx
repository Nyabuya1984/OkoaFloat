import React from 'react';
import { RegistrationFollowUpTable } from './SalesRegistrationAnalytics';
import './sales/sales.css';

export default function SalesDocumentFollowUpPage() {
  return <section className="sales-reports-page sales-document-follow-up-page" aria-label="Document follow-up">
    <div className="sales-page-hero">
      <div>
        <p className="leave-kicker">SALES &amp; MARKETING</p>
        <h2>Document follow-up</h2>
        <p className="leave-muted">Review incomplete Agent and Sub-Agent registrations and send personalized SMS reminders.</p>
      </div>
    </div>
    <RegistrationFollowUpTable />
  </section>;
}
