/* eslint-disable import/no-extraneous-dependencies */
import { expect } from "@open-wc/testing";
import { HttpError, statusOf } from "../http-error.js";

describe("HttpError", () => {
  it("keeps the status and the message", () => {
    const error = new HttpError(404, "HTTP 404: Not Found");
    expect(error).to.be.instanceOf(Error);
    expect(error.status).to.equal(404);
    expect(error.message).to.equal("HTTP 404: Not Found");
    expect(error.name).to.equal("HttpError");
  });

  it("is made from a response", () => {
    const error = HttpError.fromResponse(
      new Response("", { status: 503, statusText: "Unavailable" })
    );
    expect(error.status).to.equal(503);
    expect(error.message).to.equal("HTTP 503: Unavailable");
    expect(
      HttpError.fromResponse(new Response("", { status: 404 })).message
    ).to.equal("HTTP 404");
  });
});

describe("statusOf", () => {
  it("reads a numeric status of any error", () => {
    expect(statusOf(new HttpError(404, "x"))).to.equal(404);
    expect(statusOf(Object.assign(new Error("x"), { status: 500 }))).to.equal(
      500
    );
    expect(statusOf({ status: 401 })).to.equal(401);
  });

  it("gives nothing for other values", () => {
    expect(statusOf({ status: "404" })).to.equal(undefined);
    expect(statusOf(new Error("x"))).to.equal(undefined);
    expect(statusOf(null)).to.equal(undefined);
    expect(statusOf(undefined)).to.equal(undefined);
    expect(statusOf("HTTP 404")).to.equal(undefined);
  });
});
