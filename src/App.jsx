import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useAuth } from './hooks/useAuth';
import { saveDog, loadDog, saveEvent, loadEvents, deleteEvent, clearLocalCache, deleteDogProfile, pushLocalDataToSupabase } from './utils/storage';
import AuthScreen from './components/AuthScreen';
import './App.css';

// ─── Renk paleti ─────────────────────────────────────────
const C = {
  teal:       '#4BBFAB', tealDark:  '#35A090', tealDeep: '#1E7268',
  tealLight:  '#E8F8F5', tealBorder:'#C2EAE4',
  coral:      '#E8826A', coralDark: '#D06350',
  coralLight: '#FDF0EC', coralBorder:'#F5C9BC',
  bg:         '#FAF9F7', card:      '#FFFFFF',
  text:       '#1A3532', muted:     '#7AADA8', border: '#D8EDEA',
  nightBg:    '#0A1412', nightCard: '#0E1C1A',
  nightText:  '#C8E6E2', nightMuted:'#4A7A74', nightBorder:'#1A3330',
};

// ─── Etkinlik tipleri ────────────────────────────────────
const EVENT_TYPES = {
  pee:      { id:'pee',      emoji:'💦', label:'İşeme' },
  poop:     { id:'poop',     emoji:'💩', label:'Kaka' },
  food:     { id:'food',     emoji:'🍽️', label:'Mama' },
  water:    { id:'water',    emoji:'💧', label:'Su' },
  walk:     { id:'walk',     emoji:'🚶', label:'Yürüyüş' },
  bath:     { id:'bath',     emoji:'🛁', label:'Banyo' },
  sleep:    { id:'sleep',    emoji:'😴', label:'Uyku' },
  accident: { id:'accident', emoji:'⚠️', label:'Kaza' },
  noRelief: { id:'noRelief', emoji:'❌', label:'Çıktı, yapmadı' },
};

// ─── Yardımcılar ─────────────────────────────────────────
function isNightTime() { const h = new Date().getHours(); return h >= 23 || h < 6; }
function hoursSince(iso) { if (!iso) return null; return (Date.now() - new Date(iso).getTime()) / 3600000; }
function formatHoursAgo(h) {
  if (h === null) return '—';
  if (h < 1) return `${Math.round(h * 60)} dk önce`;
  return `${h.toFixed(1)} sa önce`;
}
function formatTime(iso) { if (!iso) return ''; return new Date(iso).toLocaleTimeString('tr-TR', { hour:'2-digit', minute:'2-digit' }); }
function formatDateEU(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  return `${String(d.getDate()).padStart(2,'0')}.${String(d.getMonth()+1).padStart(2,'0')}.${d.getFullYear()}`;
}
function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso), today = new Date();
  if (d.toDateString() === today.toDateString()) return 'Bugün';
  const y = new Date(today); y.setDate(today.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Dün';
  return formatDateEU(iso);
}

// ─── LocalStorage helpers ────────────────────────────────
function localGet(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
}
function localSet(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
}

// ─── Tahmin sabitleri ────────────────────────────────────
const CONFIG = {
  pee: {
    fallback:            { small:4.2, medium:5.0, large:5.8, unknown:5.0 },
    foodBonus:           6,
    waterBonus:          10,
    accidentBonus:       8,
    homeAloneBonus:      7,
    nightBonus:          5,
    recentFoodWindow:    4,
    recentWaterWindow:   2.5,
    recentAccidentWindow:24,
  },
  poop: {
    fallback:            18,
    foodBonus:           10,
    recentFoodWindow:    8,
  },
  ageMult: { puppy:0.65, senior:0.8, adult:1.0, unknown:1.0 },
};

// ─── Tahmin motoru ───────────────────────────────────────
function ageMult(s) { return CONFIG.ageMult[s] ?? 1.0; }
function getIntervals(events, type) {
  const s = events.filter(e=>e.type===type).sort((a,b)=>new Date(a.timestamp)-new Date(b.timestamp));
  const out = [];
  for (let i=1;i<s.length;i++) { const g=(new Date(s[i].timestamp)-new Date(s[i-1].timestamp))/3600000; if(g>0.25&&g<48) out.push(g); }
  return out;
}
function calcConfidence(events, type) { const n=events.filter(e=>e.type===type).length; return n<5?'düşük':n<15?'orta':'yüksek'; }
function getRisk(score) {
  if (score<=35) return { label:'Düşük',           color:C.teal,    bg:C.tealLight,  nightBg:'#081A17' };
  if (score<=65) return { label:'Takipte',         color:'#E5A94B', bg:'#FDF6E8',    nightBg:'#1A1200' };
  if (score<=85) return { label:'Yakında',         color:C.coral,   bg:C.coralLight, nightBg:'#1A0A06' };
  return              { label:'Yüksek Olabilir', color:'#C0392B', bg:'#FDECEA',    nightBg:'#1A0404' };
}
function calcPrediction(dog, events, homeAlone, nt) {
  const now = Date.now();
  const recent = (h) => events.filter(e=>(now-new Date(e.timestamp).getTime())<h*3600000);
  const peeEvs = events.filter(e=>e.type==='pee').sort((a,b)=>new Date(b.timestamp)-new Date(a.timestamp));
  const hPee = peeEvs[0] ? hoursSince(peeEvs[0].timestamp) : null;
  const peeInts = getIntervals(events,'pee');
  const fallP = CONFIG.pee.fallback[dog.size||'unknown'] * ageMult(dog.ageStage);
  const expP = peeInts.length>=3 ? (peeInts.slice(-6).reduce((a,b)=>a+b,0)/Math.min(peeInts.length,6))*ageMult(dog.ageStage) : fallP;
  let peeScore = hPee!==null ? (hPee/expP)*100 : 55;
  if (recent(CONFIG.pee.recentFoodWindow).some(e=>e.type==='food'))         peeScore += CONFIG.pee.foodBonus;
  if (recent(CONFIG.pee.recentWaterWindow).some(e=>e.type==='water'))       peeScore += CONFIG.pee.waterBonus;
  if (recent(CONFIG.pee.recentAccidentWindow).some(e=>e.type==='accident')) peeScore += CONFIG.pee.accidentBonus;
  if (homeAlone) peeScore += CONFIG.pee.homeAloneBonus;
  if (nt)        peeScore += CONFIG.pee.nightBonus;
  peeScore = Math.min(100, Math.max(0, peeScore));
  const poopEvs = events.filter(e=>e.type==='poop').sort((a,b)=>new Date(b.timestamp)-new Date(a.timestamp));
  const hPoop = poopEvs[0] ? hoursSince(poopEvs[0].timestamp) : null;
  const poopInts = getIntervals(events,'poop');
  const expPoop = poopInts.length>=3 ? poopInts.slice(-4).reduce((a,b)=>a+b,0)/Math.min(poopInts.length,4) : CONFIG.poop.fallback*ageMult(dog.ageStage);
  let poopScore = hPoop!==null ? (hPoop/expPoop)*100 : 40;
  if (recent(CONFIG.poop.recentFoodWindow).some(e=>e.type==='food')) poopScore += CONFIG.poop.foodBonus;
  poopScore = Math.min(100, Math.max(0, poopScore));
  return { peeScore:Math.round(peeScore), poopScore:Math.round(poopScore),
    peeConfidence:calcConfidence(events,'pee'), poopConfidence:calcConfidence(events,'poop'),
    hoursSincePee:hPee, hoursSincePoop:hPoop, expectedPeeInterval:expP, expectedPoopInterval:expPoop };
}
function generateInsightText(pred, dog, homeAlone, nt) {
  const name = dog.name ? `${dog.name}'nin` : 'köpeğinin';
  const { peeScore,poopScore,hoursSincePee,hoursSincePoop,peeConfidence,poopConfidence } = pred;
  const lines = [];
  if (peeConfidence==='düşük') lines.push(`${name} rutinini henüz öğreniyorum — işeme tahmini şimdilik biraz ihtiyatlı.`);
  else if (peeScore>=70) lines.push(`İşeme ihtiyacı artıyor olabilir.${hoursSincePee!==null?` Son işeme yaklaşık ${hoursSincePee.toFixed(1)} saat önce.`:''}`);
  else if (peeScore>=40) lines.push(`İşeme ihtiyacı orta düzeyde görünüyor — takipte kalmak iyi olur.`);
  else lines.push(`İşeme ihtiyacı şu an düşük görünüyor.`);
  if (poopConfidence==='düşük') lines.push(`Kaka rutini henüz öğreniliyor — tahmin ihtiyatlı tutuldu.`);
  else if (poopScore>=70) lines.push(`Kaka ihtiyacı birikmiş olabilir.${hoursSincePoop!==null?` Son kaka yaklaşık ${hoursSincePoop.toFixed(1)} saat önce.`:''}`);
  if (nt) lines.push(`Uyumadan önce kısa bir dışarı çıkış seni daha rahat hissettirirken köpeğini de rahatlatabilir.`);
  if (homeAlone) lines.push((peeScore>=66||poopScore>=66) ? `Şu an çıkmak biraz riskli olabilir — önce kısa bir yürüyüş yardımcı olabilir.` : `İhtiyaç düşük görünüyor — bugünkü kayıtlara göre kısa süreliğine çıkmak sorun olmayabilir.`);
  return lines;
}

// ─── Streak hesaplama ────────────────────────────────────
function calcStreak(events) {
  if (!events || events.length === 0) return 0;
  const today = new Date();
  today.setHours(0,0,0,0);
  let streak = 0;
  let checkDay = new Date(today);
  while (true) {
    const dayStart = new Date(checkDay);
    const dayEnd = new Date(checkDay);
    dayEnd.setHours(23,59,59,999);
    const hasEvent = events.some(e => {
      const d = new Date(e.timestamp);
      return d >= dayStart && d <= dayEnd;
    });
    if (!hasEvent) break;
    streak++;
    checkDay.setDate(checkDay.getDate() - 1);
  }
  return streak;
}

// ─── Rutin önerileri ─────────────────────────────────────
function calcSuggestions(dog, events) {
  const suggestions = [];
  const now = Date.now();
  const last3Days = events.filter(e => now - new Date(e.timestamp).getTime() < 72 * 3600000);
  const last7Days = events.filter(e => now - new Date(e.timestamp).getTime() < 168 * 3600000);

  // ── Az kayıt var → henüz kişisel öneri üretemiyoruz
  if (events.length < 5) {
    suggestions.push({
      id: 'few_records',
      type: 'info',
      emoji: '📊',
      title: 'Öneriler kişiselleşiyor',
      text: 'Daha fazla kayıt girdikçe sana özel öneriler oluşturacağım. Şimdilik genel ipuçlarına göz atabilirsin.',
      dismissable: false,
    });
    return suggestions;
  }

  // ── Profil bazlı öneriler ────────────────────────────
  if (dog?.ageStage === 'puppy') {
    suggestions.push({
      id: 'puppy_freq',
      type: 'info',
      emoji: '🐣',
      title: 'Yavru köpek rutini',
      text: 'Yavrular mesanelerini henüz tam kontrol edemiyor. Her 1,5–2 saatte bir dışarı çıkarmayı dene; yemek, uyku ve oyun sonrası dışarı çıkış şart.',
      dismissable: true,
    });
  }
  if (dog?.ageStage === 'senior') {
    suggestions.push({
      id: 'senior_freq',
      type: 'info',
      emoji: '🐾',
      title: 'Yaşlı köpek rutini',
      text: 'Yaşlı köpekler daha sık ihtiyaç duyabilir. Aralıkları kısaltmak ve dışarı çıkışları düzenli tutmak onları rahatlatır.',
      dismissable: true,
    });
  }
  if (dog?.size === 'small') {
    suggestions.push({
      id: 'small_freq',
      type: 'info',
      emoji: '🐩',
      title: 'Küçük ırk rutini',
      text: 'Küçük ırkların mesanesi daha küçük olduğundan büyük ırklara kıyasla daha sık dışarı çıkmaları gerekebilir.',
      dismissable: true,
    });
  }
  if (dog?.adoptionMode) {
    suggestions.push({
      id: 'adoption_patience',
      type: 'info',
      emoji: '🏠',
      title: 'Sahiplenme dönemi',
      text: 'Yeni eve alışma sürecinde sabır çok önemli. Rutinin oturması genellikle 2–4 hafta sürer; tutarlılık en büyük yardımcın.',
      dismissable: true,
    });
  }

  // ── Örüntü bazlı uyarılar ────────────────────────────
  // Kaza artışı
  const recentAccidents = last3Days.filter(e => e.type === 'accident').length;
  if (recentAccidents >= 2) {
    suggestions.push({
      id: 'accident_increase',
      type: 'warning',
      emoji: '⚠️',
      title: 'Kaza sayısı arttı',
      text: `Son 3 günde ${recentAccidents} kaza kaydedildi. Dışarı çıkma sıklığını artırmayı ve yemek sonrası dışarı çıkışlara dikkat etmeyi dene.`,
      dismissable: true,
    });
  }

  // Hiç yürüyüş kaydı yok
  const hasWalk = last7Days.some(e => e.type === 'walk');
  if (!hasWalk) {
    suggestions.push({
      id: 'no_walk',
      type: 'warning',
      emoji: '🚶',
      title: 'Bu hafta yürüyüş kaydı yok',
      text: 'Düzenli yürüyüşler bağırsak düzenini destekler ve stresi azaltır. Kısa bir yürüyüş bile fark yaratır.',
      dismissable: true,
    });
  }

  // Uzun sabah aralığı: ilk gün kaydı 09:00'dan sonraya düşüyorsa
  const todayEvents = events.filter(e => {
    const d = new Date(e.timestamp);
    const today = new Date();
    return d.toDateString() === today.toDateString();
  });
  const firstTodayPee = todayEvents.filter(e => e.type === 'pee')
    .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp))[0];
  if (firstTodayPee) {
    const firstHour = new Date(firstTodayPee.timestamp).getHours();
    if (firstHour >= 9) {
      suggestions.push({
        id: 'late_morning',
        type: 'warning',
        emoji: '🌅',
        title: 'Sabah ilk çıkış geç kalıyor',
        text: 'Bugünkü ilk işeme 09:00\'dan sonra. Köpeklerin uyandıktan sonraki ilk 15–30 dakikada dışarı çıkması hem kazaları azaltır hem rutini pekiştirir.',
        dismissable: true,
      });
    }
  }

  // Uzun öğle aralığı: 12:00-16:00 arası hiç kayıt yoksa
  const afternoonEvents = last3Days.filter(e => {
    const h = new Date(e.timestamp).getHours();
    return h >= 12 && h < 16 && (e.type === 'pee' || e.type === 'walk');
  });
  if (afternoonEvents.length === 0 && events.length >= 10) {
    suggestions.push({
      id: 'long_afternoon',
      type: 'info',
      emoji: '☀️',
      title: 'Öğle arası uzun görünüyor',
      text: 'Son kayıtlara göre öğlen saatlerinde (12:00–16:00) dışarı çıkış az. Mümkünse bu aralıkta kısa bir çıkış eklemek rutini güçlendirir.',
      dismissable: true,
    });
  }

  // Yemekten sonra uzun süre işeme yok
  const recentFood = events
    .filter(e => e.type === 'food')
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))[0];
  if (recentFood) {
    const foodTime = new Date(recentFood.timestamp).getTime();
    const peeAfterFood = events.some(e =>
      e.type === 'pee' &&
      new Date(e.timestamp).getTime() > foodTime &&
      new Date(e.timestamp).getTime() < foodTime + 60 * 60000
    );
    if (!peeAfterFood && (now - foodTime) > 40 * 60000 && (now - foodTime) < 3 * 3600000) {
      suggestions.push({
        id: 'post_meal',
        type: 'info',
        emoji: '🍽️',
        title: 'Yemek sonrası çıkış',
        text: 'Son yemekten bu yana 40 dk geçti ama işeme kaydı yok. Köpekler genellikle yemekten 20–30 dk sonra ihtiyaç duyar.',
        dismissable: true,
      });
    }
  }

  // ── Parazit hatırlatmaları ────────────────────────────
  const checkParasite = (data, typeId, typeLabel) => {
    if (!data?.lastDate || !data?.intervalMonths) return;
    const st = parasiteStatus(data.lastDate, data.intervalMonths);
    if (!st) return;
    if (st.daysLeft < 0) {
      suggestions.push({
        id: `parasite_overdue_${typeId}`,
        type: 'warning',
        emoji: '🦠',
        title: `${typeLabel} zamanı geçmiş olabilir`,
        text: `Son uygulamadan bu yana ${data.intervalMonths} aydan fazla geçmiş. Veterinerinle görüşerek uygulamayı yenilemeyi düşünebilirsin.`,
        dismissable: true,
      });
    } else if (st.daysLeft <= 7) {
      suggestions.push({
        id: `parasite_soon_${typeId}`,
        type: 'info',
        emoji: '🦠',
        title: `${typeLabel} yaklaşıyor`,
        text: `${typeLabel} için ${st.daysLeft} gün kaldı. Hazırlık yapmak istersen veterinerine önceden danışabilirsin.`,
        dismissable: true,
      });
    }
  };
  checkParasite(dog?.internalParasite, 'internal', 'İç parazit (kurtluk) uygulama tarihi');
  checkParasite(dog?.externalParasite, 'external', 'Dış parazit (pire/kene) uygulama tarihi');

  // Tümünü döndür — seçim ve karıştırma SuggestionsCard içinde yapılır
  return suggestions;
}

