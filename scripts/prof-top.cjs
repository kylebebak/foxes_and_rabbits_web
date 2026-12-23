// Prints the hottest functions (self time) from the newest .cpuprofile in the given dir.
const fs = require("fs");
const dir = process.argv[2] ?? "prof";
const file = fs.readdirSync(dir).filter((f) => f.endsWith(".cpuprofile")).sort().pop();
const p = JSON.parse(fs.readFileSync(`${dir}/${file}`));
const nodeById = new Map(p.nodes.map((n) => [n.id, n]));
const msByNode = new Map();
p.samples.forEach((s, i) => msByNode.set(s, (msByNode.get(s) ?? 0) + (p.timeDeltas[i] ?? 0)));
const msByFn = new Map();
for (const [id, t] of msByNode) {
  const cf = nodeById.get(id).callFrame;
  const k = `${cf.functionName} ${cf.url.split("/").pop()}:${cf.lineNumber}`;
  msByFn.set(k, (msByFn.get(k) ?? 0) + t);
}
const total = [...msByFn.values()].reduce((a, b) => a + b, 0);
[...msByFn].sort((a, b) => b[1] - a[1]).slice(0, Number(process.argv[3] ?? 8)).forEach(([k, t]) => console.log(`${((100 * t) / total).toFixed(1)}%  ${k}`));
