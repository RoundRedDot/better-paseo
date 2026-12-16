import type { Locator, Page } from "playwright-core";
import { expect } from "vitest";

/**
 * A site whose favicon the plugin does not ship, so the page asks for it and
 * the fixture below can stand in (a shipped icon is drawn without a request).
 */
export const FIXTURE_FAVICON_SITE = "https://git.fixture-forge.dev";

export async function installFaviconFixture(page: Page) {
  const fixture = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="5"/></svg>');
  // RN Web loads through Image.src and paints through a separate CSS background.
  await page.addInitScript(({ fixture, url }) => {
    const proto = HTMLImageElement.prototype;
    const src = Object.getOwnPropertyDescriptor(proto, "src")!;
    Object.defineProperty(proto, "src", {
      ...src,
      set(value: string) {
        src.set!.call(this, value === url ? fixture : value);
      },
    });
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = `[data-testid="inline-favicon-image"] [style*="${url}"] { background-image: url("${fixture}") !important; }`;
      document.head.appendChild(style);
    });
  }, { fixture, url: `${FIXTURE_FAVICON_SITE}/favicon.ico` });
}

export async function expectDarkFavicon(link: Locator) {
  const plate = link.getByTestId("favicon-plate");
  await plate.waitFor({ timeout: 30_000 });
  const look = await plate.evaluate((node) => {
    const css = getComputedStyle(node);
    const image = node.parentElement!.querySelector('[data-testid="inline-favicon-image"]')!;
    const frame = image.getBoundingClientRect();
    const box = node.getBoundingClientRect();
    const icon = getComputedStyle(image);
    return {
      background: css.backgroundColor, opacity: icon.opacity,
      plateRadius: parseFloat(css.borderRadius), plateWidth: box.width,
      iconRadius: parseFloat(icon.borderRadius), iconWidth: frame.width,
      extraHeight: box.height - frame.height,
    };
  });
  expect(look).toMatchObject({ background: "rgb(180, 184, 189)", opacity: "1", extraHeight: 2 });
  expect(look.plateWidth).toBe(look.iconWidth + 2);
  expect(look.plateRadius).toBe(look.plateWidth / 2);
  expect(look.iconRadius).toBe(look.iconWidth / 2);
  // A loaded but unpainted image leaves the same DOM and a solid grey circle.
  const pixels = await plate.screenshot({ animations: "disabled" });
  const [center, edge] = await plate.evaluate(async (_, png) => {
    const image = new Image();
    image.src = "data:image/png;base64," + png;
    await image.decode();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const middle = Math.floor(image.height / 2);
    const sample = (x: number) => Array.from(ctx.getImageData(x, middle, 1, 1).data).slice(0, 3);
    return [sample(Math.floor(image.width / 2)), sample(1)] as const;
  }, pixels.toString("base64"));
  // Allow slight colour shifts from the dialog overlay, but require both tones.
  expect(Math.max(...center)).toBeLessThan(20);
  expect(Math.min(...edge)).toBeGreaterThan(135);
}
