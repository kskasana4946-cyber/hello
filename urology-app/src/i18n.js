// UI strings for patient-facing screens. Hindi = draft, needs professional review.
export const T = {
  en: { what: 'What is it?', why: 'Why do you need it?', timeline: 'What will happen', risks: 'Possible risks', call: 'Call the clinic or go to emergency if', glossary: 'Words explained',
    check: 'Check your understanding', submit: 'Submit answers', correct: 'Correct', wrong: 'Please ask your doctor about this', meds: 'Your medicines', watch: 'Side effects to watch', callMed: 'Get help if',
    intake: 'Before your visit', curMeds: 'Medicines you take now (one per line)', sym: 'Your symptoms', allergy: 'Allergies', send: 'Send to clinic', sent: 'Sent. Thank you.',
    checkin: 'Daily recovery check-in', pain: 'Pain today (0 = none, 10 = worst)', fever: 'Fever or shivering?', urine: 'Passing urine normally?', clots: 'Thick clots or heavy bleeding?', yes: 'Yes', no: 'No',
    flagged: 'Please call the clinic now. Your doctor has been alerted.', ok: 'Thank you. Keep going as planned.', notReleased: 'Your doctor has not released this information yet.' },
  hi: { what: 'यह क्या है?', why: 'आपको इसकी ज़रूरत क्यों है?', timeline: 'क्या-क्या होगा', risks: 'संभावित जोखिम', call: 'इन हालात में क्लिनिक को फ़ोन करें या इमरजेंसी जाएँ', glossary: 'शब्दों के अर्थ',
    check: 'अपनी समझ जाँचें', submit: 'जवाब भेजें', correct: 'सही', wrong: 'कृपया इसके बारे में अपने डॉक्टर से पूछें', meds: 'आपकी दवाएँ', watch: 'इन दुष्प्रभावों पर ध्यान दें', callMed: 'तुरंत मदद लें अगर',
    intake: 'मुलाक़ात से पहले', curMeds: 'अभी ली जाने वाली दवाएँ (हर लाइन में एक)', sym: 'आपके लक्षण', allergy: 'एलर्जी', send: 'क्लिनिक को भेजें', sent: 'भेज दिया गया। धन्यवाद।',
    checkin: 'रोज़ाना रिकवरी जाँच', pain: 'आज दर्द (0 = नहीं, 10 = सबसे ज़्यादा)', fever: 'बुखार या कंपकंपी?', urine: 'पेशाब सामान्य आ रहा है?', clots: 'गाढ़े थक्के या ज़्यादा खून?', yes: 'हाँ', no: 'नहीं',
    flagged: 'कृपया अभी क्लिनिक को फ़ोन करें। आपके डॉक्टर को सूचना दे दी गई है।', ok: 'धन्यवाद। योजना के अनुसार चलते रहें।', notReleased: 'आपके डॉक्टर ने अभी यह जानकारी जारी नहीं की है।' },
};

/** Render a bilingual value according to mode: 'en' | 'hi' | 'both'. */
export function bi(v, mode) {
  if (typeof v === 'string') return esc(v);
  if (mode === 'both') return `<span lang="en">${esc(v.en)}</span><span class="hi" lang="hi">${esc(v.hi)}</span>`;
  return `<span lang="${mode}">${esc(v[mode])}</span>`;
}
export const label = (k, mode) => bi({ en: T.en[k], hi: T.hi[k] }, mode);

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
