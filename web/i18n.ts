/**
 * 页面上的语言：English 时把页面上出现的中文按对照表换成英文。
 *
 * 做法：盯着页面变化（MutationObserver），新出现的字、placeholder、title、aria-label 一律过一遍 `toEnglish`。
 * 只改文字节点的内容，不增删节点，React 照常更新。
 */
import { resolveLanguage, toEnglish } from "../shared/i18n";
import type { UiLanguage, UiLanguagePref } from "../shared/types";

const KEY = "wb.lang";
const ATTRS = ["placeholder", "title", "aria-label", "alt"] as const;

function systemLocale(): string {
  return navigator.languages?.[0] ?? navigator.language ?? "";
}

export function cachedLanguagePref(): UiLanguagePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === "zh" || v === "en" ? v : "system";
  } catch {
    return "system";
  }
}

export function currentLanguage(): UiLanguage {
  return resolveLanguage(cachedLanguagePref(), systemLocale());
}

export function resolvedFor(pref: UiLanguagePref): UiLanguage {
  return resolveLanguage(pref, systemLocale());
}

let observer: MutationObserver | null = null;

function translateNode(node: Node) {
  if (node.nodeType === Node.TEXT_NODE) {
    const parent = node.parentElement;
    if (parent && (parent.closest("[data-no-translate]") || parent.tagName === "SCRIPT" || parent.tagName === "STYLE")) return;
    const v = node.nodeValue ?? "";
    const t = toEnglish(v);
    if (t !== v) node.nodeValue = t;
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const el = node as Element;
  if (el.closest("[data-no-translate]")) return;
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (v) {
      const t = toEnglish(v);
      if (t !== v) el.setAttribute(a, t);
    }
  }
  if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") return;
  for (const child of Array.from(el.childNodes)) translateNode(child);
}

function translateTitle() {
  const t = toEnglish(document.title);
  if (t !== document.title) document.title = t;
}

/** 开始换字（English 时才开）。 */
export function startTranslating(lang: UiLanguage) {
  document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
  if (lang !== "en" || observer) return;
  translateNode(document.body);
  translateTitle();
  observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "characterData") translateNode(r.target);
      else if (r.type === "attributes") translateNode(r.target);
      else for (const n of Array.from(r.addedNodes)) translateNode(n);
    }
    translateTitle();
  });
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...ATTRS],
  });
}

/** 设置里换了语言，或者服务器上存的和本机记的不一样：记下来，必要时重开页面。 */
export function applyLanguagePref(pref: UiLanguagePref) {
  const before = currentLanguage();
  try {
    if (pref === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    // 存不下也没关系，这次照样换。
  }
  if (resolvedFor(pref) !== before) window.location.reload();
}

/** 对 confirm / alert 里的话也换一下。 */
export function tr(text: string): string {
  return currentLanguage() === "en" ? toEnglish(text) : text;
}
