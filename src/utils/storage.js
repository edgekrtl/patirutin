import { supabase } from '../lib/supabase';

// ─── Yerel önbellek (hızlı UI için) ─────────────────────
function localGet(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
}
function localSet(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
}

// ─── Köpek profili ───────────────────────────────────────
// Tüm profil verisi profile_json sütununa JSON olarak kaydedilir.
// Bu sayede yeni alanlar eklendiğinde şema değişikliği gerekmez.
export async function saveDog(dog, userId) {
  localSet(`patirutin_dog_${userId}`, dog);

  const { id, dogId, ...profileData } = dog;

  const { error } = await supabase
    .from('dogs')
    .upsert(
      {
        user_id: userId,
        name: dog.name || null,          // arama / görünürlük için ayrı sütun
        profile_json: JSON.stringify(profileData),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' }
    );

  if (error) {
    console.error('[PatiRutin] Dog save error:', error.message);
    return error;   // çağıran toast gösterebilir
  }
  return null;
}

export async function loadDog(userId) {
  const cached = localGet(`patirutin_dog_${userId}`);

  const { data, error } = await supabase
    .from('dogs')
    .select('*')
    .eq('user_id', userId)
    .single();

  if (data) {
    // Önce profile_json dene (yeni şema)
    if (data.profile_json) {
      try {
        const dog = JSON.parse(data.profile_json);
        localSet(`patirutin_dog_${userId}`, dog);
        return dog;
      } catch {}
    }
    // Fallback: eski şema — sütunlardan al
    const { user_id, id, created_at, updated_at, profile_json, ...dog } = data;
    localSet(`patirutin_dog_${userId}`, dog);
    return dog;
  }

  if (error && error.code !== 'PGRST116') {
    // PGRST116 = "no rows found" — normal durum, sessiz geç
    console.warn('[PatiRutin] Dog load error:', error.message);
  }

  return cached;
}

// ─── Etkinlik kayıtları ──────────────────────────────────
export async function saveEvent(event, userId) {
  // 1. localStorage'a tam event'i kaydet (dogId dahil)
  const cached = localGet(`patirutin_events_${userId}`) || [];
  const updated = [...cached.filter(e => e.id !== event.id), event];
  localSet(`patirutin_events_${userId}`, updated);

  // 2. Supabase'e dogId'siz kaydet — tablo şemasında bu kolon yok
  const { dogId, ...supabaseEvent } = event;
  const { error } = await supabase
    .from('events')
    .insert({ ...supabaseEvent, user_id: userId });

  if (error) {
    console.error('[PatiRutin] Event save error:', error.message);
    return error;
  }
  return null;
}

export async function deleteEvent(eventId, userId) {
  const cached = localGet(`patirutin_events_${userId}`) || [];
  localSet(`patirutin_events_${userId}`, cached.filter(e => e.id !== eventId));

  const { error } = await supabase
    .from('events')
    .delete()
    .eq('id', eventId)
    .eq('user_id', userId);
  if (error) console.warn('[PatiRutin] Event delete error:', error.message);
}

export async function loadEvents(userId) {
  const cached = localGet(`patirutin_events_${userId}`) || [];

  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  const { data, error } = await supabase
    .from('events')
    .select('*')
    .eq('user_id', userId)
    .gte('timestamp', thirtyDaysAgo.toISOString())
    .order('timestamp', { ascending: false });

  if (error) {
    console.warn('[PatiRutin] Events load error:', error.message);
    return cached;
  }

  if (data && data.length > 0) {
    const cachedMap = new Map(cached.map(e => [e.id, e]));
    const merged = data.map(e => {
      const { user_id, created_at, ...ev } = e;
      const cachedEv = cachedMap.get(ev.id);
      return cachedEv?.dogId ? { ...ev, dogId: cachedEv.dogId } : ev;
    });
    localSet(`patirutin_events_${userId}`, merged);
    return merged;
  }

  if (cached.length > 0) return cached;
  return [];
}

// ─── Tüm yerel veriyi Supabase'e yeniden gönder (zorla senkronize) ──
export async function pushLocalDataToSupabase(userId) {
  const dog    = localGet(`patirutin_dog_${userId}`);
  const events = localGet(`patirutin_events_${userId}`) || [];
  const errors = [];

  if (dog) {
    const err = await saveDog(dog, userId);
    if (err) errors.push('Profil: ' + err.message);
  }

  // Events: insert ignore duplicate IDs (upsert by id)
  for (const event of events) {
    const { dogId, ...supabaseEvent } = event;
    const { error } = await supabase
      .from('events')
      .upsert({ ...supabaseEvent, user_id: userId }, { onConflict: 'id', ignoreDuplicates: true });
    if (error && !error.message.includes('duplicate')) {
      errors.push('Etkinlik: ' + error.message);
    }
  }

  return errors;
}

// ─── Köpek profilini sil ────────────────────────────────
export async function deleteDogProfile(userId) {
  localStorage.removeItem(`patirutin_dog_${userId}`);
  const { error } = await supabase
    .from('dogs')
    .delete()
    .eq('user_id', userId);
  if (error) console.warn('[PatiRutin] Dog delete error:', error.message);
}

// ─── Oturum kapatıldığında local cache temizle ───────────
export function clearLocalCache(userId) {
  localStorage.removeItem(`patirutin_dog_${userId}`);
  localStorage.removeItem(`patirutin_events_${userId}`);
}
