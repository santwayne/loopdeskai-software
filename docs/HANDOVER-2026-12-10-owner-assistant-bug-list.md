# Handover: owner WhatsApp assistant bug list (10 Dec 2026)

Dogra Photography test ke bugs. Har point ke saamne kya badla.

## Major bugs

| Bug | Fix |
| --- | --- |
| "Good morning" raat 1:33 AM pe aaya | Brief ab **owner ke time zone** se jaata hai (+91 number = `Asia/Kolkata`, chahe settings mein America/Toronto pada ho; galat zone khud theek ho jaata hai aur Admin → Logs mein dikhta hai). Brief sirf `briefHour` se 3 ghante ke andar jaata hai, aur 22:00–07:00 kabhi nahi. Window miss hui toh agle din subah. Weekly report aur review alerts pe bhi yahi raat wala rule. (`lib/growth/settings.ts`, `run.ts`, `owner-assistant/reviews.ts`) |
| "Nothing needs your OK" + "Reply with item numbers" | Approve karne ko kuch nahi = **koi message nahi jaata**. Log mein INFO: "nothing needs the owner's OK today". (`lib/growth/brief.ts`) |
| Morning message English mein | Brief ab Hinglish (labels + din bhi). Naya template `loopdesk_owner_brief_v2_hinglish` (purana Meta ne MARKETING kar diya tha). Meta approve hone tak English template pe fallback hota hai. |
| Photo pe "Inbox mein nahi aate… QR scan karke" | Do photos saath aane pe `OwnerChat` ka upsert race mein fail hota tha, assistant error deta tha, aur message us note pe gir jaata tha. Ab upsert race-safe hai; assistant fail ho toh owner ko seedha "kuch gadbad hui, dobara bhejiye"; aur owner ka na samjha gaya message "ye samajh nahi aaya, aap aise likh sakte hain…" + menu paata hai. Inbox wala note ab owner ko nahi jaata. |
| "Photo mil gayi 👍" do baar | Album ki har photo 5 sec (`OWNER_PHOTO_DEBOUNCE_MS`) rukti hai; sirf **aakhri photo ek baar** jawab deti hai ("2 photos mil gayi 👍 Dono poster pe lagengi"). Album ka caption (WhatsApp ek hi photo pe lagata hai) batch ke liye rakh liya jaata hai. Meta ke retry wale duplicate message id ek hi baar chalte hain. |
| Google post maanga, bana sirf poster | GMB connected nahi hai toh **pehle hi** poochta hai: "Google Profile juda nahi hai… poster aur caption bana doon?" buttons **Haan, poster banao / Rehne do**. Sirf "poster banao" likhne pe sawaal nahi aata. |
| "Haan, post karo" misleading | Google na ho toh button **"Haan, save karo"**, aur text: "Haan = poster save ho jaayega… Google pe kuch post *nahi* hoga." |
| "Badlo" ke baad bhi #1 | Ab "(#1 · version 2)". Number (#1) wahi rehta hai taaki "haan 1" kaam kare; version badhta hai. |

## Poster

| Bug | Fix |
| --- | --- |
| Chehre kate / badge chehre pe | Naya layout: upar brand bar (logo + naam), beech mein photos ka apna frame, **neeche alag panel mein text + badge**. Text kabhi photo pe nahi aata. Photo save hote hi Claude chehre dhoondta hai (`OfferMedia.focus`) aur crop chehron ke around hota hai, sar kabhi nahi katta. AI key na ho toh photo ka upar wala hissa rakha jaata hai (beech se crop nahi). |
| 2 photos, 1 use hui | Poster pe 2 photos side by side. 2 se zyada ho toh preview batata hai "3 mein se 2 lagi". |
| Brand kit use nahi hua | Naya **Settings → Brand kit**: logo, main colour (#D32B31), second colour (charcoal), phone, website, Instagram. Owner WhatsApp pe photo "logo" caption ke saath bheje toh wahi logo ban jaata hai. Owner "badlo: blue colour" bole tabhi brand colour badalta hai. |
| Contact details gayab | Poster ke neeche CTA + "phone · website · @instagram" (brand kit se; na ho toh outlet phone / Instagram). "Contact us" bina contact ke ab nahi aata. |
| Language mix | Poster ek hi language mein (default English; "badlo: Hinglish mein" se Hinglish). English poster pe Hinglish line/CTA aaye toh hata ke "Book your date today". |
| Photo blurry | Photo ka size padha jaata hai; chhoti side 800 px se kam ho toh warning: "Photo chhoti hai (640×480)… *Document* ki tarah bhejiye". Document ki tarah bheji image bhi ab chalti hai. |

## Caption

- Hinglish clean-up har caption pe: humara→hamara, Aago→Aaiye, apna booking→apni booking, aur **aap form** (karwao→karwaiye, uthaao→uthaiye, chahte ho→chahte hain, karo→kijiye…). Isse "Formal karo" ke baad half-informal wali problem bhi khatam.
- Google post style: 2–4 chhote sentence, koi greeting ("Namaste everyone"), "swagat hai", emoji, hashtag ya phone number nahi (Google phone wale posts reject karta hai), ek CTA.
- "Upar poster hai." hata diya.

## Chat header (number ka naam/photo)

Ye code se nahi hota. +91 90414 36801 **shared Loopdesk number** hai, toh customers ko har business ka naam nahi, "Loopdesk AI" dikhega:
1. Meta Business Suite → WhatsApp Manager → Phone numbers → is number ka **Display name** "Loopdesk AI" submit karo (Meta approve karta hai, 1–2 din).
2. Wahi page → Profile: **profile photo** (Loopdesk logo), About, website (loopdeskai.com), category.
3. Jis client ko apna naam chahiye, uske liye alag number (Settings → apna WhatsApp number) lagta hai.

## Deploy (Loopdesk server)

1. `git stash && git pull origin main && git stash pop && npm install`
2. `npx prisma db push` (naye columns: Business brand kit, OfferMedia fromOwnerChat/width/height/focus, OwnerChat photosSince/pendingCaption/pendingPost, Poster photoIds/language; purana data waise hi)
3. `npm run build && pm2 restart loopdesk --update-env`
4. Admin → WhatsApp templates → naya `loopdesk_owner_brief_v2_hinglish` Meta ko bhejo (Utility).
5. Dogra ke liye Settings → Brand kit bharo (logo, #D32B31, charcoal, phone, website, Instagram).
6. Optional `.env`: `OWNER_PHOTO_DEBOUNCE_MS=5000` (default).

Tests: `test/bug-list-2026-12-10.test.ts`.
