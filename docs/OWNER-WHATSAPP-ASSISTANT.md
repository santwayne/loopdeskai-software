# Owner ka WhatsApp assistant (Nov 2026)

Owner poora business WhatsApp se chalata hai. Wahi business number (apna ya shared Loopdesk number), wahi chat. **Customers, Google ya Facebook tak kuch bhi owner ki "Haan" ke bina nahi jaata.**

Code: `lib/owner-assistant/`. Webhook: `app/api/webhook/whatsapp/route.ts`. Tests: `test/owner-assistant.test.ts`.

## Owner kya likh sakta hai

| Owner likhta hai | Kya hota hai |
| --- | --- |
| `help` / `menu` | Saare commands ki list |
| "is hafte kitne customers aaye?", "offers ka result?", "ads ka result?", "aaj ka hisaab", "is mahine ka report" | Customers (kul, naye, regular / door hote ja rahe), offers (kitne gaye, 14 din mein kitne wapas aaye, kitne ₹ ka bill), ratings, Google reviews pending, Facebook/Instagram ads (kharch, leads, cost per lead) |
| "purane customers ko 20% off ka offer bhejo" | AI offer likhta hai → preview (kisko, kitne log, kab) → **Haan** = contact hours mein chala jaata hai |
| Photo(s) bhejo, phir "Google post banao: Saturday live music" | GMB ka AI post likhta hai + poster (brand kit: logo, colours, contact; 2 photos tak, chehron ke around crop) → preview → **Haan** = Google pe post, poster ke saath. Google Profile juda na ho toh pehle poochta hai "sirf poster banau?" |
| Photo "logo" caption ke saath | Brand kit ka logo ban jaata hai |
| "iska ad banao ₹500 roz" | Wayne Ads Manager usi post/poster se ad draft banata hai, bas lead type aur location poochta hai, preview → **Haan, launch karo** |
| "IELTS coaching ka ad banao Model Town 15000" | Naya ad (Ads Manager ka WhatsApp Mode) |
| "post banao: weekend offer" / "photo banao: …" | (Dec 2026) AI Video Studio brand kit ke saath AI photo banata hai (owner ki photos bhi) → preview → **Haan** = Google + Facebook + Instagram. Studio na ho toh poster |
| "video banao: diwali offer" / "reel banao" (photos ya video pehle bhej sakte hain) | AI Video Studio 15 sec ki Reel → WhatsApp pe video preview → **Haan** = Facebook + Instagram Reel + Google (video ki photo) |
| "poster banao: …" | Pehle jaisa humara poster, ab Facebook + Instagram pe bhi jaata hai |
| "sirf Instagram pe", "facebook pe mat daalo" (post ke saath ya Badlo mein) | Sirf channels badalte hain, photo/video dobara nahi banta |
| "connections" / "facebook connect karo" | Kya juda hai (logo, address, phone, website, Google, Facebook, Instagram) + Facebook/Instagram jodne ka 30-min link |
| "address: Model Town, Ludhiana", "phone: …", "website: …", "tagline: …", "maps: <Google Maps link>" | Branding save; maps link se ad ki location pin |
| "iska ad chalao ₹500 roz Model Town" | Ads Manager ko budget + area + business pin ek saath; sirf lead type poochta hai |
| "pending reviews" | Jo Google reviews jawab ka intezaar kar rahe hain |
| (khud) naya Google review aata hai | 15 min ke andar owner ko review + AI ka jawab → **Haan** = Google pe post |

