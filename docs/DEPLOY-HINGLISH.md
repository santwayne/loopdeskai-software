# Loopdesk AI (Regulars pages ke saath) — Deployment guide (Hinglish)

Repo: `santwayne/loopdeskai-software` · Branch: `main`
Live: https://app.loopdeskai.wayneesolutions.com
Server: apna alag AWS EC2 (Ubuntu), user `ubuntu`, login EC2 Instance Connect se.

| Cheez | Kahan hai |
| --- | --- |
| Code | `~/loopdesk` |
| App chalane wala | PM2 app `loopdesk` |
| Web server | nginx, site file `/etc/nginx/sites-enabled/loopdesk` |
| Database | Isi server pe Postgres (`DATABASE_URL` `.env` me) |
| Prisma schema | Server pe `prisma/schema.prisma` me provider `postgresql` kiya hua hai (repo me `sqlite`), isliye pull se pehle `git stash` zaroori hai |

---

## 1. Deploy se pehle (2 minute)

1. GitHub pe dekh lo ki jo PR deploy karna hai wo `main` me merge ho chuka hai.
2. Database ka backup lo. Is release me naya table hai, to backup zaroor lo:

```bash
cd ~/loopdesk
mkdir -p ~/backups
pg_dump "$(grep ^DATABASE_URL .env | cut -d= -f2- | tr -d '"')" > ~/backups/loopdesk-$(date +%F-%H%M).sql
ls -lh ~/backups | tail -3
```

Backup file 0 KB ki nahi honi chahiye.

## 2. Deploy (har baar yahi steps)

```bash
cd ~/loopdesk
git stash                 # server ka postgresql wala schema change side me rakho
git pull origin main
git stash pop             # wapas lagao
npm install
npx prisma db push        # naye table/column database me banenge
npm run build
pm2 restart loopdesk --update-env
```

Dhyan rakho:
- `.env` ko kabhi shell me `source` mat karna. Usme `NODE_ENV=production` hai, to `npm install` devDependencies chhod deta hai aur `npm run build` fail ho jaata hai.
- `git stash pop` pe conflict aaye to ruk jao. `prisma/schema.prisma` me `provider = "postgresql"` hi rehna chahiye. Pankaj ko batao.
- `npx prisma db push` agar kahe "data loss" to **Yes mat dabao**. Ruk ke Pankaj ko batao.

## 3. Deploy ke baad check (5 minute)

```bash
pm2 status loopdesk                       # status "online" hona chahiye
pm2 logs loopdesk --lines 50 --nostream   # koi laal error nahi
curl -s -o /dev/null -w "%{http_code}\n" https://app.loopdeskai.wayneesolutions.com/login   # 200
```

Phir browser me:
1. Login karo, home page khule.
2. Ek client ka Billing page kholo: sirf uska apna plan dikhe.
3. WhatsApp pe kisi manager number se `add Test 98XXXXXXXX` bhejo: reply me sahi business ka naam aaye.

## 4. Kuch toot jaye to wapas purane version pe (rollback)

```bash
cd ~/loopdesk
git log --oneline -5              # pichla theek commit dekho
git stash
git checkout <pichla-commit-id>
git stash pop
npm install && npm run build
pm2 restart loopdesk --update-env
```

Database me naye table/column rehne do, purana code unhe ignore karta hai. Agar data kharab hua ho to backup wapas lagane se pehle Pankaj se poochho:
`psql "<DATABASE_URL>" < ~/backups/loopdesk-<date>.sql`

Kaam ho jaaye to `git checkout main` karke wapas main pe aa jao.

## 5. Is release (9 Dec 2026, Dogra bug list) ke liye extra steps

1. Upar wala deploy chalao. `npx prisma db push` naya table `StaffBusinessChoice` aur column `highSpenderSpendOverride` banayega.
2. Admin → Businesses → **Dogra Photography** → Category **Photographer / studio** karo. Isse Loyvexa ko bhi category mil jaayegi aur photographer wale tiers lag jaayenge.
3. Admin → Products & Bundles: internal/demo bundles pe "Show to customers" OFF karo.
4. Loyvexa bhi isi din deploy karo (uski alag file: Loyvexa repo me `docs/DEPLOY-HINGLISH.md`).

## 6. Help

Error ka screenshot (aur `pm2 logs loopdesk --lines 100 --nostream` ka output) Pankaj ko bhejo. Logs me koi key ya password dikhe to wo hissa kaat ke bhejo.
