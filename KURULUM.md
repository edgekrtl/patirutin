# PatiRutin — Kurulum Rehberi

## 1. Supabase hesabı oluştur

1. https://supabase.com adresine git
2. "Start your project" ile ücretsiz hesap oluştur
3. Yeni proje oluştur (isim: `patirutin`, şifre: güçlü bir şifre seç, bölge: en yakın)

## 2. Veritabanı tablolarını oluştur

1. Supabase Dashboard'da sol menüden **SQL Editor**'a tıkla
2. `supabase_schema.sql` dosyasının içeriğini kopyala
3. SQL Editor'a yapıştır ve **Run** butonuna bas
4. "Success" mesajı görmelisin

## 3. API anahtarlarını al

1. Sol menüden **Settings > API**'ye git
2. Şunları kopyala:
   - **Project URL** → `https://xxxx.supabase.co`
   - **anon public** anahtarı → `eyJ...`

## 4. .env.local dosyasını doldur

Proje klasöründeki `.env.local` dosyasını aç ve bilgileri gir:

```
VITE_SUPABASE_URL=https://xxxx.supabase.co
VITE_SUPABASE_ANON_KEY=eyJ...
```

## 5. Projeyi kur ve çalıştır

```bash
cd patirutin
npm install
npm run dev
```

Tarayıcıda `http://localhost:5173` adresini aç.

---

## 6. Telefona yükle (PWA)

### Android (Chrome)
1. Telefonda Chrome ile uygulamanın URL'sine git
2. Sağ üstteki **⋮** menüsüne tıkla
3. **"Ana ekrana ekle"** seçeneğine bas
4. Uygulama artık telefonda normal bir app gibi görünür

### iPhone (Safari)
1. Telefonda **Safari** ile uygulamanın URL'sine git
   *(Chrome veya Firefox ile çalışmaz, Safari olmalı)*
2. Alt ortadaki **Paylaş** butonuna bas (kare içinde yukarı ok)
3. **"Ana Ekrana Ekle"**'ye bas
4. İsmi "PatiRutin" olarak bırak, **Ekle**'ye bas

---

## 7. Yayına al (production)

Uygulamayı internette yayınlamak için **Vercel** önerilir:

```bash
npm install -g vercel
vercel
```

Vercel'de **Environment Variables** bölümüne `.env.local`'daki değerleri ekle.

---

## Supabase Auth ayarları (isteğe bağlı)

Supabase Dashboard > **Authentication > Settings**:

- **Email Confirmations**: Geliştirme aşamasında kapatabilirsin (kullanıcılar direkt giriş yapabilsin)
- **Site URL**: Production URL'ini gir (ör. `https://patirutin.vercel.app`)

---

## Dosya yapısı

```
patirutin/
  src/
    App.jsx                 ← Ana uygulama + tüm ekranlar
    App.css                 ← Global stiller
    main.jsx                ← React giriş noktası
    components/
      AuthScreen.jsx        ← Giriş / Kayıt / Şifre sıfırlama
    hooks/
      useAuth.js            ← Supabase auth hook
    lib/
      supabase.js           ← Supabase client
    utils/
      storage.js            ← Veri kayıt/yükleme (Supabase + localStorage)
  index.html
  vite.config.js            ← PWA ayarları dahil
  supabase_schema.sql       ← Veritabanı şeması
  .env.local                ← API anahtarları (commit etme!)
  .gitignore
  package.json
```
