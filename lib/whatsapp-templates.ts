/**
 * Every WhatsApp message template Regulars sends (Nov 2026).
 *
 * WhatsApp only lets a business START a conversation with a template that
 * Meta has approved. Inside the 24-hour window after a customer (or the
 * owner) messages us, plain text is allowed instead — lib/whatsapp-send.ts
 * handles that choice. This file is the single list of templates:
 *   - the admin page /admin/whatsapp-templates submits them to Meta
 *   - `npm run wa:templates` does the same from the command line
 *   - lib/whatsapp-send.ts picks the right one by key + language
 *
 * Meta's rules this list follows (templates break them get rejected):
 *   - a body may not start or end with a variable
 *   - variables may not contain new lines, tabs or 4+ spaces in a row
 *   - every variable needs an example value when submitting
 *   - the same template name can exist once per language
 *
 * Hinglish has no WhatsApp language code, so it is its own template
 * ("<name>_hinglish") registered under English ("en").
 *
 * Pure module (no Prisma) so it can be unit-tested and used by the CLI.
 */

export type WaLang = "en" | "hinglish" | "hi" | "pa";
export const WA_LANGS: WaLang[] = ["en", "hinglish", "hi", "pa"];

export type WaCategory = "UTILITY" | "MARKETING";

export type WaTemplateKey =
  | "missed_call"
  | "missed_lead"
  | "quote_followup"
  | "service_due"
  | "winback"
  | "review_request"
  | "owner_brief"
  | "owner_weekly"
  | "owner_new_message"
  | "consent_request"
  | "offer"
  | "owner_approval"
  | "feedback_request"
  | "birthday_offer"
  | "owner_monthly_report"
  | "reservation_confirm"
  | "manager_welcome"
  | "offer_image"
  | "offer_video"
  | "owner_review_reply"
  | "delivery_payment"
  | "delivery_update"
  | "owner_delivery_alert";

/** A template whose header is a photo or video (the file link is given at send time). */
export type WaHeader = "IMAGE" | "VIDEO";

type Def = {
  key: WaTemplateKey;
  category: WaCategory;
  audience: "customer" | "owner";
  /** What the {{n}} variables are, in order. */
  vars: string[];
  /** Example values for Meta review, in order. */
  examples: Partial<Record<WaLang, string[]>> & { en: string[] };
  bodies: Partial<Record<WaLang, string>>;
  /**
   * Languages that exist on Meta but must not be sent: Meta filed them under
   * MARKETING although we asked for UTILITY, so they get held back (131049).
   * resolveLang() skips them and the message goes in English.
   */
  noSend?: WaLang[];
  /** Photo/video header shown above the body (offer_image / offer_video). */
  header?: WaHeader;
};

const BOOK_EX = "You can book here: https://cal.com/glow-salon";
// Example values must belong to one made-up business (bug B19: "Maple HVAC" with a salon link).
const BOOK_EX_HVAC = "You can book here: https://cal.com/maple-hvac";

