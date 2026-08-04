import { useState, useRef } from 'react';
import { Plus, Trash2, FileText, Download, ArrowLeft, Calculator, Package, IndianRupee } from 'lucide-react';

const MATERIAL_PRESETS = [
  { name: 'Dangote Cement (50kg)', unit: 'Bag', rate: 340 },
  { name: 'Lafarge Cement (50kg)', unit: 'Bag', rate: 320 },
  { name: 'BUA Cement (50kg)', unit: 'Bag', rate: 310 },
  { name: 'Steel Rebar (12mm)', unit: 'Ton', rate: 285000 },
  { name: 'Steel Rebar (16mm)', unit: 'Ton', rate: 295000 },
  { name: 'Bending Wire', unit: 'Roll', rate: 4500 },
  { name: 'Sharp Sand', unit: 'Trip', rate: 35000 },
  { name: 'Plaster Sand', unit: 'Trip', rate: 30000 },
  { name: 'Granite (3/4)', unit: 'Trip', rate: 65000 },
  { name: 'Granite (1/2)', unit: 'Trip', rate: 60000 },
  { name: 'Blocks (9 inch)', unit: 'Piece', rate: 280 },
  { name: 'Blocks (6 inch)', unit: 'Piece', rate: 220 },
  { name: 'Marine Board', unit: 'Sheet', rate: 3200 },
  { name: 'Timber (2x3)', unit: 'Length', rate: 950 },
  { name: 'PVC Pipes (4 inch)', unit: 'Length', rate: 2800 },
  { name: 'Nails (3 inch)', unit: 'Kg', rate: 450 },
  { name: 'Paving Stones', unit: 'sqm', rate: 3500 },
  { name: 'Paint (Emulsion 20L)', unit: 'Bucket', rate: 18000 },
];

const GST_OPTIONS = [
  { label: 'No Tax', value: 0 },
  { label: 'GST 5%', value: 5 },
  { label: 'GST 12%', value: 12 },
  { label: 'GST 18%', value: 18 },
  { label: 'GST 28%', value: 28 },
];

const createEmptyItem = () => ({
  id: Date.now() + Math.random(),
  name: '',
  unit: 'Bag',
  quantity: '',
  rate: '',
  gst: 18,
});

