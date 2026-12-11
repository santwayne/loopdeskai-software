# AI Operator v2 — Growth Manager owner se seekhta hai (12 Dec 2026)

## Kya badla (simple words)

Growth Manager pehle se roz plan banata tha, owner se WhatsApp/SMS pe poochta tha, aur dekhta tha ki kaunsa kaam customer wapas laaya (win rate).
Ab ye **owner ke jawab se bhi seekhta hai**:

| Owner kya karta hai | AI kya seekhta hai | Kya hota hai |
| --- | --- | --- |
| Approve (bina badle) | Owner ko ye pasand hai | Is type ke kaam plan me upar aate hain |
| Text badal ke approve | Idea pasand, shabd nahi | Thoda upar, par "AUTO" ke liye count kam |
| Skip / ignore | Owner ko ye nahi chahiye | Plan me neeche; 4 baar lagatar "na" (6+ decisions, ≤15% haan) → 21 din ke liye band |
| 10 baar lagatar approve, koi fail nahi | Owner bharosa karta hai | AI **poochta hai**: "Kya ye main khud kar doon? AUTO likhiye" — khud kabhi AUTO nahi karta |
| AUTO kaam fail hone lage (14 din me 3) ya customers opt-out karein (48 ghante me 2) | Gadbad | AI khud wapas "pehle poochho" pe chala jata hai aur owner ko batata hai |

Har badlav `GrowthLearningLog` table me likha jata hai (kya badla aur kyun), dashboard → Growth AI → "What it learned from you" me dikhta hai, aur owner ko agle reply ke saath WhatsApp/SMS pe bataya jata hai (24 ghante wali WhatsApp window tab khuli hoti hai, isliye naya template nahi chahiye).

Weekly report me ek line add hui: "What I learned: …".

## Files

- `lib/growth/learning.ts` — saare rules (pure functions + DB wrappers)
- `lib/growth/run.ts` — roz plan se pehle `reflect()` chalta hai
- `lib/growth/planner.ts` — owner preference weight ranking me, paused types plan me nahi
- `lib/growth/brief.ts` — owner ka "AUTO" reply, follow-up message, "SKIP" (poora din) ko halka "na" maana; approval reply ab Hinglish owners ko Hinglish me
- `app/api/growth/actions/[id]/route.ts` — dashboard pe text badla to `ownerEdited` mark hota hai
- `app/api/growth/learning/route.ts` — GET (kya seekha) + POST `{ resume: "WIN_BACK" }` (paused type wapas on)
- `app/dashboard/growth/page.tsx`, `components/growth-learning.tsx` — "What it learned from you" section + "Turn back on" button
- `prisma/schema.prisma` — `GrowthSettings.learning` (naya column, default `{}`) + naya table `GrowthLearningLog`
- `test/ai-operator-learning.test.ts` — rules ke tests

## Safety

- AI khud kabhi kam careful nahi hota: AUTO sirf owner ke "AUTO" reply pe. Zyada careful (pause, demote) khud ho sakta hai, aur owner ko bataya jata hai.
- Opt-out, consent, quiet hours, touch limits — sab pehle jaise hi lagte hain (executor me koi badlav nahi).
- "AUTO" reply tabhi pakda jata hai jab AI ne sawaal poocha ho; warna normal chat me jata hai.
- Promo Reel kabhi AUTO ke liye nahi poocha jata.

## Deploy steps (server)

`docs/DEPLOY-HINGLISH.md` wale normal steps, bas backup zaroor lo kyunki naya table + column hai:

```bash
cd ~/loopdesk
mkdir -p ~/backups
pg_dump "$(grep ^DATABASE_URL .env | cut -d= -f2- | tr -d '"')" > ~/backups/loopdesk-$(date +%F-%H%M).sql
ls -lh ~/backups | tail -1          # 0 KB nahi honi chahiye

git stash
git pull origin main
git stash pop                        # schema me provider = "postgresql" hi rehna chahiye
npm install
npx prisma db push                   # GrowthLearningLog table + GrowthSettings.learning column banega
npm run build
pm2 restart loopdesk --update-env
```

`npx prisma db push` sirf naya table aur column add karta hai. Agar ye "data loss" ka warning de to **Yes mat dabao**, ruk ke Pankaj ko batao.

Koi naya `.env` variable nahi. Koi naya WhatsApp template nahi.

## Deploy ke baad check

```bash
pm2 status loopdesk
pm2 logs loopdesk --lines 50 --nostream     # koi laal error nahi
curl -s -o /dev/null -w "%{http_code}\n" https://portal.loopdeskai.com/login   # 200
```

Browser me:
1. Kisi client ka **Growth AI** page kholo — page normal khule. "What it learned from you" section tabhi dikhega jab AI ne kuch seekha ho (shuru me nahi dikhega, ye theek hai).
2. Admin → Logs me agle din subah "AI operator learned: …" lines aa sakti hain (sirf jab kuch badla).
3. Owner number se morning plan ka jawab do (jaise `1`): reply normal aana chahiye ("1 kaam approve ho gaye…").

## Rollback

`docs/DEPLOY-HINGLISH.md` section 4. Naya table/column database me rehne do — purana code unhe ignore karta hai.
