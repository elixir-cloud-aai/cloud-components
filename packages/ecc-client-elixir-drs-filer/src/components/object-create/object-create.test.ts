/* eslint-disable import/no-extraneous-dependencies, @typescript-eslint/no-non-null-assertion */
import { expect, fixture, html, oneEvent } from "@open-wc/testing";
import "./index.js";
import type { ECCClientElixirDrsFilerObjectCreate } from "./object-create.js";
import type { DrsObjectRegister } from "../../providers/index.js";

const checksum = "d41d8cd98f00b204e9800998ecf8427e";
const url = "https://example.org/empty.txt";

async function setup(type: "blob" | "bundle") {
  const requests: DrsObjectRegister[] = [];
  const provider = {
    async createObject(object: DrsObjectRegister) {
      requests.push(object);
      return "created-id";
    },
  };
  const el = await fixture<ECCClientElixirDrsFilerObjectCreate>(html`
    <ecc-client-elixir-drs-filer-object-create
      .provider=${provider}
    ></ecc-client-elixir-drs-filer-object-create>
  `);
  const root = el.shadowRoot!;
  const edit = (selector: string, value: string) =>
    root
      .querySelector(selector)!
      .dispatchEvent(
        new CustomEvent("ecc-input-changed", { detail: { value } })
      );
  const click = async (label: string) => {
    const buttons = root.querySelectorAll<HTMLElement>(
      "ecc-utils-design-button"
    );
    Array.from(buttons)
      .find((b) => b.textContent?.trim() === label)!
      .click();
    await el.updateComplete;
  };
  const addChecksum = async () => {
    await click("Add Checksum");
    edit('[placeholder="Enter checksum value"]', checksum);
  };
  const addAccessMethod = async () => {
    await click("Add Access Method");
    edit('[placeholder="Enter access URL"]', url);
  };
  const submit = async () => {
    const created = oneEvent(el, "ecc-drs-object-created");
    await click("Create Object");
    expect(requests).to.have.length(1);
    expect((await created).detail.objectId).to.equal("created-id");
    return requests[0];
  };
  const expectInvalid = async (message: string) => {
    const failed = oneEvent(el, "ecc-drs-object-create-validation-failed");
    root.querySelector("form")!.requestSubmit();
    await el.updateComplete;
    expect(requests).to.have.length(0);
    expect((await failed).detail.errors).to.deep.equal([message]);
    expect(root.textContent).to.include(message);
  };

  edit("#object-name", "example");
  edit("#object-type", type);
  await el.updateComplete;
  return { addChecksum, addAccessMethod, click, edit, submit, expectInvalid };
}

describe("DRS-Filer object registration", () => {
  it("preserves the name validation error on form submission", async () => {
    const form = await setup("blob");
    form.edit("#object-name", "");
    await form.expectInvalid("Object name is required");
  });

  it("blocks registration without checksums", async () => {
    const form = await setup("blob");
    await form.addAccessMethod();
    await form.expectInvalid("At least one checksum is required");
  });

  it("blocks a blob without access methods", async () => {
    const form = await setup("blob");
    await form.addChecksum();
    await form.expectInvalid(
      "At least one access method is required for blobs"
    );
  });

  it("omits empty access methods and keeps bundle contents", async () => {
    const form = await setup("bundle");
    await form.addChecksum();
    await form.click("Add Content Object");
    form.edit('[placeholder="Enter DRS object ID"]', "child");
    const object = await form.submit();
    expect(object).not.to.have.property("access_methods");
    expect(object.contents).to.deep.equal([{ name: "child", id: "child" }]);
  });

  it("keeps an empty bundle distinct from a blob", async () => {
    const form = await setup("bundle");
    await form.addChecksum();
    const object = await form.submit();
    expect(object.contents).to.deep.equal([]);
    expect(object).not.to.have.property("access_methods");
  });

  it("keeps access methods on a bundle", async () => {
    const form = await setup("bundle");
    await form.addChecksum();
    await form.addAccessMethod();
    const object = await form.submit();
    expect(object.access_methods).to.deep.equal([
      { type: "https", access_url: { url } },
    ]);
  });

  it("registers a blob with its checksum and access method", async () => {
    const form = await setup("blob");
    await form.addChecksum();
    await form.addAccessMethod();
    const object = await form.submit();
    expect(object.checksums).to.deep.equal([{ type: "md5", checksum }]);
    expect(object.access_methods).to.deep.equal([
      { type: "https", access_url: { url } },
    ]);
    expect(object.contents).to.equal(undefined);
  });
});
