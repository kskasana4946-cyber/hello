// SAMPLE DATA ONLY. Not a clinical source. Replace DRUGS / INTERACTIONS / RENAL / AGE
// with a licensed drug database and have every procedure text signed off by a urologist.
// Hindi text is a draft translation and must be reviewed by a qualified medical translator.

export const DRUGS = {
  tamsulosin: { name: 'Tamsulosin', cls: 'alpha-blocker', dose: '0.4 mg', freq: { en: 'Once daily, 30 minutes after the same meal', hi: 'दिन में एक बार, रोज़ एक ही भोजन के 30 मिनट बाद' },
    common: { en: ['Dizziness when standing up', 'Less or no semen at ejaculation'], hi: ['खड़े होने पर चक्कर आना', 'स्खलन में वीर्य कम या न आना'] },
    call: { en: ['Fainting', 'Erection lasting more than 4 hours'], hi: ['बेहोशी', '4 घंटे से ज़्यादा समय तक इरेक्शन रहना'] },
    note: { en: 'Tell your eye doctor before any cataract surgery.', hi: 'मोतियाबिंद ऑपरेशन से पहले अपने आँखों के डॉक्टर को बताएँ।' } },
  finasteride: { name: 'Finasteride', cls: '5-ARI', dose: '5 mg', freq: { en: 'Once daily', hi: 'दिन में एक बार' },
    common: { en: ['Lower sex drive', 'Erection problems'], hi: ['यौन इच्छा में कमी', 'इरेक्शन में परेशानी'] },
    call: { en: ['Breast lump or pain', 'Low mood'], hi: ['स्तन में गाँठ या दर्द', 'उदासी या मन उदास रहना'] },
    note: { en: 'Takes 3–6 months to work. Pregnant women should not handle broken tablets.', hi: 'असर दिखने में 3–6 महीने लगते हैं। गर्भवती महिलाएँ टूटी गोली न छुएँ।' } },
  tadalafil: { name: 'Tadalafil', cls: 'PDE5 inhibitor', dose: '5 mg', freq: { en: 'Once daily', hi: 'दिन में एक बार' },
    common: { en: ['Headache', 'Back pain', 'Flushing'], hi: ['सिरदर्द', 'कमर दर्द', 'चेहरा लाल होना'] },
    call: { en: ['Chest pain', 'Sudden loss of vision', 'Erection lasting more than 4 hours'], hi: ['सीने में दर्द', 'अचानक दिखना बंद होना', '4 घंटे से ज़्यादा इरेक्शन'] },
    note: { en: 'Never take with nitrate heart medicines.', hi: 'दिल की नाइट्रेट दवाओं के साथ कभी न लें।' } },
  solifenacin: { name: 'Solifenacin', cls: 'antimuscarinic', dose: '5 mg', freq: { en: 'Once daily', hi: 'दिन में एक बार' },
    common: { en: ['Dry mouth', 'Constipation', 'Blurred vision'], hi: ['मुँह सूखना', 'कब्ज़', 'धुंधला दिखना'] },
    call: { en: ['Unable to pass urine', 'Confusion'], hi: ['पेशाब बिल्कुल न आना', 'भ्रम या उलझन'] }, note: null },
  nitrofurantoin: { name: 'Nitrofurantoin', cls: 'antibiotic', dose: '100 mg', freq: { en: 'Twice daily with food for 5 days', hi: 'दिन में दो बार, भोजन के साथ, 5 दिन तक' },
    common: { en: ['Nausea', 'Dark yellow or brown urine (harmless)'], hi: ['जी मिचलाना', 'गहरे पीले या भूरे रंग का पेशाब (हानिरहित)'] },
    call: { en: ['Breathlessness or cough', 'Numbness or tingling'], hi: ['साँस फूलना या खाँसी', 'सुन्नपन या झुनझुनी'] },
    note: { en: 'Finish the full course.', hi: 'पूरा कोर्स खत्म करें।' } },
  ciprofloxacin: { name: 'Ciprofloxacin', cls: 'fluoroquinolone', dose: '500 mg', freq: { en: 'Twice daily for 7 days', hi: 'दिन में दो बार, 7 दिन तक' },
    common: { en: ['Nausea', 'Diarrhoea'], hi: ['जी मिचलाना', 'दस्त'] },
    call: { en: ['Tendon pain or swelling', 'Severe or bloody diarrhoea'], hi: ['एड़ी या नस (टेंडन) में दर्द/सूजन', 'तेज़ या खूनी दस्त'] }, note: null },
  diclofenac: { name: 'Diclofenac', cls: 'NSAID', dose: '50 mg', freq: { en: 'Up to three times daily with food, for pain, max 5 days', hi: 'दर्द होने पर दिन में तीन बार तक, भोजन के साथ, अधिकतम 5 दिन' },
    common: { en: ['Stomach upset', 'Heartburn'], hi: ['पेट खराब', 'सीने में जलन'] },
    call: { en: ['Black stools or vomiting blood', 'Much less urine than usual'], hi: ['काला मल या खून की उल्टी', 'सामान्य से बहुत कम पेशाब'] }, note: null },
  'potassium citrate': { name: 'Potassium citrate', cls: 'urinary alkaliniser', dose: '10 mEq', freq: { en: 'Three times daily with meals', hi: 'दिन में तीन बार भोजन के साथ' },
    common: { en: ['Stomach upset'], hi: ['पेट खराब'] },
    call: { en: ['Muscle weakness', 'Irregular heartbeat'], hi: ['मांसपेशियों में कमज़ोरी', 'दिल की धड़कन अनियमित'] },
    note: { en: 'Drink at least 2.5 litres of water a day.', hi: 'दिन में कम से कम 2.5 लीटर पानी पिएँ।' } },
};