export const WA_TEMPLATE_DEFS: Def[] = [
  {
    key: "missed_call",
    category: "UTILITY",
    audience: "customer",
    vars: ["customer first name", "business name", "next step (booking link or 'reply here')"],
    examples: {
      en: ["Priya", "Glow Salon", BOOK_EX],
      hinglish: ["Priya", "Glow Salon", "Aap yahan booking kar sakte hain: https://cal.com/glow-salon"],
      hi: ["प्रिया", "Glow Salon", "आप यहाँ बुकिंग कर सकते हैं: https://cal.com/glow-salon"],
      pa: ["ਪ੍ਰਿਆ", "Glow Salon", "ਤੁਸੀਂ ਇੱਥੇ ਬੁਕਿੰਗ ਕਰ ਸਕਦੇ ਹੋ: https://cal.com/glow-salon"],
    },
    bodies: {
      en: "Hi {{1}}, this is {{2}}. Sorry we missed your call. {{3}} We will get back to you soon.",
      hinglish: "Namaste {{1}}, {{2}} se baat kar rahe hain. Maaf kijiye, hum aapki call nahi utha paaye. {{3}} Hum jaldi aapse sampark karenge.",
      hi: "नमस्ते {{1}}, यह {{2}} है। माफ़ कीजिए, हम आपकी कॉल नहीं उठा पाए। {{3}} हम जल्द ही आपसे संपर्क करेंगे।",
      pa: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ {{1}}, ਇਹ {{2}} ਹੈ। ਮਾਫ਼ ਕਰਨਾ, ਅਸੀਂ ਤੁਹਾਡੀ ਕਾਲ ਨਹੀਂ ਚੁੱਕ ਸਕੇ। {{3}} ਅਸੀਂ ਜਲਦੀ ਤੁਹਾਡੇ ਨਾਲ ਸੰਪਰਕ ਕਰਾਂਗੇ।",
    },
  },
  {
    key: "missed_lead",
    category: "UTILITY",
    audience: "customer",
    vars: ["customer first name", "business name", "next step"],
    examples: { en: ["Daniel", "Maple HVAC", BOOK_EX_HVAC] },
    bodies: {
      en: "Hi {{1}}, this is {{2}}. Sorry we could not help when you called. Do you still need a hand? {{3}} Thank you!",
      hinglish: "Namaste {{1}}, {{2}} se. Maaf kijiye, jab aapne call kiya tab hum madad nahi kar paaye. Kya aapko abhi bhi madad chahiye? {{3}} Dhanyavaad!",
      hi: "नमस्ते {{1}}, यह {{2}} है। माफ़ कीजिए, जब आपने कॉल किया तब हम मदद नहीं कर पाए। क्या आपको अभी भी मदद चाहिए? {{3}} धन्यवाद!",
      pa: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ {{1}}, ਇਹ {{2}} ਹੈ। ਮਾਫ਼ ਕਰਨਾ, ਜਦੋਂ ਤੁਸੀਂ ਕਾਲ ਕੀਤੀ ਤਾਂ ਅਸੀਂ ਮਦਦ ਨਹੀਂ ਕਰ ਸਕੇ। ਕੀ ਤੁਹਾਨੂੰ ਹਾਲੇ ਵੀ ਮਦਦ ਚਾਹੀਦੀ ਹੈ? {{3}} ਧੰਨਵਾਦ!",
    },
  },
  {
    key: "quote_followup",
    category: "UTILITY",
    audience: "customer",
    vars: ["customer first name", "business name", "next step"],
    examples: { en: ["Daniel", "Maple HVAC", BOOK_EX_HVAC] },
    bodies: {
      en: "Hi {{1}}, this is {{2}} following up on the quote we sent you. Any questions, or shall we lock in a date? {{3}} Thank you!",
      hinglish: "Namaste {{1}}, {{2}} se, humne jo quote bheja tha uske baare mein puchna tha. Koi sawaal hai, ya date fix kar dein? {{3}} Dhanyavaad!",
      hi: "नमस्ते {{1}}, {{2}} की ओर से, हमने जो कोटेशन भेजा था उसके बारे में पूछना था। कोई सवाल है, या तारीख तय कर दें? {{3}} धन्यवाद!",
      pa: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ {{1}}, {{2}} ਵੱਲੋਂ, ਅਸੀਂ ਜੋ ਕੋਟੇਸ਼ਨ ਭੇਜੀ ਸੀ ਉਸ ਬਾਰੇ ਪੁੱਛਣਾ ਸੀ। ਕੋਈ ਸਵਾਲ ਹੈ, ਜਾਂ ਤਾਰੀਖ਼ ਪੱਕੀ ਕਰ ਦੇਈਏ? {{3}} ਧੰਨਵਾਦ!",
    },
  },
  {
    key: "service_due",
    category: "MARKETING",
    audience: "customer",
    vars: ["customer first name", "business name", "next step"],
    examples: { en: ["Priya", "Glow Salon", BOOK_EX] },
    bodies: {
      en: "Hi {{1}}, a friendly reminder from {{2}}: you are due for your next service. {{3}} Reply STOP to stop these messages.",
      hinglish: "Namaste {{1}}, {{2}} ki taraf se yaad dilana tha ki aapki agli service ka time ho gaya hai. {{3}} Ye messages band karne ke liye STOP likhein.",
      hi: "नमस्ते {{1}}, {{2}} की ओर से याद दिलाना था कि आपकी अगली सर्विस का समय हो गया है। {{3}} ये मैसेज बंद करने के लिए STOP लिखें।",
      pa: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ {{1}}, {{2}} ਵੱਲੋਂ ਯਾਦ ਕਰਵਾਉਣਾ ਸੀ ਕਿ ਤੁਹਾਡੀ ਅਗਲੀ ਸਰਵਿਸ ਦਾ ਸਮਾਂ ਹੋ ਗਿਆ ਹੈ। {{3}} ਇਹ ਮੈਸੇਜ ਬੰਦ ਕਰਨ ਲਈ STOP ਲਿਖੋ।",
    },
  },
  {
    key: "winback",
    category: "MARKETING",
    audience: "customer",
    vars: ["customer first name", "business name", "next step"],
    examples: { en: ["Priya", "Glow Salon", BOOK_EX] },
    bodies: {
      en: "Hi {{1}}, it has been a while since we saw you at {{2}} and we would love to welcome you back. {{3}} Reply STOP to stop these messages.",
      hinglish: "Namaste {{1}}, kaafi time ho gaya aap {{2}} nahi aaye, hum aapka phir se swagat karna chahenge. {{3}} Ye messages band karne ke liye STOP likhein.",
      hi: "नमस्ते {{1}}, काफ़ी समय हो गया आप {{2}} नहीं आए, हम फिर से आपका स्वागत करना चाहेंगे। {{3}} ये मैसेज बंद करने के लिए STOP लिखें।",
      pa: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ {{1}}, ਕਾਫ਼ੀ ਸਮਾਂ ਹੋ ਗਿਆ ਤੁਸੀਂ {{2}} ਨਹੀਂ ਆਏ, ਅਸੀਂ ਫਿਰ ਤੋਂ ਤੁਹਾਡਾ ਸਵਾਗਤ ਕਰਨਾ ਚਾਹਾਂਗੇ। {{3}} ਇਹ ਮੈਸੇਜ ਬੰਦ ਕਰਨ ਲਈ STOP ਲਿਖੋ।",
    },
  },
  {
    key: "review_request",
    category: "MARKETING",
    audience: "customer",
    vars: ["customer first name", "business name", "Google review link"],
    examples: { en: ["Priya", "Glow Salon", "https://g.page/r/glow-salon/review"] },
    // Every customer text ends with how to stop them (bug B12). These are
    // new bodies, so they go to Meta under new "_v2" names (see NAME_OVERRIDES);
    // until Meta approves them the old names are used (LEGACY_NAMES).
    bodies: {
      en: "Hi {{1}}, thank you for choosing {{2}}! If you were happy with our service, please leave us a quick Google review: {{3}} Reply STOP to stop these messages.",
      hinglish: "Namaste {{1}}, {{2}} ko chunne ke liye dhanyavaad! Agar aapko hamari service achhi lagi, toh please ek chhota sa Google review de dijiye: {{3}} Ye messages band karne ke liye STOP likhein.",
      hi: "नमस्ते {{1}}, {{2}} को चुनने के लिए धन्यवाद! अगर आपको हमारी सेवा अच्छी लगी, तो कृपया एक छोटा सा Google review दीजिए: {{3}} ये मैसेज बंद करने के लिए STOP लिखें।",
      pa: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ {{1}}, {{2}} ਨੂੰ ਚੁਣਨ ਲਈ ਧੰਨਵਾਦ! ਜੇ ਤੁਹਾਨੂੰ ਸਾਡੀ ਸੇਵਾ ਚੰਗੀ ਲੱਗੀ, ਤਾਂ ਕਿਰਪਾ ਕਰਕੇ ਇੱਕ ਛੋਟਾ ਜਿਹਾ Google review ਦਿਓ: {{3}} ਇਹ ਮੈਸੇਜ ਬੰਦ ਕਰਨ ਲਈ STOP ਲਿਖੋ।",
    },
  },
  // ── Onboarding flow (Nov 2026): consent request + manager offers ──────
  {
    // Sent once to a customer the staff added ("add Rahul 98…") or imported.
    // They were asked in person first; this is the written YES/NO record.
    key: "consent_request",
    category: "UTILITY",
    audience: "customer",
    vars: ["customer first name", "business name"],
    examples: {
      en: ["Priya", "Glow Salon"],
      hinglish: ["Priya", "Glow Salon"],
      hi: ["प्रिया", "Glow Salon"],
      pa: ["ਪ੍ਰਿਆ", "Glow Salon"],
    },
    bodies: {
      en: "Hi {{1}}, {{2}} would like to send you offers and updates on WhatsApp. Reply YES to join, or NO if you do not want them. Thank you!",
      hinglish: "Namaste {{1}}, {{2}} aapko WhatsApp pe offers aur updates bhejna chahta hai. Judne ke liye YES likhein, nahi chahiye toh NO likhein. Dhanyavaad!",
      hi: "नमस्ते {{1}}, {{2}} आपको WhatsApp पर ऑफ़र और अपडेट भेजना चाहता है। जुड़ने के लिए YES लिखें, नहीं चाहिए तो NO लिखें। धन्यवाद!",
      pa: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ {{1}}, {{2}} ਤੁਹਾਨੂੰ WhatsApp ਤੇ ਆਫ਼ਰ ਅਤੇ ਅੱਪਡੇਟ ਭੇਜਣਾ ਚਾਹੁੰਦਾ ਹੈ। ਜੁੜਨ ਲਈ YES ਲਿਖੋ, ਨਹੀਂ ਚਾਹੀਦੇ ਤਾਂ NO ਲਿਖੋ। ਧੰਨਵਾਦ!",
    },
  },
  {
    // A manager's offer, after the owner approved it (or it was inside the limits).
    key: "offer",
    category: "MARKETING",
    audience: "customer",
    vars: ["customer first name", "business name", "the offer"],
    examples: {
      en: ["Priya", "Glow Salon", "20% off any hair spa this week, show this message at the counter."],
      hinglish: ["Priya", "Glow Salon", "Is hafte hair spa pe 20% off, counter pe ye message dikhayein."],
      hi: ["प्रिया", "Glow Salon", "इस हफ़्ते हेयर स्पा पर 20% छूट, काउंटर पर यह मैसेज दिखाएँ।"],
      pa: ["ਪ੍ਰਿਆ", "Glow Salon", "ਇਸ ਹਫ਼ਤੇ ਹੇਅਰ ਸਪਾ ਤੇ 20% ਛੋਟ, ਕਾਊਂਟਰ ਤੇ ਇਹ ਮੈਸੇਜ ਦਿਖਾਓ।"],
    },
    bodies: {
      en: "Hi {{1}}, a special offer from {{2}}: {{3}} Reply STOP to stop these messages.",
      hinglish: "Namaste {{1}}, {{2}} ki taraf se aapke liye ek khaas offer: {{3}} Ye messages band karne ke liye STOP likhein.",
      hi: "नमस्ते {{1}}, {{2}} की ओर से आपके लिए एक ख़ास ऑफ़र: {{3}} ये मैसेज बंद करने के लिए STOP लिखें।",
      pa: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ {{1}}, {{2}} ਵੱਲੋਂ ਤੁਹਾਡੇ ਲਈ ਇੱਕ ਖ਼ਾਸ ਆਫ਼ਰ: {{3}} ਇਹ ਮੈਸੇਜ ਬੰਦ ਕਰਨ ਲਈ STOP ਲਿਖੋ।",
    },
  },
  // ── Restaurant Bundle (Nov 2026): feedback loop + birthday offer ─────
  {
    // 1–2 hours after the bill. The reply (1–5) decides what happens next:
    // 4–5 get the Google/Zomato review link, 1–3 alert the owner privately.
    key: "feedback_request",
    category: "UTILITY",
    audience: "customer",
    vars: ["customer first name", "business name"],
    examples: {
      en: ["Priya", "UJOY Bubble Tea"],
      hinglish: ["Priya", "UJOY Bubble Tea"],
      hi: ["प्रिया", "UJOY Bubble Tea"],
      pa: ["ਪ੍ਰਿਆ", "UJOY Bubble Tea"],
    },
    bodies: {
      en: "Hi {{1}}, thank you for your order at {{2}} today! How was it? Reply with a number from 1 (bad) to 5 (great). Reply STOP to stop these messages.",
      hinglish: "Namaste {{1}}, aaj {{2}} se order karne ke liye dhanyavaad! Kaisa laga? 1 (bura) se 5 (bahut badhiya) tak number likh kar reply karein. Ye messages band karne ke liye STOP likhein.",
      hi: "नमस्ते {{1}}, आज {{2}} से ऑर्डर करने के लिए धन्यवाद! कैसा लगा? 1 (बुरा) से 5 (बहुत बढ़िया) तक नंबर लिखकर जवाब दें। ये मैसेज बंद करने के लिए STOP लिखें।",
      pa: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ {{1}}, ਅੱਜ {{2}} ਤੋਂ ਆਰਡਰ ਕਰਨ ਲਈ ਧੰਨਵਾਦ! ਕਿਵੇਂ ਲੱਗਿਆ? 1 (ਮਾੜਾ) ਤੋਂ 5 (ਬਹੁਤ ਵਧੀਆ) ਤੱਕ ਨੰਬਰ ਲਿਖ ਕੇ ਜਵਾਬ ਦਿਓ। ਇਹ ਮੈਸੇਜ ਬੰਦ ਕਰਨ ਲਈ STOP ਲਿਖੋ।",
    },
  },
  {
    // 7 days before the birthday the customer sent us ("BDAY 12/05").
    key: "birthday_offer",
    category: "MARKETING",
    audience: "customer",
    vars: ["customer first name", "business name", "the birthday treat"],
    examples: {
      en: ["Priya", "UJOY Bubble Tea", "a free dessert with any order this week"],
      hinglish: ["Priya", "UJOY Bubble Tea", "is hafte kisi bhi order ke saath free dessert"],
      hi: ["प्रिया", "UJOY Bubble Tea", "इस हफ़्ते किसी भी ऑर्डर के साथ मुफ़्त डेज़र्ट"],
      pa: ["ਪ੍ਰਿਆ", "UJOY Bubble Tea", "ਇਸ ਹਫ਼ਤੇ ਕਿਸੇ ਵੀ ਆਰਡਰ ਨਾਲ ਮੁਫ਼ਤ ਡੈਜ਼ਰਟ"],
    },
    bodies: {
      en: "Hi {{1}}, your birthday is coming up! {{2}} has a treat for you: {{3}}. Show this message at the counter. Reply STOP to stop these messages.",
      hinglish: "Namaste {{1}}, aapka birthday aa raha hai! {{2}} ki taraf se aapke liye treat: {{3}}. Counter pe ye message dikhayein. Ye messages band karne ke liye STOP likhein.",
      hi: "नमस्ते {{1}}, आपका जन्मदिन आने वाला है! {{2}} की ओर से आपके लिए तोहफ़ा: {{3}}। काउंटर पर यह मैसेज दिखाएँ। ये मैसेज बंद करने के लिए STOP लिखें।",
      pa: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ {{1}}, ਤੁਹਾਡਾ ਜਨਮਦਿਨ ਆ ਰਿਹਾ ਹੈ! {{2}} ਵੱਲੋਂ ਤੁਹਾਡੇ ਲਈ ਤੋਹਫ਼ਾ: {{3}}। ਕਾਊਂਟਰ ਤੇ ਇਹ ਮੈਸੇਜ ਦਿਖਾਓ। ਇਹ ਮੈਸੇਜ ਬੰਦ ਕਰਨ ਲਈ STOP ਲਿਖੋ।",
    },
  },
  {
    // After the AI receptionist books a table or takes a takeaway order on a call.
    key: "reservation_confirm",
    category: "UTILITY",
    audience: "customer",
    vars: ["customer first name", "business name", "what was booked, with day and time"],
    examples: {
      en: ["Priya", "UJOY Bubble Tea", "a table for 4 on Sat 28 Nov at 9:00 pm"],
      hinglish: ["Priya", "UJOY Bubble Tea", "Sat 28 Nov raat 9:00 baje 4 logon ki table"],
      hi: ["प्रिया", "UJOY Bubble Tea", "शनि 28 नवंबर रात 9:00 बजे 4 लोगों की टेबल"],
      pa: ["ਪ੍ਰਿਆ", "UJOY Bubble Tea", "ਸ਼ਨੀ 28 ਨਵੰਬਰ ਰਾਤ 9:00 ਵਜੇ 4 ਲੋਕਾਂ ਦੀ ਟੇਬਲ"],
    },
    bodies: {
      en: "Hi {{1}}, {{2}} has confirmed {{3}}. To change or cancel, just reply to this message.",
      hinglish: "Namaste {{1}}, {{2}} ne confirm kar diya hai: {{3}}. Badalna ya cancel karna ho toh is message ka reply karein.",
      hi: "नमस्ते {{1}}, {{2}} ने पक्का कर दिया है: {{3}}। बदलना या रद्द करना हो तो इस मैसेज का जवाब दें।",
      pa: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ {{1}}, {{2}} ਨੇ ਪੱਕਾ ਕਰ ਦਿੱਤਾ ਹੈ: {{3}}। ਬਦਲਣਾ ਜਾਂ ਰੱਦ ਕਰਨਾ ਹੋਵੇ ਤਾਂ ਇਸ ਮੈਸੇਜ ਦਾ ਜਵਾਬ ਦਿਓ।",
    },
  },
  {
    // The same offer with the offer's photo above it (lib/offer-media.ts).
    key: "offer_image",
    header: "IMAGE",
    category: "MARKETING",
    audience: "customer",
    vars: ["customer first name", "business name", "the offer"],
    examples: {
      en: ["Priya", "Glow Salon", "20% off any hair spa this week, show this message at the counter."],
      hinglish: ["Priya", "Glow Salon", "Is hafte hair spa pe 20% off, counter pe ye message dikhayein."],
      hi: ["प्रिया", "Glow Salon", "इस हफ़्ते हेयर स्पा पर 20% छूट, काउंटर पर यह मैसेज दिखाएँ।"],
      pa: ["ਪ੍ਰਿਆ", "Glow Salon", "ਇਸ ਹਫ਼ਤੇ ਹੇਅਰ ਸਪਾ ਤੇ 20% ਛੋਟ, ਕਾਊਂਟਰ ਤੇ ਇਹ ਮੈਸੇਜ ਦਿਖਾਓ।"],
    },
    bodies: {
      en: "Hi {{1}}, a special offer from {{2}}: {{3}} Reply STOP to stop these messages.",
      hinglish: "Namaste {{1}}, {{2}} ki taraf se aapke liye ek khaas offer: {{3}} Ye messages band karne ke liye STOP likhein.",
      hi: "नमस्ते {{1}}, {{2}} की ओर से आपके लिए एक ख़ास ऑफ़र: {{3}} ये मैसेज बंद करने के लिए STOP लिखें।",
      pa: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ {{1}}, {{2}} ਵੱਲੋਂ ਤੁਹਾਡੇ ਲਈ ਇੱਕ ਖ਼ਾਸ ਆਫ਼ਰ: {{3}} ਇਹ ਮੈਸੇਜ ਬੰਦ ਕਰਨ ਲਈ STOP ਲਿਖੋ।",
    },
  },
  {
    // The same offer with its video above it (made in Ad Video Studio or uploaded).
    key: "offer_video",
    header: "VIDEO",
    category: "MARKETING",
    audience: "customer",
    vars: ["customer first name", "business name", "the offer"],
    examples: {
      en: ["Priya", "Glow Salon", "20% off any hair spa this week, show this message at the counter."],
      hinglish: ["Priya", "Glow Salon", "Is hafte hair spa pe 20% off, counter pe ye message dikhayein."],
      hi: ["प्रिया", "Glow Salon", "इस हफ़्ते हेयर स्पा पर 20% छूट, काउंटर पर यह मैसेज दिखाएँ।"],
      pa: ["ਪ੍ਰਿਆ", "Glow Salon", "ਇਸ ਹਫ਼ਤੇ ਹੇਅਰ ਸਪਾ ਤੇ 20% ਛੋਟ, ਕਾਊਂਟਰ ਤੇ ਇਹ ਮੈਸੇਜ ਦਿਖਾਓ।"],
    },
    bodies: {
      en: "Hi {{1}}, a special offer from {{2}}: {{3}} Reply STOP to stop these messages.",
      hinglish: "Namaste {{1}}, {{2}} ki taraf se aapke liye ek khaas offer: {{3}} Ye messages band karne ke liye STOP likhein.",
      hi: "नमस्ते {{1}}, {{2}} की ओर से आपके लिए एक ख़ास ऑफ़र: {{3}} ये मैसेज बंद करने के लिए STOP लिखें।",
      pa: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ {{1}}, {{2}} ਵੱਲੋਂ ਤੁਹਾਡੇ ਲਈ ਇੱਕ ਖ਼ਾਸ ਆਫ਼ਰ: {{3}} ਇਹ ਮੈਸੇਜ ਬੰਦ ਕਰਨ ਲਈ STOP ਲਿਖੋ।",
    },
  },
  // ── To the business owner ─────────────────────────────────────────────
  {
    // 1st of the month: what Loopdesk brought in last month (lib/monthly-report.ts).
    key: "owner_monthly_report",
    category: "UTILITY",
    audience: "owner",
    vars: ["business name", "month", "the month's results on one line"],
    examples: { en: ["UJOY Bubble Tea", "Nov 2026", "Loopdesk brought in Rs 18,400 · 12 win-backs Rs 6,200 · 9 referred customers Rs 4,100 · 640 bills, Rs 2,10,000 total"] },
    bodies: {
      en: "Your {{1}} report for {{2}}: {{3}}. Open Loopdesk AI → Report for the details.",
      hinglish: "Aapki {{1}} ki {{2}} ki report: {{3}}. Poori detail ke liye Loopdesk AI → Report kholein.",
    },
  },
  {
    key: "owner_brief",
    category: "UTILITY",
    audience: "owner",
    vars: ["business name", "weekday", "today's numbered plan on one line"],
    examples: { en: ["Glow Salon", "Tue", "1) Call back Daniel R. (missed call yesterday) 2) Win back 6 quiet customers"] },
    bodies: {
      en: "Good morning! Here is today's plan for {{1}} ({{2}}): {{3}} Reply with the item numbers, ALL or SKIP.",
      hinglish: "Aaj ka plan, {{1}} ({{2}}): {{3}} Jo karna hai uske number likhiye, ya ALL / SKIP.",
    },
    // Meta approved loopdesk_owner_brief_hinglish as MARKETING (bug B12), so it
    // is never sent. Bug 10 Dec 2026 (brief in English, rest of the chat in
    // Hinglish): a plainer Hinglish body goes to Meta as owner_brief_v2_hinglish
    // (NAME_OVERRIDES). Until Meta approves it, sends fall back to English.
  },
  {
    key: "owner_weekly",
    category: "UTILITY",
    audience: "owner",
    vars: ["business name", "this week's summary on one line"],
    examples: { en: ["Glow Salon", "I took 12 actions: won back 6 customers, asked 4 for reviews. 3 customers came back, about ₹4,500."] },
    bodies: {
      en: "Your weekly Growth Manager report for {{1}}: {{2}} Reply here if you have any questions.",
      hinglish: "Namaste! {{1}} ki weekly Growth Manager report: {{2}} Koi sawaal ho toh yahan reply karein.",
      hi: "नमस्ते! {{1}} की साप्ताहिक Growth Manager रिपोर्ट: {{2}} कोई सवाल हो तो यहाँ जवाब दें।",
      pa: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ! {{1}} ਦੀ ਹਫ਼ਤਾਵਾਰੀ Growth Manager ਰਿਪੋਰਟ: {{2}} ਕੋਈ ਸਵਾਲ ਹੋਵੇ ਤਾਂ ਇੱਥੇ ਜਵਾਬ ਦਿਓ।",
    },
    // Meta filed the Hindi version as MARKETING (17 Nov 2026), so it would be
    // rate-limited like a promotion (131049). Hindi owners get Hinglish.
    noSend: ["hi"],
  },
  {
    key: "owner_new_message",
    category: "UTILITY",
    audience: "owner",
    vars: ["business name", "customer name and number", "their message"],
    examples: { en: ["Glow Salon", "Priya (+91 98765 43210)", "Can I come at 5 today?"] },
    bodies: {
      en: "New customer message for {{1}} from {{2}}: {{3}} Open your inbox to reply.",
      hinglish: "Naya customer message {{1}} ke liye, {{2}} se: {{3}} Reply karne ke liye apna inbox kholein.",
      hi: "नया ग्राहक मैसेज {{1}} के लिए, {{2}} से: {{3}} जवाब देने के लिए अपना इनबॉक्स खोलें।",
      pa: "ਨਵਾਂ ਗਾਹਕ ਮੈਸੇਜ {{1}} ਲਈ, {{2}} ਵੱਲੋਂ: {{3}} ਜਵਾਬ ਦੇਣ ਲਈ ਆਪਣਾ ਇਨਬਾਕਸ ਖੋਲ੍ਹੋ।",
    },
    // Meta filed the Punjabi version as MARKETING (17 Nov 2026). A new-message
    // alert must not be held back, so Punjabi owners get Hinglish.
    noSend: ["pa"],
  },
  {
    // A manager's offer is above the owner's limits (lib/offers.ts).
    key: "owner_approval",
    category: "UTILITY",
    audience: "owner",
    vars: ["business name", "who wrote it", "how many customers", "the offer", "approval number"],
    examples: { en: ["Glow Salon", "Simran", "120", "20% off any hair spa this week.", "7"] },
    bodies: {
      en: "Approval needed for {{1}}: {{2}} wants to send an offer to {{3}} customers. Offer: {{4}} Reply APPROVE {{5}} or REJECT {{5}} on this chat.",
      hinglish: "Approval chahiye, {{1}}: {{2}} {{3}} customers ko offer bhejna chahte hain. Offer: {{4}} Is chat pe APPROVE {{5}} ya REJECT {{5}} likhein.",
    },
  },
  {
    // Owner's WhatsApp assistant: a new Google review with the AI's reply, waiting for the owner (lib/owner-assistant).
    key: "owner_review_reply",
    category: "UTILITY",
    audience: "owner",
    vars: ["business name", "stars", "reviewer", "the review", "suggested reply", "ask number"],
    examples: { en: ["Glow Salon", "5", "Priya", "Loved my hair spa, very relaxing.", "Thank you Priya! So happy you loved the hair spa. See you again soon.", "3"] },
    bodies: {
      en: "New {{2}}-star Google review for {{1}} from {{3}}: {{4}} Suggested reply: {{5}} Reply YES {{6}} to post it, CHANGE {{6}} with your changes, or NO {{6}} to skip.",
      hinglish: "Naya {{2}}-star Google review aaya hai, {{1}} ke liye, {{3}} se: {{4}} AI ka jawab: {{5}} Post karne ke liye HAAN {{6}} likhein, badalna ho to BADLO {{6}} ke baad apni baat, aur chhodna ho to NA {{6}} likhein.",
    },
  },
  {
    // Dashboard → Team: a new manager is told how to add customers from WhatsApp (testing bug 6).
    key: "manager_welcome",
    category: "UTILITY",
    audience: "owner",
    vars: ["manager first name", "business name", "dashboard login link"],
    examples: { en: ["Rahul", "Glow Salon", "https://portal.loopdeskai.com/login"] },
    bodies: {
      en: "Hi {{1}}, you have been added as a manager of {{2}}. To add a customer, send on this chat: add, then the name and mobile, for example add Priya 9876543210. Dashboard login: {{3}} Reply here if you need help.",
      hinglish: "Namaste {{1}}, aapko {{2}} ka manager banaya gaya hai. Customer jodne ke liye is chat pe add ke baad naam aur mobile bhejein, jaise add Priya 9876543210. Dashboard login: {{3}} Madad chahiye to yahin reply karein.",
    },
  },
  // ── Loopdesk Delivery (Dec 2026, lib/delivery/) ───────────────────────
  {
    // Prepaid only: the order goes to the kitchen once this link is paid.
    key: "delivery_payment",
    category: "UTILITY",
    audience: "customer",
    vars: ["customer first name", "business name", "order number", "amount with delivery", "payment link"],
    examples: {
      en: ["Priya", "Tigers Kitchen", "12", "Rs 640 (food Rs 600 + delivery Rs 40)", "https://rzp.io/l/abc123"],
      hinglish: ["Priya", "Tigers Kitchen", "12", "Rs 640 (khana Rs 600 + delivery Rs 40)", "https://rzp.io/l/abc123"],
      hi: ["प्रिया", "Tigers Kitchen", "12", "Rs 640 (खाना Rs 600 + डिलीवरी Rs 40)", "https://rzp.io/l/abc123"],
      pa: ["ਪ੍ਰਿਆ", "Tigers Kitchen", "12", "Rs 640 (ਖਾਣਾ Rs 600 + ਡਿਲੀਵਰੀ Rs 40)", "https://rzp.io/l/abc123"],
    },
    bodies: {
      en: "Hi {{1}}, thank you for your delivery order with {{2}}. Order #{{3}}, total {{4}}. Please pay here to confirm: {{5}} Your order goes to the kitchen once the payment is done.",
      hinglish: "Namaste {{1}}, {{2}} se delivery order ke liye shukriya. Order #{{3}}, total {{4}}. Order confirm karne ke liye yahan payment karein: {{5}} Payment hote hi order kitchen mein chala jaayega.",
      hi: "नमस्ते {{1}}, {{2}} से डिलीवरी ऑर्डर के लिए धन्यवाद। ऑर्डर #{{3}}, कुल {{4}}। ऑर्डर पक्का करने के लिए यहाँ पेमेंट करें: {{5}} पेमेंट होते ही ऑर्डर किचन में चला जाएगा।",
      pa: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ {{1}}, {{2}} ਤੋਂ ਡਿਲੀਵਰੀ ਆਰਡਰ ਲਈ ਧੰਨਵਾਦ। ਆਰਡਰ #{{3}}, ਕੁੱਲ {{4}}। ਆਰਡਰ ਪੱਕਾ ਕਰਨ ਲਈ ਇੱਥੇ ਪੇਮੈਂਟ ਕਰੋ: {{5}} ਪੇਮੈਂਟ ਹੁੰਦੇ ਹੀ ਆਰਡਰ ਕਿਚਨ ਵਿੱਚ ਚਲਾ ਜਾਵੇਗਾ।",
    },
  },
  {
    // Rider assigned / on the way / delivered / cancelled.
    key: "delivery_update",
    category: "UTILITY",
    audience: "customer",
    vars: ["customer first name", "business name", "order number", "what happened (rider, tracking link)"],
    examples: {
      en: ["Priya", "Tigers Kitchen", "12", "Your order is on the way with Ramesh (+91 98765 43210). Track: https://porter.in/track/abc"],
      hinglish: ["Priya", "Tigers Kitchen", "12", "Aapka order raste mein hai, rider Ramesh (+91 98765 43210). Track karein: https://porter.in/track/abc"],
      hi: ["प्रिया", "Tigers Kitchen", "12", "आपका ऑर्डर रास्ते में है, राइडर रमेश (+91 98765 43210)। ट्रैक करें: https://porter.in/track/abc"],
      pa: ["ਪ੍ਰਿਆ", "Tigers Kitchen", "12", "ਤੁਹਾਡਾ ਆਰਡਰ ਰਸਤੇ ਵਿੱਚ ਹੈ, ਰਾਈਡਰ ਰਮੇਸ਼ (+91 98765 43210)। ਟ੍ਰੈਕ ਕਰੋ: https://porter.in/track/abc"],
    },
    bodies: {
      en: "Hi {{1}}, an update on your {{2}} order #{{3}}: {{4}} Reply here if you need anything.",
      hinglish: "Namaste {{1}}, aapke {{2}} order #{{3}} ki update: {{4}} Kuch chahiye toh yahin reply karein.",
      hi: "नमस्ते {{1}}, आपके {{2}} ऑर्डर #{{3}} की अपडेट: {{4}} कुछ चाहिए तो यहीं जवाब दें।",
      pa: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ {{1}}, ਤੁਹਾਡੇ {{2}} ਆਰਡਰ #{{3}} ਦੀ ਅਪਡੇਟ: {{4}} ਕੁਝ ਚਾਹੀਦਾ ਹੋਵੇ ਤਾਂ ਇੱਥੇ ਜਵਾਬ ਦਿਓ।",
    },
  },
  {
    // A rider couldn't be booked / the partner cancelled: the owner must act.
    key: "owner_delivery_alert",
    category: "UTILITY",
    audience: "owner",
    vars: ["business name", "order number", "what went wrong"],
    examples: { en: ["Tigers Kitchen", "12", "Porter found no rider nearby. The customer has paid Rs 640."] },
    bodies: {
      en: "Delivery alert for {{1}}, order #{{2}}: {{3}} Open Loopdesk AI → Delivery to book again or cancel and refund.",
      hinglish: "Delivery alert, {{1}}, order #{{2}}: {{3}} Dobara book karne ya cancel karke refund karne ke liye Loopdesk AI → Delivery kholein.",
    },
  },
];

