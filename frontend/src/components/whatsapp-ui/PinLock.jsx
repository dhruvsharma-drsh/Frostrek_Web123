import React, { useState, useEffect } from 'react';
import { Lock, ShieldCheck, Mail, Key } from 'lucide-react';

export default function PinLock({ onAuthenticated }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [animating, setAnimating] = useState(false);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    // Check if already authenticated in session
    if (sessionStorage.getItem('dashboard_auth') === 'true') {
      onAuthenticated();
    }
  }, [onAuthenticated]);

  const handleLogin = (e) => {
    e.preventDefault();
    if (!email || !password) return; // Optional simple check

    // Any credential can login
    setSuccess(true);
    setAnimating(true);
    setTimeout(() => {
      sessionStorage.setItem('dashboard_auth', 'true');
      onAuthenticated();
    }, 600);
  };

  return (
    <div className={`pin-lock-overlay ${animating ? 'exit-anim' : ''}`}>
      <div className="pin-lock-card" style={{ padding: '40px 30px', maxWidth: '400px', width: '90%' }}>
        <div className="lock-icon-container">
          {success ? (
            <ShieldCheck size={48} className="success-icon" />
          ) : (
            <Lock size={48} />
          )}
        </div>
        
        <h2>Dashboard Login</h2>
        <p style={{ marginBottom: '24px' }}>Please login with your email and password to continue</p>

        <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ position: 'relative' }}>
            <Mail size={18} style={{ position: 'absolute', top: '12px', left: '12px', color: '#667781' }} />
            <input 
              type="email" 
              placeholder="Email (e.g. test@gmail.com)" 
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              style={{ width: '100%', padding: '12px 12px 12px 38px', borderRadius: '8px', border: '1px solid #d1d7db', fontSize: '15px' }}
              required
            />
          </div>
          
          <div style={{ position: 'relative' }}>
            <Key size={18} style={{ position: 'absolute', top: '12px', left: '12px', color: '#667781' }} />
            <input 
              type="password" 
              placeholder="Password" 
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={{ width: '100%', padding: '12px 12px 12px 38px', borderRadius: '8px', border: '1px solid #d1d7db', fontSize: '15px' }}
              required
            />
          </div>

          <button 
            type="submit" 
            style={{ 
              marginTop: '8px',
              padding: '12px', 
              backgroundColor: success ? '#00a884' : '#005c4b', 
              color: 'white', 
              border: 'none', 
              borderRadius: '8px', 
              fontSize: '16px', 
              fontWeight: '500',
              cursor: 'pointer',
              transition: 'all 0.2s'
            }}
          >
            {success ? 'Authenticating...' : 'Login'}
          </button>
        </form>
      </div>

      <div className="pin-footer" style={{ marginTop: '24px', color: '#667781', fontSize: '13px' }}>
        Powered by Frostrek Secure Systems <br/>
        <span style={{ fontSize: '11px', opacity: 0.7 }}>(Testing Mode: Any credentials accepted)</span>
      </div>
    </div>
  );
}
