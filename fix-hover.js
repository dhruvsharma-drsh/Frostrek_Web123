const fs = require('fs');

const oldStr = `                              <td className="py-4 px-3 max-w-sm">
                                <div
                                  className="text-xs font-medium line-clamp-2"
                                  style={{ color: T.textSec }}
                                >
                                  {l.summary ||
                                    l.interest ||
                                    "Lead captured during chat."}
                                </div>
                              </td>`;

const newStr = `                              <td className="py-4 px-3 max-w-[200px]">
                                <div className="flex items-center gap-2 text-sm relative group cursor-default" style={{ color: T.textSec }}>
                                  <MessageSquare size={13} className="shrink-0 mt-0.5 self-start opacity-70" />
                                  <span className="truncate block w-full text-xs font-medium">
                                    {l.summary || l.interest || "Lead captured during chat."}
                                  </span>
                                  
                                  {(l.summary || l.interest) && (
                                    <div className="absolute left-0 top-full mt-2 w-max max-w-[300px] z-50 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-300 transform translate-y-1 group-hover:translate-y-0 pointer-events-none">
                                      <div className="bg-[#1a1a1a] border border-[#2a2a2a] shadow-xl rounded-xl p-4 text-xs text-white leading-relaxed whitespace-pre-wrap">
                                        {l.summary || l.interest || "Lead captured during chat."}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              </td>`;

function fixFile(file) {
    let content = fs.readFileSync(file, 'utf8');
    if (content.includes('<td className="py-4 px-3 max-w-sm">')) {
        content = content.replace(oldStr, newStr);
        fs.writeFileSync(file, content);
        console.log(`Fixed ${file}`);
    } else {
        console.log(`Could not find target in ${file}`);
    }
}

fixFile('frontend/src/components/UnifiedBotDashboard.tsx');
fixFile('frontend/src/components/WhatsAppBotDashboard.tsx');
