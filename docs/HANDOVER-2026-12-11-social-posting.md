# Handover: poora social posting flow (11 Dec 2026)

Owner WhatsApp pe bolta hai → AI Video Studio photo/video banata hai → owner **Haan** bolta hai → post **Google + Facebook + Instagram** pe jaata hai → "iska ad chalao ₹500 roz Model Town" → Ads Manager ad banata hai (launch phir bhi owner ki Haan se). Manager yahi sab dashboard se kar sakta hai.

## Flow

| Step | Owner (WhatsApp) | Manager (dashboard) |
| --- | --- | --- |
| 0. Branding + connections | "connections", "address: …", "website: …", "phone: …", "maps: <link>", logo photo caption "logo" ke saath, Facebook/Instagram ke liye 30-min link | Overview page → **Brand & connections** card: logo, address, phone, website, Instagram handle, tagline, Maps link, colours; **Connect Facebook + Instagram**; Google ke liye "Connect Google ↗" |
| 1. Banao | "post banao: …" (AI photo), "video banao: …" / "reel banao" (AI video), "poster banao: …" (humara poster). Photos / video pehle bhej sakte hain | **Posts** page → New post: Poster / AI photo / AI video, photos ya video upload, channels tick |
| 2. Check | Preview (photo ya video) + caption + "📍 Kahan jaayega: Google, Facebook aur Instagram". **Badlo** = AI dobara banata hai; "sirf Instagram pe" = sirf channels badlein | Card pe photo/video, caption + hashtags edit, channels tick, **Remake** (note ke saath) |
| 3. Post | **Haan** → background mein publish → har channel ka result + links. Kuch fail ho toh "haan 7" se sirf bache hue channels | **Publish** (ya owner ne "managers' posts wait for my OK" on kiya ho toh **Send to owner**) |
| 4. Ad | "iska ad chalao ₹500 roz Model Town" | Card pe **Run an ad**: budget + area |

Ad: Loopdesk Ads Manager ko post ki photo/video + caption + budget + area + business ki Maps pin bhejta hai. Ads Manager area geocode karta hai (na mile toh business pin), sirf lead type poochta hai, preview owner ko WhatsApp pe, **Haan, launch karo** se live.

## Kahan kya hai (code)

- `lib/social/channels.ts` — channels, "sirf Instagram pe" samajhna, har channel ka caption, Maps link → lat/lng (pure, tested)
- `lib/social/meta.ts` — Facebook Login, Pages list, Facebook photo/video post, Instagram photo/Reel (container → FINISHED → publish)
- `lib/social/posts.ts` — `ContentPost`: AI Video Studio job (brand kit sync → photos upload → script → render → files), publish per channel, background
- `lib/social/connections.ts` — kya juda hai / kya baaki (home card + WhatsApp "connections")
- `lib/social/link-token.ts` — WhatsApp wala connect link (signed, 30 min), Facebook token Page-picker tak encrypted
- `lib/owner-assistant/` — naye commands (`intent.ts`), preview / result texts (`messages.ts`), flow (`assistant.ts`)
- `app/api/posts`, `app/api/brand`, `app/api/social/meta/*`, `app/connect/meta` (public connect page), `app/dashboard/posts`
- `components/brand-connections*.tsx`, `components/posts-desk.tsx`
- `lib/growth/connectors.ts` — Video Studio: brand kit, logo/photo/video upload, ad create / get / render / revise
- Tests: `test/social-posting.test.ts`

## Deploy (Loopdesk server)

1. `git stash && git pull origin main && git stash pop`
2. `npm install` (naya package: **sharp** — Instagram ke liye JPEG)
3. `npx prisma db push` (naya table `ContentPost`; Business pe naye columns: brandAddress, brandTagline, brandMapsUrl, brandLat/Lng, fbPage*, igUser*, metaConnectedAt, metaError, managerPostsNeedOwner, studioLogo*. Purana data waise hi)
4. `npm run build && pm2 restart loopdesk --update-env`
5. Crontab mein (AI photo/video ka status + server restart ke baad atke posts):
   ```
   */2 * * * * curl -s -H "Authorization: Bearer $CRON_SECRET" https://portal.loopdeskai.com/api/cron/content >/dev/null
   ```
