const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// 1. Revert FAQSection.tsx
try {
    execSync('git checkout "src/app/(marketing)/FAQSection.tsx"', { cwd: __dirname });
    console.log('Reverted FAQSection.tsx');
} catch (e) {
    console.error('Failed to checkout FAQSection', e);
}

// 2. Set FAQSection.tsx background to #121212 (while keeping the colorful items)
const faqPath = path.join(__dirname, 'src', 'app', '(marketing)', 'FAQSection.tsx');
if (fs.existsSync(faqPath)) {
    let content = fs.readFileSync(faqPath, 'utf8');
    // The section has <section id="faq" className="relative pt-24 pb-24 bg-[#0F172A]"> or similar.
    content = content.replace(/<section id="faq" className="([^"]*)bg-\[[^\]]+\]([^"]*)"/g, '<section id="faq" className="$1bg-[#121212]$2"');
    content = content.replace(/<section id="faq" className="([^"]*)bg-slate-900([^"]*)"/g, '<section id="faq" className="$1bg-[#121212]$2"');
    
    // Check if the replacement worked, if not just replace the background globally where it makes sense
    content = content.replace(/bg-\[\#0B1120\]/g, 'bg-[#121212]');
    content = content.replace(/bg-\[\#0F172A\]/g, 'bg-[#121212]');
    content = content.replace(/bg-slate-900/g, 'bg-[#121212]');

    fs.writeFileSync(faqPath, content, 'utf8');
    console.log('Updated FAQSection background to #121212');
}

// 3. Update FrostyEngineHero.tsx colors
const heroPath = path.join(__dirname, 'src', 'components', 'FrostyEngineHero.tsx');
if (fs.existsSync(heroPath)) {
    let content = fs.readFileSync(heroPath, 'utf8');
    
    // Replace cyan/blue gradients with #847AB4
    content = content.replace(/rgba\(0,229,255/g, 'rgba(132,122,180');
    content = content.replace(/rgba\(59,130,246/g, 'rgba(132,122,180');
    content = content.replace(/to-cyan-300/g, 'to-[#847AB4]');
    content = content.replace(/bg-blue-500/g, 'bg-[#847AB4]');
    content = content.replace(/bg-\[\#00E5FF\]/gi, 'bg-[#847AB4]');
    content = content.replace(/#00E5FF/gi, '#847AB4');
    content = content.replace(/bg-blue-600/g, 'bg-[#847AB4]');
    
    fs.writeFileSync(heroPath, content, 'utf8');
    console.log('Updated FrostyEngineHero colors to #847AB4');
}
