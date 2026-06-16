import { useState } from 'react';

const C = {
  teal:      '#4BBFAB',
  tealDark:  '#35A090',
  coral:     '#E8826A',
  bg:        '#FAF9F7',
  card:      '#FFFFFF',
  text:      '#1A3532',
  muted:     '#7AADA8',
  border:    '#D8EDEA',
  error:     '#E07A5F',
  errorBg:   '#FDF0EC',
};

const font = "'Nunito', -apple-system, sans-serif";

function Input({ label, type, value, onChange, placeholder, autoComplete }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <label style={{ fontSize: '0.72rem', fontWeight: 700, color: C.muted, textTransform: 'uppercase', letterSpacing: '0.07em' }}>
        {label}
      </label>
      <input
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        style={{
          padding: '12px 14px', borderRadius: 14,
          border: `1.5px solid ${C.border}`,
          fontSize: '1rem', fontFamily: font,
          background: '#FDFDFD', color: C.text,
          outline: 'none', width: '100%', boxSizing: 'border-box',
          WebkitAppearance: 'none',
        }}
      />
    </div>
  );
}

export default function AuthScreen({ onSignIn, onSignUp, onResetPassword }) {
  const [mode, setMode]         = useState('login'); // login | register | reset
  const [email, setEmail]       = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm]   = useState('');
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState('');
  const [success, setSuccess]   = useState('');

  const reset = () => { setError(''); setSuccess(''); };

  const handleSubmit = async () => {
    setError(''); setSuccess('');
    if (!email) return setError('E-posta adresi gerekli.');
    if (mode !== 'reset' && !password) return setError('Şifre gerekli.');
    if (mode === 'register' && password !== confirm) return setError('Şifreler eşleşmiyor.');
    if (mode === 'register' && password.length < 6) return setError('Şifre en az 6 karakter olmalı.');

    setLoading(true);
    let err;
    if (mode === 'login') {
      err = await onSignIn(email, password);
    } else if (mode === 'register') {
      err = await onSignUp(email, password);
      if (!err) setSuccess('✅ Hesabın oluşturuldu! E-postana doğrulama bağlantısı gönderdik. Bağlantıya tıkladıktan sonra buradan giriş yapabilirsin.');
    } else {
      err = await onResetPassword(email);
      if (!err) setSuccess('Şifre sıfırlama bağlantısı e-postana gönderildi.');
    }
    if (err) setError(friendlyError(err.message));
    setLoading(false);
  };

  function friendlyError(msg) {
    if (msg.includes('Invalid login')) return 'E-posta veya şifre hatalı.';
    if (msg.includes('already registered')) return 'Bu e-posta zaten kayıtlı. Giriş yapmayı dene.';
    if (msg.includes('Email not confirmed')) return 'E-postanı henüz doğrulamadın. Gelen kutunu kontrol et.';
    if (msg.includes('rate limit')) return 'Çok fazla deneme. Lütfen biraz bekle.';
    return 'Bir sorun oluştu. Tekrar dene.';
  }

  return (
    <div style={{
      minHeight: '100vh', background: C.bg, fontFamily: font,
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      padding: '24px 20px',
    }}>
      {/* Logo + başlık */}
      <div style={{ textAlign: 'center', marginBottom: 32 }}>
        <div style={{ fontSize: '3.5rem', marginBottom: 8 }}>🐾</div>
        <h1 style={{ margin: 0, fontSize: '1.8rem', fontWeight: 900, color: C.teal, letterSpacing: '-0.01em' }}>
          Pati<span style={{ color: C.coral }}>Rutin</span>
        </h1>
        <p style={{ margin: '6px 0 0', fontSize: '0.82rem', color: C.muted }}>
          Can dostumun rutin takip ve tahmin asistanı
        </p>
      </div>

      {/* Kart */}
      <div style={{
        background: C.card, borderRadius: 24, padding: '28px 24px',
        width: '100%', maxWidth: 400,
        boxShadow: '0 4px 24px rgba(75,191,171,0.12)',
        border: `1px solid ${C.border}`,
        display: 'flex', flexDirection: 'column', gap: 20,
      }}>
        {/* Başlık */}
        <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800, color: C.text }}>
          {mode === 'login'    ? 'Giriş Yap'         :
           mode === 'register' ? 'Hesap Oluştur'     :
                                  'Şifre Sıfırla'}
        </h2>

        {/* Hata / Başarı */}
        {error && (
          <div style={{ background: C.errorBg, border: `1px solid ${C.coral}44`, borderRadius: 12, padding: '10px 14px', fontSize: '0.84rem', color: C.error }}>
            ⚠️ {error}
          </div>
        )}
        {success && (
          <div style={{ background: '#EAF7EE', border: '1px solid #5CAD7A44', borderRadius: 12, padding: '10px 14px', fontSize: '0.84rem', color: '#2E7D52' }}>
            ✅ {success}
          </div>
        )}

        {/* Form alanları */}
        <Input label="E-posta" type="email" value={email} onChange={v => { setEmail(v); reset(); }}
          placeholder="ornek@mail.com" autoComplete="email" />

        {mode !== 'reset' && (
          <Input label="Şifre" type="password" value={password} onChange={v => { setPassword(v); reset(); }}
            placeholder="En az 6 karakter" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
        )}

        {mode === 'register' && (
          <Input label="Şifre Tekrar" type="password" value={confirm} onChange={v => { setConfirm(v); reset(); }}
            placeholder="Aynı şifreyi tekrar gir" autoComplete="new-password" />
        )}

        {/* Ana buton */}
        <button
          onClick={handleSubmit}
          disabled={loading}
          style={{
            padding: '14px', borderRadius: 16, border: 'none', cursor: loading ? 'default' : 'pointer',
            background: loading ? C.border : `linear-gradient(135deg, ${C.teal}, ${C.tealDark})`,
            color: '#fff', fontWeight: 800, fontSize: '1rem', fontFamily: font,
            boxShadow: loading ? 'none' : `0 4px 14px ${C.teal}44`,
            transition: 'all 0.2s',
          }}
        >
          {loading ? 'Lütfen bekle…' :
           mode === 'login'    ? 'Giriş Yap'      :
           mode === 'register' ? 'Hesap Oluştur'  :
                                  'Sıfırlama Bağlantısı Gönder'}
        </button>

        {/* Geçiş linkleri */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center' }}>
          {mode === 'login' && (
            <>
              <button onClick={() => { setMode('register'); reset(); }} style={linkBtn}>
                Hesabın yok mu? <strong>Kayıt ol</strong>
              </button>
              <button onClick={() => { setMode('reset'); reset(); }} style={linkBtn}>
                Şifreni mi unuttun? <strong>Sıfırla</strong>
              </button>
            </>
          )}
          {mode !== 'login' && (
            <button onClick={() => { setMode('login'); reset(); }} style={linkBtn}>
              ← Giriş ekranına dön
            </button>
          )}
        </div>
      </div>

      <p style={{ marginTop: 24, fontSize: '0.7rem', color: C.border, textAlign: 'center' }}>
        Verilen bilgiler güvenli biçimde şifrelenerek saklanır.
      </p>
    </div>
  );
}

const linkBtn = {
  background: 'none', border: 'none', cursor: 'pointer',
  fontSize: '0.84rem', color: '#7AADA8', fontFamily: font,
  padding: '2px 0',
};