export default function BillingCalculator({ onBack }) {
  const [items, setItems] = useState([createEmptyItem()]);
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [projectName, setProjectName] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState(`INV-${Date.now().toString().slice(-6)}`);
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().split('T')[0]);
  const [showPresets, setShowPresets] = useState(null); // index of item showing presets
  const printRef = useRef();

  const updateItem = (index, field, value) => {
    setItems(prev => prev.map((item, i) => i === index ? { ...item, [field]: value } : item));
  };

  const addItem = () => setItems(prev => [...prev, createEmptyItem()]);

  const removeItem = (index) => {
    if (items.length === 1) return;
    setItems(prev => prev.filter((_, i) => i !== index));
  };

  const selectPreset = (index, preset) => {
    setItems(prev => prev.map((item, i) => i === index ? {
      ...item,
      name: preset.name,
      unit: preset.unit,
      rate: preset.rate,
    } : item));
    setShowPresets(null);
  };

  // Calculations
  const getLineTotal = (item) => {
    const qty = parseFloat(item.quantity) || 0;
    const rate = parseFloat(item.rate) || 0;
    return qty * rate;
  };

  const getLineTax = (item) => {
    return getLineTotal(item) * ((parseFloat(item.gst) || 0) / 100);
  };

  const subtotal = items.reduce((sum, item) => sum + getLineTotal(item), 0);
  const totalTax = items.reduce((sum, item) => sum + getLineTax(item), 0);
  const grandTotal = subtotal + totalTax;

  const formatCurrency = (val) => {
    return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', minimumFractionDigits: 0 }).format(val);
  };

  const handlePrint = () => {
    const printContent = printRef.current;
    const win = window.open('', '', 'width=900,height=700');
    win.document.write(`
      <html>
        <head>
          <title>Invoice ${invoiceNumber}</title>
          <style>
            * { margin: 0; padding: 0; box-sizing: border-box; font-family: 'Outfit', sans-serif; }
            body { padding: 40px; color: #1a1a2e; }
            .inv-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 40px; border-bottom: 3px solid #00a884; padding-bottom: 20px; }
            .inv-logo { font-size: 28px; font-weight: 800; color: #00a884; }
            .inv-logo span { color: #1a1a2e; }
            .inv-meta { text-align: right; font-size: 13px; color: #666; }
            .inv-meta strong { color: #1a1a2e; display: block; font-size: 15px; }
            .inv-parties { display: flex; justify-content: space-between; margin-bottom: 30px; }
            .inv-party { font-size: 13px; color: #555; }
            .inv-party strong { color: #1a1a2e; font-size: 14px; display: block; margin-bottom: 4px; }
            table { width: 100%; border-collapse: collapse; margin-bottom: 24px; }
            th { background: #00a884; color: white; padding: 10px 12px; text-align: left; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; }
            td { padding: 10px 12px; border-bottom: 1px solid #eee; font-size: 13px; }
            tr:nth-child(even) { background: #f9f9f9; }
            .text-right { text-align: right; }
            .totals { display: flex; justify-content: flex-end; }
            .totals-table { width: 280px; }
            .totals-table td { padding: 8px 12px; font-size: 14px; }
            .totals-table .grand { font-size: 18px; font-weight: 700; color: #00a884; border-top: 2px solid #00a884; }
            .footer { margin-top: 60px; text-align: center; font-size: 11px; color: #999; border-top: 1px solid #eee; padding-top: 16px; }
          </style>
        </head>
        <body>
          <div class="inv-header">
            <div>
              <div class="inv-logo">Cut<span>struct</span></div>
              <div style="font-size: 12px; color: #888; margin-top: 4px;">Construction Procurement Solutions</div>
            </div>
            <div class="inv-meta">
              <strong>Invoice ${invoiceNumber}</strong>
              Date: ${invoiceDate}
            </div>
          </div>
          <div class="inv-parties">
            <div class="inv-party">
              <strong>Bill To:</strong>
              ${clientName || 'Client Name'}<br>
              ${clientPhone || 'Phone'}
            </div>
            <div class="inv-party" style="text-align: right;">
              <strong>Project:</strong>
              ${projectName || 'N/A'}
            </div>
          </div>
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Material</th>
                <th>Unit</th>
                <th class="text-right">Qty</th>
                <th class="text-right">Rate</th>
                <th class="text-right">Tax</th>
                <th class="text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              ${items.filter(i => i.name && i.quantity && i.rate).map((item, idx) => `
                <tr>
                  <td>${idx + 1}</td>
                  <td>${item.name}</td>
                  <td>${item.unit}</td>
                  <td class="text-right">${item.quantity}</td>
                  <td class="text-right">${formatCurrency(item.rate)}</td>
                  <td class="text-right">${item.gst}%</td>
                  <td class="text-right">${formatCurrency(getLineTotal(item) + getLineTax(item))}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
          <div class="totals">
            <table class="totals-table">
              <tr><td>Subtotal</td><td class="text-right">${formatCurrency(subtotal)}</td></tr>
              <tr><td>Tax</td><td class="text-right">${formatCurrency(totalTax)}</td></tr>
              <tr class="grand"><td><strong>Grand Total</strong></td><td class="text-right"><strong>${formatCurrency(grandTotal)}</strong></td></tr>
            </table>
          </div>
          <div class="footer">
            Powered by Cutstruct • One place for all the construction materials you need • cutstruct.com
          </div>
        </body>
      </html>
    `);
    win.document.close();
    win.print();
  };

  return (
    <div style={{
      flex: 1,
      display: 'flex',
      flexDirection: 'column',
      background: 'var(--wa-bg-default, #111b21)',
      color: 'var(--wa-text-primary, #e9edef)',
      overflow: 'hidden',
    }}>
      {/* Header */}
      <div style={{
        height: '59px',
        background: 'var(--wa-panel-header, #202c33)',
        display: 'flex',
        alignItems: 'center',
        padding: '0 20px',
        gap: '16px',
        borderBottom: '1px solid var(--wa-border, #222d34)',
        flexShrink: 0,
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
          background: 'linear-gradient(135deg, #00a884, #25d366)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <Calculator size={20} color="#fff" />
        </div>
        <div>
          <div style={{ fontSize: '16px', fontWeight: 600 }}>Billing Calculator</div>
          <div style={{ fontSize: '12px', color: 'var(--wa-text-secondary, #8696a0)' }}>
            Generate invoices for construction materials
          </div>
        </div>
      </div>

      {/* Scrollable Content */}
      <div ref={printRef} style={{
        flex: 1, overflowY: 'auto', padding: '24px',
        display: 'flex', flexDirection: 'column', gap: '20px',
      }}>
        {/* Client & Invoice Info */}
        <div style={{
          display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px',
          background: 'var(--wa-bg-panel, #202c33)',
          borderRadius: '16px', padding: '20px',
          border: '1px solid rgba(255,255,255,0.06)',
        }}>
          <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px' }}>
            <FileText size={18} color="#00a884" />
            <span style={{ fontSize: '15px', fontWeight: 600, color: '#00a884' }}>Invoice Details</span>
          </div>
          <InputField label="Invoice #" value={invoiceNumber} onChange={setInvoiceNumber} placeholder="INV-001" />
          <InputField label="Date" value={invoiceDate} onChange={setInvoiceDate} type="date" />
          <InputField label="Client Name" value={clientName} onChange={setClientName} placeholder="Enter client name" />
          <InputField label="Client Phone" value={clientPhone} onChange={setClientPhone} placeholder="+91 9876543210" />
          <div style={{ gridColumn: '1 / -1' }}>
            <InputField label="Project Name / Site" value={projectName} onChange={setProjectName} placeholder="e.g. Greenfield Tower Block A" />
          </div>
        </div>

        {/* Line Items */}
        <div style={{
          background: 'var(--wa-bg-panel, #202c33)',
          borderRadius: '16px', padding: '20px',
          border: '1px solid rgba(255,255,255,0.06)',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <Package size={18} color="#00a884" />
              <span style={{ fontSize: '15px', fontWeight: 600, color: '#00a884' }}>Materials</span>
            </div>
            <button onClick={addItem} style={{
              background: 'linear-gradient(135deg, #00a884, #25d366)',
              color: '#fff', border: 'none', borderRadius: '10px',
              padding: '8px 16px', fontSize: '13px', fontWeight: 600,
              cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px',
              transition: 'transform 0.15s',
            }}
              onMouseDown={e => e.currentTarget.style.transform = 'scale(0.97)'}
              onMouseUp={e => e.currentTarget.style.transform = 'scale(1)'}
            >
              <Plus size={14} /> Add Item
            </button>
          </div>

          {/* Table Header */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: '2.5fr 0.8fr 0.8fr 1fr 0.8fr 1.2fr 40px',
            gap: '10px', padding: '8px 12px',
            background: 'rgba(0,168,132,0.08)',
            borderRadius: '8px', marginBottom: '8px',
            fontSize: '11px', fontWeight: 700, color: '#00a884',
            textTransform: 'uppercase', letterSpacing: '0.5px',
          }}>
            <span>Material</span>
            <span>Unit</span>
            <span>Qty</span>
            <span>Rate (₦)</span>
            <span>Tax</span>
            <span style={{ textAlign: 'right' }}>Total</span>
            <span></span>
          </div>

          {/* Items */}
          {items.map((item, index) => (
            <div key={item.id} style={{ position: 'relative' }}>
              <div style={{
                display: 'grid',
                gridTemplateColumns: '2.5fr 0.8fr 0.8fr 1fr 0.8fr 1.2fr 40px',
                gap: '10px', padding: '8px 12px',
                background: index % 2 === 0 ? 'transparent' : 'rgba(255,255,255,0.02)',
                borderRadius: '8px',
                alignItems: 'center',
                transition: 'background 0.15s',
              }}>
                {/* Material name with preset dropdown */}
                <div style={{ position: 'relative' }}>
                  <input
                    type="text"
                    value={item.name}
                    onChange={e => updateItem(index, 'name', e.target.value)}
                    onFocus={() => setShowPresets(index)}
                    placeholder="Type or select..."
                    style={inputStyle}
                  />
                  {showPresets === index && (
                    <div style={{
                      position: 'absolute', top: '100%', left: 0, right: 0,
                      zIndex: 100, maxHeight: '200px', overflowY: 'auto',
                      background: '#1f2c33', border: '1px solid rgba(255,255,255,0.1)',
                      borderRadius: '8px', boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
                      marginTop: '4px',
                    }}>
                      {MATERIAL_PRESETS
                        .filter(p => !item.name || p.name.toLowerCase().includes(item.name.toLowerCase()))
                        .map(preset => (
                          <div
                            key={preset.name}
                            onClick={() => selectPreset(index, preset)}
                            style={{
                              padding: '8px 12px', fontSize: '13px', cursor: 'pointer',
                              borderBottom: '1px solid rgba(255,255,255,0.04)',
                              transition: 'background 0.1s',
                              display: 'flex', justifyContent: 'space-between',
                            }}
                            onMouseEnter={e => e.currentTarget.style.background = 'rgba(0,168,132,0.1)'}
                            onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                          >
                            <span>{preset.name}</span>
                            <span style={{ color: '#00a884', fontSize: '12px' }}>₦{preset.rate.toLocaleString()}/{preset.unit}</span>
                          </div>
                        ))}
                      <div
                        onClick={() => setShowPresets(null)}
                        style={{
                          padding: '6px 12px', fontSize: '11px', color: '#8696a0',
                          textAlign: 'center', cursor: 'pointer',
                        }}
                      >
                        Close
                      </div>
                    </div>
                  )}
                </div>

                {/* Unit */}
                <input
                  type="text"
                  value={item.unit}
                  onChange={e => updateItem(index, 'unit', e.target.value)}
                  style={inputStyle}
                />

                {/* Quantity */}
                <input
                  type="number"
                  min="0"
                  value={item.quantity}
                  onChange={e => updateItem(index, 'quantity', e.target.value)}
                  placeholder="0"
                  style={{ ...inputStyle, textAlign: 'right' }}
                />

                {/* Rate */}
                <input
                  type="number"
                  min="0"
                  value={item.rate}
                  onChange={e => updateItem(index, 'rate', e.target.value)}
                  placeholder="0"
                  style={{ ...inputStyle, textAlign: 'right' }}
                />

                {/* GST */}
                <select
                  value={item.gst}
                  onChange={e => updateItem(index, 'gst', parseFloat(e.target.value))}
                  style={{
                    ...inputStyle,
                    appearance: 'none',
                    cursor: 'pointer',
                    paddingRight: '8px',
                  }}
                >
                  {GST_OPTIONS.map(opt => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>

                {/* Line Total */}
                <div style={{
                  fontSize: '14px', fontWeight: 600,
                  color: getLineTotal(item) > 0 ? '#00a884' : 'var(--wa-text-secondary)',
                  textAlign: 'right',
                  fontVariantNumeric: 'tabular-nums',
                }}>
                  {getLineTotal(item) > 0 ? formatCurrency(getLineTotal(item) + getLineTax(item)) : '—'}
                </div>

                {/* Remove */}
                <button
                  onClick={() => removeItem(index)}
                  disabled={items.length === 1}
                  style={{
                    background: 'none', border: 'none', cursor: items.length === 1 ? 'not-allowed' : 'pointer',
                    color: items.length === 1 ? '#333' : '#ef4444',
                    opacity: items.length === 1 ? 0.3 : 0.7,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    transition: 'opacity 0.15s',
                    padding: '4px',
                  }}
                  onMouseEnter={e => { if (items.length > 1) e.currentTarget.style.opacity = '1'; }}
                  onMouseLeave={e => { if (items.length > 1) e.currentTarget.style.opacity = '0.7'; }}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Totals */}
        <div style={{
          background: 'var(--wa-bg-panel, #202c33)',
          borderRadius: '16px', padding: '24px',
          border: '1px solid rgba(255,255,255,0.06)',
          display: 'flex', justifyContent: 'flex-end',
        }}>
          <div style={{ width: '320px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
              <span style={{ color: 'var(--wa-text-secondary)', fontSize: '14px' }}>Subtotal</span>
              <span style={{ fontSize: '15px', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(subtotal)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
              <span style={{ color: 'var(--wa-text-secondary)', fontSize: '14px' }}>Tax (GST)</span>
              <span style={{ fontSize: '15px', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(totalTax)}</span>
            </div>
            <div style={{
              display: 'flex', justifyContent: 'space-between', padding: '14px 0',
              borderTop: '2px solid #00a884', marginTop: '4px',
            }}>
              <span style={{ fontSize: '18px', fontWeight: 700 }}>Grand Total</span>
              <span style={{
                fontSize: '22px', fontWeight: 800, color: '#00a884',
                fontVariantNumeric: 'tabular-nums',
              }}>
                {formatCurrency(grandTotal)}
              </span>
            </div>
          </div>
        </div>

        {/* Actions */}
        <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end', paddingBottom: '24px' }}>
          <button
            onClick={handlePrint}
            style={{
              background: 'linear-gradient(135deg, #00a884, #25d366)',
              color: '#fff', border: 'none', borderRadius: '12px',
              padding: '14px 28px', fontSize: '15px', fontWeight: 600,
              cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px',
              boxShadow: '0 4px 16px rgba(0,168,132,0.3)',
              transition: 'transform 0.15s, box-shadow 0.15s',
            }}
            onMouseDown={e => e.currentTarget.style.transform = 'scale(0.97)'}
            onMouseUp={e => e.currentTarget.style.transform = 'scale(1)'}
          >
            <Download size={18} /> Download / Print Invoice
          </button>
        </div>
      </div>
    </div>
  );
}

function InputField({ label, value, onChange, placeholder, type = 'text' }) {
  return (
    <div>
      <label style={{
        display: 'block', fontSize: '11px', fontWeight: 600, color: '#00a884',
        marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.5px',
      }}>
        {label}
      </label>
      <input
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        style={{
          width: '100%', boxSizing: 'border-box',
          background: 'var(--wa-compose-bg, #1f2c33)',
          border: '1.5px solid rgba(255,255,255,0.08)',
          borderRadius: '10px', padding: '10px 14px',
          fontSize: '14px', color: 'var(--wa-text-primary, #e9edef)',
          outline: 'none', transition: 'border-color 0.2s',
        }}
        onFocus={e => e.target.style.borderColor = '#00a884'}
        onBlur={e => e.target.style.borderColor = 'rgba(255,255,255,0.08)'}
      />
    </div>
  );
}

const inputStyle = {
  width: '100%', boxSizing: 'border-box',
  background: 'rgba(255,255,255,0.04)',
  border: '1px solid rgba(255,255,255,0.06)',
  borderRadius: '6px', padding: '8px 10px',
  fontSize: '13px', color: 'var(--wa-text-primary, #e9edef)',
  outline: 'none', transition: 'border-color 0.15s',
};

