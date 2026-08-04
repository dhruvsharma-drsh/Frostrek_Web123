const { execSync } = require('child_process');
const fs = require('fs');
try {
  const out = execSync('git show origin/awwwwards:frontend/src/components/WhatsAppBotDashboard.tsx').toString();
  fs.writeFileSync('wa_aww.tsx', out);
  console.log("Written wa_aww.tsx");
} catch(e) { console.error("wa error", e.message); }

try {
  const out2 = execSync('git show origin/awwwwards:frontend/src/components/LeadManagementHub.tsx').toString();
  fs.writeFileSync('lead_hub_aww.tsx', out2);
  console.log("Written lead_hub_aww.tsx");
} catch(e) { console.error("lead error", e.message); }
