import { describe, it, expect } from "vitest";
import { krutiToUnicode, looksLikeUnicodeHindi, unicodeToKruti } from "../../apps/web/src/lib/kruti-dev";

const nfc = (text: string) => text.normalize("NFC");

/** Words typed in Kruti Dev 010 and the same words in Unicode, both ways. */
const pairs: [string, string][] = [
  ["Hkkjr", "भारत"],
  ["fgUnh", "हिन्दी"],
  ["jk\"Vª", "राष्ट्र"],
  ["jk\"Vªh;", "राष्ट्रीय"],
  ["dk;Z", "कार्य"],
  ["/keZ", "धर्म"],
  ["iwoZ", "पूर्व"],
  ["lw;Z", "सूर्य"],
  ["dhfrZ", "कीर्ति"],
  ["vk'khokZn", "आशीर्वाद"],
  ["fLFkfr", "स्थिति"],
  ["LFkku", "स्थान"],
  ["fo|ky;", "विद्यालय"],
  ["fo'okl", "विश्वास"],
  ["Kku", "ज्ञान"],
  ["{ks=", "क्षेत्र"],
  ["f'k{kk", "शिक्षा"],
  ["ijh{kk", "परीक्षा"],
  ["Jh", "श्री"],
  ["Øe", "क्रम"],
  ["izdk'k", "प्रकाश"],
  ["fiz;", "प्रिय"],
  ["xzkeh.k", "ग्रामीण"],
  ["mÙkj izns'k", "उत्तर प्रदेश"],
  ["cPpksa", "बच्चों"],
  ["esa", "में"],
  ["gSa", "हैं"],
  ["vkSj", "और"],
  ["dksbZ", "कोई"],
  ["Hkkstu", "भोजन"],
  ["fpfdRlk", "चिकित्सा"],
  ["ifjokj", "परिवार"],
  ["/kU;okn", "धन्यवाद"],
  ["Lokxr", "स्वागत"],
  ["Hkk\"kk", "भाषा"],
  ["lM+d", "सड़क"],
  ["i<+kbZ", "पढ़ाई"],
  ["Ýkal", "फ्रांस"],
  ["vkosnu i=", "आवेदन पत्र"],
  ["fnYyh] 2024", "दिल्ली, 2024"],
  ["esjk uke usgy gSA eS ,d Nk= gw¡A", "मेरा नाम नेहल है। मै एक छात्र हूँ।"],
];

describe("Kruti Dev 010 to Unicode", () => {
  for (const [kruti, unicode] of pairs) {
    it(`${kruti} → ${unicode}`, () => expect(krutiToUnicode(kruti)).toBe(nfc(unicode)));
  }

  it("moves the short i sign after the letters it was typed before, with any ं typed next to it", () => {
    expect(krutiToUnicode("fd;k")).toBe("किया");
    expect(krutiToUnicode("fLFkj")).toBe("स्थिर");
    expect(krutiToUnicode("f=")).toBe("त्रि");
    expect(krutiToUnicode("Çn")).toBe("दिं");
    expect(krutiToUnicode("f")).toBe("ि");
  });

  it("moves the reph before its letter and vowel signs; ± is the reph with ं", () => {
    expect(krutiToUnicode("deksZa")).toBe("कर्मों");
    expect(krutiToUnicode("vkÆFkd")).toBe("आर्थिक");
    expect(krutiToUnicode("Z")).toBe("र्");
  });

  it("joined letters and their half forms", () => {
    expect(krutiToUnicode("{")).toBe("क्ष्");
    expect(krutiToUnicode("|")).toBe("द्य");
    expect(krutiToUnicode("}")).toBe("द्व");
    expect(krutiToUnicode(")")).toBe("द्ध");
    expect(krutiToUnicode("J")).toBe("श्र");
    expect(krutiToUnicode("=")).toBe("त्र");
    expect(krutiToUnicode("Ø")).toBe("क्र");
    expect(krutiToUnicode("laLÑr")).toBe("संस्कृत");
    expect(krutiToUnicode("–f\"V")).toBe("दृष्टि");
    expect(krutiToUnicode("#i")).toBe("रुप");
    expect(krutiToUnicode(":i")).toBe("रूप");
    expect(krutiToUnicode("D")).toBe("क्");
    expect(krutiToUnicode("Dk")).toBe("क");
  });

  it("dots below (nukta) come right after their letter", () => {
    expect(krutiToUnicode("t+:jr")).toBe(nfc("ज़रूरत"));
    expect(krutiToUnicode("[+kcj")).toBe(nfc("ख़बर"));
    expect(krutiToUnicode("Q+ksu")).toBe(nfc("फ़ोन"));
  });

  it("numbers, danda, colon, visarga and punctuation", () => {
    expect(krutiToUnicode("ƒ„… å")).toBe("१२३ ०");
    expect(krutiToUnicode("gkA")).toBe("हा।");
    expect(krutiToUnicode("vr%")).toBe("अतः");
    expect(krutiToUnicode("le; % 10")).toBe("समय : 10");
    expect(krutiToUnicode("¼d½ ¾ -")).toBe("(क) = .");
    expect(krutiToUnicode("15 & 20")).toBe("15 - 20");
    expect(krutiToUnicode("ikap – ikap")).toBe("पांच - पांच");
    expect(krutiToUnicode("dkWyst")).toBe("कॉलेज");
  });

  it("keeps line breaks and spaces", () => {
    expect(krutiToUnicode("Hkkjr\r\nns'k\n\nfgUnh")).toBe("भारत\nदेश\n\nहिन्दी");
  });
});

describe("Unicode to Kruti Dev 010", () => {
  for (const [kruti, unicode] of pairs) {
    it(`${unicode} → ${kruti}`, () => expect(unicodeToKruti(unicode)).toBe(kruti));
  }

  it("puts the short i sign before its letters and the reph after its syllable", () => {
    expect(unicodeToKruti("किया")).toBe("fd;k");
    expect(unicodeToKruti("कर्मों")).toBe("deksZa");
    expect(unicodeToKruti("आर्थिक")).toBe("vkfFkZd");
  });

  it("writes a virama at the end of a word as ~ and letters joined below with z", () => {
    expect(unicodeToKruti("क्")).toBe("d~");
    expect(unicodeToKruti("बुद्धिमान्")).toBe("cqf)eku~");
    expect(unicodeToKruti("ब्रज")).toBe("czt");
    expect(unicodeToKruti("भ्रम")).toBe("Hkze");
  });

  it("precomposed letters with a dot below are written as letter + dot", () => {
    expect(unicodeToKruti("\u095B\u0930\u0942\u0930\u0924")).toBe("t+:jr");
    expect(unicodeToKruti("\u0921\u093C")).toBe("M+");
  });

  it("leaves English letters and digits as they are", () => {
    expect(unicodeToKruti("Hello 123")).toBe("Hello 123");
  });

  it("round trips through Kruti Dev", () => {
    const text = "भारत एक विशाल देश है। यहाँ की राष्ट्रीय भाषा हिन्दी है, और शिक्षा का स्तर बढ़ रहा है।";
    expect(krutiToUnicode(unicodeToKruti(text))).toBe(nfc(text));
  });
});

describe("direction hint", () => {
  it("tells Unicode Hindi from Kruti Dev text", () => {
    expect(looksLikeUnicodeHindi("भारत")).toBe(true);
    expect(looksLikeUnicodeHindi("Hkkjr")).toBe(false);
    expect(looksLikeUnicodeHindi("")).toBe(false);
  });
});