export const templatePrefix = () => (process.env.WHATSAPP_TEMPLATE_PREFIX || "loopdesk").toLowerCase().replace(/[^a-z0-9_]/g, "_");

/**
 * Names already taken on Meta by an older template with a different body.
 * "loopdesk_winback" (English) was created by hand in Nov 2026 with 2
 * variables; ours has 3, so sending under that name fails. Meta won't let a
 * name be reused for weeks after deleting it, so English uses a new name.
 * Other languages of winback keep "loopdesk_winback".
 */
const NAME_OVERRIDES: Partial<Record<`${WaTemplateKey}:${WaLang}`, string>> = {
  "winback:en": "winback_v2",
  // Hinglish morning plan, new body (the old name is MARKETING on Meta).
  "owner_brief:hinglish": "owner_brief_v2",
  // Review requests now end with the STOP line (bug B12) — new bodies, new names.
  "review_request:en": "review_request_v2",
  "review_request:hinglish": "review_request_v2",
  "review_request:hi": "review_request_v2",
  "review_request:pa": "review_request_v2",
};

/**
 * The name a template had before an override, still approved on Meta. Used
 * only while the new name is waiting for approval (Meta answers 132001
 * "template does not exist"), so sends keep working during the switch.
 */
const LEGACY_NAMES: Partial<Record<`${WaTemplateKey}:${WaLang}`, string>> = {
  "review_request:en": "review_request",
  "review_request:hinglish": "review_request",
  "review_request:hi": "review_request",
  "review_request:pa": "review_request",
};

