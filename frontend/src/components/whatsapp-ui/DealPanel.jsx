import { RefreshCw, FileText, ShoppingCart, User, Phone, MapPin, Mail, AlertCircle, CheckCircle, Tag, DollarSign, DownloadCloud, X } from 'lucide-react';
import { useState } from 'react';
import { reanalyzeDeal, createOrder, downloadInvoice } from './api';

const badgeColors = {
  closed: { bg: '#d1f4cc', color: '#0f5132', icon: <CheckCircle size={14} /> },
  negotiating: { bg: '#fff3cd', color: '#856404', icon: <RefreshCw size={14} /> },
  pending: { bg: '#e9edef', color: 'var(--wa-text-secondary)', icon: <AlertCircle size={14} /> }
};

export default function DealPanel({ contact, deal, isOpen, onClose }) {
  const [loadingAction, setLoadingAction] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);

  if (!isOpen || !contact) return null;

  const handleAction = async (actionFn, actionName) => {
    setLoadingAction(actionName);
    setErrorMsg(null);
    try {
      await actionFn();
    } catch (err) {
      setErrorMsg(err.response?.data?.error || err.message);
    } finally {
      setLoadingAction(null);
    }
  };

  const status = deal?.status || 'pending';
  const data = deal?.extractedData || {};
  const statusConfig = badgeColors[status];

  return (
    <div className="deal-panel" style={{ transform: isOpen ? 'translateX(0)' : 'translateX(100%)' }}>
      <div className="wa-header" style={{ paddingLeft: '24px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '20px' }}>
          <X size={24} style={{ cursor: 'pointer', color: 'var(--wa-text-secondary)' }} onClick={onClose} />
          <span style={{ fontSize: '16px', fontWeight: '500', color: 'var(--wa-text-primary)' }}>Contact info</span>
        </div>
      </div>

      <div className="deal-panel-content">
        <div style={{ backgroundColor: 'var(--wa-bg-panel)', padding: '28px 20px', display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: '10px', boxShadow: '0 1px 3px rgba(11,20,26,.08)' }}>
           <div className="avatar" style={{ width: '200px', height: '200px', backgroundColor: '#6a7175', marginBottom: '16px' }}>
              <User size={100} color="#fff" />
           </div>
           <h2 style={{ fontSize: '24px', fontWeight: '400', color: 'var(--wa-text-primary)', marginBottom: '4px' }}>
             {contact.name !== 'Unknown' ? contact.name : contact.phoneNumber}
           </h2>
           <div style={{ fontSize: '16px', color: 'var(--wa-text-secondary)' }}>
             {contact.phoneNumber}
           </div>
        </div>

        {!deal ? (
          <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--wa-text-secondary)', backgroundColor: 'var(--wa-bg-panel)', boxShadow: '0 1px 3px rgba(11,20,26,.08)' }}>
            <FileText size={40} opacity={0.5} style={{ display: 'block', margin: '0 auto 16px' }} />
            No active deal analysis yet. Wait for Gemini AI to process new messages.
          </div>
        ) : (
          <>
            {data.summary && (
              <div className="info-card">
                <div className="info-card-title">AI Deal Summary</div>
                <div style={{ fontSize: '14px', lineHeight: '20px', color: 'var(--wa-text-primary)' }}>
                  {data.summary}
                </div>
                {data.dealStatusReason && (
                   <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px solid var(--wa-border)', fontSize: '13px', color: 'var(--wa-text-secondary)', lineHeight: '18px' }}>
                     {data.dealStatusReason}
                   </div>
                )}
                
                <div className={`status-badge ${status}`} style={{ display: 'flex', alignItems: 'center', gap: '6px', width: 'fit-content' }}>
                  {statusConfig.icon} {status}
                </div>
              </div>
            )}

            <div className="info-card">
              <div className="info-card-title">Customer Details</div>
              
              <div className="info-row">
                <div className="info-label"><Mail size={16} /> Email</div>
                <div className="info-value">
                  {contact.email || 'Not provided'}
                </div>
              </div>
              
              <div className="info-row">
                <div className="info-label"><MapPin size={16} /> Address</div>
                <div className="info-value">
                  {contact.address || 'Not provided'}
                </div>
              </div>
            </div>

            <div className="info-card">
              <div className="info-card-title">Deal Specifics</div>
              
              <div className="info-row">
                <div className="info-label"><Tag size={16} /> Product</div>
                <div className="info-value">
                  {deal.product || 'Not determined'}
                </div>
              </div>
              
              <div className="info-row">
                <div className="info-label"><DollarSign size={16} /> Price</div>
                <div className="info-value" style={{ fontWeight: '500', color: 'var(--wa-text-primary)' }}>
                  {deal.finalPrice || 'Not agreed'}
                </div>
              </div>
            </div>

            <div className="action-buttons">
              <button 
                className="btn btn-outline"
                disabled={loadingAction !== null}
                onClick={() => handleAction(() => reanalyzeDeal(deal.id), 'analyze')}
              >
                {loadingAction === 'analyze' ? <span className="loader" /> : <RefreshCw size={16} />} 
                Re-Analyze Chat
              </button>

              {status === 'closed' && deal.invoicePath && (
                <button 
                  className="btn" style={{ backgroundColor: '#25D366' }}
                  onClick={() => window.open(downloadInvoice(deal.id), '_blank')}
                >
                  <DownloadCloud size={16} /> Download Invoice
                </button>
              )}

              {status === 'closed' && !deal.orderId && (
                <button 
                  className="btn"
                  disabled={loadingAction !== null}
                  onClick={() => handleAction(() => createOrder(deal.id), 'order')}
                >
                  {loadingAction === 'order' ? <span className="loader" /> : <ShoppingCart size={16} />} 
                  Generate Order & Invoice
                </button>
              )}
              
              {deal.orderId && (
                <div style={{ textAlign: 'center', color: '#0f5132', fontSize: '13px', marginTop: '8px' }}>
                  ✓ Order created: #{deal.orderId}
                </div>
              )}

              {errorMsg && <div style={{ color: '#ea0038', fontSize: '13px', marginTop: '8px', textAlign: 'center' }}>{errorMsg}</div>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
