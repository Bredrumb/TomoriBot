import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "bun:test";
import ts from "typescript";

const SRC_DIR = resolve(import.meta.dir, "../../../src");
const CATEGORY_BUILDERS = new Map([
  ["utils/discord/ui/panel.ts", "buildCategoryButtonRow"],
  ["utils/discord/ui/helpDashboard.ts", "buildCategoryRow"],
  ["utils/stats/statsDashboard.ts", "buildTabButtonRows"],
]);

it("reserves Primary for navigation builders and keeps green buttons out of panels", () => {
  const violations: string[] = [];
  for (const relativePath of new Bun.Glob("**/*.ts").scanSync({ cwd: SRC_DIR })) {
    const path = relativePath.replaceAll("\\", "/");
    const text = readFileSync(resolve(SRC_DIR, path), "utf8");
    if (!/ButtonStyle\s*\.\s*(?:Primary|Success)\b/u.test(text)) continue;
    const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
    function visit(node: ts.Node): void {
      if (
        ts.isPropertyAccessExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "ButtonStyle"
      ) {
        const style = node.name.text;
        if (style !== "Primary" && style !== "Success") return;
        const owner = ts.findAncestor(node, ts.isFunctionDeclaration)?.name?.text;
        if (style === "Primary" && owner && CATEGORY_BUILDERS.get(path) === owner) return;
        const { line } = file.getLineAndCharacterOfPosition(node.getStart());
        violations.push(`${path}:${line + 1} uses ${style}`);
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
  expect(violations).toEqual([]);
});
