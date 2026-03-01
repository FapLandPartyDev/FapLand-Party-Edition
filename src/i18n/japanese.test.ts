import { setupI18n } from "@lingui/core";
import { expect, it, vi } from "vitest";
import { normalizeAppLocale } from "../constants/localeSettings";
import { messages as english } from "../locales/en/messages.mjs";
import { getSupportedLocale } from "./config";
import { detectInitialLocale } from "./detectLocale";

it("detects Japanese regional preferences and loads a complete Japanese catalog", async () => {
  const languages = vi.spyOn(window.navigator, "languages", "get").mockReturnValue(["ja-JP", "en"]);
  try {
    expect(detectInitialLocale()).toBe("ja");
  } finally {
    languages.mockRestore();
  }
  const locale = getSupportedLocale(normalizeAppLocale("ja"));
  expect(locale?.label).toBe("日本語");
  const { messages } = await locale!.loadCatalog();
  expect(Object.keys(messages).sort()).toEqual(Object.keys(english).sort());
  const i18n = setupI18n({ locale: "ja", messages: { ja: messages } });
  expect(i18n._("first-start.language-option.ja")).toBe("日本語");
});
