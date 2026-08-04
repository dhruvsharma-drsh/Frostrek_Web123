const fs = require('fs');
const path = require('path');

const dashPath = path.join(__dirname, 'frontend/src/components/WhatsAppBotDashboard.tsx');
let dashLines = fs.readFileSync(dashPath, 'utf8').split(/\r?\n/);

const logPath = path.join(process.env.USERPROFILE, '.gemini/antigravity-ide/brain/87d2e991-1ac7-40ec-87c8-bb6a72fb52b9/.system_generated/tasks/task-63.log');
const logContent = fs.readFileSync(logPath, 'utf8');

const logLines = logContent.split(/\r?\n/);
let removedLines = [];
let capture = false;

for (let i = 0; i < logLines.length; i++) {
    const line = logLines[i];
    if (line.includes('@@ -1315,132 +1316,8 @@')) {
        capture = true;
        continue;
    }
    if (capture) {
        if (line.startsWith('-')) {
            removedLines.push(line.substring(1)); // remove the '-'
        } else if (line.startsWith('+')) {
            // ignore additions
            if (line.includes('LeadManagementHub')) break; // Stop after replacing block
        } else if (line.startsWith(' ')) {
            // Stop if we go out of context
        }
    }
}

if (removedLines.length > 0) {
    // We want to replace lines 1319 to 1321 (1-indexed, so 1318 to 1320 0-indexed)
    // Let's verify line 1319
    if (dashLines[1318].includes('animate-in') && dashLines[1319].includes('LeadManagementHub')) {
        dashLines.splice(1318, 3, ...removedLines);
        fs.writeFileSync(dashPath, dashLines.join('\n'));
        console.log("Successfully replaced lines with extracted content.");
    } else {
        console.log("Line mismatch. Line 1319 is:", dashLines[1318]);
    }
} else {
    console.log("Could not extract removed lines");
}