// ─── Genel ipuçları ──────────────────────────────────────
const GENERAL_TIPS = [
  // Yeni Sahiplenme
  { emoji: '🏠', text: 'Yeni sahiplenilen köpeklerde ilk haftalarda tuvalet düzeni değişken olabilir. Bu normaldir; kayıtlar arttıkça rutin daha net görünmeye başlar.' },
  { emoji: '🐾', text: 'Köpeğinin rutinini bilmek zorunda değilsin. Sadece gördüğün olayları işaretlemen yeterli; sistem zamanla ritmini öğrenir.' },
  { emoji: '🕐', text: 'İlk günlerde daha sık tuvalet molası vermek, hem köpeğin hem de senin için daha güvenli bir başlangıç olabilir.' },
  { emoji: '🌱', text: 'Yeni eve alışma sürecinde iştah, uyku, tuvalet ve davranış düzeni değişebilir. Bu dönemde uygulama daha temkinli tahmin yapar.' },
  { emoji: '🏡', text: 'Barınaktan gelen köpeklerde ilk haftalarda stres kaynaklı düzensizlik olabilir. Kayıt tutmak, normal ritmi ayırt etmeye yardımcı olur.' },
  { emoji: '📋', text: 'Köpeğin eve yeni geldiyse sabah uyanınca, mama sonrası, oyun sonrası ve yatmadan önce dışarı çıkarmak rutin kurmaya yardımcı olabilir.' },
  { emoji: '💙', text: 'Rutin henüz oluşmadıysa sorun değil. İlk hedef mükemmel takip değil, köpeğin tekrar eden alışkanlıklarını fark etmektir.' },
  // Mama Rutini
  { emoji: '🍽️', text: 'Mama saatlerini benzer aralıklarda tutmak, tuvalet rutinini daha öngörülebilir hale getirebilir.' },
  { emoji: '📊', text: 'Mama kaydı yapmak, özellikle kaka tahmininin zamanla daha doğru hale gelmesine yardımcı olur.' },
  { emoji: '💩', text: 'Köpeğin mama yedikten sonra birkaç saat içinde kaka yapma eğilimi gösterebilir. Uygulama bu pencereyi zamanla öğrenir.' },
  { emoji: '✅', text: 'Bugün mama verdiysen ama kaydetmediysen sorun değil. Gördüğün olayları işaretlemen bile yeterli.' },
  { emoji: '🔄', text: 'Yeni mamaya geçiş yapıyorsan bunu birden değil, kademeli yapmak daha güvenli olabilir.' },
  { emoji: '📝', text: 'Mama değişimi sonrası dışkı kıvamında değişiklik olabilir. Bu durumu not olarak kaydetmek faydalı olur.' },
  { emoji: '⚕️', text: 'İştah azalması tek başına her zaman acil değildir; ancak halsizlik, kusma, ishal veya uzun süre yememe eşlik ediyorsa veterinerine danışman iyi olur.' },
  { emoji: '🚶', text: 'Mama sonrası kısa yürüyüş bazı köpeklerde tuvalet rutinini destekleyebilir.' },
  { emoji: '🍖', text: 'Ödül maması veya ek gıda verildiyse, sindirim ve dışkı düzenini etkileyebileceği için not almak faydalı olabilir.' },
  { emoji: '🕐', text: 'Köpeğin mamasını düzenli saatlerde yerse, uygulama zamanla mama-tuvalet ilişkisini daha iyi tahmin eder.' },
  // Su İçme
  { emoji: '💧', text: 'Su miktarını tam ölçemesen bile "su içti" kaydı, çiş ihtiyacı tahminini iyileştirebilir.' },
  { emoji: '💦', text: 'Son saatlerde su içtiyse çiş ihtimali bir süre sonra artabilir.' },
  { emoji: '🌡️', text: 'Sıcak havalarda veya hareketli günlerde su içme ve tuvalet ihtiyacı değişebilir.' },
  { emoji: '👁️', text: 'Köpeğin normalden çok daha fazla su içiyorsa bunu not almak iyi olur.' },
  { emoji: '⚕️', text: 'Aşırı su içme, sık çiş yapma veya halsizlik birlikte görülüyorsa veterinerine danışman iyi olur.' },
  { emoji: '🧘', text: 'Su içtiğini görmediysen kayıt girmek zorunda değilsin. Sistem eksik veriyle de temkinli tahmin yapar.' },
  // Çiş Rutini
  { emoji: '💦', text: 'Son çişten birkaç saat geçtiyse ihtiyaç ihtimali artıyor olabilir.' },
  { emoji: '📊', text: 'Çiş ihtiyacı tahmini kesin ölçüm değildir; son kayıtlar ve öğrenilen rutin üzerinden hesaplanır.' },
  { emoji: '🌅', text: 'Sabah uyanınca kısa bir tuvalet molası, rutin kurmayı kolaylaştırabilir.' },
  { emoji: '😴', text: 'Uzun uykudan sonra çiş ihtimali artabilir.' },
  { emoji: '🏃', text: 'Oyun veya hareket sonrası çiş ihtiyacı oluşabilir.' },
  { emoji: '🏠', text: 'Evden çıkmadan önce kısa bir çiş molası, evde yalnız kalma süresini daha rahat hale getirebilir.' },
  { emoji: '🌙', text: 'Yatmadan önce son çiş kaydı, gece tahminini daha güvenilir yapar.' },
  { emoji: '✅', text: 'Son çiş kaydı yakınsa ilk birkaç saat için ihtiyaç düşük olabilir.' },
  { emoji: '⏰', text: 'Son çişten uzun süre geçtiyse ve uygun durumdaysan kısa bir dışarı molası iyi olabilir.' },
  { emoji: '❌', text: 'Köpeğin dışarı çıkıp çiş yapmadıysa bu da önemli bir bilgidir; skor sıfırlanmaz, sistem bu davranışı öğrenir.' },
  { emoji: '📋', text: 'Dışarı çıktı ama yapmadı kaydı, köpeğinin ne zaman gerçekten ihtiyaç duyduğunu öğrenmeye yardımcı olur.' },
  { emoji: '⚕️', text: 'Çok sık ama az çiş yapma, zorlanma veya kanlı idrar gibi durumlar varsa veterinerine danışman iyi olur.' },
  { emoji: '🚨', text: 'Çiş yapmaya çalışıp yapamıyorsa bu acil değerlendirilmesi gereken bir durum olabilir.' },
  // Kaka Rutini
  { emoji: '💩', text: 'Kaka ihtiyacı çiş gibi sürekli dolan bir skor değildir; mama, zaman ve günlük rutinle birlikte değerlendirilir.' },
  { emoji: '⏱️', text: 'Son kakadan geçen süre arttıkça kaka ihtimali yükselebilir.' },
  { emoji: '🍽️', text: 'Mama sonrası birkaç saat içinde kaka ihtimali artabilir.' },
  { emoji: '🧠', text: 'Köpeğinin mama sonrası kaka yapma penceresini zamanla öğreneceğim.' },
  { emoji: '🌅', text: 'Sabah yürüyüşleri bazı köpeklerde kaka rutininin önemli bir parçasıdır.' },
  { emoji: '👁️', text: 'Son kaka kaydı 24 saati geçtiyse dikkat etmek faydalı olabilir.' },
  { emoji: '⚕️', text: 'Son kaka kaydı 24–36 saati geçtiyse ve ıkınma, kusma, halsizlik, ağrı veya kan varsa veterinerine danışman iyi olur.' },
  { emoji: '📝', text: 'Dışkı çok yumuşak, sulu, kanlı veya siyah görünüyorsa not al ve devam ederse veteriner desteği al.' },
  { emoji: '🔄', text: 'İshal kaydı, mama değişimi, stres veya dışarıdan bir şey yeme gibi durumlarla ilişkili olabilir.' },
  { emoji: '⚕️', text: 'Kabızlık, ıkınma veya kaka yapamama durumu devam ederse veterinerine danışman iyi olur.' },
  { emoji: '❌', text: 'Köpeğin dışarı çıktı ama kaka yapmadıysa bunu kaydetmek, kaka tahminini daha doğru hale getirir.' },
  // Gece Rutini
  { emoji: '🌙', text: 'Yatmadan önce kısa bir tuvalet molası, gece kaygını azaltabilir.' },
  { emoji: '✅', text: 'Son çiş yakın zamanda kaydedildiyse gece başı için daha rahat görünüyor olabilir.' },
  { emoji: '🌙', text: 'Sabah erken hatırlatma kurmak, gece içini daha rahat ettirebilir.' },
  { emoji: '🍽️', text: 'Son mama kaydı geç saatteyse gece kaka veya çiş ihtimali biraz daha dikkatli izlenebilir.' },
  // Evde Yalnız
  { emoji: '🏠', text: 'Evden çıkmadan önce son çiş ve kaka kaydı yapmak, yalnız kalma tahminini daha doğru hale getirir.' },
  { emoji: '🚶', text: 'Çıkmadan önce kısa bir tuvalet molası, evde yalnız kalma süresini daha rahat hale getirebilir.' },
  { emoji: '📊', text: 'Evde yalnız modu açıkken sistem daha temkinli uyarılar verir.' },
  { emoji: '🏠', text: 'Eve geldiğinde çiş/kaka yaptıysa bunu kaydetmek, yalnız kalma sonrası rutinini öğrenmeye yardımcı olur.' },
  { emoji: '💙', text: 'Eve yaptı kaydı suçluluk nedeni değil; sistemin rutini öğrenmesi için değerli bir veridir.' },
  { emoji: '📈', text: 'Evde yalnız kalırken düzenli kayıtlar, zamanla "rahat kalabileceği süre" tahminini iyileştirir.' },
  // Yürüyüş
  { emoji: '🚶', text: 'Dışarı çıktı kaydı, tuvalet yapmasa bile değerlidir.' },
  { emoji: '❌', text: 'Dışarı çıktı ama yapmadıysa bunu işaretlemek, sistemin yanlış şekilde skoru düşürmesini engeller.' },
  { emoji: '🧠', text: 'Bazı köpekler dışarı çıkar çıkmaz, bazıları ise yürüdükten sonra tuvalet yapar. Uygulama bunu zamanla öğrenir.' },
  { emoji: '🕐', text: 'Sabah, mama sonrası ve yatmadan önce yapılan kısa yürüyüşler rutin kurmayı destekleyebilir.' },
  { emoji: '💧', text: 'Yürüyüş sonrası su içme ve tuvalet ihtiyacı değişebilir.' },
  { emoji: '👁️', text: 'Köpeğin yürüyüşte huzursuzsa, sık kokluyor veya dönüp duruyorsa tuvalet ihtimali artmış olabilir.' },
  // Pati Temizliği
  { emoji: '🐾', text: 'Dışarıdan geldikten sonra patileri hızlıca kontrol etmek küçük tahrişleri erken fark etmeye yardımcı olabilir.' },
  { emoji: '🔍', text: 'Patiler arasında cam, diken, taş, kızarıklık veya kir birikimi var mı kontrol edebilirsin.' },
  { emoji: '🛁', text: 'Yağmurlu veya çamurlu günlerde tüm banyo yerine sadece pati silmek yeterli olabilir.' },
  { emoji: '⚕️', text: 'Pati yalama artıyorsa tahriş, alerji veya yabancı cisim ihtimali olabilir.' },
  { emoji: '⚕️', text: 'Patilerde kızarıklık, şişlik, yara veya kötü koku varsa veterinerine danışman iyi olur.' },
  { emoji: '🌡️', text: 'Kışın tuzlu yollar, yazın sıcak zemin patileri tahriş edebilir; yürüyüş sonrası kontrol faydalıdır.' },
  // Diş Bakımı
  { emoji: '🦷', text: 'Diş bakımı küçük adımlarla başlatılabilir; bugün sadece kısa bir alıştırma bile yeterli olabilir.' },
  { emoji: '🦷', text: 'Köpeğin izin veriyorsa 30–60 saniyelik kısa diş fırçalama denemesi yapabilirsin.' },
  { emoji: '🦷', text: 'Diş fırçalama alışkanlığı bir anda oturmayabilir. Önce diş macununu koklatmak veya tattırmakla başlayabilirsin.' },
  { emoji: '⚠️', text: 'İnsan diş macunu köpekler için uygun değildir. Köpeklere özel ürünler tercih edilmelidir.' },
  { emoji: '⚕️', text: 'Ağız kokusu, diş eti kızarıklığı, diş taşı veya yemede zorlanma varsa veteriner kontrolü iyi olur.' },
  { emoji: '🦷', text: 'Diş bakımını haftalık rutine eklemek uzun vadede ağız sağlığını destekleyebilir.' },
  { emoji: '🎉', text: 'Köpeğin fırçalamaya direniyorsa zorlamak yerine kısa, olumlu ve ödüllü denemeler daha iyi olabilir.' },
  // Tüy ve Tarama
  { emoji: '🐩', text: 'Kısa ve düzenli tarama, uzun ve zorlayıcı bakım seanslarından daha sürdürülebilir olabilir.' },
  { emoji: '🐩', text: 'Tüy tipi bilinmiyorsa haftada birkaç kısa kontrol ile dolaşma, dökülme ve deri durumu gözlenebilir.' },
  { emoji: '✂️', text: 'Uzun veya kıvırcık tüylü köpeklerde küçük dolaşmalar hızlı büyüyebilir.' },
  { emoji: '👁️', text: 'Tarama sırasında kızarıklık, yara, pire/kene veya aşırı kaşıntı fark edersen not al.' },
  { emoji: '🎉', text: 'Köpeğin taranmaktan hoşlanmıyorsa kısa süreli, ödüllü ve sakin denemelerle başlamak daha iyi olabilir.' },
  { emoji: '⚕️', text: 'Tüy dökülmesi mevsimsel olabilir; ancak bölgesel dökülme, yara veya yoğun kaşıntı varsa veterinerine danışman iyi olur.' },
  // Banyo
  { emoji: '🛁', text: 'Banyo sıklığı köpeğin tüy tipi, deri yapısı, aktivitesi ve veteriner önerisine göre değişebilir.' },
  { emoji: '🛁', text: 'Kötü koku veya belirgin kirlenme yoksa çok sık banyo bazı köpeklerde deriyi kurutabilir.' },
  { emoji: '🛁', text: 'Banyo yerine bazen pati silme ve tarama yeterli olabilir.' },
  { emoji: '⚠️', text: 'İnsan şampuanı köpeğin deri yapısına uygun olmayabilir.' },
  { emoji: '🛁', text: 'Banyo sonrası kulak ve pati aralarının iyi kurulanması önemlidir.' },
  { emoji: '⚕️', text: 'Banyo sonrası kaşıntı, kızarıklık veya tahriş olursa kullanılan ürün gözden geçirilmeli ve gerekirse veterinerine danışılmalıdır.' },
  // Temizlik ve Ev Rutini
  { emoji: '🧹', text: 'Köpeğin yatağını, battaniyesini ve sık kullandığı alanları düzenli temizlemek koku ve deri problemlerini azaltmaya yardımcı olabilir.' },
  { emoji: '🧼', text: 'Mama ve su kaplarını düzenli yıkamak iyi bir hijyen alışkanlığıdır.' },
  { emoji: '🧹', text: 'Tuvalet kazası olduğunda cezalandırmak yerine, kaydı işaretlemek ve rutini anlamaya çalışmak daha faydalıdır.' },
  // Sağlık Uyarıları
  { emoji: '⚕️', text: 'Bu uygulama veteriner teşhisi koymaz; ama bazı durumlarda veteriner desteği almanı hatırlatabilir.' },
  { emoji: '🚨', text: 'Çiş yapmaya çalışıp yapamıyorsa veterinerine danışman iyi olur.' },
  { emoji: '🚨', text: 'Kanlı idrar görürsen veteriner kontrolü gerekir.' },
  { emoji: '⚕️', text: 'Çok sık ama az çiş yapıyorsa takip et; devam ederse veterinerine danış.' },
  { emoji: '⚕️', text: 'Dışkıda kan, siyah renk veya çok yoğun ishal varsa veterinerine danış.' },
  { emoji: '⚕️', text: 'Kusma ve ishal birlikteyse, özellikle halsizlik de varsa dikkatli olmak gerekir.' },
  { emoji: '⚕️', text: 'Ani kilo kaybı, belirgin halsizlik veya ağrılı davranışlar not edilmeli ve veterinerle paylaşılmalıdır.' },
  { emoji: '📝', text: 'Köpeğin normal davranışından belirgin şekilde farklıysa bunu kayıt altına almak faydalı olur.' },
  // Kullanıcıyı Rahatlatan
  { emoji: '💙', text: 'Mükemmel kayıt tutmak zorunda değilsin. Sadece gördüğün olayları işaretlemen yeterli.' },
  { emoji: '💙', text: 'Bugün az kayıt varsa sorun değil; sistem daha temkinli tahmin yapar.' },
  { emoji: '🌱', text: 'Köpeğinin rutinini öğrenmek zaman alabilir. Bu süreçte belirsizlik hissetmen normal.' },
  { emoji: '💙', text: 'Eve yaptı kaydı bir başarısızlık değildir; rutini anlamak için değerli bir bilgidir.' },
  { emoji: '🐾', text: 'Köpeğin konuşamıyor olabilir, ama günlük ritmi zamanla görünür hale gelir.' },
  { emoji: '💙', text: 'Bu tahminler kesin değil; sana karar verirken destek olmak için var.' },
  { emoji: '❤️',  text: 'Köpeğinin ihtiyacını kaçırmamak istemen, onunla bağ kurmaya çalıştığını gösterir.' },
  { emoji: '🕐', text: 'İlk günlerde sık dışarı çıkarmak fazla tedbirli görünse de rutin kurmayı kolaylaştırabilir.' },
];