const nameFrom = (base: string, lang: WaLang) => `${templatePrefix()}_${base}${lang === "hinglish" ? "_hinglish" : ""}`;

/** Meta template name: lowercase letters, digits, underscores. */
export function templateName(key: WaTemplateKey, lang: WaLang) {
  return nameFrom(NAME_OVERRIDES[`${key}:${lang}`] ?? key, lang);
}

/** The older approved name for this template, or null when there is none. */
export function legacyTemplateName(key: WaTemplateKey, lang: WaLang): string | null {
  const base = LEGACY_NAMES[`${key}:${lang}`];
  return base ? nameFrom(base, lang) : null;
}

/** WhatsApp language code for one of our languages. */
export function metaLanguage(lang: WaLang) {
  return lang === "hinglish" ? "en" : lang;
}

export function getDef(key: WaTemplateKey) {
  const d = WA_TEMPLATE_DEFS.find((t) => t.key === key);
  if (!d) throw new Error(`Unknown WhatsApp template ${key}`);
  return d;
}

/** The language to use: the asked one if this template has it, else Hinglish → English. */
export function resolveLang(key: WaTemplateKey, lang: string | null | undefined): WaLang {
  const d = getDef(key);
  const usable = (l: WaLang) => !!d.bodies[l] && !(d.noSend ?? []).includes(l);
  const want = (WA_LANGS as string[]).includes(lang ?? "") ? (lang as WaLang) : "en";
  if (usable(want)) return want;
  if (want !== "en" && usable("hinglish")) return "hinglish"; // hi/pa owners get Hinglish owner messages
  return "en";
}

