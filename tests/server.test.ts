import { describe, expect, it } from "vitest";
import { clientIp, hashIp, networkPrefix } from "../src/lib/server/ip";
import { disallowedLinks, isAllowedLink, renderMarkdown } from "../src/lib/server/markdown";
import { algPath, algSlug, slugToInput } from "../src/lib/alg-url";

describe("IP hashing", () => {
  it("uses /24 and /64 prefixes", () => {
    expect(networkPrefix("203.0.113.7")).toBe("203.0.113.0/24");
    expect(networkPrefix("::ffff:203.0.113.7")).toBe("203.0.113.0/24");
    expect(networkPrefix("2001:db8::1")).toBe("2001:0db8:0000:0000::/64");
  });
  it("is keyed, stable, and groups a range", () => {
    const a = hashIp("203.0.113.7", "k1"), b = hashIp("203.0.113.9", "k1"), c = hashIp("203.0.113.7", "k2");
    expect(a.ipHash.equals(hashIp("::ffff:203.0.113.7", "k1").ipHash)).toBe(true);
    expect(a.ipHash.equals(b.ipHash)).toBe(false);
    expect(a.prefixHash.equals(b.prefixHash)).toBe(true);
    expect(a.ipHash.equals(c.ipHash)).toBe(false);
    expect(hashIp("2001:db8::1", "k").ipHash.equals(hashIp("2001:0DB8:0:0:0:0:0:1", "k").ipHash)).toBe(true);
  });
  it("trusts only the configured number of proxies", () => {
    const req = new Request("http://x/", { headers: { "x-forwarded-for": "6.6.6.6, 203.0.113.7, 10.0.0.1" } });
    expect(clientIp(req, "10.0.0.2", 0)).toBe("10.0.0.2");
    expect(clientIp(req, "10.0.0.2", 2)).toBe("203.0.113.7");
  });
});

describe("community text links", () => {
  it("allows only listed sites and internal paths", () => {
    expect(isAllowedLink("https://www.youtube.com/watch?v=x")).toBe(true);
    expect(isAllowedLink("https://youtu.be/x")).toBe(true);
    expect(isAllowedLink("https://birdflu.lar5.com/?pos=x")).toBe(true);
    expect(isAllowedLink("https://lar5.com/")).toBe(false);
    expect(isAllowedLink("/alg/R_U_R'")).toBe(true);
    expect(isAllowedLink("https://evil.example/")).toBe(false);
    expect(isAllowedLink("https://youtube.com.evil.example/")).toBe(false);
    expect(isAllowedLink("//evil.example/")).toBe(false);
    expect(isAllowedLink("javascript:alert(1)")).toBe(false);
  });
  it("finds disallowed links, including bare URLs", () => {
    expect(disallowedLinks("[a](https://evil.example) <https://spam.example> https://bare.example and [ok](https://youtu.be/x)"))
      .toEqual(["https://evil.example", "https://spam.example", "https://bare.example"]);
  });
  it("renders safely", () => {
    const html = renderMarkdown("<script>x</script> [v](https://youtu.be/x) ![i](https://youtu.be/i.png)");
    expect(html).not.toContain("<script>");
    expect(html).toContain('rel="ugc nofollow"');
    expect(html).not.toContain("<img");
  });
});

describe("alg URLs", () => {
  it("round-trips", () => {
    expect(algSlug("y R U R′ [y′]")).toBe("y_R_U_R'_[y']");
    expect(algPath("y R U R′ [y′]")).toBe("/alg/y_R_U_R'_%5By'%5D");
    expect(slugToInput("y_R_U_R'_[y']")).toBe("y R U R' [y']");
  });
});