// ─── Öneriler kartı ───────────────────────────────────────
function SuggestionsCard({ dog, events, userId, nt }) {
  const storageKey = `patirutin_dismissed_${userId}`;
  const [dismissed, setDismissed] = useState(() => localGet(storageKey) || []);

  const allSuggestions = useMemo(() => calcSuggestions(dog, events), [dog, events]);

  // events değişince yeniden hesapla (useMemo) — useState donduruyordu
  const picked = useMemo(() => {
    const eligible = allSuggestions.filter(s => !dismissed.includes(s.id));
    const warnings = eligible.filter(s => s.type === 'warning');
    const infos    = eligible.filter(s => s.type !== 'warning');
    return warnings.length > 0
      ? [warnings[0], ...infos].slice(0, 2)
      : infos.slice(0, 2);
  }, [allSuggestions, dismissed]);

  // Mount'ta genel ipuçlarını da karıştır, 3 tanesini göster
  const [shuffledTips] = useState(() =>
    [GENERAL_TIPS[Math.floor(Math.random() * GENERAL_TIPS.length)]]
  );

  // Dismiss sonrası anlık gizleme için picked üzerinden filtrele
  const visible = picked.filter(s => !dismissed.includes(s.id));

  const dismiss = (id) => {
    const next = [...dismissed, id];
    setDismissed(next);
    localSet(storageKey, next);
  };

  const bg    = nt ? C.nightCard  : C.card;
  const brd   = nt ? C.nightBorder: C.border;
  const textM = nt ? C.nightText  : C.text;
  const textMu= nt ? C.nightMuted : C.muted;
  const shd   = nt ? '0 2px 16px rgba(0,0,0,0.5)' : '0 2px 16px rgba(75,191,171,0.1)';

  const typeStyle = {
    warning: {
      bg:     nt ? '#1A0A06' : C.coralLight,
      border: C.coral + '55',
      accent: C.coral,
      label:  'Dikkat',
    },
    info: {
      bg:     nt ? '#081510' : C.tealLight,
      border: C.teal + '55',
      accent: C.teal,
      label:  'Bilgi',
    },
  };

  return (
    <div style={{background:bg, borderRadius:22, boxShadow:shd, padding:'16px', border:`1px solid ${brd}`}}>
      <SecTitle nt={nt}>💡 Rutin Önerileri</SecTitle>

      {/* Kişisel öneriler */}
      {visible.length === 0 ? (
        <p style={{fontSize:'0.84rem', color:textMu, margin:'0 0 12px', lineHeight:1.6}}>
          Şu an için özel bir öneri yok. Kayıt girmeye devam et — örüntüler oluştukça öneriler belirecek 🐾
        </p>
      ) : (
        <div style={{display:'flex', flexDirection:'column', gap:10, marginBottom:12}}>
          {visible.map(s => {
            const st = typeStyle[s.type] || typeStyle.info;
            return (
              <div key={s.id} style={{
                background: st.bg,
                border: `1px solid ${st.border}`,
                borderRadius: 16,
                padding: '12px 14px',
                display: 'flex',
                gap: 12,
                alignItems: 'flex-start',
              }}>
                <span style={{fontSize:'1.4rem', lineHeight:1, flexShrink:0, marginTop:1}}>{s.emoji}</span>
                <div style={{flex:1, minWidth:0}}>
                  <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:3}}>
                    <span style={{fontSize:'0.7rem', fontWeight:700, color:st.accent, textTransform:'uppercase', letterSpacing:'0.06em'}}>
                      {st.label}
                    </span>
                    {s.dismissable && (
                      <button onClick={()=>dismiss(s.id)} style={{
                        background:'none', border:'none', cursor:'pointer',
                        color:textMu, fontSize:'0.75rem', padding:'0 2px', lineHeight:1,
                        fontFamily:font,
                      }}>✕</button>
                    )}
                  </div>
                  <p style={{margin:'0 0 4px', fontSize:'0.86rem', fontWeight:700, color:textM, fontFamily:font}}>{s.title}</p>
                  <p style={{margin:0, fontSize:'0.8rem', color:nt ? C.nightMuted : '#4A7A74', lineHeight:1.6}}>{s.text}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Genel ipucu — her seferinde farklı, direkt açık */}
      {shuffledTips.map((tip, i) => (
        <div key={i} style={{
          display:'flex', gap:10, alignItems:'flex-start',
          padding:'10px 14px', borderRadius:12,
          background: nt ? '#081510' : '#F2FBF9',
          border: `1px solid ${C.teal}33`,
        }}>
          <span style={{fontSize:'1.1rem', flexShrink:0}}>📌</span>
          <div>
            <p style={{margin:'0 0 2px', fontSize:'0.68rem', fontWeight:700, color:C.teal, textTransform:'uppercase', letterSpacing:'0.06em'}}>Genel İpucu</p>
            <p style={{margin:0, fontSize:'0.8rem', color:nt ? C.nightMuted : '#4A7A74', lineHeight:1.6}}>
              {tip.emoji} {tip.text}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Haftalık özet ───────────────────────────────────────
function calcWeeklySummary(events) {
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  sevenDaysAgo.setHours(0,0,0,0);
  const weekEvents = events.filter(e => new Date(e.timestamp) >= sevenDaysAgo);
  const peeCount = weekEvents.filter(e => e.type === 'pee').length;
  const poopCount = weekEvents.filter(e => e.type === 'poop').length;
  const accidentCount = weekEvents.filter(e => e.type === 'accident').length;
  const walkCount = weekEvents.filter(e => e.type === 'walk').length;
  const bathCount = weekEvents.filter(e => e.type === 'bath').length;
  return {
    avgPee: (peeCount / 7).toFixed(1),
    avgPoop: (poopCount / 7).toFixed(1),
    accidents: accidentCount,
    walks: walkCount,
    baths: bathCount,
  };
}

// ─── Alt bileşenler ──────────────────────────────────────
const font = "'Nunito', -apple-system, sans-serif";

function ArcGauge({ score, color, nt }) {
  const r=40,cx=56,cy=56,circ=Math.PI*r,offset=circ*(1-score/100);
  return (
    <svg width="112" height="66" viewBox="0 0 112 68" style={{overflow:'visible'}}>
      <path d={`M ${cx-r} ${cy} A ${r} ${r} 0 0 1 ${cx+r} ${cy}`} fill="none" stroke={nt?'#1A3330':C.border} strokeWidth="9" strokeLinecap="round"/>
      <path d={`M ${cx-r} ${cy} A ${r} ${r} 0 0 1 ${cx+r} ${cy}`} fill="none" stroke={color} strokeWidth="9" strokeLinecap="round"
        strokeDasharray={circ} strokeDashoffset={offset} style={{transition:'stroke-dashoffset 0.65s ease'}}/>
      <text x={cx} y={cy-3} textAnchor="middle" fontSize="23" fontWeight="700" fill={nt?C.nightText:C.text} fontFamily={font}>{score}</text>
    </svg>
  );
}
function ConfPips({ level, nt }) {
  const n = level==='düşük'?1:level==='orta'?2:3;
  return (
    <div style={{display:'flex',gap:'4px',alignItems:'center'}}>
      {[1,2,3].map(i=><div key={i} style={{width:7,height:7,borderRadius:'50%',background:i<=n?C.teal:(nt?'#1A3330':C.border)}}/>)}
      <span style={{fontSize:'0.68rem',color:nt?C.nightMuted:C.muted,marginLeft:3}}>{level}</span>
    </div>
  );
}

function getScoreMessage(score) {
  if (score <= 35) return 'Rahat, henüz erken 😌';
  if (score <= 65) return 'Takipte tut 👀';
  if (score <= 85) return 'Yakında lazım olabilir 🚶';
  return 'Acil olabilir! 🚨';
}

function ScoreCard({ emoji, title, score, confidence, subtitle, nt }) {
  const risk = getRisk(score);
  return (
    <div style={{background:nt?risk.nightBg:risk.bg,borderRadius:20,padding:'16px 12px 14px',display:'flex',flexDirection:'column',alignItems:'center',gap:5,flex:1,border:`1.5px solid ${risk.color}33`}}>
      <span style={{fontSize:'1.5rem'}}>{emoji}</span>
      <p style={{margin:0,fontSize:'0.72rem',color:nt?C.nightMuted:C.muted,fontWeight:700,textAlign:'center'}}>{title}</p>
      <ArcGauge score={score} color={risk.color} nt={nt}/>
      <span style={{padding:'3px 14px',borderRadius:20,background:risk.color,color:'#fff',fontSize:'0.7rem',fontWeight:700}}>{risk.label}</span>
      <p style={{margin:'4px 0 0',fontSize:'0.7rem',color:nt?C.nightMuted:C.muted,textAlign:'center',fontStyle:'italic'}}>{getScoreMessage(score)}</p>
      <div style={{marginTop:4}}><ConfPips level={confidence} nt={nt}/></div>
      {subtitle&&<p style={{margin:'3px 0 0',fontSize:'0.68rem',color:nt?C.nightMuted:C.muted,textAlign:'center'}}>{subtitle}</p>}
    </div>
  );
}
function EventBtn({ et, onLog, nt }) {
  const [pressed,setPressed]=useState(false);
  return (
    <button onClick={()=>{setPressed(true);onLog(et.id);setTimeout(()=>setPressed(false),280);}}
      style={{display:'flex',flexDirection:'column',alignItems:'center',gap:4,padding:'12px 6px',borderRadius:18,
        border:`1.5px solid ${pressed?C.teal:(nt?C.nightBorder:C.border)}`,
        background:pressed?(nt?'#1A3330':C.tealLight):(nt?C.nightCard:'#FDFDFD'),
        cursor:'pointer',transition:'all 0.15s',transform:pressed?'scale(0.91)':'scale(1)',fontFamily:font}}>
      <span style={{fontSize:'1.75rem',lineHeight:1}}>{et.emoji}</span>
      <span style={{fontSize:'0.64rem',color:nt?C.nightMuted:C.muted,fontWeight:600,textAlign:'center'}}>{et.label}</span>
    </button>
  );
}
function Timeline({ events, onDelete, nt, dogName }) {
  const sorted = useMemo(()=>
    [...events].sort((a,b)=>new Date(b.timestamp)-new Date(a.timestamp)).slice(0,60),
    [events]
  );
  if (!sorted.length) return (
    <div style={{textAlign:'center',padding:'24px 16px',display:'flex',flexDirection:'column',gap:8,alignItems:'center'}}>
      <span style={{fontSize:'2.5rem'}}>🐾</span>
      <p style={{margin:0,fontSize:'1rem',fontWeight:700,color:nt?C.nightText:C.text}}>Henüz kayıt yok</p>
      <p style={{margin:0,fontSize:'0.82rem',color:nt?C.nightMuted:C.muted}}>{dogName ? `${dogName}'nin` : "Pati'nin"} ilk kaydını birlikte yapalım!</p>
      <p style={{margin:0,fontSize:'0.78rem',color:nt?C.nightMuted:C.muted}}>👆 Yukarıdaki butonlardan birini seç</p>
    </div>
  );
  let lastDate = null;
  return (
    <div>
      {sorted.map(ev=>{
        const dl=formatDate(ev.timestamp), showDate=dl!==lastDate; lastDate=dl;
        const type=EVENT_TYPES[ev.type];
        return (
          <div key={ev.id}>
            {showDate&&<div style={{fontSize:'0.7rem',color:nt?C.nightMuted:C.muted,fontWeight:700,textTransform:'uppercase',letterSpacing:'0.06em',padding:'10px 0 3px'}}>{dl}</div>}
            <div style={{display:'flex',alignItems:'center',gap:10,padding:'8px 0',borderBottom:`1px solid ${nt?C.nightBorder:C.border}`}}>
              <span style={{fontSize:'1.2rem'}}>{type?.emoji||'•'}</span>
              <span style={{flex:1,fontSize:'0.86rem',color:nt?C.nightText:C.text,fontWeight:500}}>{type?.label||ev.type}</span>
              <span style={{fontSize:'0.73rem',color:nt?C.nightMuted:C.muted}}>{formatTime(ev.timestamp)}</span>
              {onDelete&&<button onClick={()=>onDelete(ev.id)} style={{background:'none',border:'none',cursor:'pointer',color:nt?'#2A4A46':C.tealBorder,fontSize:'0.75rem',padding:'2px 6px'}}>✕</button>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
function InsightCard({ lines, homeAlone, nt }) {
  const bg=nt?'#081510':homeAlone?C.coralLight:C.tealLight;
  const tc=nt?C.nightText:C.text;
  const ac=nt?C.teal:homeAlone?C.coral:C.teal;
  const icon=nt?(homeAlone?'🌙🏠':'🌙'):homeAlone?'🏠':'💬';
  const lbl=nt?(homeAlone?'Gece · Evde Yalnız':'Gece Modu'):homeAlone?'Evde Yalnız':'Yorum';
  return (
    <div style={{background:bg,borderRadius:16,padding:'14px 16px',display:'flex',flexDirection:'column',gap:8,border:`1px solid ${ac}44`}}>
      <div style={{display:'flex',alignItems:'center',gap:8}}>
        <span style={{fontSize:'1rem'}}>{icon}</span>
        <span style={{fontSize:'0.68rem',fontWeight:700,color:ac,textTransform:'uppercase',letterSpacing:'0.07em'}}>{lbl}</span>
      </div>
      {lines.map((l,i)=><p key={i} style={{margin:0,fontSize:'0.86rem',color:tc,lineHeight:1.6}}>{l}</p>)}
    </div>
  );
}
function PillGroup({ value, onChange, options, nt }) {
  return (
    <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
      {options.map(o=>(
        <button key={o.v} onClick={()=>onChange(o.v)} style={{padding:'7px 16px',borderRadius:24,border:'1.5px solid',
          borderColor:value===o.v?C.teal:(nt?C.nightBorder:C.border),
          background:value===o.v?(nt?'#0F2A25':C.tealLight):(nt?C.nightCard:'#FDFDFD'),
          color:value===o.v?C.tealDark:(nt?C.nightMuted:C.muted),
          fontWeight:value===o.v?700:500,cursor:'pointer',fontSize:'0.86rem',transition:'all 0.15s',fontFamily:font}}>
          {o.l}
        </button>
      ))}
    </div>
  );
}

// ─── Köpek cinsleri ──────────────────────────────────────
const DOG_BREEDS = [
  'Akita','Alman Çoban Köpeği','Alman Pinscher','Alman Pointer','Amerikan Bully',
  'Amerikan Cocker Spaniel','Amerikan Pitbull Terrier','Amerikan Staffordshire Terrier',
  'Anadolu Çoban Köpeği','Australian Cattle Dog','Australian Shepherd','Basenji',
  'Basset Hound','Beagle','Belçika Malinois','Bernese Dağ Köpeği','Bichon Frise',
  'Border Collie','Border Terrier','Boxer','Boykin Spaniel','Breton Spaniel',
  'Bull Terrier','Bulldog (İngiliz)','Bulldog (Fransız)','Bullmastiff','Cairn Terrier',
  'Cavalier King Charles Spaniel','Chesapeake Bay Retriever','Chihuahua','Chow Chow',
  'Clumber Spaniel','Cocker Spaniel (İngiliz)','Collie','Corgi (Pembroke Welsh)',
  'Dachshund (Daksund)','Dalmaçyalı','Doberman','Dogo Argentino','Dogue de Bordeaux',
  'English Setter','English Springer Spaniel','Eskimo Köpeği','Field Spaniel',
  'Flat-Coated Retriever','Fox Terrier','Fransız Bulldog','German Shorthaired Pointer',
  'Golden Retriever','Gordon Setter','Greyhound','Griffon','Havanese','Hollanda Kurdu',
  'Hovawart','Husky (Sibirya)','İngiliz Bulldog','İngiliz Setter','İrish Setter',
  'İrlanda Su Spanieli','İrlanda Wolfhound','İskoç Terrier','İspanyol Mastiff',
  'Jack Russell Terrier','Kangal','Karabash','Keeshond','Kerry Blue Terrier',
  'King Charles Spaniel','Kishu','Kuvasz','Labrador Retriever','Lagotto Romagnolo',
  'Leonberger','Lhasa Apso','Maltese Terrier','Maremma Çoban Köpeği','Mastiff',
  'Miniature Pinscher','Miniature Schnauzer','Mops (Pug)','Newfoundland',
  'Norfolk Terrier','Nova Scotia Duck Tolling Retriever','Orta Asya Çoban Köpeği',
  'Papillon','Parson Russell Terrier','Pekin Köpeği (Pekingese)','Pit Bull',
  'Plott Hound','Pointer','Pomeranian','Poodle (Kaniş)','Portekiz Su Köpeği',
  'Rottweiler','Rough Collie','Saint Bernard','Saluki','Samoyed','Schipperke',
  'Schnauzer','Scottish Terrier','Shar Pei','Shiba Inu','Shih Tzu','Siberian Husky',
  'Silky Terrier','Skye Terrier','Sloughi','Soft Coated Wheaten Terrier','Spitz',
  'Staffordshire Bull Terrier','Standard Schnauzer','Sussex Spaniel','Tazı',
  'Tibetan Mastiff','Tibetan Spaniel','Tibetan Terrier','Vizsla','Weimaraner',
  'Welsh Corgi','Welsh Springer Spaniel','Welsh Terrier','West Highland White Terrier',
  'Whippet','Wire Fox Terrier','Xoloitzcuintli','Yorkshire Terrier','Zağar',
  'Karışık Irk','Fino','Kırma','Bilmiyorum','Diğer',
].sort((a,b)=>a.localeCompare(b,'tr'));

// ─── Cins seçici ─────────────────────────────────────────
function BreedSelector({ value, onChange, nt, inputSt }) {
  const [query,   setQuery]   = useState(value || '');
  const [open,    setOpen]    = useState(false);
  const ref = useRef(null);

  // Dışarı tıklanınca kapat
  useEffect(() => {
    const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const filtered = useMemo(() => {
    if (!query.trim()) return DOG_BREEDS.slice(0, 8);
    const q = query.toLocaleLowerCase('tr');
    return DOG_BREEDS.filter(b => b.toLocaleLowerCase('tr').includes(q)).slice(0, 10);
  }, [query]);

  const select = (breed) => {
    setQuery(breed);
    onChange(breed);
    setOpen(false);
  };

  const bg  = nt ? C.nightCard  : '#fff';
  const brd = nt ? C.nightBorder: C.border;
  const textM = nt ? C.nightText : C.text;
  const textMu= nt ? C.nightMuted: C.muted;

  return (
    <div ref={ref} style={{position:'relative'}}>
      <div style={{position:'relative'}}>
        <input
          value={query}
          onChange={e=>{ setQuery(e.target.value); onChange(e.target.value); setOpen(true); }}
          onFocus={()=>setOpen(true)}
          placeholder="Ara veya yaz..."
          style={{...inputSt, paddingRight:36}}
        />
        <span style={{position:'absolute',right:12,top:'50%',transform:'translateY(-50%)',
          fontSize:'0.8rem',color:textMu,pointerEvents:'none'}}>
          {open?'▲':'▼'}
        </span>
      </div>
      {open && filtered.length > 0 && (
        <div style={{
          position:'absolute',top:'calc(100% + 4px)',left:0,right:0,zIndex:200,
          background:bg,border:`1.5px solid ${C.teal}`,borderRadius:14,
          boxShadow:'0 8px 24px rgba(0,0,0,0.15)',overflow:'hidden',maxHeight:220,overflowY:'auto',
        }}>
          {filtered.map(breed=>(
            <button key={breed} onMouseDown={()=>select(breed)} style={{
              width:'100%',textAlign:'left',padding:'10px 14px',
              background: breed===query?(nt?'#0F2A25':C.tealLight):'transparent',
              border:'none',borderBottom:`1px solid ${brd}`,
              color: breed===query?C.teal:textM,
              fontWeight: breed===query?700:400,
              fontSize:'0.88rem',cursor:'pointer',fontFamily:font,
            }}>
              {breed}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Parazit yardımcıları ─────────────────────────────────
function parasiteStatus(lastDate, intervalMonths) {
  if (!lastDate || !intervalMonths) return null;
  const last    = new Date(lastDate);
  const nextDue = new Date(last);
  nextDue.setMonth(nextDue.getMonth() + intervalMonths);
  const daysLeft = Math.ceil((nextDue - new Date()) / 86400000);
  return { nextDue, daysLeft };
}
function formatParasiteDate(iso) {
  return formatDateEU(iso);
}

// ─── Bildirim üretici ────────────────────────────────────
function generateNotifications(dog, events) {
  const notifs = [];
  const now = Date.now();

  // Hoş geldin (her zaman ilk sırada)
  notifs.push({
    id: 'welcome',
    type: 'welcome',
    emoji: '🐾',
    title: 'Hoş geldin!',
    text: dog?.name
      ? `Seninle birlikte ${dog.name}'nin rutinlerini öğrenip onu sağlıklı ve mutlu bir köpek yapacağız. Günlük kayıtlarını tutmaya başla!`
      : 'Seninle birlikte köpeğinin rutinlerini öğrenip onu sağlıklı ve mutlu tutmaya çalışacağız. Günlük kayıtlarını tutmaya başla!',
  });

  // Parazit hatırlatmaları
  const checkP = (data, label, key) => {
    if (!data?.lastDate || !data?.intervalMonths) return;
    const st = parasiteStatus(data.lastDate, data.intervalMonths);
    if (!st) return;
    if (st.daysLeft < 0) {
      notifs.push({
        id: `parasite_${key}_overdue`,
        type: 'warning',
        emoji: '🦠',
        title: `${label} zamanı geçmiş!`,
        text: `Son uygulamadan bu yana ${data.intervalMonths} aydan fazla geçmiş. Veterinerinle görüşerek bir an önce uygulamayı yenilemeyi düşünebilirsin.`,
      });
    } else if (st.daysLeft <= 14) {
      notifs.push({
        id: `parasite_${key}_soon`,
        type: st.daysLeft <= 3 ? 'warning' : 'reminder',
        emoji: st.daysLeft <= 3 ? '🚨' : '💊',
        title: st.daysLeft === 0
          ? `${label} bugün!`
          : st.daysLeft === 1
            ? `${label} yarın`
            : `${label} ${st.daysLeft} gün sonra`,
        text: `${formatDateEU(st.nextDue.toISOString())} tarihinde ${label.toLowerCase()} zamanı. Veterinerinle önceden randevu alabilirsin.`,
      });
    }
  };
  checkP(dog?.internalParasite, 'İç parazit (kurtluk)', 'internal');
  checkP(dog?.externalParasite, 'Dış parazit (pire/kene)', 'external');

  // Seri başarısı
  const streak = calcStreak(events); // burada hesaplanır, aşağıda rozet bloğunda tekrar kullanılır
  if (streak >= 7) {
    notifs.push({
      id: 'streak_7plus',
      type: 'achievement',
      emoji: '🏆',
      title: `${streak} günlük rutin serisi!`,
      text: `Harika iş! ${streak} gündür kesintisiz kayıt tutuyorsun. ${dog?.name || 'Köpeğin'} bunun için teşekkür eder. 🔥`,
    });
  } else if (streak >= 3) {
    notifs.push({
      id: 'streak_3plus',
      type: 'achievement',
      emoji: '🔥',
      title: `${streak} günlük seri!`,
      text: `${streak} gündür kayıt tutuyorsun — harika! Devam et, rutin öğrenme hızlanıyor.`,
    });
  }

  if (events.length >= 5) {
    // Bu hafta yürüyüş yok
    const lastWeek = events.filter(e => now - new Date(e.timestamp).getTime() < 7*24*3600000);
    if (!lastWeek.some(e => e.type === 'walk')) {
      notifs.push({
        id: 'no_walk_week',
        type: 'reminder',
        emoji: '🚶',
        title: 'Bu hafta yürüyüş kaydı yok',
        text: 'Düzenli yürüyüşler bağırsak düzenini destekler ve stresi azaltır. Bugün kısa bir yürüyüş planlamaya ne dersin?',
      });
    }

    // Banyo hatırlatma + aşırı banyo uyarısı
    const bathEvents = events.filter(e => e.type === 'bath');
    const lastBath   = bathEvents.sort((a,b) => new Date(b.timestamp)-new Date(a.timestamp))[0];
    // Son 30 günde kaç banyo yapıldı?
    const bathsThisMonth = bathEvents.filter(e => now - new Date(e.timestamp).getTime() < 30*86400000).length;
    if (bathsThisMonth > 4) {
      notifs.push({
        id: 'bath_too_frequent',
        type: 'warning',
        emoji: '🛁',
        title: `Bu ay ${bathsThisMonth} banyo — fazla olabilir`,
        text: 'Çok sık banyo köpeğin deri ve tüyündeki doğal yağları azaltabilir, kuruluk ve tahrişe yol açabilir. Çoğu köpek için ayda 1–2 banyo yeterlidir. Deri/tüy tipine göre veterinerinize danışabilirsiniz.',
      });
    } else if (!lastBath) {
      notifs.push({
        id: 'bath_no_record',
        type: 'reminder',
        emoji: '🛁',
        title: 'İlk banyo kaydı',
        text: `Henüz banyo kaydı yok. ${dog?.name || 'Köpeğinin'} son banyosunu ekleyerek takibi başlatabilirsin.`,
      });
    } else {
      const daysSince = (now - new Date(lastBath.timestamp).getTime()) / 86400000;
      if (daysSince > 45) {
        notifs.push({
          id: 'bath_overdue',
          type: 'reminder',
          emoji: '🛁',
          title: 'Banyo zamanı yaklaşıyor olabilir',
          text: `Son banyo ${Math.round(daysSince)} gün önce (${formatDateEU(lastBath.timestamp)}). Köpeğinin tüy ve cilt tipine göre değerlendirmeyi unutma.`,
        });
      }
    }

    // Kaza artışı
    const last3Days = events.filter(e => now - new Date(e.timestamp).getTime() < 72*3600000);
    const accidents = last3Days.filter(e => e.type === 'accident').length;
    if (accidents >= 2) {
      notifs.push({
        id: 'accidents_spike',
        type: 'warning',
        emoji: '⚠️',
        title: `Son 3 günde ${accidents} kaza kaydı`,
        text: 'Kaza sayısı arttı. Dışarı çıkma sıklığını artırmayı veya zamanlama düzenini gözden geçirmeyi deneyebilirsin.',
      });
    }

    // Profil eksik
    if (dog && (!dog.size || dog.size === 'unknown')) {
      notifs.push({
        id: 'profile_incomplete',
        type: 'info',
        emoji: '✏️',
        title: 'Profili tamamla',
        text: `${dog.name || 'Köpeğinin'} beden ve yaş bilgilerini ekleyerek tahminleri çok daha doğru hale getirebilirsin.`,
      });
    }
  }

  // ── Kazanılan rozetler ────────────────────────────────
  // streak yukarıda zaten tanımlandı
  const count       = events.length;
  const walkCount   = events.filter(e => e.type === 'walk').length;
  const bathCount   = events.filter(e => e.type === 'bath').length;
  const poopCount   = events.filter(e => e.type === 'poop').length;
  const last7       = events.filter(e => now - new Date(e.timestamp).getTime() < 7*86400000);
  const noAccident  = events.length > 0 && last7.every(e => e.type !== 'accident');
  const morningPee  = events.some(e => e.type === 'pee' && new Date(e.timestamp).getHours() >= 6 && new Date(e.timestamp).getHours() < 9);
  const nightPee    = events.some(e => e.type === 'pee' && (new Date(e.timestamp).getHours() >= 22 || new Date(e.timestamp).getHours() < 6));
  const hasWeight   = dog?.weightLog && dog.weightLog.length >= 3;

  const badgeNotifs = [
    { id:'badge_first_record',  earned: count >= 1,
      emoji:'🐣', title:'Rozet kazandın: İlk Kayıt!',
      text:'İlk etkinliğini kaydettirdin — bu küçük adım, büyük bir rutinin başlangıcı.' },
    { id:'badge_routine_start', earned: count >= 10,
      emoji:'🌱', title:'Rozet kazandın: Rutin Başlıyor!',
      text:'10 etkinlik kaydedildi. Uygulama artık seninle birlikte öğrenmeye başlıyor.' },
    { id:'badge_routine_pro',   earned: count >= 50,
      emoji:'🌟', title:'Rozet kazandın: Rutin Uzmanı!',
      text:'50 etkinliğe ulaştın! Artık rutin iyice yerleşiyor, tahminler daha da doğrulaşıyor.' },
    { id:'badge_100',           earned: count >= 100,
      emoji:'💯', title:'Rozet kazandın: 100 Kayıt!',
      text:'100 etkinlik kaydedildi — harika bir bağlılık göstergesi.' },
    { id:'badge_250',           earned: count >= 250,
      emoji:'🗂️', title:'Rozet kazandın: Kayıt Şampiyonu!',
      text:'250 etkinlik! Sen artık gerçek bir rutin ustasısın.' },
    { id:'badge_streak3',       earned: streak >= 3,
      emoji:'🔥', title:'Rozet kazandın: 3 Günlük Seri!',
      text:'3 gün üst üste kayıt tuttun. Momentum başladı, devam et!' },
    { id:'badge_streak7',       earned: streak >= 7,
      emoji:'🏆', title:'Rozet kazandın: Haftalık Seri!',
      text:'7 günlük kesintisiz kayıt — bu düzeyde tutarlılık rutin öğrenmeyi hızlandırır.' },
    { id:'badge_streak30',      earned: streak >= 30,
      emoji:'🌙', title:'Rozet kazandın: Aylık Seri!',
      text:'30 gün boyunca her gün kayıt tuttun. Bu gerçekten olağanüstü bir alışkanlık!' },
    { id:'badge_first_bath',    earned: bathCount >= 1,
      emoji:'🛁', title:'Rozet kazandın: Temiz Pati!',
      text:'İlk banyo kaydını ekledin, banyo takibi başladı.' },
    { id:'badge_5bath',         earned: bathCount >= 5,
      emoji:'✨', title:'Rozet kazandın: Bakım Düzeni!',
      text:'5 banyo kaydedildi — düzenli bakım alışkanlığı oluşuyor.' },
    { id:'badge_10walk',        earned: walkCount >= 10,
      emoji:'🚶', title:'Rozet kazandın: Aktif Köpek!',
      text:'10 yürüyüş kaydedildi — hareketli bir rutin için harika bir başlangıç.' },
    { id:'badge_30walk',        earned: walkCount >= 30,
      emoji:'🏃', title:'Rozet kazandın: Koşturan Pati!',
      text:'30 yürüyüş! Hem sen hem de köpeğin harika bir aktif rutin kurdu.' },
    { id:'badge_morning',       earned: morningPee,
      emoji:'🌅', title:'Rozet kazandın: Sabah Rutini!',
      text:'Sabah erken saatlerde bir işeme kaydı girildi — sabah rutini başlıyor.' },
    { id:'badge_night',         earned: nightPee,
      emoji:'🌙', title:'Rozet kazandın: Gece Molası!',
      text:'Gece geç saatte bir işeme kaydı girildi — gece molası takibe alındı.' },
    { id:'badge_no_accident',   earned: noAccident && last7.length >= 3,
      emoji:'🎯', title:'Rozet kazandın: Kaza Yok!',
      text:'Bu hafta hiç kaza kaydı yok — rutin harika işliyor!' },
    { id:'badge_poop20',        earned: poopCount >= 20,
      emoji:'💩', title:'Rozet kazandın: Düzenli Kaka!',
      text:'20 kaka kaydedildi — bağırsak düzeni takipte.' },
    { id:'badge_weight',        earned: !!hasWeight,
      emoji:'⚖️', title:'Rozet kazandın: Kilo Takipçisi!',
      text:'3 kilo ölçümü girildi — ağırlık takibi başarıyla başladı.' },
    { id:'badge_profile',       earned: !!dog?.name,
      emoji:'🐾', title:'Rozet kazandın: Profil Tamam!',
      text:'Köpeğinin profilini oluşturdun — kişiselleştirilmiş tahminler artık aktif.' },
    { id:'badge_parasite',      earned: !!(dog?.internalParasite?.lastDate || dog?.externalParasite?.lastDate),
      emoji:'💊', title:'Rozet kazandın: Sağlıklı Pati!',
      text:'Parazit takibi profile eklendi — proaktif sağlık takibi başladı.' },
  ];

  badgeNotifs.filter(b => b.earned).forEach(b => {
    notifs.push({ id: b.id, type: 'achievement', emoji: b.emoji, title: b.title, text: b.text });
  });

  return notifs;
}

function ProfileForm({ dog, onSave, onSignOut, onDelete, onSync, nt, userEmail }) {
  const defParasite = { lastDate:'', intervalMonths:3 };
  const [f,setF] = useState(dog || {
    name:'', breed:'', weight:'',
    size:'unknown', ageStage:'unknown', neutered:'unknown',
    adoptionMode:false, photo:null,
    internalParasite: defParasite,
    externalParasite: defParasite,
  });
  const s  = (k,v) => setF(prev=>({...prev,[k]:v}));
  const sp = (type,k,v) => setF(prev=>({...prev,[type]:{...prev[type],[k]:v}}));

  const lbl     = {fontSize:'0.7rem',fontWeight:700,color:nt?C.nightMuted:C.muted,textTransform:'uppercase',letterSpacing:'0.07em',display:'block',marginBottom:7};
  const inputSt = {width:'100%',padding:'11px 14px',borderRadius:14,border:`1.5px solid ${nt?C.nightBorder:C.border}`,fontSize:'1rem',background:nt?'#0F1E1B':'#FDFDFD',color:nt?C.nightText:C.text,outline:'none',boxSizing:'border-box',fontFamily:font};
  const divider = <div style={{height:1,background:nt?C.nightBorder:C.border,margin:'4px 0'}}/>;

  const handlePhoto = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => s('photo', ev.target.result);
    reader.readAsDataURL(file);
  };

  const intervalOpts = [
    {v:1,  l:'Ayda bir'},
    {v:2,  l:'2 ayda bir'},
    {v:3,  l:'3 ayda bir'},
    {v:6,  l:'6 ayda bir'},
    {v:12, l:'Yılda bir'},
  ];

  return (
    <div style={{padding:'24px',display:'flex',flexDirection:'column',gap:20}}>
      {userEmail && (
        <div style={{background:nt?C.nightBorder:C.tealLight,borderRadius:12,padding:'10px 14px',display:'flex',alignItems:'center',justifyContent:'space-between'}}>
          <span style={{fontSize:'0.78rem',color:nt?C.nightMuted:C.muted}}>👤 {userEmail}</span>
          <button onClick={onSignOut} style={{background:'none',border:'none',cursor:'pointer',fontSize:'0.75rem',color:C.coral,fontWeight:700,fontFamily:font}}>Çıkış Yap</button>
        </div>
      )}

      {/* Fotoğraf */}
      <div>
        <label style={lbl}>Köpek Fotoğrafı</label>
        <div style={{display:'flex',alignItems:'center',gap:16}}>
          <div style={{width:72,height:72,borderRadius:'50%',background:nt?'#1A3330':C.tealLight,border:`2px solid ${C.teal}`,display:'flex',alignItems:'center',justifyContent:'center',overflow:'hidden',flexShrink:0}}>
            {f.photo ? <img src={f.photo} alt="köpek" style={{width:'100%',height:'100%',objectFit:'cover'}}/> : <span style={{fontSize:'2rem'}}>🐕</span>}
          </div>
          <div style={{flex:1}}>
            <label style={{display:'inline-block',padding:'8px 16px',borderRadius:12,border:`1.5px solid ${nt?C.nightBorder:C.border}`,background:nt?C.nightCard:'#FDFDFD',color:nt?C.nightText:C.text,cursor:'pointer',fontSize:'0.82rem',fontFamily:font,fontWeight:600}}>
              📷 Fotoğraf Seç
              <input type="file" accept="image/*" onChange={handlePhoto} style={{display:'none'}}/>
            </label>
            {f.photo && <button onClick={()=>s('photo',null)} style={{display:'block',marginTop:6,background:'none',border:'none',cursor:'pointer',fontSize:'0.75rem',color:C.coral,fontFamily:font}}>Kaldır</button>}
          </div>
        </div>
      </div>

      {/* Temel Bilgiler */}
      <div>
        <label style={lbl}>Köpeğinin Adı</label>
        <input value={f.name} onChange={e=>s('name',e.target.value)} placeholder="ör. Pati" style={inputSt}/>
      </div>
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12}}>
        <div>
          <label style={lbl}>Cinsi</label>
          <BreedSelector value={f.breed||''} onChange={v=>s('breed',v)} nt={nt} inputSt={inputSt}/>
        </div>
        <div>
          <label style={lbl}>Kilosu (kg)</label>
          <input value={f.weight||''} onChange={e=>s('weight',e.target.value)} placeholder="ör. 12" type="number" min="0" max="100" step="0.1" style={inputSt}/>
        </div>
      </div>
      <div>
        <label style={lbl}>Tahmini Beden</label>
        <PillGroup nt={nt} value={f.size} onChange={v=>s('size',v)} options={[{v:'small',l:'Küçük'},{v:'medium',l:'Orta'},{v:'large',l:'Büyük'},{v:'unknown',l:'Bilmiyorum'}]}/>
      </div>
      <div>
        <label style={lbl}>Yaş Dönemi</label>
        <PillGroup nt={nt} value={f.ageStage} onChange={v=>s('ageStage',v)} options={[{v:'puppy',l:'Yavru'},{v:'adult',l:'Yetişkin'},{v:'senior',l:'Yaşlı'},{v:'unknown',l:'Bilmiyorum'}]}/>
      </div>
      <div>
        <label style={lbl}>Kısırlaştırıldı mı?</label>
        <PillGroup nt={nt} value={f.neutered} onChange={v=>s('neutered',v)} options={[{v:'yes',l:'Evet'},{v:'no',l:'Hayır'},{v:'unknown',l:'Bilmiyorum'}]}/>
      </div>
      <div style={{display:'flex',flexDirection:'column',gap:8}}>
        <div style={{display:'flex',alignItems:'center',gap:12}}>
          <button onClick={()=>s('adoptionMode',!f.adoptionMode)} style={{width:48,height:26,borderRadius:13,border:'none',cursor:'pointer',background:f.adoptionMode?C.teal:(nt?'#1A3330':'#D1D5DB'),position:'relative',transition:'background 0.2s',flexShrink:0}}>
            <span style={{position:'absolute',top:3,left:f.adoptionMode?25:3,width:20,height:20,borderRadius:'50%',background:'#fff',transition:'left 0.2s',display:'block',boxShadow:'0 1px 4px rgba(0,0,0,0.2)'}}/>
          </button>
          <span style={{fontSize:'0.88rem',color:nt?C.nightText:C.text}}>Yeni köpek / Sahiplenme modu</span>
        </div>
        {/* Açıklama — her zaman görünür */}
        <p style={{margin:0,fontSize:'0.75rem',color:nt?C.nightMuted:C.muted,lineHeight:1.6,paddingLeft:4}}>
          Köpeğini yeni mi sahiplendin? Bu mod açıkken uygulama, henüz alışkanlıkları tam oturmamış bir köpek olduğunu bilerek daha temkinli tahminler yapar ve daha sabırlı öneriler sunar. Rutin yerleştikçe modu kapatabilirsin.
        </p>
        {f.adoptionMode && (
          <p style={{margin:0,fontSize:'0.8rem',color:nt?C.nightMuted:C.muted,background:nt?'#0F1E1B':C.tealLight,padding:'10px 14px',borderRadius:12,border:`1px solid ${C.tealBorder}`}}>
            🐾 Aktif: {f.name||'Köpeğinin'} rutini öğrenilirken daha ihtiyatlı davranılacak.
          </p>
        )}
      </div>

      {divider}

      {/* Parazit Takibi */}
      <div>
        <label style={{...lbl, marginBottom:14}}>🦠 Parazit Takibi</label>

        {/* İç Parazit */}
        <div style={{background:nt?'#081510':C.tealLight,borderRadius:16,padding:'14px',marginBottom:12,border:`1px solid ${C.teal}33`}}>
          <p style={{margin:'0 0 10px',fontSize:'0.82rem',fontWeight:700,color:nt?C.nightText:C.text}}>💊 İç Parazit (Kurtluk)</p>
          <div style={{display:'flex',flexDirection:'column',gap:10}}>
            <div>
              <label style={{...lbl, marginBottom:5}}>Son Uygulama Tarihi</label>
              <input
                type="date"
                value={f.internalParasite?.lastDate||''}
                onChange={e=>sp('internalParasite','lastDate',e.target.value)}
                max={new Date().toISOString().split('T')[0]}
                style={{...inputSt, colorScheme: nt?'dark':'light'}}
              />
            </div>
            <div>
              <label style={{...lbl, marginBottom:5}}>Tekrar Sıklığı</label>
              <PillGroup nt={nt} value={f.internalParasite?.intervalMonths||3}
                onChange={v=>sp('internalParasite','intervalMonths',v)}
                options={intervalOpts}/>
            </div>
          </div>
        </div>

        {/* Dış Parazit */}
        <div style={{background:nt?'#081510':C.tealLight,borderRadius:16,padding:'14px',border:`1px solid ${C.teal}33`}}>
          <p style={{margin:'0 0 10px',fontSize:'0.82rem',fontWeight:700,color:nt?C.nightText:C.text}}>🐛 Dış Parazit (Pire / Kene)</p>
          <div style={{display:'flex',flexDirection:'column',gap:10}}>
            <div>
              <label style={{...lbl, marginBottom:5}}>Son Uygulama Tarihi</label>
              <input
                type="date"
                value={f.externalParasite?.lastDate||''}
                onChange={e=>sp('externalParasite','lastDate',e.target.value)}
                max={new Date().toISOString().split('T')[0]}
                style={{...inputSt, colorScheme: nt?'dark':'light'}}
              />
            </div>
            <div>
              <label style={{...lbl, marginBottom:5}}>Tekrar Sıklığı</label>
              <PillGroup nt={nt} value={f.externalParasite?.intervalMonths||1}
                onChange={v=>sp('externalParasite','intervalMonths',v)}
                options={intervalOpts}/>
            </div>
          </div>
        </div>
      </div>

      <button onClick={()=>onSave(f)} style={{padding:'14px',borderRadius:16,border:'none',background:`linear-gradient(135deg, ${C.teal}, ${C.tealDark})`,color:'#fff',fontWeight:800,fontSize:'1rem',cursor:'pointer',fontFamily:font,boxShadow:`0 4px 14px ${C.teal}55`}}>
        Profili Kaydet ✓
      </button>

      {/* Bulut senkronizasyon butonu */}
      {onSync && (
        <button onClick={onSync} style={{
          padding:'12px', borderRadius:16,
          border:`1.5px solid ${C.teal}55`,
          background:'none', color:C.teal,
          fontWeight:700, fontSize:'0.88rem',
          cursor:'pointer', fontFamily:font,
          marginTop:-8,
        }}>
          ☁️ Veriyi Buluta Senkronize Et
        </button>
      )}

      {/* Köpek Sil butonu — yalnızca kayıtlı profil varsa göster */}
      {dog && onDelete && (
        <button onClick={onDelete} style={{
          padding:'12px', borderRadius:16,
          border:`1.5px solid ${C.coral}55`,
          background:'none', color:C.coral,
          fontWeight:700, fontSize:'0.88rem',
          cursor:'pointer', fontFamily:font,
          marginTop:-8,
        }}>
          🗑️ {dog.name ? `${dog.name}'yi Sil` : 'Bu Köpeği Sil'}
        </button>
      )}
    </div>
  );
}
// ─── Kilo grafik kartı ───────────────────────────────────
function WeightCard({ dog, onAdd, nt }) {
  const [input, setInput] = useState('');
  const [error, setError] = useState('');

  const bg    = nt ? C.nightCard  : C.card;
  const brd   = nt ? C.nightBorder: C.border;
  const textM = nt ? C.nightText  : C.text;
  const textMu= nt ? C.nightMuted : C.muted;
  const shd   = nt ? '0 2px 16px rgba(0,0,0,0.5)' : '0 2px 16px rgba(75,191,171,0.1)';

  const log = useMemo(() =>
    (dog?.weightLog || [])
      .filter(e => e.weight > 0)
      .sort((a,b) => a.date.localeCompare(b.date))
      .slice(-20),
    [dog?.weightLog]
  );

  const handleSave = () => {
    const v = parseFloat(input.replace(',','.'));
    if (isNaN(v) || v <= 0 || v > 200) { setError('Geçerli bir kilo gir (0–200 kg)'); return; }
    setError('');
    setInput('');
    onAdd(input.replace(',','.'));
  };

  // SVG grafik
  const W = 280, H = 110, PAD = { top:14, right:12, bottom:28, left:34 };
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top  - PAD.bottom;

  const chartEl = useMemo(() => {
    if (log.length < 2) return null;
    const weights = log.map(e => e.weight);
    const minW = Math.min(...weights), maxW = Math.max(...weights);
    const range = maxW - minW || 1;
    const pad   = range * 0.15;
    const yMin  = minW - pad, yMax = maxW + pad;

    const xScale = i  => PAD.left + (i / (log.length - 1)) * innerW;
    const yScale = w  => PAD.top  + innerH - ((w - yMin) / (yMax - yMin)) * innerH;

    const points = log.map((e,i) => `${xScale(i)},${yScale(e.weight)}`).join(' ');

    // X ekseninde gösterilecek tarih sayısı
    const xLabels = log.length <= 5
      ? log.map((e,i) => ({i, label: e.date.slice(5)}))       // tümü
      : [0, Math.floor(log.length/2), log.length-1]
          .map(i => ({i, label: log[i].date.slice(5)}));

    const yLabels = [yMin + (yMax-yMin)*0, yMin + (yMax-yMin)*0.5, yMax]
      .map(w => ({ w, y: yScale(w) }));

    const gradId = 'wGrad' + (nt?'N':'D');

    return (
      <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{overflow:'visible',display:'block'}}>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor={C.teal} stopOpacity="0.25"/>
            <stop offset="100%" stopColor={C.teal} stopOpacity="0"/>
          </linearGradient>
        </defs>

        {/* Grid yatay çizgiler */}
        {yLabels.map(({w,y}) => (
          <g key={w}>
            <line x1={PAD.left} y1={y} x2={W-PAD.right} y2={y}
              stroke={nt?'#1A3330':C.border} strokeWidth="1" strokeDasharray="3,3"/>
            <text x={PAD.left-4} y={y+4} textAnchor="end"
              fontSize="9" fill={textMu} fontFamily={font}>
              {w.toFixed(1)}
            </text>
          </g>
        ))}

        {/* Alan dolgusu */}
        <polygon
          points={`${PAD.left},${PAD.top+innerH} ${points} ${W-PAD.right},${PAD.top+innerH}`}
          fill={`url(#${gradId})`}/>

        {/* Çizgi */}
        <polyline points={points} fill="none"
          stroke={C.teal} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round"/>

        {/* Noktalar */}
        {log.map((e,i) => (
          <circle key={e.date} cx={xScale(i)} cy={yScale(e.weight)} r="3.5"
            fill={C.teal} stroke={bg} strokeWidth="2"/>
        ))}

        {/* Son nokta büyük + etiket */}
        {log.length > 0 && (() => {
          const last = log[log.length-1];
          const lx = xScale(log.length-1), ly = yScale(last.weight);
          return (
            <g>
              <circle cx={lx} cy={ly} r="5" fill={C.teal} stroke={bg} strokeWidth="2.5"/>
              <text x={lx} y={ly-9} textAnchor="middle"
                fontSize="10" fontWeight="700" fill={C.teal} fontFamily={font}>
                {last.weight} kg
              </text>
            </g>
          );
        })()}

        {/* X ekseni tarihleri */}
        {xLabels.map(({i,label}) => (
          <text key={i} x={xScale(i)} y={H-4} textAnchor="middle"
            fontSize="9" fill={textMu} fontFamily={font}>
            {label}
          </text>
        ))}
      </svg>
    );
  }, [log, nt, bg, textMu]);

  return (
    <div style={{background:bg, borderRadius:22, boxShadow:shd, padding:'16px', border:`1px solid ${brd}`}}>
      <div style={{display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:12}}>
        <p style={{margin:0, fontSize:'0.7rem', fontWeight:700, color:textMu,
          textTransform:'uppercase', letterSpacing:'0.08em'}}>
          ⚖️ Kilo Takibi
        </p>
        {dog?.weight && (
          <span style={{fontSize:'0.82rem', fontWeight:800, color:C.teal}}>
            Güncel: {dog.weight} kg
          </span>
        )}
      </div>

      {/* Grafik */}
      {log.length >= 2
        ? <div style={{margin:'0 -4px 12px'}}>{chartEl}</div>
        : log.length === 1
          ? <p style={{fontSize:'0.8rem', color:textMu, margin:'0 0 12px', textAlign:'center'}}>
              Grafik için en az 2 ölçüm gerekli 📈
            </p>
          : <p style={{fontSize:'0.8rem', color:textMu, margin:'0 0 12px', textAlign:'center'}}>
              İlk kiloyu girince grafik oluşmaya başlar 📈
            </p>
      }

      {/* Giriş alanı */}
      <div style={{display:'flex', gap:8, alignItems:'flex-start'}}>
        <div style={{flex:1}}>
          <div style={{display:'flex', gap:8}}>
            <input
              value={input}
              onChange={e=>{ setInput(e.target.value); setError(''); }}
              onKeyDown={e=>e.key==='Enter' && handleSave()}
              placeholder={dog?.weight ? `Güncel: ${dog.weight} kg` : 'ör. 12.5'}
              type="number" min="0" max="200" step="0.1"
              style={{
                flex:1, padding:'10px 12px', borderRadius:12,
                border:`1.5px solid ${error?C.coral:brd}`,
                fontSize:'0.94rem', background:nt?'#0F1E1B':'#FDFDFD',
                color:textM, outline:'none', fontFamily:font,
              }}
            />
            <button onClick={handleSave} style={{
              padding:'10px 16px', borderRadius:12, border:'none',
              background:`linear-gradient(135deg,${C.teal},${C.tealDark})`,
              color:'#fff', fontWeight:700, fontSize:'0.86rem',
              cursor:'pointer', fontFamily:font, whiteSpace:'nowrap',
            }}>
              Kaydet
            </button>
          </div>
          {error && <p style={{margin:'4px 0 0', fontSize:'0.72rem', color:C.coral}}>{error}</p>}
        </div>
      </div>

      {/* Geçmiş — son 5 kayıt */}
      {log.length > 0 && (
        <div style={{marginTop:12, display:'flex', flexDirection:'column', gap:0}}>
          {[...log].reverse().slice(0,5).map((e,i) => (
            <div key={e.date} style={{
              display:'flex', justifyContent:'space-between',
              padding:'6px 0',
              borderTop: i > 0 ? `1px solid ${brd}` : 'none',
            }}>
              <span style={{fontSize:'0.78rem', color:textMu}}>
                {formatDateEU(e.date)}
              </span>
              <span style={{fontSize:'0.78rem', fontWeight:700, color:textM}}>
                {e.weight} kg
                {i > 0 && (() => {
                  const prev = [...log].reverse()[i-1]?.weight;
                  if (!prev) return null;
                  const diff = (e.weight - prev).toFixed(1);
                  const color = diff > 0 ? C.coral : C.teal;
                  return <span style={{marginLeft:6, fontSize:'0.7rem', color}}>{diff > 0 ? `+${diff}` : diff}</span>;
                })()}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Parazit kartı ───────────────────────────────────────
function ParasiteCard({ dog, onMarkToday, nt }) {
  const bg    = nt ? C.nightCard  : C.card;
  const brd   = nt ? C.nightBorder: C.border;
  const textM = nt ? C.nightText  : C.text;
  const textMu= nt ? C.nightMuted : C.muted;
  const shd   = nt ? '0 2px 16px rgba(0,0,0,0.5)' : '0 2px 16px rgba(75,191,171,0.1)';

  const intP = dog?.internalParasite;
  const extP = dog?.externalParasite;
  if (!intP?.intervalMonths && !extP?.intervalMonths) return null;

  const getChip = (daysLeft) => {
    if (daysLeft === null) return { label:'Tarih girilmedi', color:textMu, bg:'transparent', border: brd };
    if (daysLeft < 0)     return { label:`${Math.abs(daysLeft)} gün geçti`, color:'#fff', bg:C.coral, border:C.coral };
    if (daysLeft <= 7)    return { label:`${daysLeft} gün kaldı`, color:'#fff', bg:'#E5A94B', border:'#E5A94B' };
    return                       { label:`${daysLeft} gün kaldı`, color:C.teal, bg:C.tealLight, border:C.teal+'44' };
  };

  const Row = ({ emoji, label, parasiteKey, data }) => {
    const st = parasiteStatus(data?.lastDate, data?.intervalMonths);
    const chip = getChip(st ? st.daysLeft : null);
    return (
      <div style={{display:'flex',alignItems:'center',gap:10,padding:'12px 0',borderBottom:`1px solid ${brd}`}}>
        <span style={{fontSize:'1.3rem',flexShrink:0}}>{emoji}</span>
        <div style={{flex:1,minWidth:0}}>
          <p style={{margin:0,fontSize:'0.84rem',fontWeight:700,color:textM}}>{label}</p>
          {data?.lastDate
            ? <p style={{margin:'2px 0 0',fontSize:'0.7rem',color:textMu}}>Son: {formatParasiteDate(data.lastDate)} · {data.intervalMonths} ayda bir</p>
            : <p style={{margin:'2px 0 0',fontSize:'0.7rem',color:textMu}}>Henüz kayıt yok</p>
          }
          {st?.nextDue && (
            <p style={{margin:'2px 0 0',fontSize:'0.7rem',color:textMu}}>
              Sonraki: {formatParasiteDate(st.nextDue.toISOString())}
            </p>
          )}
        </div>
        <div style={{display:'flex',flexDirection:'column',alignItems:'flex-end',gap:6,flexShrink:0}}>
          <span style={{fontSize:'0.68rem',fontWeight:700,padding:'3px 10px',borderRadius:20,
            background:nt&&chip.bg===C.tealLight?'#0A2010':chip.bg,
            color:chip.color, border:`1px solid ${chip.border}`}}>
            {chip.label}
          </span>
          <button onClick={()=>onMarkToday(parasiteKey)} style={{
            fontSize:'0.7rem',fontWeight:700,padding:'4px 10px',borderRadius:12,
            border:`1px solid ${C.teal}55`,background:'none',color:C.teal,
            cursor:'pointer',fontFamily:font,whiteSpace:'nowrap',
          }}>
            ✓ Bugün uygulandı
          </button>
        </div>
      </div>
    );
  };

  return (
    <div style={{background:bg,borderRadius:22,boxShadow:shd,padding:'16px',border:`1px solid ${brd}`}}>
      <SecTitle nt={nt}>🦠 Parazit Takibi</SecTitle>
      {intP?.intervalMonths && (
        <Row emoji="💊" label="İç Parazit (Kurtluk)" parasiteKey="internalParasite" data={intP}/>
      )}
      {extP?.intervalMonths && (
        <Row emoji="🐛" label="Dış Parazit (Pire / Kene)" parasiteKey="externalParasite" data={extP}/>
      )}
    </div>
  );
}

function Toast({ message, onDone, nt }) {
  useEffect(()=>{const t=setTimeout(onDone,1900);return()=>clearTimeout(t);},[onDone]);
  return (
    <div style={{position:'fixed',bottom:24,left:'50%',transform:'translateX(-50%)',background:nt?C.nightCard:C.tealDeep,color:'#fff',padding:'10px 22px',borderRadius:20,fontSize:'0.86rem',fontWeight:600,zIndex:999,boxShadow:'0 4px 20px rgba(0,0,0,0.3)',whiteSpace:'nowrap',fontFamily:font}}>
      {message}
    </div>
  );
}
function SecTitle({ children, nt }) {
  return <p style={{margin:'0 0 12px',fontSize:'0.7rem',fontWeight:700,color:nt?C.nightMuted:C.muted,textTransform:'uppercase',letterSpacing:'0.08em'}}>{children}</p>;
}
function LoadingScreen() {
  return (
    <div style={{background:C.bg,minHeight:'100vh',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:16,fontFamily:font}}>
      <span style={{fontSize:'3rem'}}>🐾</span>
      <p style={{color:C.muted,fontSize:'0.9rem',margin:0}}>Yükleniyor…</p>
    </div>
  );
}

// ─── Onboarding ──────────────────────────────────────────
const ONBOARDING_SLIDES = [
  {
    emoji: '🐾',
    title: 'Merhaba',
    desc: 'PatiRutin, köpeğinin banyo ihtiyacını takip etmene ve tahmin etmene yardımcı olan akıllı bir asistan.',
  },
  {
    emoji: '📊',
    title: 'Nasıl Çalışır?',
    desc: 'Her işeme, kaka ve yürüyüşü kaydet. Uygulama rutini öğrenerek ne zaman dışarı çıkman gerektiğini tahmin eder.',
  },
  {
    emoji: '🚀',
    title: 'Hazır mısın?',
    desc: 'Köpeğinin profilini oluşturmak için sadece birkaç saniye yeterli. Hadi başlayalım!',
  },
];

function OnboardingScreen({ onFinish, userId }) {
  const [slide, setSlide] = useState(0);
  const current = ONBOARDING_SLIDES[slide];
  const isLast = slide === ONBOARDING_SLIDES.length - 1;

  const handleNext = () => {
    if (isLast) {
      if (userId) localStorage.setItem(`patirutin_onboarded_${userId}`, '1');
      localStorage.setItem('patirutin_onboarded', '1'); // eski anahtar uyumluluğu
      onFinish();
    } else {
      setSlide(s => s + 1);
    }
  };

  return (
    <div style={{background:C.bg,minHeight:'100vh',fontFamily:font,display:'flex',flexDirection:'column'}}>
      <div style={{background:`linear-gradient(135deg, ${C.teal} 0%, ${C.tealDark} 100%)`,padding:'40px 20px 32px',borderRadius:'0 0 32px 32px',boxShadow:`0 4px 20px ${C.teal}44`,textAlign:'center'}}>
        <span style={{fontSize:'4rem',display:'block'}}>{current.emoji}</span>
        <h1 style={{margin:'16px 0 0',fontSize:'1.6rem',fontWeight:800,color:'#fff',fontFamily:font}}>{current.title}</h1>
      </div>
      <div style={{flex:1,padding:'24px 20px',display:'flex',flexDirection:'column',justifyContent:'space-between'}}>
        <div style={{background:'#fff',borderRadius:24,padding:'28px 24px',boxShadow:'0 4px 24px rgba(75,191,171,0.12)',border:`1px solid ${C.border}`}}>
          <p style={{margin:0,fontSize:'1rem',color:C.text,lineHeight:1.7,textAlign:'center',fontFamily:font}}>{current.desc}</p>
        </div>
        <div style={{display:'flex',flexDirection:'column',alignItems:'center',gap:20,marginTop:32}}>
          <div style={{display:'flex',gap:8}}>
            {ONBOARDING_SLIDES.map((_,i)=>(
              <div key={i} style={{width:i===slide?24:8,height:8,borderRadius:4,background:i===slide?C.teal:C.border,transition:'all 0.3s'}}/>
            ))}
          </div>
          <button onClick={handleNext} style={{width:'100%',padding:'16px',borderRadius:18,border:'none',background:`linear-gradient(135deg, ${C.teal}, ${C.tealDark})`,color:'#fff',fontWeight:800,fontSize:'1.05rem',cursor:'pointer',fontFamily:font,boxShadow:`0 4px 16px ${C.teal}55`}}>
            {isLast ? 'Başla 🐾' : 'İleri →'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Karar Kartı ("Şimdi Çıkalım mı?") ──────────────────
function DecisionCard({ pred, onWalk, nt }) {
  const { peeScore, poopScore } = pred;
  let bg, border, emoji, msg;
  if (peeScore > 85 || poopScore > 85) {
    bg = nt ? '#2A0A0A' : '#FDECEA'; border = '#C0392B';
    emoji = '🚨'; msg = 'Şimdi çıkmak lazım!';
  } else if (peeScore > 65 || poopScore > 65) {
    bg = nt ? '#1A0E00' : '#FEF3E2'; border = C.coral;
    emoji = '🚶'; msg = 'Çıkmak iyi olabilir';
  } else if (peeScore >= 40 || poopScore >= 40) {
    bg = nt ? '#1A1200' : '#FDF6E8'; border = '#E5A94B';
    emoji = '👀'; msg = 'Takipte tut';
  } else {
    bg = nt ? '#081A17' : C.tealLight; border = C.teal;
    emoji = '😌'; msg = 'Henüz erken, rahat ol';
  }
  return (
    <button onClick={onWalk} style={{width:'100%',padding:'18px 20px',borderRadius:20,border:`2.5px solid ${border}`,background:bg,cursor:'pointer',display:'flex',alignItems:'center',gap:16,fontFamily:font,textAlign:'left',boxShadow:`0 2px 12px ${border}33`}}>
      <span style={{fontSize:'2.2rem',lineHeight:1,flexShrink:0}}>{emoji}</span>
      <div style={{flex:1}}>
        <p style={{margin:0,fontSize:'1.05rem',fontWeight:800,color:border}}>{msg}</p>
        <p style={{margin:'3px 0 0',fontSize:'0.72rem',color:nt?C.nightMuted:C.muted}}>Yürüyüşe çıkmak için dokunun — kayıt oluşturulur</p>
      </div>
    </button>
  );
}

// ─── Haftalık Özet ───────────────────────────────────────
function WeeklySummaryCard({ events, nt }) {
  const shd = nt ? '0 2px 16px rgba(0,0,0,0.5)' : '0 2px 16px rgba(75,191,171,0.1)';
  const cardBg = nt ? C.nightCard : C.card;
  const brd = nt ? C.nightBorder : C.border;
  const textM = nt ? C.nightText : C.text;
  const textMu = nt ? C.nightMuted : C.muted;
  const summary = calcWeeklySummary(events);
  return (
    <div style={{background:cardBg,borderRadius:22,boxShadow:shd,padding:'16px',border:`1px solid ${brd}`}}>
      <SecTitle nt={nt}>📅 Bu Hafta</SecTitle>
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10}}>
        {[
          {emoji:'💦',label:'Ort. işeme',val:`${summary.avgPee}/gün`},
          {emoji:'💩',label:'Ort. kaka',val:`${summary.avgPoop}/gün`},
          {emoji:'⚠️',label:'Kaza sayısı',val:String(summary.accidents)},
          {emoji:'🚶',label:'Yürüyüş',val:String(summary.walks)},
          {emoji:'🛁',label:'Banyo',val:String(summary.baths)},
        ].map(item=>(
          <div key={item.label} style={{background:nt?'#0A1A17':C.tealLight,borderRadius:14,padding:'12px',border:`1px solid ${brd}`}}>
            <p style={{margin:0,fontSize:'1.2rem'}}>{item.emoji}</p>
            <p style={{margin:'4px 0 0',fontSize:'0.65rem',color:textMu,fontWeight:600,textTransform:'uppercase',letterSpacing:'0.05em'}}>{item.label}</p>
            <p style={{margin:'2px 0 0',fontSize:'1rem',fontWeight:800,color:textM,fontFamily:font}}>{item.val}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Rozet Sistemi ───────────────────────────────────────
function BadgesCard({ events, streak, dog, nt }) {
  const shd    = nt ? '0 2px 16px rgba(0,0,0,0.5)' : '0 2px 16px rgba(75,191,171,0.1)';
  const cardBg = nt ? C.nightCard  : C.card;
  const brd    = nt ? C.nightBorder: C.border;
  const textM  = nt ? C.nightText  : C.text;
  const textMu = nt ? C.nightMuted : C.muted;

  const [selected, setSelected] = useState(null); // seçili rozet (modal için)

  const count   = events.length;
  const now     = Date.now();
  const last7   = events.filter(e => now - new Date(e.timestamp).getTime() < 7  * 86400000);
  const walkCount  = events.filter(e => e.type === 'walk').length;
  const bathCount  = events.filter(e => e.type === 'bath').length;
  const poopCount  = events.filter(e => e.type === 'poop').length;
  const noAccident = events.length > 0 && last7.every(e => e.type !== 'accident');
  const morningPee = events.some(e => {
    if (e.type !== 'pee') return false;
    const h = new Date(e.timestamp).getHours();
    return h >= 6 && h < 9;
  });
  const nightPee = events.some(e => {
    if (e.type !== 'pee') return false;
    const h = new Date(e.timestamp).getHours();
    return h >= 22 || h < 6;
  });
  const hasWeight = dog?.weightLog && dog.weightLog.length >= 3;

  const badges = [
    { emoji:'🐣', label:'İlk Kayıt',       earned: count >= 1,
      how: 'Herhangi bir etkinliği ilk kez kaydettiğinde bu rozeti kazanırsın.' },
    { emoji:'🌱', label:'Rutin Başlıyor',   earned: count >= 10,
      how: 'Toplam 10 etkinlik kaydedince kazanırsın — rutin öğrenme başlıyor!' },
    { emoji:'🌟', label:'Rutin Uzmanı',     earned: count >= 50,
      how: 'Toplam 50 etkinliğe ulaştığında kazanırsın; artık rutin iyice yerleşiyor.' },
    { emoji:'💯', label:'100 Kayıt',        earned: count >= 100,
      how: 'Toplam 100 etkinlik kaydedince kazanırsın.' },
    { emoji:'🗂️', label:'Kayıt Şampiyonu', earned: count >= 250,
      how: 'Toplam 250 etkinlik kaydedince kazanırsın — gerçek bir rutin ustasısın!' },
    { emoji:'🔥', label:'3 Günlük Seri',   earned: streak >= 3,
      how: '3 gün üst üste en az bir etkinlik kaydettiğinde kazanırsın.' },
    { emoji:'🏆', label:'Haftalık Seri',   earned: streak >= 7,
      how: '7 gün kesintisiz kayıt tutunca kazanırsın.' },
    { emoji:'🌙', label:'Aylık Seri',      earned: streak >= 30,
      how: '30 gün üst üste kayıt tutarsan kazanırsın — olağanüstü bir alışkanlık!' },
    { emoji:'🛁', label:'Temiz Pati',      earned: bathCount >= 1,
      how: 'İlk banyo kaydını eklediğinde kazanırsın.' },
    { emoji:'✨', label:'Bakım Düzeni',    earned: bathCount >= 5,
      how: 'Toplam 5 banyo kaydı girince kazanırsın.' },
    { emoji:'🚶', label:'Aktif Köpek',     earned: walkCount >= 10,
      how: 'Toplam 10 yürüyüş kaydedince kazanırsın.' },
    { emoji:'🏃', label:'Koşturan Pati',   earned: walkCount >= 30,
      how: 'Toplam 30 yürüyüş kaydettiğinde kazanırsın.' },
    { emoji:'🌅', label:'Sabah Rutini',    earned: morningPee,
      how: 'Sabah 06:00–09:00 arasında bir işeme kaydı girince kazanırsın.' },
    { emoji:'🌙', label:'Gece Molası',     earned: nightPee,
      how: 'Gece 22:00\'dan sonra veya gece yarısı bir işeme kaydı girince kazanırsın.' },
    { emoji:'🎯', label:'Kaza Yok!',       earned: noAccident && last7.length >= 3,
      how: 'Bu haftanın tüm kayıtlarında hiç kaza olmazsa kazanırsın.' },
    { emoji:'💩', label:'Düzenli Kaka',    earned: poopCount >= 20,
      how: 'Toplam 20 kaka kaydına ulaşınca kazanırsın.' },
    { emoji:'⚖️', label:'Kilo Takipçisi', earned: !!hasWeight,
      how: 'Kilo takibine en az 3 ölçüm girince kazanırsın.' },
    { emoji:'🐾', label:'Profil Tamam',    earned: !!dog?.name,
      how: 'Köpeğinin adını profiline ekleyince kazanırsın.' },
    { emoji:'💊', label:'Sağlıklı Pati',  earned: !!(dog?.internalParasite?.lastDate || dog?.externalParasite?.lastDate),
      how: 'Profilde iç veya dış parazit uygulama tarihini girince kazanırsın.' },
  ];

  const earnedBadges   = badges.filter(b =>  b.earned);
  const unearnedBadges = badges.filter(b => !b.earned);

  if (earnedBadges.length === 0) return null;

  return (
    <>
    <div style={{background:cardBg,borderRadius:22,boxShadow:shd,padding:'16px',border:`1px solid ${brd}`}}>
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:12}}>
        <SecTitle nt={nt}>🏅 Rozetler</SecTitle>
        <span style={{fontSize:'0.7rem',color:textMu,fontWeight:600}}>
          {earnedBadges.length}/{badges.length}
        </span>
      </div>
      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
        {earnedBadges.map(b=>(
          <button key={b.label} onClick={()=>setSelected(b)} style={{
            display:'flex',flexDirection:'column',alignItems:'center',gap:4,
            padding:'10px 10px',borderRadius:16,cursor:'pointer',
            background:nt?'#0A2010':C.tealLight,
            border:`1.5px solid ${C.teal}`,
            minWidth:58, fontFamily:font,
            transition:'transform 0.12s',
          }}
          onMouseDown={e=>e.currentTarget.style.transform='scale(0.92)'}
          onMouseUp={e=>e.currentTarget.style.transform='scale(1)'}
          onTouchStart={e=>e.currentTarget.style.transform='scale(0.92)'}
          onTouchEnd={e=>e.currentTarget.style.transform='scale(1)'}
          >
            <span style={{fontSize:'1.5rem'}}>{b.emoji}</span>
            <span style={{fontSize:'0.59rem',color:C.teal,fontWeight:700,textAlign:'center',lineHeight:1.2,maxWidth:56}}>{b.label}</span>
          </button>
        ))}
        {unearnedBadges.map(b=>(
          <button key={b.label} onClick={()=>setSelected(b)} style={{
            display:'flex',flexDirection:'column',alignItems:'center',gap:4,
            padding:'10px 10px',borderRadius:16,cursor:'pointer',
            background:nt?'#0A1412':C.bg,
            border:`1px solid ${brd}`,
            opacity:0.38, minWidth:58, fontFamily:font,
          }}>
            <span style={{fontSize:'1.5rem'}}>{b.emoji}</span>
            <span style={{fontSize:'0.59rem',color:textMu,fontWeight:600,textAlign:'center',lineHeight:1.2,maxWidth:56}}>{b.label}</span>
          </button>
        ))}
      </div>
      {unearnedBadges.length > 0 && (
        <p style={{margin:'10px 0 0',fontSize:'0.7rem',color:textMu,textAlign:'center'}}>
          {unearnedBadges.length} rozet daha seni bekliyor 🎯
        </p>
      )}
    </div>

    {/* ── Rozet modal ── */}
    {selected && (
      <div
        onClick={()=>setSelected(null)}
        style={{
          position:'fixed',inset:0,zIndex:800,
          background:'rgba(0,0,0,0.45)',
          display:'flex',alignItems:'center',justifyContent:'center',
          padding:'24px',
        }}
      >
        <div
          onClick={e=>e.stopPropagation()}
          style={{
            background:cardBg,borderRadius:28,padding:'28px 24px',
            width:'100%',maxWidth:340,
            boxShadow:'0 12px 40px rgba(0,0,0,0.3)',
            border:`1.5px solid ${selected.earned ? C.teal : brd}`,
            display:'flex',flexDirection:'column',alignItems:'center',gap:14,
            textAlign:'center',
          }}
        >
          <span style={{
            fontSize:'3.2rem',lineHeight:1,
            filter: selected.earned ? 'none' : 'grayscale(1) opacity(0.5)',
          }}>
            {selected.emoji}
          </span>

          <div>
            <p style={{margin:'0 0 4px',fontSize:'1.05rem',fontWeight:800,color:textM,fontFamily:font}}>
              {selected.label}
            </p>
            <span style={{
              display:'inline-block',
              padding:'3px 12px',borderRadius:20,fontSize:'0.68rem',fontWeight:700,
              background: selected.earned ? C.teal : brd,
              color: selected.earned ? '#fff' : textMu,
            }}>
              {selected.earned ? '✓ Kazanıldı' : 'Henüz kazanılmadı'}
            </span>
          </div>

          <p style={{
            margin:0,fontSize:'0.86rem',color:textMu,lineHeight:1.65,
            background:nt?'#0A1412':C.bg,
            borderRadius:14,padding:'12px 16px',
            border:`1px solid ${brd}`,
            width:'100%',boxSizing:'border-box',
          }}>
            {selected.how}
          </p>

          <button
            onClick={()=>setSelected(null)}
            style={{
              padding:'11px 32px',borderRadius:16,border:'none',
              background:`linear-gradient(135deg,${C.teal},${C.tealDark})`,
              color:'#fff',fontWeight:700,fontSize:'0.92rem',
              cursor:'pointer',fontFamily:font,
            }}
          >
            Tamam
          </button>
        </div>
      </div>
    )}
    </>
  );
}

// ─── Geçmiş ekranı ───────────────────────────────────────
function HistoryScreen({ events, onDelete, onClear, dog, nt }) {
  const bg     = nt ? C.nightBg    : C.bg;
  const cardBg = nt ? C.nightCard  : C.card;
  const brd    = nt ? C.nightBorder: C.border;
  const textMu = nt ? C.nightMuted : C.muted;
  const shd    = nt ? '0 2px 16px rgba(0,0,0,0.5)' : '0 2px 16px rgba(75,191,171,0.1)';

  return (
    <div style={{ background: bg, minHeight: '100vh', fontFamily: font, paddingBottom: 80 }}>
      {/* Başlık */}
      <div style={{
        background: nt
          ? `linear-gradient(160deg,#0A1A17,#0D2320)`
          : `linear-gradient(160deg,${C.teal} 0%,${C.tealDark} 100%)`,
        padding: '18px 18px 20px', borderRadius: '0 0 28px 28px',
        boxShadow: nt ? '0 4px 20px rgba(0,0,0,0.45)' : `0 4px 20px ${C.teal}44`,
        marginBottom: 4,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 800, color: '#fff', fontFamily: font }}>
              🕐 Geçmiş Kayıtlar
            </h1>
            <p style={{ margin: '4px 0 0', fontSize: '0.72rem', color: 'rgba(255,255,255,0.75)', fontFamily: font }}>
              {events.length} kayıt
            </p>
          </div>
          {events.length > 0 && (
            <button onClick={onClear} style={{
              background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.3)',
              borderRadius: 12, padding: '7px 14px', cursor: 'pointer',
              fontSize: '0.78rem', fontWeight: 700, color: '#fff', fontFamily: font,
            }}>
              🗑️ Temizle
            </button>
          )}
        </div>
      </div>

      <div style={{ padding: '14px 16px' }}>
        <div style={{
          background: cardBg, borderRadius: 22, boxShadow: shd,
          padding: '16px', border: `1px solid ${brd}`,
        }}>
          <Timeline events={events} onDelete={onDelete} nt={nt} dogName={dog?.name}/>
        </div>
      </div>
    </div>
  );
}

// ─── Bildirimler ekranı ───────────────────────────────────
function NotificationsScreen({ dog, events, nt, readIds, onMarkRead }) {
  const bg     = nt ? C.nightBg    : C.bg;
  const cardBg = nt ? C.nightCard  : C.card;
  const brd    = nt ? C.nightBorder: C.border;
  const textM  = nt ? C.nightText  : C.text;
  const textMu = nt ? C.nightMuted : C.muted;
  const shd    = nt ? '0 2px 16px rgba(0,0,0,0.5)' : '0 2px 16px rgba(75,191,171,0.1)';

  const notifs = useMemo(() => generateNotifications(dog, events), [dog, events]);

  // Ekran açılınca tüm bildirimleri okundu say
  useEffect(() => {
    if (notifs.length > 0) onMarkRead(notifs.map(n => n.id));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const typeStyle = {
    welcome:     { bg: nt?'#081510':C.tealLight,  border: C.teal+'55',    accent: C.teal,    label: 'Hoş Geldin'  },
    achievement: { bg: nt?'#1A1000':'#FEF8EC',    border: '#E5A94B55',    accent: '#E5A94B', label: 'Başarı'      },
    reminder:    { bg: nt?'#0A1020':'#EEF4FF',    border: '#5B8DEE55',    accent: '#5B8DEE', label: 'Hatırlatma'  },
    warning:     { bg: nt?'#1A0A06':C.coralLight, border: C.coral+'55',   accent: C.coral,   label: 'Dikkat'      },
    info:        { bg: nt?'#081510':C.tealLight,  border: C.teal+'55',    accent: C.teal,    label: 'Bilgi'       },
  };

  return (
    <div style={{ background: bg, minHeight: '100vh', fontFamily: font, paddingBottom: 80 }}>
      {/* Başlık */}
      <div style={{
        background: nt
          ? `linear-gradient(160deg,#0A1A17,#0D2320)`
          : `linear-gradient(160deg,${C.teal} 0%,${C.tealDark} 100%)`,
        padding: '18px 18px 20px', borderRadius: '0 0 28px 28px',
        boxShadow: nt ? '0 4px 20px rgba(0,0,0,0.45)' : `0 4px 20px ${C.teal}44`,
        marginBottom: 4,
      }}>
        <h1 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 800, color: '#fff', fontFamily: font }}>
          🔔 Bildirimler
        </h1>
        <p style={{ margin: '4px 0 0', fontSize: '0.72rem', color: 'rgba(255,255,255,0.75)', fontFamily: font }}>
          {notifs.length} bildirim
        </p>
      </div>

      <div style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {notifs.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '40px 20px', color: textMu }}>
            <div style={{ fontSize: '2.5rem', marginBottom: 12 }}>🔔</div>
            <p style={{ margin: 0, fontSize: '0.9rem' }}>Henüz bildirim yok</p>
          </div>
        ) : notifs.map(n => {
          const st = typeStyle[n.type] || typeStyle.info;
          const isUnread = !readIds.includes(n.id);
          return (
            <div key={n.id} style={{
              background: st.bg,
              border: `1.5px solid ${isUnread ? st.accent : brd}`,
              borderRadius: 18,
              padding: '14px 16px',
              display: 'flex', gap: 12, alignItems: 'flex-start',
              boxShadow: isUnread ? `0 3px 14px ${st.accent}22` : 'none',
              transition: 'box-shadow 0.3s',
            }}>
              <span style={{ fontSize: '1.6rem', lineHeight: 1, flexShrink: 0, marginTop: 2 }}>{n.emoji}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <span style={{ fontSize: '0.65rem', fontWeight: 700, color: st.accent, textTransform: 'uppercase', letterSpacing: '0.07em' }}>
                    {st.label}
                  </span>
                  {isUnread && (
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: st.accent, display: 'inline-block', flexShrink: 0 }}/>
                  )}
                </div>
                <p style={{ margin: '0 0 5px', fontSize: '0.9rem', fontWeight: 800, color: textM, fontFamily: font, lineHeight: 1.3 }}>{n.title}</p>
                <p style={{ margin: 0, fontSize: '0.8rem', color: textMu, lineHeight: 1.65 }}>{n.text}</p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── Alt sekme çubuğu ────────────────────────────────────
function BottomTabBar({ activeTab, onSelect, unreadCount, nt }) {
  const bg     = nt ? C.nightCard  : C.card;
  const brd    = nt ? C.nightBorder: C.border;
  const textMu = nt ? C.nightMuted : C.muted;

  const tabs = [
    { id: 'home',          emoji: '🏠', label: 'Ana Sayfa' },
    { id: 'history',       emoji: '📋', label: 'Geçmiş'    },
    { id: 'notifications', emoji: '🔔', label: 'Bildirimler', badge: unreadCount },
  ];

  return (
    <div style={{
      position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 500,
      background: bg, borderTop: `1px solid ${brd}`,
      display: 'flex', alignItems: 'stretch',
      boxShadow: '0 -4px 20px rgba(0,0,0,0.09)',
      paddingBottom: 'env(safe-area-inset-bottom)',
    }}>
      {tabs.map(tab => {
        const active = activeTab === tab.id;
        return (
          <button key={tab.id} onClick={() => onSelect(tab.id)} style={{
            flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center',
            justifyContent: 'center', gap: 3, padding: '9px 0 11px',
            background: 'none', border: 'none', cursor: 'pointer', fontFamily: font,
            position: 'relative',
          }}>
            {/* Üst aktif çizgi */}
            {active && (
              <div style={{
                position: 'absolute', top: 0, left: '25%', right: '25%', height: 2.5,
                background: C.teal, borderRadius: '0 0 4px 4px',
              }}/>
            )}
            <div style={{ position: 'relative' }}>
              <span style={{
                fontSize: '1.35rem', lineHeight: 1,
                opacity: active ? 1 : 0.45,
                filter: active ? 'none' : 'grayscale(0.3)',
                transition: 'all 0.2s',
              }}>
                {tab.emoji}
              </span>
              {tab.badge > 0 && (
                <span style={{
                  position: 'absolute', top: -5, right: -7,
                  background: C.coral, color: '#fff',
                  fontSize: '0.58rem', fontWeight: 800,
                  minWidth: 16, height: 16, borderRadius: 8,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  padding: '0 3px', boxSizing: 'border-box',
                  fontFamily: font,
                }}>
                  {tab.badge > 9 ? '9+' : tab.badge}
                </span>
              )}
            </div>
            <span style={{
              fontSize: '0.6rem', fontWeight: active ? 800 : 500,
              color: active ? C.teal : textMu,
              fontFamily: font, lineHeight: 1,
              transition: 'color 0.2s',
            }}>
              {tab.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ─── Çoklu köpek helpers ─────────────────────────────────
function loadDogs(userId) {
  return localGet(`patirutin_dogs_${userId}`) || [];
}
function saveDogs(dogs, userId) {
  localSet(`patirutin_dogs_${userId}`, dogs);
}
function getActiveDogId(userId) {
  return localGet(`patirutin_active_dog_${userId}`);
}
function setActiveDogId(id, userId) {
  localSet(`patirutin_active_dog_${userId}`, id);
}

// ─── Köpek Seçici Dropdown ───────────────────────────────
function DogSwitcher({ dogs, activeDogId, onSelect, onAdd, nt }) {
  const [open, setOpen] = useState(false);
  const activeDog = dogs.find(d=>d.id===activeDogId);
  const brd = nt ? C.nightBorder : C.border;
  const cardBg = nt ? C.nightCard : C.card;
  const textM = nt ? C.nightText : C.text;
  const textMu = nt ? C.nightMuted : C.muted;

  if (dogs.length === 0) return null;

  return (
    <div style={{position:'relative'}}>
      <button onClick={()=>setOpen(o=>!o)} style={{display:'flex',alignItems:'center',gap:6,background:'rgba(255,255,255,0.18)',border:'1px solid rgba(255,255,255,0.3)',borderRadius:20,padding:'5px 10px',cursor:'pointer',fontFamily:font}}>
        {activeDog?.photo
          ? <img src={activeDog.photo} alt="" style={{width:22,height:22,borderRadius:'50%',objectFit:'cover'}}/>
          : <span style={{fontSize:'1rem'}}>🐕</span>
        }
        <span style={{fontSize:'0.75rem',color:'#fff',fontWeight:600,maxWidth:80,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{activeDog?.name||'Köpek'}</span>
        <span style={{fontSize:'0.65rem',color:'rgba(255,255,255,0.8)'}}>{open?'▲':'▼'}</span>
      </button>
      {open && (
        <div style={{position:'absolute',top:'calc(100% + 6px)',right:0,background:cardBg,borderRadius:16,boxShadow:'0 8px 32px rgba(0,0,0,0.2)',border:`1px solid ${brd}`,minWidth:160,zIndex:100,overflow:'hidden'}}>
          {dogs.map(d=>(
            <button key={d.id} onClick={()=>{onSelect(d.id);setOpen(false);}} style={{width:'100%',display:'flex',alignItems:'center',gap:10,padding:'10px 14px',background:d.id===activeDogId?(nt?'#0F2A25':C.tealLight):'transparent',border:'none',cursor:'pointer',fontFamily:font,borderBottom:`1px solid ${brd}`}}>
              {d.photo
                ? <img src={d.photo} alt="" style={{width:28,height:28,borderRadius:'50%',objectFit:'cover',flexShrink:0}}/>
                : <span style={{fontSize:'1.2rem'}}>🐕</span>
              }
              <span style={{fontSize:'0.86rem',color:d.id===activeDogId?C.teal:textM,fontWeight:d.id===activeDogId?700:500}}>{d.name||'İsimsiz'}</span>
            </button>
          ))}
          <button onClick={()=>{onAdd();setOpen(false);}} style={{width:'100%',display:'flex',alignItems:'center',gap:10,padding:'10px 14px',background:'transparent',border:'none',cursor:'pointer',fontFamily:font,color:C.teal}}>
            <span style={{fontSize:'1.1rem'}}>＋</span>
            <span style={{fontSize:'0.86rem',fontWeight:700}}>Köpek Ekle</span>
          </button>
        </div>
      )}
    </div>
  );
}

// ─── Ana uygulama ─────────────────────────────────────────
export default function App() {
  const { session, loading: authLoading, signIn, signUp, signOut, resetPassword, user } = useAuth();

  const [dog,           setDog]           = useState(null);
  const [dogs,          setDogs]           = useState([]);
  const [activeDogId,   setActiveDogIdState] = useState(null);
  const [events,        setEvents]         = useState([]);
  const [homeAlone,     setHomeAlone]      = useState(false);
  const [nt,            setNt]             = useState(isNightTime);
  const [showProfile,   setShowProfile]    = useState(false);
  const [toast,         setToast]          = useState(null);
  const [dataLoading,   setDataLoading]    = useState(false);
  const [showOnboarding,setShowOnboarding] = useState(false);
  const [activeTab,     setActiveTab]      = useState('home');
  const [readNotifIds,  setReadNotifIds]   = useState([]);
  const notifIntervalRef = useRef(null);

  // Gece modu otomatik güncelle
  useEffect(()=>{
    const id=setInterval(()=>setNt(isNightTime()),60000);
    return()=>clearInterval(id);
  },[]);

  // Onboarding kontrolü — veri yüklendikten SONRA karar verilir (data loading useEffect içinde)

  // Bildirim izni
  useEffect(()=>{
    if (!session) return;
    // Yalnızca güvenli bağlam (HTTPS / localhost) ve desteklenen tarayıcılarda sor
    if (
      window.isSecureContext &&
      'Notification' in window &&
      Notification.permission === 'default' &&
      localStorage.getItem('patirutin_notif_asked') !== '1'
    ) {
      try {
        Notification.requestPermission().then(()=>{
          localStorage.setItem('patirutin_notif_asked','1');
        }).catch(()=>{});
      } catch(_) {}
    }
  },[session]);

  // 30 dakikalık bildirim kontrolü — yalnızca güvenli bağlamda
  useEffect(()=>{
    if (!session || !dog || !window.isSecureContext) return;
    const check = () => {
      try {
        if (!('Notification' in window) || Notification.permission !== 'granted') return;
        const pred = calcPrediction(dog, events, homeAlone, nt);
        if (pred.peeScore > 70 || pred.poopScore > 70) {
          new Notification('🐕 PatiRutin', {
            body: `${dog.name || 'Köpeğin'} dışarı çıkmak istiyor olabilir!`,
            icon: '/favicon.ico',
          });
        }
      } catch(_) {}
    };
    notifIntervalRef.current = setInterval(check, 30 * 60 * 1000);
    return () => clearInterval(notifIntervalRef.current);
  },[session, dog, events, homeAlone, nt]);

  // Kullanıcı girişi yapınca veri yükle (çoklu köpek desteği)
  useEffect(()=>{
    if (!user) { setDog(null); setEvents([]); setDogs([]); return; }
    setDataLoading(true);

    const allDogs = loadDogs(user.id);
    let activeId = getActiveDogId(user.id);

    Promise.all([loadDog(user.id), loadEvents(user.id)]).then(([d, evs])=>{
      // Birincil köpeğin ID'si olarak user.id kullan — tüm cihazlarda tutarlı
      const primaryDogId = user.id;

      if (d) {
        // Supabase'den köpek verisi geldi → mevcut kullanıcı
        const dogWithId = { ...d, id: primaryDogId };

        // localStorage dogs listesine ekle/güncelle
        const existingDogs = loadDogs(user.id);
        const idx = existingDogs.findIndex(x => x.id === primaryDogId);
        if (idx >= 0) existingDogs[idx] = dogWithId;
        else existingDogs.unshift(dogWithId);
        saveDogs(existingDogs, user.id);

        activeId = primaryDogId;
        setActiveDogId(primaryDogId, user.id);
        setDogs(existingDogs);
        setDog(dogWithId);
        setActiveDogIdState(primaryDogId);

        // Mevcut kullanıcı → onboarding'i atla
        localStorage.setItem(`patirutin_onboarded_${user.id}`, '1');
        setShowOnboarding(false);
      } else if (allDogs.length > 0) {
        // Supabase'de veri yok ama localStorage'da var
        if (!activeId || !allDogs.find(x=>x.id===activeId)) {
          activeId = allDogs[0].id;
          setActiveDogId(activeId, user.id);
        }
        const activeDog = allDogs.find(x=>x.id===activeId);
        setDogs(allDogs);
        setDog(activeDog || null);
        setActiveDogIdState(activeId);
      } else {
        // Gerçekten yeni kullanıcı → onboarding göster
        setDog(null);
        setDogs([]);
        const alreadyOnboarded =
          localStorage.getItem(`patirutin_onboarded_${user.id}`) === '1' ||
          localStorage.getItem('patirutin_onboarded') === '1'; // eski anahtar uyumluluğu
        if (!alreadyOnboarded) {
          setShowOnboarding(true);
        }
      }

      // dogId yoksa (eski kayıtlar) veya primaryDogId ile eşleşiyorsa göster
      const filteredEvs = (evs || []).filter(e => !e.dogId || e.dogId === primaryDogId || e.dogId === activeId);
      setEvents(filteredEvs);
      setShowProfile(!d && allDogs.length === 0);
      setDataLoading(false);
    });
  },[user]);

  // Okundu bildirim ID'lerini localStorage'dan yükle
  useEffect(() => {
    if (user?.id) {
      setReadNotifIds(localGet(`patirutin_read_notifs_${user.id}`) || []);
    }
  }, [user?.id]);

  const handleMarkRead = useCallback((ids) => {
    setReadNotifIds(prev => {
      const next = [...new Set([...prev, ...ids])];
      if (user?.id) localSet(`patirutin_read_notifs_${user.id}`, next);
      return next;
    });
  }, [user]);

  const switchDog = useCallback((dogId) => {
    if (!user) return;
    const allDogs = loadDogs(user.id);
    const selectedDog = allDogs.find(d=>d.id===dogId);
    if (!selectedDog) return;
    setActiveDogId(dogId, user.id);
    setActiveDogIdState(dogId);
    setDog(selectedDog);
    // Eventleri dogId'ye göre filtrele
    const allEvs = localGet(`patirutin_events_${user.id}`) || [];
    const filtered = allEvs.filter(e => !e.dogId || e.dogId === dogId);
    setEvents(filtered);
  }, [user]);

  const handleSaveProfile = async (d) => {
    try {
      // Birincil köpek her zaman user.id'yi ID olarak kullanır — cihazlar arası tutarlılık
      const dogId = dog?.id || user.id;
      const dogWithId = { ...d, id: dogId };

      const saveErr = await saveDog(dogWithId, user.id);
      setDog(dogWithId);

      // Dogs listesini güncelle
      const allDogs = loadDogs(user.id);
      const idx = allDogs.findIndex(x => x.id === dogId);
      if (idx >= 0) allDogs[idx] = dogWithId;
      else allDogs.push(dogWithId);
      saveDogs(allDogs, user.id);
      setDogs(allDogs);
      setActiveDogId(dogId, user.id);
      setActiveDogIdState(dogId);

      // Bu cihazda onboarding tamamlandı olarak işaretle
      localStorage.setItem(`patirutin_onboarded_${user.id}`, '1');
      setShowProfile(false);
      if (saveErr) {
        setToast('💾 Profil cihaza kaydedildi ama buluta gönderilemedi. Senkronize et butonunu dene.');
      } else {
        setToast('🐾 Profil kaydedildi!');
      }
    } catch (err) {
      console.error('Profil kaydedilemedi:', err);
      setToast('⚠️ Profil kaydedilemedi. İnternet bağlantını kontrol et.');
    }
  };

  const handleAddDog = () => {
    // Geçici olarak dog'u null yaparak yeni profil formu aç
    setDog(null);
    setShowProfile(true);
  };

  const handleSignOut = async () => {
    clearLocalCache(user.id);
    await signOut();
  };

  const logEvent = useCallback(async (typeId) => {
    if (!user) return;
    // Birincil köpek için user.id kullan — tüm cihazlarda tutarlı
    const stableDogId = activeDogId === user.id ? user.id : activeDogId;
    const ev = {
      id: crypto.randomUUID(),
      type: typeId,
      timestamp: new Date().toISOString(),
      dogId: stableDogId,
    };
    setEvents(prev => [ev, ...prev]);
    const evErr = await saveEvent(ev, user.id);
    if (evErr) {
      setToast(`⚠️ Kayıt cihaza alındı ama buluta gönderilemedi.`);
    } else {
      setToast(`${EVENT_TYPES[typeId]?.emoji} ${EVENT_TYPES[typeId]?.label} kaydedildi!`);
    }
  }, [user, activeDogId]);

  const delEvent = useCallback(async (id) => {
    if (!user) return;
    setEvents(prev => prev.filter(e => e.id !== id));
    await deleteEvent(id, user.id);
  }, [user]);

  const clearEvents = useCallback(async () => {
    if (!user || events.length === 0) return;
    if (!window.confirm(`Tüm ${events.length} kayıt silinecek. Emin misin?`)) return;
    // Supabase'den toplu sil
    await Promise.all(events.map(e => deleteEvent(e.id, user.id)));
    setEvents([]);
    setToast('🗑️ Tüm kayıtlar silindi.');
  }, [user, events]);

  const handleAddWeight = useCallback(async (kg) => {
    if (!user || !dog) return;
    const entry = { date: new Date().toISOString().split('T')[0], weight: parseFloat(kg) };
    const log   = [...(dog.weightLog || [])];
    // Aynı güne ait varsa üzerine yaz
    const idx   = log.findIndex(e => e.date === entry.date);
    if (idx >= 0) log[idx] = entry; else log.push(entry);
    log.sort((a,b) => a.date.localeCompare(b.date));
    const updated = { ...dog, weight: kg, weightLog: log };
    await saveDog(updated, user.id);
    setDog(updated);
    const allDogs = loadDogs(user.id);
    const di = allDogs.findIndex(x => x.id === updated.id);
    if (di >= 0) { allDogs[di] = updated; saveDogs(allDogs, user.id); setDogs(allDogs); }
    setToast(`⚖️ Kilo kaydedildi: ${kg} kg`);
  }, [user, dog]);

  const handleMarkParasite = useCallback(async (parasiteKey) => {
    if (!user || !dog) return;
    const today = new Date().toISOString().split('T')[0];
    const updated = {
      ...dog,
      [parasiteKey]: { ...dog[parasiteKey], lastDate: today },
    };
    await saveDog(updated, user.id);
    setDog(updated);
    const allDogs = loadDogs(user.id);
    const idx = allDogs.findIndex(x => x.id === updated.id);
    if (idx >= 0) { allDogs[idx] = updated; saveDogs(allDogs, user.id); setDogs(allDogs); }
    const label = parasiteKey === 'internalParasite' ? 'İç parazit' : 'Dış parazit';
    setToast(`💊 ${label} uygulaması kaydedildi!`);
  }, [user, dog]);

  const handleDeleteDog = useCallback(async () => {
    if (!user || !dog) return;
    if (!window.confirm(`"${dog.name || 'Bu köpeği'}" silmek istediğine emin misin?\nBu işlem geri alınamaz.`)) return;

    const dogId = dog.id;
    const dogName = dog.name;

    // 1. Birincil köpekse Supabase'den sil
    if (dogId === user.id) {
      await deleteDogProfile(user.id);
    }
    localSet(`patirutin_dog_${user.id}`, null);

    // 2. Köpekleri listeden çıkar
    const remaining = loadDogs(user.id).filter(d => d.id !== dogId);
    saveDogs(remaining, user.id);
    setDogs(remaining);

    // 3. Bu köpeğe ait etkinlikleri temizle
    const allEvs = localGet(`patirutin_events_${user.id}`) || [];
    const keptEvs = allEvs.filter(e => e.dogId && e.dogId !== dogId);
    localSet(`patirutin_events_${user.id}`, keptEvs);

    if (remaining.length > 0) {
      // Bir sonraki köpeğe geç
      const next = remaining[0];
      setActiveDogId(next.id, user.id);
      setActiveDogIdState(next.id);
      setDog(next);
      const nextEvs = keptEvs.filter(e => !e.dogId || e.dogId === next.id);
      setEvents(nextEvs);
      setShowProfile(false);
      setToast(`🗑️ ${dogName || 'Köpek'} silindi.`);
    } else {
      // Hiç köpek kalmadı → profil oluştur
      setDog(null);
      setEvents([]);
      setActiveDogIdState(null);
      setShowProfile(true);
    }
  }, [user, dog]);

  const handleRequestNotification = () => {
    if (!('Notification' in window)) {
      setToast('Tarayıcınız bildirimleri desteklemiyor.');
      return;
    }
    Notification.requestPermission().then(perm => {
      localStorage.setItem('patirutin_notif_asked','1');
      if (perm === 'granted') setToast('🔔 Bildirimler açıldı!');
      else setToast('Bildirim izni verilmedi.');
    });
  };

  // ── Yükleniyor
  if (authLoading || dataLoading) return <LoadingScreen />;

  // ── Giriş yapılmamış → Auth ekranı
  if (!session) return (
    <AuthScreen
      onSignIn={signIn}
      onSignUp={signUp}
      onResetPassword={resetPassword}
    />
  );

  // ── Onboarding
  if (showOnboarding) return (
    <OnboardingScreen userId={user?.id} onFinish={()=>setShowOnboarding(false)}/>
  );

  const pred    = dog ? calcPrediction(dog, events, homeAlone, nt) : null;
  const insights = dog && pred ? generateInsightText(pred, dog, homeAlone, nt) : [];
  const streak = calcStreak(events);

  // Okunmamış bildirim sayısı (tab badge için)
  const allNotifs = dog ? generateNotifications(dog, events) : [];
  const unreadCount = allNotifs.filter(n => !readNotifIds.includes(n.id)).length;

  const bg    = nt ? C.nightBg    : C.bg;
  const cardBg= nt ? C.nightCard  : C.card;
  const textM = nt ? C.nightText  : C.text;
  const textMu= nt ? C.nightMuted : C.muted;
  const brd   = nt ? C.nightBorder: C.border;
  const shd   = nt ? '0 2px 16px rgba(0,0,0,0.5)' : '0 2px 16px rgba(75,191,171,0.1)';
  const card  = { background:cardBg, borderRadius:22, boxShadow:shd };
  const dogLabel = dog?.name ? `${dog.name}'nin Pati Rutini` : 'PatiRutin';

  // Son pee/poop zamanları (header pill'ları için)
  const lastPeeEv = [...events].filter(e=>e.type==='pee').sort((a,b)=>new Date(b.timestamp)-new Date(a.timestamp))[0];
  const lastPoopEv = [...events].filter(e=>e.type==='poop').sort((a,b)=>new Date(b.timestamp)-new Date(a.timestamp))[0];
  const hSincePee = lastPeeEv ? hoursSince(lastPeeEv.timestamp) : null;
  const hSincePoop = lastPoopEv ? hoursSince(lastPoopEv.timestamp) : null;

  // ── Ana ekran (profil, geçmiş, bildirimler, anasayfa hepsi fragment içinde)
  return (
    <>
    {/* ── Profil ekranı ── */}
    {showProfile && (
      <div style={{background:bg,minHeight:'100vh',fontFamily:font,paddingBottom:80}}>
        <div style={{background:`linear-gradient(135deg, ${C.teal} 0%, ${C.tealDark} 100%)`,padding:'28px 20px 24px',borderRadius:'0 0 28px 28px',boxShadow:`0 4px 20px ${C.teal}44`}}>
          <div style={{display:'flex',alignItems:'center',gap:14}}>
            <span style={{fontSize:'2.4rem'}}>🐾</span>
            <div>
              <h1 style={{margin:0,fontSize:'1.3rem',fontWeight:800,color:'#fff',lineHeight:1.2,fontFamily:font}}>
                {dog ? 'Profili Düzenle' : "PatiRutin'e Hoş Geldin"}
              </h1>
              <p style={{margin:'4px 0 0',fontSize:'0.75rem',color:'rgba(255,255,255,0.8)',fontFamily:font}}>
                {dog ? 'Bilgileri güncelleyebilirsin' : 'Rutini öğrenmeye başlamak için köpeğini tanıt'}
              </p>
            </div>
          </div>
        </div>
        <div style={{...card,margin:'16px',border:`1px solid ${brd}`}}>
          <ProfileForm
            dog={dog}
            onSave={handleSaveProfile}
            onSignOut={handleSignOut}
            onDelete={dog ? handleDeleteDog : undefined}
            onSync={async () => {
              setToast('☁️ Senkronize ediliyor…');
              const errs = await pushLocalDataToSupabase(user.id);
              if (errs.length === 0) setToast('✅ Tüm veriler buluta gönderildi!');
              else setToast(`⚠️ Bazı veriler gönderilemedi: ${errs[0]}`);
            }}
            nt={nt}
            userEmail={user?.email}
          />
        </div>
      </div>
    )}

    {/* ── Bildirimler ── */}
    {!showProfile && activeTab === 'notifications' && (
      <NotificationsScreen
        dog={dog} events={events} nt={nt}
        readIds={readNotifIds}
        onMarkRead={handleMarkRead}
      />
    )}

    {/* ── Geçmiş ── */}
    {!showProfile && activeTab === 'history' && (
      <HistoryScreen
        events={events}
        onDelete={delEvent}
        onClear={clearEvents}
        dog={dog}
        nt={nt}
      />
    )}

    {/* ── Ana sayfa ── */}
    <div style={{background:bg,minHeight:'100vh',fontFamily:font,paddingBottom:80,display:(!showProfile && activeTab==='home')?'block':'none'}}>

      {/* Başlık bandı */}
      <div style={{
        background:nt?`linear-gradient(160deg,#0A1A17,#0D2320)`:`linear-gradient(160deg,${C.teal} 0%,${C.tealDark} 100%)`,
        padding:'18px 18px 20px',borderRadius:'0 0 28px 28px',
        boxShadow:nt?'0 4px 20px rgba(0,0,0,0.45)':`0 4px 20px ${C.teal}44`,marginBottom:4,
      }}>
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between'}}>
          <div style={{display:'flex',alignItems:'center',gap:12,flex:1,minWidth:0}}>
            {/* Köpek fotoğrafı veya emoji */}
            <div style={{background:'rgba(255,255,255,0.15)',borderRadius:'50%',width:48,height:48,display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,overflow:'hidden'}}>
              {dog?.photo
                ? <img src={dog.photo} alt={dog.name} style={{width:'100%',height:'100%',objectFit:'cover'}}/>
                : <span style={{fontSize:'1.6rem'}}>🐾</span>
              }
            </div>
            <div style={{flex:1,minWidth:0}}>
              <h1 style={{fontSize:'1.0rem',fontWeight:800,fontFamily:font,color:'#fff',lineHeight:1.25,margin:0,letterSpacing:'0.01em'}}>
                {dogLabel}
              </h1>
              <p style={{fontSize:'0.7rem',fontWeight:400,fontFamily:font,color:'rgba(255,255,255,0.78)',marginTop:3,marginBottom:0}}>
                Can dostumun rutin takip ve tahmin asistanı
              </p>
            </div>
          </div>
          <div style={{display:'flex',gap:8,alignItems:'center',flexShrink:0}}>
            {dogs.length > 0 && (
              <DogSwitcher
                dogs={dogs}
                activeDogId={activeDogId}
                onSelect={switchDog}
                onAdd={handleAddDog}
                nt={nt}
              />
            )}
            <button onClick={()=>setShowProfile(true)} style={{background:'rgba(255,255,255,0.18)',border:'1px solid rgba(255,255,255,0.3)',borderRadius:12,padding:'6px 13px',cursor:'pointer',fontSize:'0.75rem',color:'#fff',fontWeight:600,fontFamily:font}}>
              Profil ✏️
            </button>
          </div>
        </div>

        {/* Son etkinlik pill'ları */}
        {(hSincePee !== null || hSincePoop !== null) && (
          <div style={{marginTop:10,display:'flex',gap:8,flexWrap:'wrap'}}>
            {hSincePee !== null && (
              <div style={{display:'inline-flex',alignItems:'center',gap:5,background:'rgba(255,255,255,0.14)',borderRadius:20,padding:'4px 10px'}}>
                <span style={{fontSize:'0.8rem'}}>💦</span>
                <span style={{fontSize:'0.69rem',color:'rgba(255,255,255,0.9)',fontWeight:600,fontFamily:font}}>Son işeme: {formatHoursAgo(hSincePee)}</span>
              </div>
            )}
            {hSincePoop !== null && (
              <div style={{display:'inline-flex',alignItems:'center',gap:5,background:'rgba(255,255,255,0.14)',borderRadius:20,padding:'4px 10px'}}>
                <span style={{fontSize:'0.8rem'}}>💩</span>
                <span style={{fontSize:'0.69rem',color:'rgba(255,255,255,0.9)',fontWeight:600,fontFamily:font}}>Son kaka: {formatHoursAgo(hSincePoop)}</span>
              </div>
            )}
          </div>
        )}

        {/* Streak göstergesi */}
        {streak > 0 && (
          <div style={{marginTop:8,display:'inline-flex',alignItems:'center',gap:6,background:'rgba(255,255,255,0.12)',borderRadius:20,padding:'4px 12px'}}>
            <span style={{fontSize:'0.8rem'}}>🔥</span>
            <span style={{fontSize:'0.72rem',color:'rgba(255,255,255,0.9)',fontWeight:700,fontFamily:font}}>{streak} günlük seri!</span>
          </div>
        )}

        {nt&&<div style={{marginTop:8,display:'inline-flex',alignItems:'center',gap:6,background:'rgba(255,255,255,0.1)',borderRadius:20,padding:'4px 12px'}}>
          <span style={{fontSize:'0.8rem'}}>🌙</span>
          <span style={{fontSize:'0.72rem',color:'rgba(255,255,255,0.85)',fontWeight:600,fontFamily:font}}>Gece modu · 23:00–06:00</span>
        </div>}
      </div>

      <div style={{padding:'14px 16px',display:'flex',flexDirection:'column',gap:14}}>

        {/* Evde yalnız toggle */}
        <div style={{...card,padding:'14px 16px',display:'flex',alignItems:'center',gap:12,border:`1px solid ${brd}`}}>
          <div style={{flex:1,minWidth:0}}>
            <p style={{margin:0,fontSize:'0.92rem',fontWeight:800,color:textM,fontFamily:font,textAlign:'left'}}>🏠 Evde yalnız mı?</p>
            <p style={{margin:'3px 0 0',fontSize:'0.72rem',color:textMu,fontFamily:font,textAlign:'left'}}>
              {homeAlone?'Köpeğin şu an yalnız — tahminler daha ihtiyatlı.':'Köpeğinle birileri var.'}
            </p>
          </div>
          <button onClick={()=>setHomeAlone(v=>!v)} style={{width:52,height:28,borderRadius:14,border:'none',cursor:'pointer',background:homeAlone?C.teal:(nt?'#1A3330':'#D9DFDE'),position:'relative',transition:'background 0.25s',flexShrink:0}}>
            <span style={{position:'absolute',top:4,left:homeAlone?27:4,width:20,height:20,borderRadius:'50%',background:'#fff',transition:'left 0.25s',display:'block',boxShadow:'0 1px 5px rgba(0,0,0,0.25)'}}/>
          </button>
        </div>

        {/* Şimdi Çıkalım mı? — Karar kartı */}
        {pred && (
          <div style={{...card,padding:'16px',border:`1px solid ${brd}`}}>
            <SecTitle nt={nt}>🚦 Şimdi Çıkalım mı?</SecTitle>
            <DecisionCard
              pred={pred}
              nt={nt}
              onWalk={async ()=>{
                await logEvent('walk');
              }}
            />
          </div>
        )}

        {/* Tahmin kartları */}
        {pred ? (
          <div style={{...card,padding:'16px',border:`1px solid ${brd}`}}>
            <SecTitle nt={nt}>📊 Tahmin</SecTitle>
            <div style={{display:'flex',flexDirection:'column',gap:12}}>
              <div style={{display:'flex',gap:10}}>
                <ScoreCard nt={nt} emoji="💦" title="İşeme Tahmini" score={pred.peeScore} confidence={pred.peeConfidence} subtitle={pred.hoursSincePee!==null?`Son: ${formatHoursAgo(pred.hoursSincePee)}`:'Henüz kayıt yok'}/>
                <ScoreCard nt={nt} emoji="💩" title="Kaka Tahmini" score={pred.poopScore} confidence={pred.poopConfidence} subtitle={pred.hoursSincePoop!==null?`Son: ${formatHoursAgo(pred.hoursSincePoop)}`:'Henüz kayıt yok'}/>
              </div>
              {insights.length>0&&<InsightCard lines={insights} homeAlone={homeAlone} nt={nt}/>}
              <p style={{margin:0,fontSize:'0.72rem',color:textMu,background:nt?C.nightBg:C.tealLight,borderRadius:12,padding:'10px 14px',lineHeight:1.6,border:`1px solid ${brd}`,fontFamily:font}}>
                ℹ️ Bu tahminler kayıtlı olaylara dayanır — tıbbi bir ölçüm değildir.
              </p>
            </div>
          </div>
        ) : (
          <div style={{...card,padding:24,textAlign:'center',color:textMu,fontSize:'0.9rem',border:`1px solid ${brd}`}}>
            Tahminleri görmek için bir profil oluştur.
          </div>
        )}

        {/* Etkinlik kayıt — tahmin hemen altında */}
        <div style={{...card,padding:'16px',border:`1px solid ${brd}`}}>
          <SecTitle nt={nt}>📝 Etkinlik Kaydet</SecTitle>
          <div style={{display:'grid',gridTemplateColumns:'repeat(3, 1fr)',gap:8}}>
            {Object.values(EVENT_TYPES).map(et=><EventBtn key={et.id} et={et} onLog={logEvent} nt={nt}/>)}
          </div>
          <p style={{textAlign:'center',fontSize:'0.72rem',color:textMu,margin:'12px 0 0',fontFamily:font}}>
            Bir etkinliğe dokunarak şu anki saati kaydedebilirsin.
          </p>
        </div>

        {/* Haftalık Özet */}
        {events.length > 0 && <WeeklySummaryCard events={events} nt={nt}/>}

        {/* Parazit Takibi */}
        {dog && <ParasiteCard dog={dog} onMarkToday={handleMarkParasite} nt={nt}/>}

        {/* Kilo Takibi */}
        {dog && <WeightCard dog={dog} onAdd={handleAddWeight} nt={nt}/>}

        {/* Rozetler */}
        <BadgesCard events={events} streak={streak} dog={dog} nt={nt}/>

        {/* Bildirim butonu */}
        {('Notification' in window) && Notification.permission !== 'granted' && (
          <button onClick={handleRequestNotification} style={{width:'100%',padding:'12px',borderRadius:16,border:`1.5px solid ${brd}`,background:nt?C.nightCard:C.card,color:nt?C.nightText:C.text,fontWeight:700,fontSize:'0.88rem',cursor:'pointer',fontFamily:font,display:'flex',alignItems:'center',justifyContent:'center',gap:8,boxShadow:shd}}>
            <span>🔔</span> Bildirimleri Aç
          </button>
        )}

        {/* Rutin öğrenme */}
        {pred&&<div style={{...card,padding:'14px 16px',border:`1px solid ${brd}`}}>
          <SecTitle nt={nt}>🧠 Rutin Öğrenme</SecTitle>
          <div style={{display:'flex',gap:0}}>
            <div style={{flex:1}}>
              <p style={{fontSize:'0.8rem',color:textM,margin:'0 0 2px',fontFamily:font}}>💦 İşeme güveni</p>
              <p style={{fontSize:'0.72rem',color:textMu,margin:0,fontFamily:font}}>{pred.peeConfidence} · ~{pred.expectedPeeInterval.toFixed(1)} sa ort.</p>
            </div>
            <div style={{width:1,background:brd,margin:'0 16px'}}/>
            <div style={{flex:1}}>
              <p style={{fontSize:'0.8rem',color:textM,margin:'0 0 2px',fontFamily:font}}>💩 Kaka güveni</p>
              <p style={{fontSize:'0.72rem',color:textMu,margin:0,fontFamily:font}}>{pred.poopConfidence} · ~{pred.expectedPoopInterval.toFixed(1)} sa ort.</p>
            </div>
          </div>
        </div>}

        {/* Rutin Önerileri */}
        {dog && (
          <SuggestionsCard dog={dog} events={events} userId={user.id} nt={nt}/>
        )}

      </div>

      {toast&&<Toast message={toast} onDone={()=>setToast(null)} nt={nt}/>}
    </div>

    <BottomTabBar
      activeTab={showProfile ? '' : activeTab}
      onSelect={(tab) => { setShowProfile(false); setActiveTab(tab); }}
      unreadCount={unreadCount}
      nt={nt}
    />
    </>
  );
}
