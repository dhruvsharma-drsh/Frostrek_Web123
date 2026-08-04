const fs = require('fs');

const file = 'frontend/src/components/WhatsAppBotDashboard.tsx';
let content = fs.readFileSync(file, 'utf8');

const oldStr = `                                  <td className="px-5 py-4 truncate text-sm">
                                    {l.summary || "—"}
                                  </td>`;

const newStr = `                                  <td className="px-5 py-4 max-w-[200px]">
                                    <div className="flex items-center gap-2 text-sm text-foreground/80 relative group cursor-default">
                                      <MessageSquare
                                        size={13}
                                        className="text-muted shrink-0 mt-0.5 self-start"
                                      />
                                      <span className="truncate block w-full">
                                        {l.summary || "—"}
                                      </span>

                                      {l.summary && (
                                        <div className="absolute left-0 top-full mt-2 w-max max-w-[300px] z-50 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-300 transform translate-y-1 group-hover:translate-y-0 pointer-events-none">
                                          <div className="bg-[#1a1a1a] border border-[#2a2a2a] shadow-xl rounded-xl p-4 text-xs text-white leading-relaxed whitespace-pre-wrap">
                                            {l.summary}
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  </td>`;

if (content.includes(oldStr)) {
    content = content.replace(oldStr, newStr);
    fs.writeFileSync(file, content);
    console.log('Fixed WhatsAppBotDashboard');
} else {
    console.log('Could not find string in WhatsAppBotDashboard');
}
