# Loopdesk Delivery (Dec 2026)

Restaurant apni delivery khud kare, Zomato/Swiggy pe depend kiye bina: order Loopdesk mein banta hai, customer WhatsApp pe pay karta hai, phir Porter / Shiprocket Quick ka rider book hota hai. Customer ko har step WhatsApp pe pata chalta hai.

**Do rules (2 Dec 2026 ko decide hue):**
1. **Minimum order** restaurant khud set karta hai. Usse kam ka order deliver nahi hota.
2. **Sirf prepaid.** Payment ke bina rider book hi nahi ho sakta. Cash on delivery nahi hai.

Ye ek **add-on** hai: super admin Admin → Clients mein "Delivery" tick karta hai, tab owner ko menu mein **Delivery** dikhta hai.

---

## 1. Deploy (code merge hone ke baad)

1. Server pe: `git pull` → `npm ci` → **`npx prisma db push`** (naye columns: Business aur Location pe delivery fields, naye tables `DeliveryOrder`, `DeliveryEvent`) → `npm run build` → restart.
2. `npm run wa:templates` — 3 naye WhatsApp templates Meta ko jaate hain: `loopdesk_delivery_payment`, `loopdesk_delivery_update` (4 languages), `loopdesk_owner_delivery_alert` (English + Hinglish). Approve hone tak, agar customer ne pichhle 24 ghante mein WhatsApp kiya hai toh message plain text mein chala jaata hai.
3. Admin → Clients → restaurant ke saamne **Delivery** tick karo.

## 2. Restaurant ka setup (owner, Delivery → Settings)

| Section | Kya bharna hai |
| --- | --- |
| Rules | Delivery on, minimum order (₹), free delivery kis amount se (khaali = kabhi free nahi), delivery charge: partner ka asli rate ya fixed ₹. "Payment aate hi rider book karo" (off rakho agar khana banne mein time lagta hai) |
| Delivery partner | Shuru mein **Test partner** (koi asli rider nahi). Porter ka account aane pe: Porter API key, Porter account ka mobile, "test server" tick (UAT). Live jaane pe tick hatao |
| Customer payment | Restaurant ka **apna** Razorpay (key id, secret, webhook secret) → customer ko payment link jaata hai aur pay hote hi order khud confirm. Razorpay nahi hai toh sirf **UPI ID** → staff "Payment received" dabata hai |
| Pickup points | Har outlet ka map pin (Google Maps pe long-press karke "30.9010, 75.8573" copy), pincode, city, state, aur wo phone jo rider call karega |

Save karte hi page pe do URL dikhte hain:
- **Partner status webhook** `…/api/webhook/delivery/porter/dlv_…` → Porter ki tech team ko bhejo (rider assign / pickup / delivered yahan aata hai).
- **Payment webhook** `…/api/webhook/delivery-pay/dlv_…` → restaurant ke Razorpay → Webhooks mein, event `payment_link.paid`, wahi secret.

Paisa: rider ka paisa restaurant ke **apne** Porter wallet se jaata hai, customer ka paisa restaurant ke **apne** Razorpay mein. Hamare account mein kuch nahi aata, isliye refund / wallet ka jhanjhat humein nahi sambhalna.

## 3. Roz ka kaam (owner ya manager, Delivery page)

1. Customer WhatsApp / phone pe order deta hai. Staff bharta hai: mobile, naam, kya order kiya, amount (sirf khana), address, **map pin** (customer se WhatsApp pe location mangwao, coordinates ya poora Google Maps link paste karo; chhota `maps.app.goo.gl` link nahi chalta), pincode.
2. **Check price** → khana + delivery + total dikhta hai (minimum se kam ho toh yahin rok deta hai).
3. **Make order & send payment link** → customer ko WhatsApp: "Order #12, total Rs 640, yahan pay karein…".
4. Payment: Razorpay link pe pay hua toh khud "Paid" ho jaata hai (webhook na aaye toh **Check payment**). UPI pe aaya toh staff **Payment received** dabata hai. Customer ko "Payment mil gayi" jaata hai.
5. **Book rider** (ya auto-book on ho toh khud). Customer ko rider ka naam, number aur tracking link jaata hai, phir "raste mein hai", phir "deliver ho gaya".
6. Rider na mile / Porter trip cancel kare → order **"Rider booking failed"**, owner ko WhatsApp alert. **Book rider again** ya **Cancel** (paid hai toh refund restaurant karega).

Test partner pe "Next step (test)" se order aage badhao — demo ke liye yahi use karo.

## 4. Code kahan hai

| File | Kya karti hai |
| --- | --- |
| `lib/delivery/rules.ts` | Saare rules, bina DB ke: minimum order, fee, prepaid check, status kis se kis mein ja sakta hai, map pin padhna, customer ke messages |
| `lib/delivery/service.ts` | Order banana, payment, rider book, partner ka status lagana, cancel, WhatsApp |
| `lib/delivery/providers/` | Har partner ek file: `mock.ts` (test), `porter.ts`, `shiprocket.ts`. Sab ek hi shape (`types.ts`) follow karte hain |
| `lib/delivery/payments.ts` | Restaurant ke Razorpay se payment link, webhook signature check |
| `app/api/delivery/*` | Dashboard ke routes (settings, quote, orders, order actions) |
| `app/api/webhook/delivery/[provider]/[token]` | Porter / Shiprocket ka status |
| `app/api/webhook/delivery-pay/[token]` | Razorpay `payment_link.paid` |
| `app/api/v1/delivery/orders` | Dusre system se order (online ordering page, POS): API key se, `externalId` se retry safe |
| `app/dashboard/delivery`, `components/delivery-*.tsx` | Page |
| `test/delivery.test.ts` | 14 tests |

## 5. Partner jodna

**Porter (bana hua, UAT pe check karna baaki):** `providers/porter.ts` Porter API Contract 1.0 ke hisaab se: `POST /v1/get_quote`, `POST /v1/orders/create`, `GET /v1/orders/<id>`, `POST /v1/orders/<id>/cancel`, header `x-api-key`, webhook events `order_accepted / order_start_trip / order_end_job / order_reopen / order_cancel`. Contract PDF hamare paas nahi tha, isliye field names public jaankari se liye hain. **Pehle Porter ki test key se UAT pe ek order chalao**, aur jo field alag nikle wo sirf isi file mein theek karna hai. Dhyan do: Porter API se sirf 2-wheeler book hota hai, aur track API 1 call per order per minute.

**Shiprocket Quick (adha bana):** sign-in (API user email + password) bana hai. Quick ke quote / book / track endpoints public nahi hain, Shiprocket API customers ko deta hai. Docs milte hi `providers/shiprocket.ts` ke 5 functions bharne hain (porter.ts jaisa), baaki Loopdesk mein kuch nahi badalna. Tab tak koi Shiprocket choose kare toh saaf message aata hai ki abhi connect nahi hai.

**Naya partner (Borzo, Shadowfax…):** `providers/` mein ek file, `rules.ts` ke `PROVIDERS` mein naam, `providers/index.ts` mein ek line.

## 6. Abhi baaki

- Porter UAT pe end-to-end test (test key chahiye) aur webhook URL Porter ko dena.
- Shiprocket Quick API document lena.
- Customer khud WhatsApp pe order kare (menu se) — abhi order staff banata hai ya API se aata hai. API ready hai, WhatsApp ordering flow us pe ban sakta hai.
- Partner ka rate booking ke waqt badal jaaye toh farq restaurant uthata hai (customer ne quote wala amount pay kiya hai).
