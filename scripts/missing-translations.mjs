// Interface strings that a language lacks (it shows them in English meanwhile, Ukrainian in Russian). English and Russian are
// written with the feature and checked by locales.test.ts; the others are translated before a release.
import fs from "node:fs";
import path from "node:path";

const dir = path.join(import.meta.dirname, "..", "src", "renderer", "src", "locales");
const PLURAL = /_(zero|one|two|few|many|other)$/;

const flatten = (messages, prefix = "") => Object.entries(messages).flatMap(([key, value]) =>
  typeof value === "string" ? [[prefix + key, value]] : flatten(value, `${prefix}${key}.`));
const read = (code) => new Map(flatten(JSON.parse(fs.readFileSync(path.join(dir, `${code}.json`), "utf8"))));
const names = (strings) => new Set([...strings.keys()].map((key) => key.replace(PLURAL, "")));

const english = read("en");
const codes = fs.readdirSync(dir).filter((file) => file.endsWith(".json")).map((file) => path.basename(file, ".json"));
let total = 0;
for (const code of codes.filter((item) => item !== "en")) {
  const own = names(read(code));
  const missing = [...names(english)].filter((key) => !own.has(key));
  total += missing.length;
  if (missing.length) console.log(`${code}: ${missing.length}`);
  for (const key of missing) console.log(`  ${key}: ${JSON.stringify(english.get(key) ?? english.get(`${key}_other`))}`);
}
console.log(total ? `\nNot translated: ${total}` : "Every string is translated.");