// Pairs are order-independent. sev: contraindicated | major | moderate | minor
export const INTERACTIONS = [
  { a: 'tadalafil', b: 'isosorbide mononitrate', sev: 'contraindicated', risk: 'Severe, possibly fatal drop in blood pressure.' },
  { a: 'tadalafil', b: 'tamsulosin', sev: 'moderate', risk: 'Additive blood-pressure lowering; risk of fainting. Start low, warn patient.' },
  { a: 'ciprofloxacin', b: 'warfarin', sev: 'major', risk: 'INR may rise; bleeding risk. Check INR within 3–5 days.' },
  { a: 'diclofenac', b: 'warfarin', sev: 'major', risk: 'Serious bleeding risk (GI). Prefer paracetamol.' },
  { a: 'diclofenac', b: 'sertraline', sev: 'moderate', risk: 'Increased bleeding risk (SSRI + NSAID).' },
  { a: 'diclofenac', b: 'lisinopril', sev: 'moderate', risk: 'Reduced kidney function and BP control; monitor creatinine.' },
  { a: 'potassium citrate', b: 'spironolactone', sev: 'major', risk: 'Risk of dangerous hyperkalaemia.' },
  { a: 'potassium citrate', b: 'lisinopril', sev: 'moderate', risk: 'Hyperkalaemia risk; check potassium.' },
  { a: 'warfarin', b: 'sertraline', sev: 'moderate', risk: 'Increased bleeding risk.' },
];

// eGFR thresholds (mL/min/1.73m²)
export const RENAL = [
  { drug: 'nitrofurantoin', below: 45, sev: 'major', risk: 'Avoid if eGFR < 45: ineffective and toxic.' },
  { drug: 'diclofenac', below: 30, sev: 'contraindicated', risk: 'Contraindicated if eGFR < 30.' },
  { drug: 'diclofenac', below: 60, sev: 'moderate', risk: 'Use lowest dose, shortest time if eGFR < 60.' },
  { drug: 'potassium citrate', below: 30, sev: 'contraindicated', risk: 'Avoid in severe renal impairment.' },
  { drug: 'ciprofloxacin', below: 30, sev: 'moderate', risk: 'Halve the dose if eGFR < 30.' },
  { drug: 'solifenacin', below: 30, sev: 'moderate', risk: 'Max 5 mg daily if eGFR < 30.' },
];