6. `.env` (dekho `.env.example`):
   - `META_APP_ID`, `META_APP_SECRET` (khaali = `WHATSAPP_APP_ID` / `WHATSAPP_APP_SECRET`)
   - `META_LOGIN_CONFIG_ID` — Facebook Login for Business configuration ID (Meta app → Facebook Login for Business → Configurations). Set ho to login `config_id` se hota hai, `scope` se nahi. Khaali = purana `scope` wala flow.
   - `VIDEO_STUDIO_PUBLIC_URL=https://aivideo.wayneesolutions.com` — Studio ki `/static/...` files yahan se public https pe khulni chahiye (nginx `/static` ko backend tak proxy kare). Check: koi bhi ad ka `/static/ads/...mp4` browser mein khulna chahiye.
   - `APP_URL=https://portal.loopdeskai.com` (Instagram/Facebook poster yahan se download karte hain)

## Meta app (loopdeskai) — ek baar

1. developers.facebook.com → app **loopdeskai** → Add product **Facebook Login for Business** (ya Facebook Login).
2. Valid OAuth Redirect URIs: `https://portal.loopdeskai.com/api/social/meta/callback`
3. Permissions: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic`, `instagram_content_publish`, `business_management`.
4. **App Review** in permissions ke liye (Advanced access). Review hone tak Facebook Login sirf app ke admins / testers ke liye chalega.
5. Tab tak (aur Wayne ke apne managed clients ke liye) **Team setup**: Business Manager → System users → token (upar wali permissions) → Overview → Brand & connections → Team setup → Page ID + token. Page ka linked Instagram apne aap judta hai.
6. Client ka Instagram **Business/Creator** account hona chahiye aur Facebook Page se linked.

## AI Video Studio

- Client ke bundle mein **AI Video Studio** (VIDEO tool) hona chahiye aur provision ho chuka ho (`videoStudioClientId`). Na ho toh "post banao" poster banata hai, "video banao" bolta hai package mein nahi.
- Har job se pehle Loopdesk ka brand kit (naam, logo, colours, phone, website, Instagram, address, tagline) Studio mein copy hota hai. Studio mein jo pehle se hai aur Loopdesk mein nahi (Google rating, review count, button text, brand voice, ya koi field jo Loopdesk mein khaali hai) woh rehta hai.
- Photo: 1:1 output, JPEG copy Loopdesk pe. Video: 9:16 MP4 (Studio URL) + uski photo (Google aur preview ke liye).

## Wayne Ads Manager (alag PR)

- `santwayne/Wayneesolutions-wayne-ads-manager` PR: `/api/hub/ads/from-post` ab `area`, `location` (pin), `videoUrl` leta hai. Location mil gayi toh pin nahi poochta.
- Area geocode ke liye Ads Manager `.env` mein `GOOGLE_MAPS_API_KEY` (pehle se use hota hai WhatsApp Mode mein).
- Deploy: Ads Manager server pe `git pull`, restart.

## Test checklist (Dogra jaisa ek client)

1. Overview → Brand & connections: logo, address, phone, website, Maps link save. "Connect Facebook + Instagram" (ya Team setup) → teeno chips "Connected".
2. WhatsApp: "connections" → sab ✅.
3. 2 photos bhejo → "post banao: weekend pre-wedding offer" → 1–3 min mein preview → **Haan** → "✅ live — Google, Facebook aur Instagram" + links.
4. "video banao: diwali offer" → 3–10 min → video preview → **Badlo**: "text bada karo" → naya version → **Haan**.
5. "iska ad chalao ₹300 roz Model Town" → Ads Manager sirf "Leads kaise chahiye?" poochta hai → preview → Haan, launch.
6. Manager login → Posts → New post → AI photo → Publish.

## Seemayein

- Google Business posts sirf photo lete hain: video post Google pe video ki photo ke saath jaata hai.
- WhatsApp video preview 16 MB tak; badi video ho toh photo + link aata hai.
- Instagram Reel processing 2–5 min; result baad mein aata hai.
- Google rating / review count Loopdesk mein nahi bharte; woh Studio ke Brand Kit page pe hi rehte hain.
- Facebook Login App Review ke bina sirf testers ke liye.