Har cheez ka ek number hota hai (#3). Owner jawab de sakta hai:
- Buttons: **Haan** / **Badlo** / **Na**
- Ya likh ke: `haan`, `haan 3`, `na 3`, `badlo 3 thoda formal karo`, `badlo blue colour`
- **Badlo** dabane ke baad jo bhi likhega wahi change hai (AI dobara banata hai: offer, reply, post aur naya poster)

Bina AI key (`ANTHROPIC_API_KEY`) ke bhi seedhe commands kaam karte hain (rules se). AI sirf mushkil sentences samajhne aur likhne ke liye hai, aur jo number/discount/date owner ne nahi bola woh kabhi nahi daalta.

## Ads Manager ab Loopdesk number pe
- Ads Manager ke saare WhatsApp (sawaal, preview, alerts, reports) **Loopdesk number** se jaate hain (`POST /api/hub/tools/wayne-ads/whatsapp/send`). Ads Manager sirf owner ko bhej sakta hai, kisi customer ko nahi.
- Owner ke jawab wapas Ads Manager ko: uske buttons (`draft:…`, `alert:…`), aur jab ad chat chal raha ho (2 ghante tak) tab owner ke typed jawab. Owner `menu` likhe toh ad chat se bahar. Stats / offer / post wale commands ad chat ke beech mein bhi assistant ke paas hi aate hain.
- 24 ghante se owner ne kuch nahi likha toh Ads Manager approved template bhejta hai (`loopdesk_ads_alert`, `_preview`, `_report`, `_update`).

## Order (webhook mein)
1. Staff commands (`APPROVE 7`, `add Rahul 98…`)
2. Assistant: Ads ke buttons → humare buttons → chalta hua ad chat → photo → "Badlo" ka change → Haan/Na/Badlo
3. Subah ke plan ke jawab (`1 3`, `ALL`, `SKIP`)
4. Assistant commands (stats, offer, post, ad…)
5. Baaki sab pehle jaisa (Loyvexa dealer bot, "inbox mein nahi aata" note)

Ek akela "na" sirf 6 ghante tak naye ask pe lagta hai; usse purana ho toh woh subah ke plan ka "no" (skip) maana jaata hai.

## Deploy (Loopdesk)
1. `git pull` → `npm ci` → `npx prisma db push` (3 naye tables: OwnerAsk, OwnerChat, Poster; purana data waise hi) → build → `pm2 restart`.
2. Crontab mein har 15 minute (review alerts + 48 ghante purane asks expire):
   ```
   */15 * * * * curl -s -H "Authorization: Bearer $CRON_SECRET" https://portal.loopdeskai.com/api/cron/owner-assistant >/dev/null
   ```
3. Admin → WhatsApp templates se naye templates Meta ko bhejo: `owner_review_reply` (English + Hinglish) aur Ads ke 4 (`loopdesk_ads_alert`, `loopdesk_ads_preview`, `loopdesk_ads_report`, `loopdesk_ads_update`).
4. `APP_URL` public https hona chahiye: Google aur Facebook poster `APP_URL/api/media/posters/<id>.png` se download karte hain.
5. Ads ke liye `.env` mein pehle se: `WAYNE_ADS_API_URL`, `HUB_SECRET_WAYNE_ADS`. Google ke liye: `GMB_API_URL`, `GMB_SERVICE_EMAIL`, `GMB_SERVICE_PASSWORD` aur client ki Growth settings mein GMB location.
6. Owner ka mobile Growth AI → Settings (ya login mobile / "Forward customer replies to") mein hona chahiye. Assistant sirf owner ke number se chalta hai.

## Deploy (Wayne Ads Manager, alag PR)
- `.env` mein `HUB_API_URL=https://portal.loopdeskai.com`, restart.
- Meta app ka WhatsApp webhook sirf Loopdesk pe rahe.

## Abhi ki seemayein
- Poster humara design hai (AI ke shabd, owner ki photos, brand kit). Fixes 10 Dec 2026: `docs/HANDOVER-2026-12-10-owner-assistant-bug-list.md`. AI se nayi tasveer banana (image generation) abhi nahi hai.
- Video/reel ab WhatsApp se banti aur post hoti hai (11 Dec 2026): `docs/HANDOVER-2026-12-11-social-posting.md`.
- Review alert utni jaldi aata hai jitni jaldi GMB Manager Google se reviews sync karta hai, phir 15 minute ke andar.