export const AGE = [
  { drug: 'solifenacin', min: 75, sev: 'moderate', risk: 'Anticholinergic burden: confusion, falls. Consider mirabegron.' },
  { drug: 'tamsulosin', min: 65, sev: 'minor', risk: 'Orthostatic hypotension and falls; counsel patient.' },
];

export const ALLERGY_CLASS = { fluoroquinolone: ['ciprofloxacin'], nsaid: ['diclofenac'], nitrofuran: ['nitrofurantoin'] };

// Starting templates per condition; the doctor edits before approving.
export const TEMPLATES = {
  BPH: ['tamsulosin'],
  'Kidney stone': ['tamsulosin', 'diclofenac'],
  UTI: ['nitrofurantoin'],
  OAB: ['solifenacin'],
};

const tl = (en, hi) => ({ en, hi });

export const PROCEDURES = {
  TURP: {
    title: tl('TURP — Prostate surgery through the urethra', 'TURP — मूत्रमार्ग से प्रोस्टेट का ऑपरेशन'),
    what: tl('A thin telescope is passed through the urethra (the tube you pass urine through). The surgeon removes the part of the prostate that blocks urine flow. There is no cut on the skin.',
      'एक पतली दूरबीन मूत्रमार्ग (जिस नली से पेशाब आता है) से अंदर डाली जाती है। सर्जन प्रोस्टेट का वह हिस्सा निकालते हैं जो पेशाब का रास्ता रोकता है। त्वचा पर कोई चीरा नहीं लगता।'),
    why: tl('Your enlarged prostate is squeezing the urine tube, making it hard to pass urine.', 'आपका बढ़ा हुआ प्रोस्टेट पेशाब की नली को दबा रहा है, जिससे पेशाब करने में मुश्किल होती है।'),
    timeline: [tl('Day 0: Surgery under spinal or general anaesthesia', 'दिन 0: रीढ़ में सुई या पूरी बेहोशी में ऑपरेशन'),
      tl('Day 1–2: Catheter (urine tube) removed, go home', 'दिन 1–2: कैथेटर (पेशाब की नली) निकाला जाता है, घर जाना'),
      tl('Week 1–2: Some burning and blood in urine is normal', 'सप्ताह 1–2: थोड़ी जलन और पेशाब में खून सामान्य है'),
      tl('Week 4–6: Back to normal activity, no heavy lifting before', 'सप्ताह 4–6: सामान्य काम पर लौटें, उससे पहले भारी वज़न न उठाएँ')],
    risks: tl(['Blood in urine for a few weeks', 'Urine infection', 'Less or no semen at ejaculation (common)', 'Rarely: bleeding needing transfusion'],
      ['कुछ सप्ताह तक पेशाब में खून', 'पेशाब में संक्रमण', 'स्खलन में वीर्य कम या न आना (आम)', 'कभी-कभी: खून चढ़ाने की ज़रूरत']),
    call: tl(['Cannot pass urine', 'Fever above 38°C', 'Thick clots or heavy bleeding'], ['पेशाब बिल्कुल न आए', '38°C से ज़्यादा बुखार', 'गाढ़े थक्के या ज़्यादा खून']),
    glossary: { urethra: tl('The tube that carries urine out of the body.', 'वह नली जिससे पेशाब शरीर से बाहर आता है।'), catheter: tl('A soft tube that drains urine from the bladder.', 'एक नरम नली जो मूत्राशय से पेशाब निकालती है।') },
    teach: [
      { q: tl('Will there be a cut on your skin?', 'क्या आपकी त्वचा पर चीरा लगेगा?'), opts: [tl('Yes', 'हाँ'), tl('No', 'नहीं')], ans: 1, topic: 'No skin cut' },
      { q: tl('What should you do if you cannot pass urine?', 'अगर पेशाब बिल्कुल न आए तो क्या करें?'), opts: [tl('Wait until tomorrow', 'कल तक इंतज़ार करें'), tl('Call the clinic or go to emergency now', 'तुरंत क्लिनिक को फ़ोन करें या इमरजेंसी जाएँ')], ans: 1, topic: 'Urinary retention = emergency' },
      { q: tl('When can you lift heavy things again?', 'भारी वज़न फिर कब उठा सकते हैं?'), opts: [tl('After 2 days', '2 दिन बाद'), tl('After 4–6 weeks', '4–6 सप्ताह बाद')], ans: 1, topic: 'No heavy lifting 4–6 weeks' },
    ],
  },
  Ureteroscopy: {
    title: tl('Ureteroscopy — Removing a kidney stone with a camera', 'यूरेटेरोस्कोपी — कैमरे से पथरी निकालना'),
    what: tl('A thin camera goes through the urethra and bladder up to the stone. A laser breaks it and the pieces are removed. A temporary stent (thin tube) is often left for 1–3 weeks.',
      'एक पतला कैमरा मूत्रमार्ग और मूत्राशय से होकर पथरी तक जाता है। लेज़र से पथरी तोड़ी जाती है और टुकड़े निकाले जाते हैं। अक्सर 1–3 सप्ताह के लिए एक अस्थायी स्टेंट (पतली नली) छोड़ा जाता है।'),
    why: tl('A stone is blocking the tube from your kidney and causing pain or infection risk.', 'एक पथरी आपकी किडनी की नली को रोक रही है, जिससे दर्द या संक्रमण का खतरा है।'),
    timeline: [tl('Day 0: Surgery, usually go home the same day', 'दिन 0: ऑपरेशन, आमतौर पर उसी दिन घर'),
      tl('Week 1–3: Stent may cause urgency and mild flank ache', 'सप्ताह 1–3: स्टेंट से बार-बार पेशाब की इच्छा और हल्का कमर दर्द हो सकता है'),
      tl('Week 1–3: Stent removed at clinic', 'सप्ताह 1–3: क्लिनिक में स्टेंट निकाला जाता है'),
      tl('Week 6: Review and stone prevention advice', 'सप्ताह 6: जाँच और पथरी रोकने की सलाह')],
    risks: tl(['Blood in urine', 'Stent discomfort', 'Urine infection', 'Rarely: injury to the ureter'], ['पेशाब में खून', 'स्टेंट से तकलीफ़', 'पेशाब में संक्रमण', 'कभी-कभी: मूत्रवाहिनी में चोट']),
    call: tl(['Fever above 38°C or shivering', 'Severe pain not helped by medicines', 'No urine for 6 hours'], ['38°C से ज़्यादा बुखार या कंपकंपी', 'दवा से न रुकने वाला तेज़ दर्द', '6 घंटे तक पेशाब न आना']),
    glossary: { stent: tl('A thin soft tube inside the body that keeps urine flowing from kidney to bladder.', 'शरीर के अंदर एक पतली नरम नली जो किडनी से मूत्राशय तक पेशाब बहने देती है।'), ureter: tl('The tube from the kidney to the bladder.', 'किडनी से मूत्राशय तक की नली।') },
    teach: [
      { q: tl('Must the stent be removed later?', 'क्या स्टेंट बाद में निकलवाना ज़रूरी है?'), opts: [tl('Yes, on the date given', 'हाँ, दी गई तारीख पर'), tl('No, it stays forever', 'नहीं, यह हमेशा रहता है')], ans: 0, topic: 'Stent must be removed' },
      { q: tl('Fever with shivering after surgery means:', 'ऑपरेशन के बाद कंपकंपी के साथ बुखार का मतलब:'), opts: [tl('Normal, ignore it', 'सामान्य, ध्यान न दें'), tl('Call the clinic now', 'तुरंत क्लिनिक को फ़ोन करें')], ans: 1, topic: 'Fever = urgent' },
      { q: tl('Is some blood in urine with a stent normal?', 'स्टेंट के साथ पेशाब में थोड़ा खून सामान्य है?'), opts: [tl('Yes, a little', 'हाँ, थोड़ा'), tl('No, never', 'नहीं, कभी नहीं')], ans: 0, topic: 'Mild haematuria expected' },
    ],
  },
  Cystoscopy: {
    title: tl('Cystoscopy — Looking inside the bladder', 'सिस्टोस्कोपी — मूत्राशय के अंदर देखना'),
    what: tl('A thin camera is passed through the urethra to look inside the bladder. It usually takes 5–15 minutes with numbing gel.', 'एक पतला कैमरा मूत्रमार्ग से मूत्राशय के अंदर देखने के लिए डाला जाता है। सुन्न करने वाली जेल के साथ आमतौर पर 5–15 मिनट लगते हैं।'),
    why: tl('To find the cause of blood in urine or repeated urine problems.', 'पेशाब में खून या बार-बार होने वाली पेशाब की समस्या का कारण जानने के लिए।'),
    timeline: [tl('Day 0: Procedure, go home the same day', 'दिन 0: जाँच, उसी दिन घर'), tl('Day 1–2: Mild burning when passing urine', 'दिन 1–2: पेशाब करते समय हल्की जलन'), tl('Week 1–2: Results discussed', 'सप्ताह 1–2: नतीजों पर बात')],
    risks: tl(['Burning for 1–2 days', 'Urine infection (uncommon)'], ['1–2 दिन जलन', 'पेशाब में संक्रमण (कम)']),
    call: tl(['Fever above 38°C', 'Cannot pass urine'], ['38°C से ज़्यादा बुखार', 'पेशाब बिल्कुल न आए']),
    glossary: { bladder: tl('The organ that stores urine.', 'वह अंग जिसमें पेशाब जमा होता है।') },
    teach: [
      { q: tl('Will you usually go home the same day?', 'क्या आमतौर पर उसी दिन घर जा सकते हैं?'), opts: [tl('Yes', 'हाँ'), tl('No', 'नहीं')], ans: 0, topic: 'Day case' },
      { q: tl('Burning for 1–2 days afterwards is:', 'बाद में 1–2 दिन जलन होना:'), opts: [tl('Expected', 'सामान्य'), tl('An emergency', 'इमरजेंसी')], ans: 0, topic: 'Mild burning expected' },
    ],
  },
};

