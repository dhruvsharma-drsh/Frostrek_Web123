const fs = require('fs');
const path = require('path');

const dashPath = path.join(__dirname, 'frontend/src/components/WhatsAppBotDashboard.tsx');
let dashContent = fs.readFileSync(dashPath, 'utf8');

const logPath = path.join(process.env.USERPROFILE, '.gemini/antigravity-ide/brain/87d2e991-1ac7-40ec-87c8-bb6a72fb52b9/.system_generated/tasks/task-63.log');
const logContent = fs.readFileSync(logPath, 'utf8');

// Extract the deleted lines from the diff
const lines = logContent.split('\n');
let inRemovedBlock = false;
let removedLines = [];

for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === '                       {hubTab === \'leads\' && (') {
        // Find where the diff starts in the file
    }
}
