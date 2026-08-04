import re

with open(r'd:\work\Frosty-Saas\frontend\src\components\UnifiedBotDashboard.tsx', 'r', encoding='utf-8') as f:
    content = f.read()

# 1. Update mainTab state
content = re.sub(
    r"useState<'conversations' \| 'leads' \| 'meetings' \| 'apikey'>\('conversations'\);",
    "useState<'conversations' | 'leads' | 'meetings' | 'apikey' | 'settings'>('conversations');",
    content
)

# 2. Update activeSettingTab state
content = re.sub(
    r"useState<'menu' \| 'credits' \| 'persona' \| 'knowledge' \| 'whatsapp' \| 'aesthetics'>\('menu'\);",
    "useState<'credits' | 'persona' | 'knowledge' | 'whatsapp' | 'aesthetics'>('persona');",
    content
)

# 3. Update header settings button (it was setShowSettings(true))
content = content.replace(
    "onClick={() => setShowSettings(true)}",
    "onClick={() => setMainTab('settings')}"
)

# 4. Update tabItems array
tab_items_str = """  const tabItems = [
    { id: 'conversations', label: 'Conversations', icon: MessageSquare },
    { id: 'leads', label: 'Leads', icon: UserIcon },
    { id: 'meetings', label: 'Meetings', icon: Calendar },
    { id: 'apikey', label: 'API Key', icon: Key },
  ];"""
new_tab_items_str = """  const tabItems = [
    { id: 'conversations', label: 'Conversations', icon: MessageSquare },
    { id: 'leads', label: 'Leads', icon: UserIcon },
    { id: 'meetings', label: 'Meetings', icon: Calendar },
    { id: 'apikey', label: 'API Key', icon: Key },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];"""
content = content.replace(tab_items_str, new_tab_items_str)

# 5. Extract the content block from the modal
start_credits = content.find("activeSettingTab === 'credits' ? (")
end_modal = content.find("  // ═══════════════════════════════════════════════════════════════════════════\n  //  MAIN DASHBOARD RENDER")

end_aesthetics = content.rfind("                )}", start_credits, end_modal)

if start_credits == -1 or end_aesthetics == -1:
    print('Could not find the content blocks')
    exit(1)

settings_content = content[start_credits:end_aesthetics + 18]

# 6. Delete the entire modal block
start_modal = content.find("  // ═══════════════════════════════════════════════════════════════════════════\n  //  SETTINGS MODAL")
if start_modal != -1:
    content = content[:start_modal] + content[end_modal:]

# 7. Create the new Settings tab block
new_settings_tab = f"""
        {{/* ═══ 5. SETTINGS TAB ═══ */}}
        {{mainTab === 'settings' && (
          <motion.div
            initial={{{{ opacity: 0, y: 20 }}}}
            animate={{{{ opacity: 1, y: 0 }}}}
            transition={{{{ type: 'spring', stiffness: 200, damping: 25 }}}}
            className="flex flex-col gap-6 aww-fade"
          >
             {{/* Horizontal Tabs for Settings */}}
             <div className="flex items-center gap-3 overflow-x-auto no-scrollbar pb-2">
                {{[
                  {{ id: 'credits', label: 'Credits & Budget', icon: Zap }},
                  {{ id: 'persona', label: 'AI Persona', icon: Bot }},
                  {{ id: 'knowledge', label: 'Knowledge Base', icon: Database }},
                  {{ id: 'whatsapp', label: 'Meta Cloud API', icon: MessageCircle }},
                  {{ id: 'aesthetics', label: 'Widget Styling', icon: Palette }},
                ].map(t => (
                  <button
                    key={{t.id}}
                    onClick={{() => setActiveSettingTab(t.id as any)}}
                    className="flex items-center gap-2 px-5 py-3 rounded-full border transition-all whitespace-nowrap"
                    style={{{{ 
                      background: activeSettingTab === t.id ? T.card : T.surface,
                      borderColor: activeSettingTab === t.id ? T.border : 'transparent',
                      color: activeSettingTab === t.id ? T.text : T.textMuted,
                      boxShadow: activeSettingTab === t.id ? '0 4px 12px rgba(0,0,0,0.03)' : 'none'
                    }}}}
                  >
                    <t.icon size={{16}} />
                    <span style={{{{ fontSize: 13, fontWeight: 600 }}}}>{{t.label}}</span>
                  </button>
                ))}}
             </div>

             {{/* Settings Content Area */}}
             <div className="rounded-[28px] border bg-white/40 backdrop-blur-md p-8 relative z-10" style={{{{ borderColor: T.border, minHeight: 600 }}}}>
                 {{{settings_content}
             </div>
          </motion.div>
        )}}
"""

# 8. Insert it right before the last closing div of the dashboard content
end_of_return = content.rfind("      </div>\n    </div>\n  );")
content = content[:end_of_return] + new_settings_tab + content[end_of_return:]

with open(r'd:\work\Frosty-Saas\frontend\src\components\UnifiedBotDashboard.tsx', 'w', encoding='utf-8') as f:
    f.write(content)
print('Done!')
