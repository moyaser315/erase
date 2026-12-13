import { describe, expect, it } from "vitest";
import {
  cleanText,
  collapseWhitespace,
  countLetters,
  labelTokens,
  langClass,
  looksArabizi,
  normalizeArabic,
  STOPWORDS,
  unescapeEntities,
} from "../../src/text.ts";

describe("unescapeEntities", () => {
  it("unescapes the three entities X uses, in one pass", () => {
    expect(unescapeEntities("a &amp; b &lt;3 &gt; c")).toBe("a & b <3 > c");
    expect(unescapeEntities("&amp;lt;")).toBe("&lt;");
    expect(unescapeEntities("&quot;kept&quot; &#39;")).toBe("&quot;kept&quot; &#39;");
  });
});

describe("collapseWhitespace", () => {
  it("uses Python's whitespace set", () => {
    expect(collapseWhitespace("  a \n\t b c　d\u0085e  ")).toBe("a b c d e");
    // U+FEFF is not whitespace in Python (it is in JS \s).
    expect(collapseWhitespace("﻿a")).toBe("﻿a");
    // U+001F is whitespace in Python (not in JS \s).
    expect(collapseWhitespace("a\u001fb")).toBe("a b");
  });
});

describe("cleanText", () => {
  it("removes URLs and collapses whitespace in posts", () => {
    expect(cleanText("Shipping my first Rust crate today &amp; loving it #rustlang https://t.co/AbC123", "post")).toBe(
      "Shipping my first Rust crate today & loving it #rustlang",
    );
    expect(cleanText("see http://example.com/x?y=1 and https://t.co/a\nok", "post")).toBe("see and ok");
  });

  it("strips the repost prefix only for reposts", () => {
    expect(cleanText("RT @rustlang: Rust 2.0 is here &gt; read https://t.co/xyz…", "repost")).toBe("Rust 2.0 is here > read");
    expect(cleanText("RT @rustlang: hi", "post")).toBe("RT @rustlang: hi");
  });

  it("strips the leading run of mentions only for replies", () => {
    expect(cleanText("@friend_1 @other thanks for the help! https://t.co/qq", "reply")).toBe("thanks for the help!");
    expect(cleanText("@a\n@b   hi @c", "reply")).toBe("hi @c");
    expect(cleanText("@a @b", "reply")).toBe("");
    expect(cleanText("@a hi", "post")).toBe("@a hi");
    // URL removal happens before mention removal.
    expect(cleanText("@a https://t.co/x @b hello", "reply")).toBe("hello");
  });

  it("keeps Arabic, Arabizi and emoji text", () => {
    expect(cleanText("@friend شكراً جزيلاً 🙏 https://t.co/z", "reply")).toBe("شكراً جزيلاً 🙏");
    // Handles are ASCII; a non-ASCII "@word" isn't a mention.
    expect(cleanText("@صديق شكراً", "reply")).toBe("@صديق شكراً");
    // A mention must be followed by whitespace (or the end).
    expect(cleanText("@a,@b hi", "reply")).toBe("@a,@b hi");
    expect(cleanText("ana mesh 3aref  a3mel eh", "post")).toBe("ana mesh 3aref a3mel eh");
  });

  it("leaves nothing for media-only posts", () => {
    expect(cleanText("https://t.co/MeDiA999", "post")).toBe("");
  });
});

describe("langClass", () => {
  it("classifies Arabic", () => {
    expect(langClass("الحمدُ للهِ على كل حال")).toBe("arabic");
    expect(langClass("عندي meeting بكرة الصبح")).toBe("arabic");
    // Presentation forms (U+FB50–U+FDFF, U+FE70–U+FEFF) count as Arabic.
    expect(langClass("ﻣﺮﺣﺒﺎ")).toBe("arabic");
  });

  it("classifies Arabizi by digits used as letters", () => {
    expect(langClass("ana mesh 3aref a3mel eh")).toBe("arabizi");
    expect(langClass("7elw awi")).toBe("arabizi");
    expect(langClass("ENTA FEN DELWA2TY")).toBe("arabizi");
  });

  it("classifies Arabizi by two or more listed words", () => {
    expect(langClass("yalla bas")).toBe("arabizi");
    expect(langClass("yalla let's go")).toBe("latin");
  });

  it("classifies Latin and mixed Latin-majority text", () => {
    expect(langClass("Shipping my first Rust crate today")).toBe("latin");
    expect(langClass("meeting بكرة about the new project")).toBe("latin");
    expect(langClass("Café déjà vu")).toBe("latin");
    // Digits next to letters but not used as letters.
    expect(langClass("covid19 numbers 2024 again")).toBe("latin");
  });

  it("returns none below 3 letters", () => {
    expect(langClass("")).toBe("none");
    expect(langClass("😂😂😂")).toBe("none");
    expect(langClass("ok")).toBe("none");
    expect(langClass("لا")).toBe("none");
    // Every code point in the Arabic ranges counts, punctuation included.
    expect(langClass("لا؟")).toBe("arabic");
    expect(langClass("123 456")).toBe("none");
  });

  it("uses ASCII word boundaries for the digit patterns", () => {
    expect(looksArabizi("ب7ab")).toBe(true);
    expect(looksArabizi("x_7ab")).toBe(false);
    expect(looksArabizi("x 7ab")).toBe(true);
  });

  it("counts code points in the Arabic and Latin letter ranges", () => {
    expect(countLetters("abc ١٢٣ ابت ×÷ é ẞ")).toEqual({ arabic: 6, latin: 5 });
  });
});

