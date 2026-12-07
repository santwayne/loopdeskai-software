# Handover: Table QR order par naam + mobile zaroori (7 Dec 2026)

**Kiske liye:** Sant
**PR:** https://github.com/santwayne/loopdeskai-software/pull/23
**Branch:** `table-order-name-phone-required` → `main`
**Pichla kaam:** Table QR ordering (PR #22, already merged). Poora system samajhne ke liye `docs/HANDOVER-2026-12-05-table-qr-ordering.md` aur `docs/TABLE-ORDERING.md` padho.

## Summary
Ab table se order karne ke liye customer ko **naam aur mobile number dena zaroori** hai. Pehle dono optional the, isliye staff ko pata nahi chalta tha ki order kiska hai, aur call karke confirm nahi kar sakte the.

- Customer page par dono field zaroori hain. Galat number par saaf error: **"Sahi mobile number daalein"**.
- Pehle order ke baad naam/number phone mein save ho jaate hain, agli baar pehle se bhare milte hain (customer badal sakta hai).
- **Number dena offers ki consent nahi hai.** "Offers bhejein?" checkbox alag hai, default unticked, kabhi save nahi hota. Tick kare tabhi customer Regulars mein judta hai.
- Server bhi wahi check karta hai (sirf browser par bharosa nahi).
- Live orders board par naam + 📞 number (tap karke call).
- POS API har order mein `customerName` aur `customerPhone` bhejta hai.
- Waiter / Bill request par kuch nahi badla, naam-number nahi chahiye.

**Schema change nahi hai. Naya env nahi hai.** `prisma db push` ki zaroorat nahi.

---

## 1. Merge kaise karna hai

1. PR #23 kholo → **Files changed** dekho (9 files, +316 / −67). Section 4 mein har file ka kaam likha hai.
2. Local check (optional, par achha hai):
   ```bash
   git fetch origin table-order-name-phone-required
   git checkout table-order-name-phone-required
   npm ci
   npm test            # 214/214 pass hone chahiye
   npx tsc --noEmit    # koi error nahi
   ```
3. GitHub par **"Squash and merge"** (ya jo team normally use karti hai). PR abhi `mergeable: clean` hai, koi conflict nahi.
4. Merge ke baad branch delete kar sakte ho.

> Rule yaad rahe: main par seedha push nahi. Agar review mein kuch badalna ho to isi branch par commit karo.

---

## 2. Deploy (merge ke baad)

Same steps jo PR #22 ke time the:

```bash
cd ~/<loopdesk app folder>
git stash && git pull origin main && git stash pop   # server ka schema provider "postgresql" local change hai
npm ci
NODE_OPTIONS="--max-old-space-size=1536" npm run build
pm2 restart <loopdesk pm2 app> --update-env
```

- `npx prisma db push` **nahi** chahiye (schema same hai).
- `.env` ko shell mein `source` mat karna (NODE_ENV=production se build toot jaata hai).
- **Rollback:** pichla commit checkout → build → restart. Data par koi asar nahi.

**Deploy ke baad turant check:**
```bash
# Bina naam/phone order → 400 aana chahiye (token kisi bhi active table ka daalo)
curl -s -X POST https://<loopdesk-domain>/api/table/<token>/orders \
  -H 'content-type: application/json' \
  -d '{"cart":[{"itemId":"x","qty":1}]}'
# → {"error":"Apna naam daalein"}
```

---

## 3. Testing checklist (phone par, ek test table ke QR se)

| # | Kya karo | Kya hona chahiye |
|---|---|---|
| 1 | Cart mein dish daalo, naam khaali chhodo, Place order | "Apna naam daalein", naam field laal, order nahi jaata |
| 2 | Naam daalo, number `12345` | "Sahi mobile number daalein" |
| 3 | Number `5876543210` (5 se shuru) | "Sahi mobile number daalein" |
| 4 | Number `+91 98765 43210` ya `09876543210` | Order chala jaata hai |
| 5 | Dashboard → Table orders | Order par naam + `📞 +91 98765 43210` dikhta hai |
| 6 | Board par number tap karo (phone par) | Dialer khulta hai `+919876543210` ke saath |
| 7 | Page refresh, nayi dish add, cart kholo | Naam aur number pehle se bhare hain |
| 8 | Offers checkbox | Default unticked. Bina tick order → Regulars Customers mein naya customer **nahi** banta |
| 9 | Tick karke order | Customer Regulars mein aata hai (consent GRANTED, source QR, tag = table) |
| 10 | "Call waiter" / "Bill please" (naam-number khaali ho tab bhi) | Request chali jaati hai, kuch nahi poochta |
| 11 | Outlet par Offline POS linked ho | POS ke QR inbox mein order ke saath naam + phone (`+91…`) aata hai |

---

## 4. Code kahan hai

| File | Kya badla |
|---|---|
| `lib/table-order/diner.ts` (**naya**) | `normalizeIndianMobile`, `checkDiner`, `phoneLink`. Koi Node import nahi, isliye browser (customer page, board) aur server dono yahi use karte hain. Ek hi rule, do jagah |
| `lib/table-order/rules.ts` | Sirf `export * from "./diner"` (purane imports chalte rahein) |
| `lib/table-order/service.ts` | `placeOrder` ab sabse pehle `checkDiner` chalata hai → 400. Ek `OrderStore` interface aaya (menu padhna, opt-in, order banana) taaki tests bina DB ke chal sakein. Default `dbStore` = Prisma, behaviour pehle jaisa |
| `lib/table-order/order-route.ts` (**naya**) | `POST /api/table/<token>/orders` ka poora logic, `makeOrderPost(deps)`. Route file mein rakhte to Next.js extra export allow nahi karta |
| `app/api/table/[token]/orders/route.ts` | Ab sirf `export const POST = makeOrderPost()`. GET same hai |
| `components/table-menu.tsx` | Required fields, inline error, localStorage `loopdesk_diner` (`{name, phone}`, phone 10 digit), offers checkbox hamesha dikhta hai aur unticked |
| `components/table-orders-board.tsx` | Naam + `tel:` link, `phoneLink` se. Purane `91…` (bina +) orders bhi sahi dikhte hain |
| `test/table-order.test.ts` | 4 naye tests (neeche) |
| `docs/TABLE-ORDERING.md` | Point 3 aur files table update |

### Rules (ek jagah: `lib/table-order/diner.ts`)
- **Naam:** trim, beech ke extra spaces ek, khaali → "Apna naam daalein", 60 se zyada → "Naam 60 akshar se chhota rakhein".
- **Mobile:** spaces / `-` / `()` / `.` hatao. Aage `+91`, `0091`, `91` (agar 12 digit) ya `0` (agar 11 digit) ho to hatao. Bacha hua `^[6-9]\d{9}$` hona chahiye. Save: `+91XXXXXXXXXX`.
- **Regulars customer** (sirf opt-in par) phone ko pehle jaise digits mein rakhta hai (`91XXXXXXXXXX`), taaki purane customers (POS, QR join, etc.) se match ho aur duplicate na bane.

### Tests (`npm test`)
- `Indian mobile: …` → sahi / galat formats
- `checkDiner: …` → naam aur phone ke rules
- `POST order without name, without phone or with a wrong phone → 400, nothing saved` → asli route handler + asli `placeOrder`, fake store
- `POST order with name + phone → 201, phone saved as +91XXXXXXXXXX; number alone is not offers consent`

---

## 5. Dhyan dene wali baatein / open items

1. **Sirf Indian number.** Rule mein `+91` aur 6–9 fixed hai. Agar kabhi kisi Canada client par table ordering chalu ki, to unke numbers reject honge. Tab `checkDiner` ko `business.country` lena padega (`lib/pos.ts` ka `normalizePhone` dekh lo, wo country code leta hai).
2. **Offline POS ko phone ab `+91…` milta hai** (pehle `91…` bina `+`). POS repo (`santwayne/Wayneesolutions-offline-pos`, file `apps/local-api` ka Loopdesk sync) mein check karo ki phone ko kahin digits-only maan ke compare / print to nahi kar rahe. Sirf dikhana hai to koi dikkat nahi.
3. **Purane orders** (is deploy se pehle ke) mein phone `91…` ya `null` hai. Board dono handle karta hai. Koi data migration nahi ki.
4. **localStorage** sirf us phone ke browser mein hai. Incognito / private mode mein save nahi hoga, order phir bhi chalega.
5. Server par check hai, to koi purana cached customer page (bina required fields wala) bhi naam-number ke bina order nahi bhej sakta. Use 400 milega aur error dikhega.

---

## 6. Kuch atka to
- Pehle `npm test` chalao, phir `docs/TABLE-ORDERING.md`.
- Pankaj se poochna ho to PR #23 par comment karo.
