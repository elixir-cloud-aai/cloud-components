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
  const edit = (selector: string, value: string, index = 0) =>
    root
      .querySelectorAll(selector)
      [index].dispatchEvent(
        new CustomEvent("ecc-input-changed", { detail: { value } })
      );
  const click = async (label: string, index = 0) => {
    const buttons = root.querySelectorAll<HTMLElement>(
      "ecc-utils-design-button"
    );
    Array.from(buttons)
      .filter((b) => b.textContent?.trim() === label)
      [index].click();
    await el.updateComplete;
  };
  const addChecksum = async () => {
    await click("Add Checksum");
    edit('[placeholder="Enter checksum value"]', checksum);
  };
  const selectChecksum = (algorithm: string) => {
    const item = root.querySelector(
      `ecc-utils-design-select-item[value="${algorithm}"]`
    )!;
    const select = item.closest("ecc-utils-design-select")!;
    select.dispatchEvent(
      new CustomEvent("ecc-input-changed", {
        detail: { value: item.getAttribute("value") },
      })
    );
  };
  const addAccessMethod = async () => {
    await click("Add Access Method");
    edit('[placeholder="Enter access URL"]', url);
  };
  const addContent = async (id: string, index: number, parent?: number) => {
    if (parent === undefined) await click("Add Content Object");
    else await click("Add Child", parent);
    edit('[placeholder="Enter DRS object ID"]', id, index);
  };
  const omitAccessUrl = () => {
    root
      .querySelector("ecc-utils-design-checkbox")!
      .dispatchEvent(
        new CustomEvent("ecc-input-changed", { detail: { checked: false } })
      );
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
  return {
    addChecksum,
    selectChecksum,
    addAccessMethod,
    addContent,
    omitAccessUrl,
    click,
    edit,
    submit,
    expectInvalid,
  };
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

  it("blocks an empty or whitespace-only checksum even after a valid row", async () => {
    const form = await setup("bundle");
    await form.addChecksum();
    await form.click("Add Checksum");
    await form.expectInvalid("Enter a value for each checksum");
    form.edit('[placeholder="Enter checksum value"]', "   ", 1);
    await form.expectInvalid("Enter a value for each checksum");
  });

  it("blocks empty and whitespace-only access URLs before registration", async () => {
    const form = await setup("blob");
    await form.addChecksum();
    await form.click("Add Access Method");
    await form.expectInvalid("Enter a non-empty access URL");
    form.edit('[placeholder="Enter access URL"]', "  ");
    await form.expectInvalid("Enter a non-empty access URL");
  });

  it("allows a type-only access method when the URL is omitted", async () => {
    const form = await setup("blob");
    await form.addChecksum();
    await form.click("Add Access Method");
    form.omitAccessUrl();
    const object = await form.submit();
    expect(object.access_methods?.[0].type).to.equal("https");
    expect(object.access_methods?.[0].access_url).to.equal(undefined);
  });

  it("promotes children of a blank row to the nearest named ancestor", async () => {
    const form = await setup("bundle");
    await form.addChecksum();
    await form.addContent("root", 0);
    await form.addContent("  ", 1, 0);
    await form.addContent("child", 2, 1);
    const object = await form.submit();
    expect(object.contents?.[0].contents).to.deep.equal([
      { name: "child", id: "child" },
    ]);
  });

  it("keeps children, grandchildren and siblings in their displayed order", async () => {
    const form = await setup("bundle");
    await form.addChecksum();
    await form.addContent("parent", 0);
    await form.addContent("first", 1, 0);
    await form.addContent("grandchild", 2, 1);
    await form.addContent("second", 3, 0);
    await form.addContent("other", 4);
    const object = await form.submit();
    expect(object.contents).to.deep.equal([
      {
        name: "parent",
        id: "parent",
        contents: [
          {
            name: "first",
            id: "first",
            contents: [{ name: "grandchild", id: "grandchild" }],
          },
          { name: "second", id: "second" },
        ],
      },
      { name: "other", id: "other" },
    ]);
  });

  it("promotes children when removing a parent without adopting them into a sibling", async () => {
    const form = await setup("bundle");
    await form.addChecksum();
    await form.addContent("other", 0);
    await form.addContent("parent", 1);
    await form.addContent("child", 2, 1);
    await form.addContent("grandchild", 3, 2);
    await form.click("Remove", 2); // Checksum, other, parent
    const object = await form.submit();
    expect(object.contents).to.deep.equal([
      { name: "other", id: "other" },
      {
        name: "child",
        id: "child",
        contents: [{ name: "grandchild", id: "grandchild" }],
      },
    ]);
  });

  it("outdents a child without taking its siblings with it", async () => {
    const form = await setup("bundle");
    await form.addChecksum();
    await form.addContent("parent", 0);
    await form.addContent("move", 1, 0);
    await form.addContent("stay", 2, 0);
    await form.click("← Outdent");
    const object = await form.submit();
    expect(object.contents).to.deep.equal([
      {
        name: "parent",
        id: "parent",
        contents: [{ name: "stay", id: "stay" }],
      },
      { name: "move", id: "move" },
    ]);
  });

  it("prevents depth gaps and keeps an indented subtree together", async () => {
    const form = await setup("bundle");
    await form.addChecksum();
    await form.addContent("root", 0);
    await form.addContent("child", 1);
    await form.addContent("leaf", 2, 1);
    await form.click("Indent →", 0);
    await form.click("Indent →", 1);
    await form.click("Indent →", 1);
    const object = await form.submit();
    expect(object.contents).to.deep.equal([
      {
        name: "root",
        id: "root",
        contents: [
          {
            name: "child",
            id: "child",
            contents: [{ name: "leaf", id: "leaf" }],
          },
        ],
      },
    ]);
  });

  it("omits empty access methods and keeps bundle contents", async () => {
    const form = await setup("bundle");
    await form.addChecksum();
    await form.addContent("child", 0);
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

  ["sha-256", "sha-512"].forEach((type) => {
    it(`submits the selected ${type} checksum name`, async () => {
      const form = await setup("blob");
      await form.addChecksum();
      form.selectChecksum(type);
      await form.addAccessMethod();
      expect((await form.submit()).checksums).to.deep.equal([
        { type, checksum },
      ]);
    });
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
