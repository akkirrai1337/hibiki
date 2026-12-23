// @vitest-environment jsdom
import { expect, it } from "vitest";
import { htmlToPlainText } from "./plainText";

it("flattens a tracker's HTML description to plain text", () => {
  const html = "The manga centers on <B>Yuichiro Hyakuya</B>, a human.<br>\n<br>";
  expect(htmlToPlainText(html)).toBe("The manga centers on Yuichiro Hyakuya, a human.");
});

it("keeps paragraph breaks and decodes entities", () => {
  expect(htmlToPlainText("<p>One &amp; two</p><p>Three</p>")).toBe("One & two\n\nThree");
});

it("leaves plain text as it is", () => {
  expect(htmlToPlainText("Just a line.\nAnd another.")).toBe("Just a line.\nAnd another.");
});
