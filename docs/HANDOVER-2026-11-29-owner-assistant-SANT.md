# Handover for Sant: Owner WhatsApp Assistant + Ads Manager on the Loopdesk number (29 Nov 2026)

Sant, is doc mein 3 cheezein hain: kya bana hai, kaise chalta hai, aur tumhe kya check karna hai. Sab code `main` pe merge ho chuka hai, deploy abhi baaki hai.

| Repo | PR | Kya hai |
| --- | --- | --- |
| santwayne/loopdeskai-software | #19 | Owner ka WhatsApp assistant, posters, review alerts, Ads Manager ke liye hub routes |
| santwayne/Wayneesolutions-wayne-ads-manager | #7 | Ads Manager ka WhatsApp ab Loopdesk number se jaata hai, "post se ad", summary |

Detail guide: `docs/OWNER-WHATSAPP-ASSISTANT.md` (Loopdesk) aur `docs/LOOPDESK_WHATSAPP.md` (Ads Manager).

---

## 1. Idea ek line mein

Business owner poora business **WhatsApp se** chalata hai, usi business number pe jahan customers likhte hain. Wo poochta hai, system dikhata hai, aur **owner ki "Haan" ke bina kuch bhi customers, Google ya Facebook tak nahi jaata.**

## 2. Owner kya kar sakta hai (yahi test karna hai)

