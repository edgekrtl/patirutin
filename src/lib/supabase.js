import { createClient } from '@supabase/supabase-js';

// Bu değerleri Supabase Dashboard > Settings > API'den al
// .env.local dosyasına ekle (asla commit etme!)
const SUPABASE_URL  = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_ANON) {
  console.error(
    '[PatiRutin] Supabase bilgileri eksik!\n' +
    'Proje kökünde .env.local dosyası oluştur:\n' +
    'VITE_SUPABASE_URL=https://xxxx.supabase.co\n' +
    'VITE_SUPABASE_ANON_KEY=eyJ...'
  );
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON);