// Fake demo patients
export const SEED_PATIENTS = [
  { id: 'P1', name: 'Demo Patient — Ramesh', age: 72, sex: 'M', egfr: 52, allergies: [], condition: 'BPH', procedure: 'TURP',
    meds: ['warfarin', 'isosorbide mononitrate'], symptoms: ['Weak stream', 'Night-time urination ×4'],
    last: { egfr: 61, meds: ['warfarin'], symptoms: ['Weak stream'] } },
  { id: 'P2', name: 'Demo Patient — Sunil', age: 45, sex: 'M', egfr: 38, allergies: ['fluoroquinolone'], condition: 'Kidney stone', procedure: 'Ureteroscopy',
    meds: ['sertraline', 'lisinopril'], symptoms: ['Left flank pain', '8 mm left ureteric stone'],
    last: { egfr: 40, meds: ['sertraline', 'lisinopril'], symptoms: [] } },
  { id: 'P3', name: 'Demo Patient — Priya', age: 34, sex: 'F', egfr: 95, allergies: [], condition: 'UTI', procedure: 'Cystoscopy',
    meds: [], symptoms: ['Burning urination', '3rd UTI this year'], last: { egfr: 95, meds: [], symptoms: ['Burning urination'] } },
  { id: 'P4', name: 'Demo Patient — Kamla', age: 78, sex: 'F', egfr: 40, allergies: [], condition: 'OAB', procedure: 'Cystoscopy',
    meds: ['spironolactone', 'metformin'], symptoms: ['Urgency', 'Leaking'], last: { egfr: 44, meds: ['metformin'], symptoms: ['Urgency'] } },
];
