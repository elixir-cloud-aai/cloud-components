/* eslint-disable import/no-extraneous-dependencies */
import { expect, fixture, html } from "@open-wc/testing";
import { sendMouse } from "@web/test-runner-commands";
import "./index.js";
import type { EccUtilsDesignButton } from "./button.js";

/** Clicks the middle of an element with the real mouse. */
const clickOn = (target: Element) => {
  const { x, y, width, height } = target.getBoundingClientRect();
  return sendMouse({
    type: "click",
    position: [Math.round(x + width / 2), Math.round(y + height / 2)],
  });
};

const setup = async (disabled: boolean) => {
  const parent = await fixture<HTMLElement>(html`
    <div>
      <ecc-utils-design-button ?disabled=${disabled}>
        <svg width="16" height="16"><rect width="16" height="16" /></svg>
        <span>Save</span>
      </ecc-utils-design-button>
    </div>
  `);
  const find = <T extends Element>(selector: string) =>
    parent.querySelector(selector) as T;
  const button = find<EccUtilsDesignButton>("ecc-utils-design-button");
  const icon = find<SVGElement>("svg");
  const text = find<HTMLElement>("span");

  const clicks: string[] = [];
  Object.entries({ text, button, parent }).forEach(([name, element]) =>
    element.addEventListener("click", () => clicks.push(name))
  );
  return { button, icon, text, clicks };
};

describe("ecc-utils-design-button", () => {
  it("runs click handlers when enabled", async () => {
    const { icon, text, clicks } = await setup(false);
    await clickOn(text);
    expect(clicks).to.deep.equal(["text", "button", "parent"]);
    await clickOn(icon);
    expect(clicks.slice(3)).to.deep.equal(["button", "parent"]);
  });

  it("doesn't run click handlers when disabled", async () => {
    const { button, icon, text, clicks } = await setup(true);
    await clickOn(text);
    await clickOn(icon);
    text.click();
    button.click();
    expect(clicks).to.deep.equal([]);
  });

  it("follows changes of disabled", async () => {
    const { button, text, clicks } = await setup(false);
    button.disabled = true;
    await button.updateComplete;
    await clickOn(text);
    expect(clicks).to.deep.equal([]);
    button.disabled = false;
    await button.updateComplete;
    await clickOn(text);
    expect(clicks).to.deep.equal(["text", "button", "parent"]);
  });
});
