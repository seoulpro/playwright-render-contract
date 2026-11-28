import type { Page } from "@playwright/test";

import type { NormalizedRenderContract } from "../contract.js";
import type { FindingSeverity, RenderFinding } from "../types.js";

interface OverflowSnapshot {
  clientWidth: number;
  scrollWidth: number;
  overflowPx: number;
}

async function inspectOverflow(
  page: Page,
  contract: NormalizedRenderContract["viewport"]
): Promise<RenderFinding[]> {
  if (contract.horizontalOverflow === "off") {
    return [];
  }

  const snapshot = await page.evaluate<OverflowSnapshot>(() => {
    const root = document.documentElement;
    const body = document.body;
    const clientWidth = root.clientWidth || window.innerWidth;
    const scrollWidth = Math.max(
      root.scrollWidth,
      body?.scrollWidth ?? 0,
      clientWidth
    );
    return {
      clientWidth,
      scrollWidth,
      overflowPx: Math.max(0, scrollWidth - clientWidth)
    };
  });

  if (snapshot.overflowPx <= contract.tolerancePx) {
    return [];
  }

  return [
    {
      ruleId: "viewport.horizontal-overflow",
      severity: contract.horizontalOverflow as FindingSeverity,
      message: `Document is ${snapshot.overflowPx}px wider than the viewport.`,
      selector: "html",
      evidence: {
        ...snapshot,
        tolerancePx: contract.tolerancePx
      }
    }
  ];
}

export async function inspectViewport(
  page: Page,
  contract: NormalizedRenderContract["viewport"]
): Promise<RenderFinding[]> {
  const findings = await inspectOverflow(page, contract);
  if (contract.unobscuredTargets.length === 0) return findings;
  const targets = await page.evaluate((selectors) => {
    const failures: RenderFinding[] = [];
    const viewport =
      document.compatMode === "BackCompat"
        ? document.body
        : document.documentElement;
    for (const selector of selectors) {
      let matches: NodeListOf<Element>;
      try {
        matches = document.querySelectorAll(selector);
      } catch {
        throw new TypeError(
          `Invalid viewport.unobscuredTargets CSS selector: ${selector}`
        );
      }
      let reason: string | undefined = matches.length ? undefined : "missing";
      let index = 0;
      for (const target of matches) {
        const rect = target.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) reason = "empty-box";
        else if (
          rect.left < 0 ||
          rect.top < 0 ||
          rect.right > viewport.clientWidth ||
          rect.bottom > viewport.clientHeight
        )
          reason = "outside-viewport";
        else {
          const hit = document.elementFromPoint(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2
          );
          if (!target.contains(hit)) reason = "obscured";
        }
        if (reason) break;
        index++;
      }
      if (reason)
        failures.push({
          ruleId: "viewport.unobscured-target",
          severity: "error",
          selector,
          message: `Target ${selector} failed its center hit test (${reason}).`,
          evidence: {
            reason,
            matchCount: matches.length,
            ...(matches.length ? { index } : {})
          }
        });
    }
    return failures;
  }, contract.unobscuredTargets);
  return [...findings, ...targets];
}
