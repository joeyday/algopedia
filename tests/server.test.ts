import { describe, expect, it } from "vitest";
import { clientIp, hashIp, networkPrefix } from "../src/lib/server/ip";
import { disallowedLinks, isAllowedLink, renderMarkdown } from "../src/lib/server/markdown";
import { algPath, algSlug, casePath, setPath, slugToInput } from "../src/lib/alg-url";
import { sameSetRecord, setLabel, setNameClash, setNameTooLong } from "../src/lib/set-names";
import { cleanName, EMPTY_CASE_RECORD, nameClash, nameKey, nameProblem, parseAliases, sameRecord } from "../src/lib/case-names";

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

describe("case names", () => {
  it("cleans names and compares them loosely", () => {
    expect(cleanName("  T\u0000 perm\n ")).toBe("T perm");
    expect(nameKey("H-PERM")).toBe(nameKey(" h-perm "));
    expect(nameKey("T perm")).not.toBe(nameKey("T-perm"));
  });
  it("parses aliases one per line, dropping blanks, duplicates and the canonical name", () => {
    expect(parseAliases("Tperm\n\n  t-perm \nTPERM\nT\n", "T-perm")).toEqual(["Tperm", "T"]);
    expect(parseAliases("", null)).toEqual([]);
  });
  it("finds problems in a record's own names", () => {
    expect(nameProblem({ name: null, aliases: ["T"] })).toEqual({ kind: "aliasesWithoutName" });
    expect(nameProblem({ name: "x".repeat(61), aliases: [] })).toEqual({ kind: "tooLong", name: "x".repeat(61) });
    expect(nameProblem({ name: "T-perm", aliases: Array.from({ length: 31 }, (_, i) => `a${i}`) })).toEqual({ kind: "tooManyAliases" });
    expect(nameProblem({ name: "T-perm", aliases: ["T"] })).toBeUndefined();
    expect(nameProblem(EMPTY_CASE_RECORD)).toBeUndefined();
  });
  it("keeps names unique within a set, canonical or alias", () => {
    const others: [string, { name: string | null; aliases: string[] }][] = [["abc", { name: "H-perm", aliases: ["H"] }], ["def", { name: null, aliases: [] }]];
    expect(nameClash({ name: "Z-perm", aliases: ["h"] }, others)).toEqual({ name: "h", caseId: "abc" });
    expect(nameClash({ name: "h-perm", aliases: [] }, others)).toEqual({ name: "h-perm", caseId: "abc" });
    expect(nameClash({ name: "Z-perm", aliases: ["Z"] }, others)).toBeUndefined();
  });
  it("compares whole records", () => {
    expect(sameRecord({ name: "T", aliases: ["a"], body: "x" }, { name: "T", aliases: ["a"], body: "x" })).toBe(true);
    expect(sameRecord({ name: "T", aliases: ["a"], body: "x" }, { name: "T", aliases: [], body: "x" })).toBe(false);
  });
  it("names case pages by path, with views as a query", () => {
    expect(casePath("PLL", "abc", "action=edit")).toBe("/set/PLL/abc?action=edit");
  });
});

describe("set names", () => {
  const sets: [string, string | null][] = [["PLL", "Permute the last layer"], ["CPLL", null], ["OLL", null]];
  it("shows a set by its name, or its id when it has none", () => {
    expect(setLabel("PLL", "Permute the last layer")).toBe("Permute the last layer");
    expect(setLabel("CPLL", undefined)).toBe("CPLL");
  });
  it("keeps names unique across sets, ids included", () => {
    expect(setNameClash("permute THE last layer", "OLL", sets)).toBe("PLL");
    expect(setNameClash("pll", "OLL", sets)).toBe("PLL");
    expect(setNameClash("cpll", "OLL", sets)).toBe("CPLL");
    expect(setNameClash("Permute the last layer", "PLL", sets)).toBeUndefined();
    expect(setNameClash("OLL", "OLL", sets)).toBeUndefined();
    expect(setNameClash("Orient the last layer", "OLL", sets)).toBeUndefined();
    expect(setNameClash(null, "OLL", sets)).toBeUndefined();
  });
  it("limits name length and compares whole records", () => {
    expect(setNameTooLong("x".repeat(61))).toBe(true);
    expect(setNameTooLong("x".repeat(60))).toBe(false);
    expect(sameSetRecord({ name: "A", body: "x" }, { name: "A", body: "x" })).toBe(true);
    expect(sameSetRecord({ name: "A", body: "x" }, { name: null, body: "x" })).toBe(false);
  });
  it("names set pages by path, with views as a query", () => {
    expect(setPath("PLL")).toBe("/set/PLL");
    expect(setPath("PLL", "action=history")).toBe("/set/PLL?action=history");
  });
});
