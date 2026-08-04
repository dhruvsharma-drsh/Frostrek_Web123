import { useState, useEffect } from 'react';
import { Activity, ArrowLeft, Coins, MessageCircle, Mic, RefreshCw, BarChart2 } from 'lucide-react';
import { api } from './api';

export default function TokenDashboard({ onBack }) {
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);

  const fetchStats = async () => {
    setLoading(true);
    try {
      const res = await api.get('/usage/stats');
      if (res.data.success) {
        setStats(res.data.data);
      }
    } catch (err) {
      console.error('Failed to fetch usage stats', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStats();
  }, []);

  const formatCurrency = (val) => {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 4 }).format(val);
  };

  return (
    <div style={{
      flex: 1, display: 'flex', flexDirection: 'column',
      background: 'var(--wa-bg-default, #111b21)',
      color: 'var(--wa-text-primary, #e9edef)', overflow: 'hidden'
    }}>
      {/* Header */}
      <div style={{
        height: '59px', background: 'var(--wa-panel-header, #202c33)',
        display: 'flex', alignItems: 'center', padding: '0 20px', gap: '16px',
        borderBottom: '1px solid var(--wa-border, #222d34)', flexShrink: 0,
      }}>
        <button
          onClick={onBack}
          style={{
            background: 'none', border: 'none', color: 'var(--wa-text-secondary, #8696a0)',
            cursor: 'pointer', display: 'flex', alignItems: 'center', padding: '4px',
          }}
        >
          <ArrowLeft size={22} />
        </button>
        <div style={{
          width: '40px', height: '40px', borderRadius: '50%',
          background: 'linear-gradient(135deg, #FF6B6B, #FF8E53)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <Activity size={20} color="#fff" />
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: '16px', fontWeight: 600 }}>API Configuration & Token Usage</div>
          <div style={{ fontSize: '12px', color: 'var(--wa-text-secondary, #8696a0)' }}>
            Monitor real-time Gemini usage footprint and estimated cost
          </div>
        </div>
        <button
          onClick={fetchStats}
          style={{
            background: 'rgba(255,107,107,0.1)', border: 'none', color: '#FF6B6B',
            cursor: 'pointer', display: 'flex', alignItems: 'center', padding: '8px 12px',
            borderRadius: '8px', gap: '8px', fontSize: '13px', fontWeight: 600,
            transition: 'background 0.2s'
          }}
          onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,107,107,0.2)'}
          onMouseLeave={e => e.currentTarget.style.background = 'rgba(255,107,107,0.1)'}
        >
          <RefreshCw size={16} className={loading ? 'spinning' : ''} />
          Refresh
        </button>
      </div>

      {loading && !stats ? (
        <div style={{ display: 'flex', flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <div className="loader"></div>
        </div>
      ) : stats ? (
        <div style={{ flex: 1, overflowY: 'auto', padding: '24px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
          
          {/* Top Metrics Row */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '16px' }}>
            {/* Total Cost */}
            <div style={{
              background: 'var(--wa-bg-panel, #202c33)', border: '1px solid rgba(255,255,255,0.06)',
              borderRadius: '16px', padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#FF8E53' }}>
                <Coins size={20} />
                <span style={{ fontSize: '14px', fontWeight: 600 }}>Total Estimated Cost</span>
              </div>
              <div style={{ fontSize: '32px', fontWeight: 700, fontFamily: 'Outfit, sans-serif' }}>
                {formatCurrency(stats.totals.cost)}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--wa-text-secondary)' }}>Based on standard 1.5 Pro pricing</div>
            </div>

            {/* Total Input Tokens */}
            <div style={{
              background: 'var(--wa-bg-panel, #202c33)', border: '1px solid rgba(255,255,255,0.06)',
              borderRadius: '16px', padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#00a884' }}>
                <BarChart2 size={20} />
                <span style={{ fontSize: '14px', fontWeight: 600 }}>Context Input Tokens (Prompt)</span>
              </div>
              <div style={{ fontSize: '32px', fontWeight: 700, fontFamily: 'Outfit, sans-serif' }}>
                {(stats.totals.promptTokens).toLocaleString()}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--wa-text-secondary)' }}>$1.25 / 1M Tkns</div>
            </div>

            {/* Total Output Tokens */}
            <div style={{
              background: 'var(--wa-bg-panel, #202c33)', border: '1px solid rgba(255,255,255,0.06)',
              borderRadius: '16px', padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#53bdeb' }}>
                <MessageCircle size={20} />
                <span style={{ fontSize: '14px', fontWeight: 600 }}>Generated Words (Output)</span>
              </div>
              <div style={{ fontSize: '32px', fontWeight: 700, fontFamily: 'Outfit, sans-serif' }}>
                {(stats.totals.completionTokens).toLocaleString()}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--wa-text-secondary)' }}>$3.75 / 1M Tkns</div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>
             {/* Feature Breakdown Table */}
            <div style={{
              background: 'var(--wa-bg-panel, #202c33)', border: '1px solid rgba(255,255,255,0.06)',
              borderRadius: '16px', padding: '20px'
            }}>
              <div style={{ fontSize: '15px', fontWeight: 600, marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                Distribution by Feature
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {stats.features.length === 0 && <div style={{ fontSize: '13px', color: '#8696a0' }}>No usage logged yet.</div>}
                {stats.features.map(feat => (
                  <div key={feat.feature} style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    background: 'rgba(255,255,255,0.02)', padding: '12px 16px', borderRadius: '8px',
                    border: '1px solid rgba(255,255,255,0.04)'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <div style={{
                        padding: '8px', background: feat.feature === 'audio_transcription' ? 'rgba(83,189,235,0.1)' : 'rgba(0,168,132,0.1)',
                        color: feat.feature === 'audio_transcription' ? '#53bdeb' : '#00a884', borderRadius: '8px'
                      }}>
                        {feat.feature === 'audio_transcription' ? <Mic size={18} /> : <MessageCircle size={18} />}
                      </div>
                      <div style={{ textTransform: 'capitalize', fontSize: '14px', fontWeight: 500 }}>
                        {feat.feature.replace('_', ' ')}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: '15px', fontWeight: 600, fontFamily: 'Outfit, sans-serif' }}>{feat.totalTokens.toLocaleString()} tkns</div>
                      <div style={{ fontSize: '12px', color: '#FF8E53' }}>{formatCurrency(feat.totalCost)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Recent Logs Activity */}
            <div style={{
              background: 'var(--wa-bg-panel, #202c33)', border: '1px solid rgba(255,255,255,0.06)',
              borderRadius: '16px', padding: '20px'
            }}>
               <div style={{ fontSize: '15px', fontWeight: 600, marginBottom: '16px' }}>
                Recent Logs
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {stats.recent.length === 0 && <div style={{ fontSize: '13px', color: '#8696a0' }}>No models invoked.</div>}
                {stats.recent.map(log => (
                  <div key={log.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: '12px', padding: '10px 0', borderBottom: '1px solid rgba(255,255,255,0.04)'}}>
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: 500, color: '#e9edef', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {log.feature === 'audio_transcription' ? <Mic size={12} color="#53bdeb" /> : <MessageCircle size={12} color="#00a884" />}
                        {log.modelName} 
                        <span style={{color: '#8696a0', fontWeight: 400}}>- {log.contactId || 'System'}</span>
                      </div>
                      <div style={{ fontSize: '11px', color: '#8696a0', marginTop: '4px' }}>
                        {new Date(log.createdAt).toLocaleString()}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: '13px', fontWeight: 600, fontFamily: 'Outfit, sans-serif' }}>{(log.promptTokens + log.completionTokens).toLocaleString()}</div>
                      <div style={{ fontSize: '11px', color: '#FF8E53' }}>{formatCurrency(log.costCalculated)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <style>{`
        @keyframes spin { 100% { transform: rotate(360deg); } }
        .spinning { animation: spin 1s linear infinite; }
      `}</style>
    </div>
  );
}

