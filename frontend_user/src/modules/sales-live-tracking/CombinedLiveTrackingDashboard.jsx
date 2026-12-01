import React, { useState } from 'react';
import { LiveLocationDashboard } from '../../components/OrganizationPages';
import SalesLiveTrackingDashboard from './SalesLiveTrackingDashboard';

export default function CombinedLiveTrackingDashboard() {
  const [agentLocations, setAgentLocations] = useState([]);

  return (
    <main className="combined-live-tracking">
      <SalesLiveTrackingDashboard embedded additionalPositions={agentLocations} />
      <LiveLocationDashboard
        hideMap
        onAgentLocationsChange={setAgentLocations}
      />
    </main>
  );
}
