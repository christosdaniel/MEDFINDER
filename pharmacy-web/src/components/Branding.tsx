import { useState } from 'react';
import { Icon, imageUrl, useToast } from '@medfinder/web-shared';
import { api, type Pharmacy } from '../api';
import { applyAppearance, DEFAULT_APPEARANCE, type Appearance } from '../appearance';

// Same list as the API accepts (backend/src/lib/preferences.js).
export const BRAND_COLORS: [string, string][] = [
  ['Forest', '#0b4a2e'], ['Emerald', '#13734a'], ['Teal', '#0f5f63'], ['Ocean', '#1d5fa5'],
  ['Indigo', '#3b3f9c'], ['Plum', '#6b2f7a'], ['Berry', '#a12d4f'], ['Clay', '#9a4a1f'],
];

/** Brand colour and cover photo, with a preview of the pharmacy's page in the patient app. */
export function BrandCard({ pharmacy, onChange }: { pharmacy: Pharmacy; onChange: (p: Pharmacy) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cover = imageUrl(pharmacy.coverImageId);
  const colour = pharmacy.brandColor || BRAND_COLORS[0][1];

  const pickColour = async (c: string | null) => {
    setError('');
    try { const r = await api.patch('/pharmacy/me', { brandColor: c }); onChange(r.pharmacy); }
    catch (e: any) { setError(e.message); }
  };
  const upload = async (file?: File | null) => {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { setError('That photo is over 10 MB. Choose a smaller one.'); return; }
    setBusy(true); setError('');
    try { const fd = new FormData(); fd.append('image', file); const r = await api.post('/pharmacy/me/cover', fd); onChange(r.pharmacy); toast('Cover photo updated'); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true);
    try { const r = await api.del('/pharmacy/me/cover'); onChange(r.pharmacy); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="card">
      <h3>Your page in the app</h3>
      <p className="muted small mt-s">Patients see this banner at the top of your pharmacy page and on your card in search. Use a photo of your shopfront or counter; without one, your brand colour is used.</p>
      <div className="brand-grid mt">
        <div className="brand-preview" style={{ background: colour }} aria-label="Preview of your pharmacy page">
          {cover ? <img src={cover} alt="" /> : <Icon name="store" size={64} />}
          <div className="brand-preview-card">
            <span className="brand-preview-logo">{pharmacy.logoImageId ? <img src={imageUrl(pharmacy.logoImageId)!} alt="" /> : <Icon name="store" size={20} />}</span>
            <b>{pharmacy.name}</b>
            <span className="muted small">{pharmacy.address}{pharmacy.area ? `, ${pharmacy.area}` : ''}</span>
          </div>
        </div>
        <div className="stack" style={{ gap: 18 }}>
          <div>
            <div className="field-label">Cover photo</div>
            <div className="row mt-s" style={{ flexWrap: 'wrap', gap: 8 }}>
              <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
                {busy ? <span className="spinner" /> : <Icon name="upload" size={16} />} {cover ? 'Change cover photo' : 'Upload cover photo'}
                <input type="file" accept="image/*" hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
              </label>
              {cover && <button type="button" className="btn btn-ghost btn-sm" onClick={remove} disabled={busy}>Remove</button>}
            </div>
            <p className="muted small mt-s">A wide landscape photo works best. It is cropped to 1200 × 520.</p>
          </div>
          <div>
            <div className="field-label">Brand colour</div>
            <div className="swatches mt-s" role="radiogroup" aria-label="Brand colour">
              {BRAND_COLORS.map(([name, hex]) => (
                <button key={hex} type="button" role="radio" aria-checked={colour === hex} title={name} aria-label={name}
                  className={`swatch${colour === hex ? ' on' : ''}`} style={{ background: hex }} onClick={() => pickColour(hex)}>
                  {colour === hex && <Icon name="check" size={16} />}
                </button>
              ))}
            </div>
            <p className="muted small mt-s">Used behind your cover photo and on your card when there's no photo.</p>
          </div>
          {error && <span className="small" style={{ color: 'var(--red)' }}>{error}</span>}
        </div>
      </div>
    </div>
  );
}

const THEMES: [Appearance['theme'], string, string][] = [['system', 'System', 'Follows this computer'], ['light', 'Light', 'Bright and clear'], ['dark', 'Dark', 'Easier at night']];
const SIZES: [Appearance['textSize'], string][] = [['normal', 'Normal'], ['large', 'Large'], ['xlarge', 'Extra large']];

/** Theme and text size for the portal. Saved on the pharmacy's account, so staff get it on every computer. */
export function AppearanceCard({ pharmacy, onChange }: { pharmacy: Pharmacy; onChange: (p: Pharmacy) => void }) {
  const a = { ...DEFAULT_APPEARANCE, ...pharmacy.preferences };
  const [error, setError] = useState('');
  const set = async (p: Partial<Appearance>) => {
    applyAppearance({ ...a, ...p }); // instant, even before the save comes back
    setError('');
    try { const r = await api.patch('/pharmacy/me', { preferences: p }); onChange(r.pharmacy); } catch (e: any) { setError(e.message); }
  };
  return (
    <div className="card">
      <h3>Appearance</h3>
      <p className="muted small mt-s">How this portal looks for your staff. It doesn't change what patients see.</p>
      <div className="field-label mt">Theme</div>
      <div className="choice-row mt-s" role="radiogroup" aria-label="Theme">
        {THEMES.map(([v, label, sub]) => (
          <button key={v} type="button" role="radio" aria-checked={a.theme === v} className={`choice${a.theme === v ? ' on' : ''}`} onClick={() => set({ theme: v })}>
            <span className={`theme-swatch theme-${v}`} aria-hidden /><b>{label}</b><span className="muted small">{sub}</span>
          </button>
        ))}
      </div>
      <div className="field-label mt">Text size</div>
      <div className="choice-row mt-s" role="radiogroup" aria-label="Text size">
        {SIZES.map(([v, label], i) => (
          <button key={v} type="button" role="radio" aria-checked={a.textSize === v} className={`choice${a.textSize === v ? ' on' : ''}`} onClick={() => set({ textSize: v })}>
            <b style={{ fontSize: 15 + i * 3 }}>Aa</b><span>{label}</span>
          </button>
        ))}
      </div>
      {error && <p className="small mt-s" style={{ color: 'var(--red)' }}>{error}</p>}
    </div>
  );
}
