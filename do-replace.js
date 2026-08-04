const fs = require('fs');

function extractBlock(filePath, startMarker, endMarker) {
    const lines = fs.readFileSync(filePath, 'utf8').split('\n');
    const startIdx = lines.findIndex(l => l.includes(startMarker));
    const endIdx = lines.findIndex((l, i) => i > startIdx && l.includes(endMarker));
    if (startIdx === -1 || endIdx === -1) {
        throw new Error(`Markers not found in ${filePath}`);
    }
    return lines.slice(startIdx, endIdx).join('\n') + '\n';
}

function replaceBlock(targetPath, startMarker, endMarker, replacement) {
    const lines = fs.readFileSync(targetPath, 'utf8').split('\n');
    const startIdx = lines.findIndex(l => l.includes(startMarker));
    const endIdx = lines.findIndex((l, i) => i > startIdx && l.includes(endMarker));
    if (startIdx === -1 || endIdx === -1) {
        throw new Error(`Markers not found in ${targetPath}`);
    }
    
    const newContent = [
        ...lines.slice(0, startIdx),
        replacement,
        ...lines.slice(endIdx)
    ].join('\n');
    
    fs.writeFileSync(targetPath, newContent);
    console.log(`Replaced in ${targetPath}`);
}

try {
    const waBlock = extractBlock('wa_aww.tsx', "hubTab === 'leads'", "hubTab === 'meetings'");
    const webBlock = extractBlock('web_aww.tsx', "hubTab === 'leads'", "hubTab === 'meetings'");
    const uniBlock = extractBlock('uni_aww.tsx', "mainTab === 'leads'", "mainTab === 'meetings'");

    replaceBlock('frontend/src/components/WhatsAppBotDashboard.tsx', "hubTab === 'leads'", "hubTab === 'meetings'", waBlock);
    replaceBlock('frontend/src/components/WebsiteBotDashboard.tsx', "hubTab === 'leads'", "hubTab === 'meetings'", webBlock);
    replaceBlock('frontend/src/components/UnifiedBotDashboard.tsx', "mainTab === 'leads'", "mainTab === 'meetings'", uniBlock);
    
    console.log("Success");
} catch(e) {
    console.error(e);
}
