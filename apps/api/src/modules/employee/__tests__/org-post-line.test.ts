import { describe, expect, test } from "bun:test";
import { postsAbove } from "../org-post-line.ts";

const above = (links: Record<string, string | null>, from: string) =>
  postsAbove(
    new Map(Object.entries(links).map(([id, reportsToId]) => [id, { id, reportsToId }])),
    from,
  ).map((post) => post.id);

describe("postsAbove", () => {
  test("dari atasan terdekat sampai puncak", () => {
    expect(above({ a: "b", b: "c", c: null }, "a")).toEqual(["b", "c"]);
    expect(above({ c: null }, "c")).toEqual([]);
  });
  test("garis melingkar berhenti dan tidak memuat pos asal", () => {
    expect(above({ a: "b", b: "c", c: "a" }, "a")).toEqual(["b", "c"]);
    expect(above({ a: "b", b: "c", c: "b" }, "a")).toEqual(["b", "c"]);
    expect(above({ a: "a" }, "a")).toEqual([]);
  });
  test("atasan di luar daftar (diarsipkan/PT lain) memutus garis", () => {
    expect(above({ a: "b", b: "hilang" }, "a")).toEqual(["b"]);
  });
});
