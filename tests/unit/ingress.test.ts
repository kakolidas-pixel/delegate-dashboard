import { describe, expect, it } from "vitest";
import { isPublicRequestAllowed, isSameOrigin } from "@/server/ingress";

describe("public ingress", () => {
  it("allows the portal, its two actions and static assets", () => {
    expect(isPublicRequestAllowed("GET", "/delegate")).toBe(true);
    expect(isPublicRequestAllowed("GET", "/delegate?error=refused")).toBe(true);
    expect(isPublicRequestAllowed("POST", "/api/delegate/sign-in")).toBe(true);
    expect(isPublicRequestAllowed("GET", "/_next/static/chunks/app.css")).toBe(true);
    expect(isPublicRequestAllowed("GET", "/api/delegate/state")).toBe(true);
    expect(isPublicRequestAllowed("GET", "/delegate/crisis")).toBe(true);
    expect(isPublicRequestAllowed("GET", "/api/delegate/crisis")).toBe(true);
    expect(isPublicRequestAllowed("POST", "/api/delegate/crisis")).toBe(false);
    for (const path of ["/crisis", "/crisis/world", "/api/eb/crisis", "/api/display/crisis", "/display/situation"])
      expect(isPublicRequestAllowed("GET", path), path).toBe(false);
    expect(isPublicRequestAllowed("GET", "/api/delegate/resolutions/3")).toBe(true);
    expect(isPublicRequestAllowed("POST", "/api/delegate/submissions")).toBe(true);
    expect(isPublicRequestAllowed("POST", "/api/delegate/amendments")).toBe(true);
    expect(isPublicRequestAllowed("POST", "/api/delegate/ballot")).toBe(true);
    expect(isPublicRequestAllowed("GET", "/_next/static/chunks/%5Bturbopack%5D_%40swc.js")).toBe(true);
  });

  it.each([
    ["GET", "/"],
    ["GET", "/chamber"],
    ["GET", "/settings"],
    ["GET", "/login"],
    ["GET", "/display"],
    ["GET", "/ws"],
    ["GET", "/ws/display"],
    ["GET", "/api/display/state"],
    ["GET", "/api/eb/display"],
    ["POST", "/api/eb/display"],
    ["GET", "/fixtures/sample-resolution.pdf"],
    ["GET", "/production"],
    ["POST", "/api/eb/sign-in"],
    ["POST", "/api/display/pair"],
    ["POST", "/delegate"],
    ["GET", "/delegate/../settings"],
    ["GET", "/delegate%2F..%2Fsettings"],
    ["GET", "/_next/static/../../settings"],
    ["GET", "/_next/image?url=/x"],
    ["GET", "/_next/static/%2e%2e/%2e%2e/settings"],
    ["GET", "//chamber"],
    ["POST", "/api/delegate/state"],
    ["GET", "/api/delegate/amendments"],
    ["GET", "/api/delegate/resolutions/3/file"],
    ["GET", "/api/delegate/resolutions/0"],
    ["GET", "/api/documents/1/file"],
    ["GET", "/api/eb/portal"],
    ["GET", "/api/delegate/ballot"],
    ["GET", "/api/eb/votes"],
    ["POST", "/api/eb/votes"],
    ["POST", "/api/eb/amendments"],
    ["GET", "/amendments"],
    ["GET", "/api/eb/ai"],
    ["POST", "/api/eb/ai"],
    ["GET", "/api/eb/ai/suggestions?documentId=1"],
    ["POST", "/api/chat"],
    ["GET", "/api/tags"],
  ])("denies %s %s", (method, path) => {
    expect(isPublicRequestAllowed(method, path)).toBe(false);
  });

  it("requires a matching origin for writes", () => {
    expect(isSameOrigin("http://host:3000", "host:3000")).toBe(true);
    expect(isSameOrigin("http://evil.example", "host:3000")).toBe(false);
    expect(isSameOrigin(null, "host:3000")).toBe(false);
    expect(isSameOrigin("null", "host:3000")).toBe(false);
  });
});
