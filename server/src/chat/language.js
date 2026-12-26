const hindiWords =
  /\b(?:chahiye|chahie|chaiye|karo|karna|karenge|karun|kar|dikhao|batao|bataye|dhundo|dhoondo|mujhe|humko|hamare|mere|liye|chalega|bina|nahi|nahin|mat|rupaye|rupay|andar|wala|wali|waala|waali|hai|hain|haan|ha[an]ji|theek|kitna|kitne|milega|khana|khaana|kuch|hoga|dekhna|khilao|sasta|sasti|acha|accha|abhi|chalo|hatana|hatao|bhejo|rakhna|rakho|kam|zyada|pyaaz|pyaz|aaj|kya|khau|chuno)\b/i;

export function detectReplyLanguage(text = "") {
  return /\p{Script=Devanagari}/u.test(text) || hindiWords.test(text) ? "hinglish" : "en";
}

export const localize = (language, english, hinglish) =>
  language === "hinglish" ? hinglish : english;