| Owner likhta hai | Hona kya chahiye |
| --- | --- |
| `help` | Commands ki list (Hinglish) |
| `is hafte kitne customers aaye?` / `offers ka result?` / `ads ka result?` / `aaj ka hisaab` / `is mahine ka report` | Hisaab: customers (kul, naye, regular, door hote ja rahe), offers (kitno ko gaya, 14 din mein kitne wapas aaye, kitne ₹ ka bill), ratings, Google reviews pending, ads (kharch, leads, ek lead kitne ki) |
| `purane customers ko 20% off ka offer bhejo` | Offer preview (#number, kisko, kitne log, kab). Buttons: Haan / Badlo / Na |
| Haan | "Offer approve…" aur offer contact hours mein jaata hai (Dashboard → Offers mein dikhega, decidedVia AUTO kyunki owner ka hai) |
| `badlo sabko bhejo` / `badlo 15%` | AI dobara likhta hai, audience/discount badalti hai, naya preview |
| Pehle photo bhejo, phir `Google post banao: Saturday live music` | "Bana raha hoon…" phir preview **poster ke saath** (owner ki photo background mein). Haan pe Google pe post, poster ke saath |
| `iska ad banao ₹500 roz` | Ads Manager usi post + poster se ad banata hai, owner se lead type aur location poochta hai, preview bhejta hai, **"Haan, launch karo"** pe hi live |
| `menu` (ad chat ke beech) | Ad chat se bahar, assistant wapas |
| `pending reviews` | Jo Google reviews jawab ke intezaar mein hain |
| (khud) naya Google review | 15 minute ke andar owner ko review + AI ka jawab. Haan = Google pe post |

Har cheez ka number hota hai (#3). Owner buttons dabaye ya likhe: `haan`, `haan 3`, `na 3`, `badlo 3 thoda formal karo`. **Badlo** button dabane ke baad owner jo bhi likhega, wahi change maana jaata hai.

## 3. Andar se kaise chalta hai

### 3.1 Message ka raasta (Loopdesk webhook, `app/api/webhook/whatsapp/route.ts`)
Owner ka message is order mein dekha jaata hai:
1. Staff commands (`APPROVE 7`, `add Rahul 98…`), pehle jaisa
2. **Assistant "before-brief"** (`handleOwnerMessage(ctx, "before-brief")`):
   - Ads Manager ke buttons (`draft:…`, `alert:…`) → Ads Manager ko
   - Humare buttons (`ld:ask:<id>:yes|edit|no`) → ask decide
   - Ad chat chal raha hai (`OwnerChat.adsUntil` future mein) → owner ka jawab Ads Manager ko (sirf `menu` aur stats/offer/post jaise saaf commands assistant ke paas rehte hain)
   - Photo → save (OfferMedia), agle post/offer mein lagegi
   - Badlo ke baad ka text → change
   - haan / na / badlo → latest (ya numbered) ask
3. Subah ke plan ke jawab (`1 3`, `ALL`, `SKIP`), pehle jaisa
4. **Assistant "after-brief"**: commands (stats, offer, post, ad, reviews, help)
5. Baaki sab pehle jaisa (Loyvexa dealer bot, "Inbox mein nahi aata" note)

Assistant sirf **owner ke number** pe chalta hai (`ownerPhones`: login mobile, Growth settings ka owner number, location ka "forward replies" number). Manager ya customer pe nahi.

Ek akela "na" sirf 6 ghante tak naye ask pe lagta hai. Usse purana ho toh woh subah ke plan ka "no" (skip) hai.

### 3.2 Files (Loopdesk)
| File | Kaam |
| --- | --- |
| `lib/owner-assistant/intent.ts` | Owner ne kya maanga (rules + AI). Pure, tested |
| `lib/owner-assistant/messages.ts` | Owner ko dikhne wale preview/stats text. Pure, tested |
| `lib/owner-assistant/poster.ts` | Poster ke shabd, themes, URL. Pure, tested |
| `lib/owner-assistant/assistant.ts` | Main engine: asks, Haan/Badlo/Na, offer/post/ad, stats, photos |
| `lib/owner-assistant/reviews.ts` | Naye Google reviews → owner (cron) |
| `lib/owner-assistant/ads.ts` | Loopdesk → Ads Manager calls |
| `app/api/media/posters/[id]/route.tsx` | Poster PNG (1080×1080, public, Poppins font, ₹ supported) |
| `app/api/cron/owner-assistant/route.ts` | Har 15 min: review alerts + 48h purane asks expire |
| `lib/hub/tool-whatsapp.ts` | `wayne-ads` ab hub se bhej sakta hai (rules neeche) |
| `prisma/schema.prisma` | Naye tables: `OwnerAsk`, `OwnerChat`, `Poster` |

### 3.3 Tables
- **OwnerAsk**: har cheez jo owner ki Haan ka intezaar kar rahi hai. `kind` = REVIEW_REPLY / GOOGLE_POST / OFFER, `no` (owner ka #), `status` = PENDING / DONE / REJECTED / EXPIRED / FAILED, `payload` (JSON), `result` (kya hua), `dedupeKey` (`gmb:<reviewId>` taaki ek review do baar na jaaye). 48 ghante mein expire.
- **OwnerChat**: owner ki chat state, ek row per business. `lastInboundAt` (24h window), `adsUntil` (ad chat open), `editingAskId` (Badlo dabaya), `lastPostAskId` ("iska ad banao" ke liye), `lastPhotoId` (1 ghante tak).
- **Poster**: headline, subline, badge, footer, theme, photoId. Har badlav pe **naya** poster row banta hai (purana URL cache mein immutable hai).

### 3.4 AI ki hadein
- AI (`ANTHROPIC_API_KEY`, haiku) sirf mushkil sentence samajhne aur likhne ke liye hai. Seedhe commands bina AI ke rules se chalte hain.
- AI jo number, discount, date ya price owner ne nahi bola, woh hata diya jaata hai (`inventedNumbers`, `parseIntent`).
- Kuch bhi bahar jaane se pehle owner ko poora preview dikhta hai.

### 3.5 Ads Manager ↔ Loopdesk
```
Loopdesk ──POST /api/hub/ads/from-post──────────▶ Ads Manager   (post ke words + poster URL + budget)
Loopdesk ──GET  /api/hub/ads/summary?days=7─────▶ Ads Manager   (stats ke liye)
Loopdesk ──POST /api/hub/whatsapp/inbound───────▶ Ads Manager   (owner ke ad wale jawab, poora Meta message)
Ads Mgr  ──POST /api/hub/tools/wayne-ads/whatsapp/send──▶ Loopdesk ──▶ Meta ──▶ owner
```
- Sab tokens HS256, same secret: Loopdesk mein `HUB_SECRET_WAYNE_ADS` = Ads Manager mein `HUB_SECRET`. Single use, 2 minute.
- Loopdesk ke rules for `wayne-ads` send:
  - **Sirf owner** ko bhej sakta hai (warna 403 NOT_OWNER)
  - Text/buttons sirf owner ki 24h window mein (warna **409 OUTSIDE_WINDOW, metaCode 131047**, aur Ads Manager apna template bhejta hai)
  - Reply buttons allowed (max 3, image header sirf https)
  - STOP list aur monthly limit lagu nahi (owner ko message hai, customer ko nahi)
- Har send ke saath Ads Manager batata hai `conversation: "open" | "closed"`. Open = `OwnerChat.adsUntil` +2 ghante, closed = null.
- Ads Manager kabhi customers ke ya dealers ke messages nahi leta (`contactTools` usse bahar rakhta hai).
- Ads Manager side: hub client (`orgs.hub_business_id`) + `HUB_API_URL` set = Loopdesk se bhejta hai. Baaki clients pehle jaise apne `WA_*` number se.

### 3.6 Templates (Meta approval zaroori)
- Loopdesk: `owner_review_reply` (en + hinglish). Window band ho toh review alert isi se jaata hai, owner `HAAN 3` likh ke jawab deta hai.
- Ads: `loopdesk_ads_alert`, `loopdesk_ads_preview` (quick replies), `loopdesk_ads_report`, `loopdesk_ads_update`.
- Paanchon Loopdesk Admin → WhatsApp templates se submit hote hain.

---

## 4. Deploy (Arpan ke saath, ya tum khud)

**Loopdesk server** (pehle DB backup):
```
cd <loopdesk folder>
git pull origin main
npm ci                      # naya package: @fontsource/poppins (poster font)
npx prisma db push          # OwnerAsk, OwnerChat, Poster
NODE_OPTIONS="--max-old-space-size=1536" npm run build
pm2 restart <loopdesk app> --update-env
```
Crontab mein jodo:
```
*/15 * * * * curl -s -H "Authorization: Bearer $CRON_SECRET" https://app.loopdeskai.wayneesolutions.com/api/cron/owner-assistant >/dev/null
```
`.env` check karo (values chat mein mat bhejna): `APP_URL` public https, `ANTHROPIC_API_KEY`, `WAYNE_ADS_API_URL`, `HUB_SECRET_WAYNE_ADS`, `GMB_API_URL`, `GMB_SERVICE_EMAIL`, `GMB_SERVICE_PASSWORD`.

**Ads Manager server:**
```
git pull origin main && npm ci   # backend folder
```
`.env` mein `HUB_API_URL=https://app.loopdeskai.wayneesolutions.com` daalo, restart. Meta app ka WhatsApp webhook **sirf Loopdesk** pe rahe.

**Templates:** Loopdesk Admin → WhatsApp templates → submit. Approve hone tak window ke bahar wale messages nahi jaayenge.

Secrets compare karne ho toh sha256 fingerprint compare karo, value kabhi nahi.

---

## 5. Testing checklist (tum yeh check karo)

Setup: ek test business jiske bundle mein **GMB** aur **Wayne Ads** ho, Growth settings mein owner number (tumhara phone) aur GMB location ho, Ads Manager mein us client ka ad account juda ho. Bundle active ho.

**A. Basic**
- [ ] Owner phone se `help` → list aaye
- [ ] Kisi doosre (non-owner) phone se `help` → assistant **na** chale (pehle jaisa customer flow)
- [ ] `hi` owner se → "Inbox mein nahi aata…" note (assistant ka mention ke saath)

**B. Hisaab**
- [ ] `is hafte kitne customers aaye?` → customers ke numbers dashboard se match karein
- [ ] `offers ka result?` → sent count Dashboard → Offers se match
- [ ] `ads ka result?` → numbers Ads Manager dashboard (7 din) se match
- [ ] `is mahine ka report` → 30 din

**C. Offer**
- [ ] `purane customers ko 20% off ka offer bhejo` → preview mein audience = AT_RISK + DORMANT count
- [ ] Badlo button → "kya badalna hai?" → `sabko bhejo` → audience badhe
- [ ] Na → "cancel, kuch nahi bheja", Offers mein kuch na bane
- [ ] Naya offer → Haan → Dashboard → Offers mein APPROVED/SENT, contact hours ke bahar ho toh baad mein jaaye
- [ ] Preview mein koi % ya ₹ jo owner ne nahi bola woh **na** ho

**D. Google post + poster**
- [ ] Photo bhejo → "Photo mil gayi…"
- [ ] `Google post banao: <kuch bhi>` → poster wala preview (photo background mein). Poster URL browser mein khule
- [ ] `badlo blue colour` → naya poster (naya URL)
- [ ] Haan → GMB Manager mein post published, photo ke saath. Google profile pe dikhe
- [ ] Bina photo ke bhi try karo (gradient poster). ₹ sahi dikhe

**E. Ad**
- [ ] Post ke baad `iska ad banao ₹500 roz` → Ads Manager se sawaal (Leads kaise chahiye? + location pin)
- [ ] `2` likho → Ads Manager ka agla sawaal (yeh subah ke plan ka "2" nahi banna chahiye)
- [ ] Location pin bhejo → preview poster ke saath, budget ₹500/din
- [ ] Ad chat ke beech `is hafte kitne customers aaye` → assistant ka hisaab (Ads ko nahi jaana chahiye)
- [ ] `menu` → ad chat band, help list
- [ ] "Haan, launch karo" → Ads Manager mein campaign ACTIVE, owner ko "Ad live" message
- [ ] Ads Manager ka koi alert (rules) aaye toh Haan/Na buttons Loopdesk number pe aayein aur kaam karein

**F. Reviews**
- [ ] Test business pe naya Google review daalo (ya GMB DB mein unreplied review)
- [ ] 15 min (cron) ke andar owner ko review + AI reply
- [ ] Badlo → apni baat → naya reply → Haan → Google pe reply dikhe
- [ ] Wahi review dobara na aaye, aur subah ke plan mein bhi na aaye
- [ ] 24 ghante owner ne kuch nahi likha ho toh template message aaye, `HAAN <no>` likh ke post ho

**G. Ads Manager ki hadein**
- [ ] Ads Manager se kisi customer number pe bhejne ki koshish → 403 (Loopdesk Admin → Logs)
- [ ] Owner 24 ghante se chup → Ads Manager ka message template se jaaye (`loopdesk_ads_*`)

**H. Purana kaam na tute**
- [ ] Subah ka plan: `1 3`, `ALL`, `SKIP` pehle jaise
- [ ] `APPROVE 7` / `REJECT 7` (manager ka offer) pehle jaise
- [ ] Manager `add Rahul 9876543210` pehle jaise
- [ ] Loyvexa dealer jiska number owner ka bhi hai: `STOP` / `hi` Loyvexa ko jaaye
- [ ] QR `JOIN …` pehle jaise

Kuch fail ho toh: Loopdesk **Admin → Logs** (source WHATSAPP / GROWTH, "Owner assistant…") aur `OwnerAsk.result` / `status = FAILED` dekho.

## 6. Tests
- Loopdesk: `npm test` → **190/190** (naya `test/owner-assistant.test.ts`, 10 tests)
- Ads Manager: `cd backend && DATABASE_URL=postgres://.../wayne_ads_test npm test` → **48/48** (naya `test/loopdesk-whatsapp.test.ts`)
- Maine local pe poora end-to-end chalaya tha (production build, Meta/GMB/Ads/AI ke nakli jawab). **Asli WhatsApp number pe test abhi nahi hua.** Wahi tumhara checklist hai.

## 7. Abhi ki seemayein (client ko promise mat karna)
- Poster hamara design hai (AI ke shabd + owner ki photo + 5 colour themes). AI se nayi tasveer banana (image generation) nahi hai.
- Video/reel team check karke post karti hai (pehle jaisa).
- Review alert tabhi aata hai jab GMB Manager Google se review sync kar le, phir 15 min ke andar.
- Assistant sirf owner ke liye hai, manager ke liye nahi.
