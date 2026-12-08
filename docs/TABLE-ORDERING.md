# Table QR ordering (Dec 2026)

Customer table par laga QR scan karta hai. Phone par restaurant ka menu khulta hai, wahi se order karta hai aur payment counter par ya waiter ko deta hai. Isme koi app aur koi login nahi hai.

Ye ek **add-on** hai: super admin **Admin → Clients** mein restaurant ke saamne **Table QR** tick karta hai, tab owner ke menu mein **Table orders** dikhta hai.

**Teen rules:**
1. Price hamesha server par menu se lagta hai. Phone se aaya price kabhi use nahi hota.
2. Payment counter par hoti hai, online nahi.
3. Order ke liye customer ka **naam aur mobile number zaroori** hai (naam 60 akshar tak; number 10 digit, 6–9 se shuru, +91 / 0 hata diya jaata hai, save hota hai `+91XXXXXXXXXX`). Pehle order ke baad dono phone ke localStorage mein save ho jaate hain, agli baar pehle se bhare milte hain. Waiter / Bill request ke liye naam-number nahi chahiye. Number dena offers ki consent **nahi** hai: "Offers bhejein?" alag checkbox hai, default unticked. Tick kare tabhi wo Regulars mein customer banta hai (consent GRANTED, source QR, tag = table). Live board par naam aur number (tap karke call) dikhta hai, aur POS API (`GET /api/pos-link/orders`) har order mein `customerName` aur `customerPhone` bhejta hai.

---

## 1. Deploy (code merge hone ke baad)

1. Server par: `git pull` → `npm ci` → **`npx prisma db push`** (naye tables: `TableMenuCategory`, `TableMenuItem`, `DiningTable`, `TableOrder`; Business par `tableOrderAddon`, `tableOrderEnabled`; Location par `posLinkKeyHash`, `posLinkKeyPrefix`, `posLinkSeenAt`) → `npm run build` → restart.
2. Naya env kuch nahi chahiye. QR link usi domain ka banta hai jis par staff login karta hai.
3. **Admin → Clients** → restaurant ke saamne **Table QR** tick karo.

## 2. Restaurant ka setup (Dashboard → Table orders)

| Tab | Kya karna hai |
| --- | --- |
| **Menu** | Categories (Starters, Main course…), phir dishes: naam, price, Veg / Non-veg / Egg, description. "Sold out" tick karne par dish grey ho jaati hai aur order nahi hoti |
| **Tables & QR** | "1-12, Patio 1" likho to T1–T12 aur Patio 1 ban jaate hain. **Print all QR codes** → printable sheet (har table ka alag QR). "New QR" dabane se purana printed QR band ho jaata hai |
| **POS link** (sirf owner) | Agar outlet par hamara **Offline POS** hai: *Make key* dabao → address aur key POS mein paste karo (neeche section 4) |

Multi-outlet ho to har outlet ka menu aur tables alag hote hain (outlet dropdown se chuno).

## 3. Roz ka kaam (Live orders)

- Naya order ya request aate hi screen par **ghanti** bajti hai (browser mein ek baar "Ring for new orders" tick karna padta hai).
- Order: **Accept** karo → customer ko "Confirmed" dikhta hai. Khana jaaye to **Served**. Nahi ho sakta to **Cancel** karo aur wajah likho, customer ko wahi wajah dikhti hai.
- **Call waiter / Bill please** request aaye to kaam karke **Done** dabao.
- Bheed zyada ho to **Pause ordering** dabao. Customer menu dekh sakta hai, par order nahi kar sakta.
- Spam se bachav: ek table se 10 minute mein 12 se zyada order ya request nahi aa sakte. "Waiter bulao" baar-baar dabane par bhi ek hi request banti hai.

## 4. Offline POS ke saath (QR order seedha counter par)

1. Loopdesk → Table orders → **POS link** → outlet ke saamne **Make key**. Address aur key ek hi baar dikhte hain.
2. POS → Admin → **Loopdesk QR orders** → address aur key paste karo → **Save & connect**. Wahan **● Connected** dikhna chahiye.
3. POS apna **menu aur tables** khud Loopdesk par bhejta hai (har change ke ek minute ke andar). Uske baad Loopdesk mein jo dishes aur tables haath se banaye the, wo band ho jaate hain, kyunki ab POS ka menu chalega. Price POS se aata hai. Loopdesk mein sirf sold out, description aur veg tag badal sakte ho. Agar Loopdesk mein banayi gayi table ka naam POS ki table se milta hai, to uska printed QR chalta rehta hai.
4. QR order aate hi POS ke upar orange **QR orders** button ghanti ke saath chamakta hai. **Accept & send KOT** dabane par order us table par lag jaata hai (table ka open order ho to usi mein judta hai) aur KOT print hota hai. **Reject** par wajah poochhta hai.
5. Internet chala jaaye to billing waise hi chalti hai, sirf QR orders ruk jaate hain. Tab Loopdesk ki Live orders screen se accept karo. Uske baad POS ka jawab baad mein khud Loopdesk tak pahunch jaata hai.

POS sirf bahar call karta hai (HTTPS). Uska koi port internet par nahi khulta, isliye VPN-only guard waisa hi hai. Key `lpos_…` hoti hai aur Loopdesk mein sirf uska hash save hota hai.

## 5. Code kahan hai

| File | Kya karti hai |
| --- | --- |
| `lib/table-order/diner.ts` | Naam aur mobile ka check (`checkDiner`, `normalizeIndianMobile`), browser aur server dono use karte hain |
| `lib/table-order/order-route.ts` | `POST /api/table/<token>/orders` ka logic (test isse seedha chalate hain) |
| `lib/table-order/rules.ts` | Bina DB ke rules: cart ka price, sold-out check, table names ("1-12"), status changes, POS key / QR token, POS menu diff |
| `lib/table-order/service.ts` | Order banana, request, staff actions, menu/tables, POS link (menu sync, orders for POS, POS ka jawab) |
| `app/t/[token]` + `components/table-menu.tsx` | Customer ka page |
| `app/api/table/[token]/*` | Customer APIs (menu, order, status, waiter/bill) |
| `app/api/table-orders/*` | Staff APIs (board, menu, tables, settings, POS key) |
| `app/api/pos-link/*` | Offline POS ke APIs (Bearer `lpos_…`) |
| `app/dashboard/table-orders` + `components/table-*.tsx` | Dashboard page aur QR print sheet |
| `test/table-order.test.ts` | 6 tests |

Offline POS wala hissa: santwayne/Wayneesolutions-offline-pos → `apps/local-api/src/services/loopdesk.ts`, `apps/desktop/src/components/QrInbox.tsx` (alag PR).

## 6. Abhi baaki

- Online payment (UPI / Razorpay) customer ke phone se. Abhi payment counter par hoti hai.
- Dish ki photo. Abhi sirf naam, price, description aur veg tag hain.
- Naye order par owner ko WhatsApp alert (screen ki ghanti abhi kaafi hai).
- Petpooja ya doosre POS ke saath link. Abhi sirf hamara Offline POS judta hai.