/**
 * Makes a value safe for a template variable: no new lines / tabs / long
 * runs of spaces (Meta rejects the send otherwise), never empty, capped.
 */
export function sanitizeParam(v: string | null | undefined, max = 900) {
  const s = String(v ?? "").replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim();
  if (!s) return "-";
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

/** Fills a body with its values — what the customer actually sees (stored in the inbox). */
export function renderTemplate(key: WaTemplateKey, lang: WaLang, params: string[]) {
  const body = getDef(key).bodies[lang] ?? getDef(key).bodies.en!;
  return body.replace(/\{\{(\d+)\}\}/g, (_, n) => sanitizeParam(params[Number(n) - 1]));
}

/** "there" / "ji" when we don't know the customer's first name. */
export function fallbackName(lang: WaLang) {
  return lang === "en" ? "there" : lang === "hi" ? "जी" : lang === "pa" ? "ਜੀ" : "ji";
}

/** The {{3}} "next step" line: a booking link if the location has one, else "reply here". */
export function nextStep(lang: WaLang, bookingUrl?: string | null) {
  const url = bookingUrl?.trim();
  switch (lang) {
    case "hinglish": return url ? `Aap yahan booking kar sakte hain: ${url}` : "Is message ka reply karke bataiye aapko kya chahiye.";
    case "hi": return url ? `आप यहाँ बुकिंग कर सकते हैं: ${url}` : "इस मैसेज का जवाब देकर बताइए कि आपको क्या चाहिए।";
    case "pa": return url ? `ਤੁਸੀਂ ਇੱਥੇ ਬੁਕਿੰਗ ਕਰ ਸਕਦੇ ਹੋ: ${url}` : "ਇਸ ਮੈਸੇਜ ਦਾ ਜਵਾਬ ਦੇ ਕੇ ਦੱਸੋ ਕਿ ਤੁਹਾਨੂੰ ਕੀ ਚਾਹੀਦਾ ਹੈ।";
    default: return url ? `You can book here: ${url}` : "Just reply to this message with what you need.";
  }
}

export type MetaBodyComponent = { type: "BODY"; text: string; example: { body_text: string[][] } };
/** example.header_handle is filled in at submit time (Meta wants an uploaded sample file). */
export type MetaHeaderComponent = { type: "HEADER"; format: WaHeader; example?: { header_handle: string[] } };

/** Quick-reply buttons (tool templates: Wayne Ads alerts / previews). */
export type MetaButtonsComponent = { type: "BUTTONS"; buttons: { type: "QUICK_REPLY"; text: string }[] };

export type MetaTemplatePayload = {
  name: string;
  language: string;
  category: WaCategory;
  /** The body is always first; a media header or quick-reply buttons, if any, follow it. */
  components: [MetaBodyComponent, ...(MetaHeaderComponent | MetaButtonsComponent)[]];
  header?: WaHeader;
};

/** Every template × language, in the shape Meta's message_templates API takes. */
export function allMetaTemplates(): Array<MetaTemplatePayload & { key: WaTemplateKey; lang: WaLang }> {
  const out: Array<MetaTemplatePayload & { key: WaTemplateKey; lang: WaLang }> = [];
  for (const d of WA_TEMPLATE_DEFS) {
    for (const lang of WA_LANGS) {
      const text = d.bodies[lang];
      if (!text) continue;
      const example = (d.examples[lang] ?? d.examples.en).map((v) => sanitizeParam(v));
      out.push({
        key: d.key, lang, name: templateName(d.key, lang), language: metaLanguage(lang), category: d.category,
        components: d.header
          ? [{ type: "BODY", text, example: { body_text: [example] } }, { type: "HEADER", format: d.header }]
          : [{ type: "BODY", text, example: { body_text: [example] } }],
        ...(d.header ? { header: d.header } : {}),
      });
    }
  }
  return out;
}

/** Checks one body against Meta's structural rules. Returns problems (empty = fine). */
export function lintBody(text: string, varCount: number): string[] {
  const problems: string[] = [];
  const nums = [...text.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
  if (/^\s*\{\{\d+\}\}/.test(text)) problems.push("starts with a variable");
  if (/\{\{\d+\}\}\s*[.!?।]?\s*$/.test(text)) problems.push("ends with a variable");
  const expected = Array.from({ length: varCount }, (_, i) => i + 1);
  if (JSON.stringify([...new Set(nums)].sort((a, b) => a - b)) !== JSON.stringify(expected)) problems.push(`variables should be {{1}}..{{${varCount}}}`);
  if (text.length > 1024) problems.push("longer than 1024 characters");
  return problems;
}