describe("normalizeArabic", () => {
  it("removes tashkeel and tatweel and unifies letters", () => {
    expect(normalizeArabic("الحمدُ للهِ")).toBe("الحمد لله");
    expect(normalizeArabic("جميـــل")).toBe("جميل");
    expect(normalizeArabic("أحمد إلى آخر")).toBe("احمد الي اخر");
    expect(normalizeArabic("على")).toBe("علي");
    expect(normalizeArabic("ٱلسلام")).toBe("السلام");
  });

  it.each([
    ["بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ", "بسم الله الرحمن الرحيم"], // wasla and superscript alef
    ["ٱلۡحَمۡدُ لِلَّهِ", "الحمد لله"], // Uthmani sukun U+06E1
    ["هَٰذَا ذَٰلِكَ لَٰكِنَّ", "هذا ذلك لكن"],
    ["إِنَّهُۥ", "انه"], // small waw U+06E5
    ["صَلَّى ٱللَّهُ عَلَيْهِ وَسَلَّمَ ﷺ", "صلي الله عليه وسلم ﷺ"],
    ["\u0627\u0654\u062d\u0645\u062f", "احمد"], // decomposed hamza above
  ])("normalizes Quranic text %s", (text, expected) => {
    expect(normalizeArabic(text)).toBe(expected);
  });
});

describe("labelTokens", () => {
  it("lowercases, normalizes, and drops short, numeric and stop tokens", () => {
    expect(labelTokens("The Rust crate & the BUILD #rustlang 2024 x")).toEqual(["rust", "crate", "build", "rustlang"]);
  });

  it("handles Arabic with normalization and stopwords", () => {
    // "على" and "في" are stopwords; "يومٌ" loses its tashkeel; "إلى" normalizes to a stopword.
    expect(labelTokens("يومٌ جميل في العمل على إلى الأبد")).toEqual(["يوم", "جميل", "العمل", "الابد"]);
  });

  it("removes stopwords given with hamza or alef maqsura after normalization", () => {
    expect(STOPWORDS.has("علي")).toBe(true); // from "على"
    expect(STOPWORDS.has("حتي")).toBe(true); // from "حتى"
    expect(labelTokens("حتى متى")).toEqual([]);
  });

  it("keeps words with Quranic marks whole", () => {
    expect(labelTokens("ٱلرَّحْمَٰنِ عَلَّمَ ٱلْقُرْءَانَ")).toEqual(["الرحمن", "علم", "القرءان"]);
  });

  it.each([
    ["هو ده اللي كنت عايز اقوله عن الكورة", ["اقوله", "الكورة"]],
    ["انا لسه مش فاهم ليه الامتحان اتأجل", ["فاهم", "الامتحان", "اتاجل"]],
    ["وانا كمان بقى عندي شغل كتير اوي", ["شغل"]],
    ["هَٰذَا ٱلَّذِي خَلَقَ ٱلرَّحْمَٰنُ", ["خلق", "الرحمن"]], // هذا and الذي after the marks and wasla
    ["الـ AI ده بقى في كل حتة", ["ai", "حتة"]], // bare article ال left by the tatweel
    ["I don't think it's the compiler, you're wrong", ["think", "compiler", "wrong"]],
    ["3ayez a5les el project ده عشان deadline", ["3ayez", "a5les", "el", "project", "deadline"]],
  ])("drops Egyptian Arabic function words: %s", (text, expected) => {
    expect(labelTokens(text)).toEqual(expected);
  });

  it("keeps Arabizi tokens with digits", () => {
    expect(labelTokens("ana mesh 3aref a3mel eh delwa2ty")).toEqual(["ana", "mesh", "3aref", "a3mel", "eh", "delwa2ty"]);
  });

  it("drops number-only tokens in any script", () => {
    expect(labelTokens("٢٠٢٤ 2024 ½½ v2")).toEqual(["v2"]);
  });

  it("splits on punctuation, underscores and emoji", () => {
    expect(labelTokens("hello_world😂rust,code")).toEqual(["hello", "world", "rust", "code"]);
  });
});
