# UroCare — prescription review & patient education (prototype)

Rules-based clinical decision support for urology. No AI or API costs.
**Fake patients and sample drug data — not for clinical use.**

## Run
```
npm install
npm run dev      # http://localhost:5173
npm test         # rules engine tests
npm run build    # static site in dist/ — host on Netlify, Vercel, or any static host
```

## What it does
- **Doctor:** patient list with changes since last visit; prescription drafts from condition templates; editable dose and directions; checks for interactions, kidney function (eGFR), age and allergies; contraindicated and major alerts block approval until a reason is written; versioned approvals; append-only audit log.
- **Printing:** "Approve & print" prints an A4 prescription in English and Hindi with side effects, warning signs and the surgery timeline.
- **Patient (English / हिंदी / both):** pre-visit form, procedure explainer (shown only after the doctor releases it), glossary, teach-back quiz, daily recovery check-in with red-flag alerts to the doctor.

## Before real use
- Replace `src/data.js` tables with a licensed drug database.
- Urologist sign-off on all procedure text; professional review of all Hindi.
- Add a backend: logins, encrypted database, real audit storage. Data is currently in the browser's localStorage only.
- Check medical-device and health-data rules for your country.
