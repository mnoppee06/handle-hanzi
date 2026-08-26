// Builds a big HANdle DATA array from makemeahanzi's dictionary.txt + graphics.txt.
// Filters to characters compatible with the game's structure model (single / LR / TB,
// each with at most 2 literal, renderable component glyphs) and classifies each
// stroke's median into a rough {h,s,p,n,d,g} bucket via simple path-direction geometry.
//
// This script expects three input files in this same directory, none of which are
// committed to the repo (they're large, third-party, and easy to re-fetch):
//   curl -sL https://raw.githubusercontent.com/skishore/makemeahanzi/master/dictionary.txt -o dictionary.txt
//   curl -sL https://raw.githubusercontent.com/skishore/makemeahanzi/master/graphics.txt   -o graphics.txt
//   curl -sL https://raw.githubusercontent.com/ruddfawcett/hanziDB.csv/master/hanzi_db.json -o hanzi_db.json
// Then: node build-data.js   (writes data-full.json here; copy/rename it to ../data.js
// as `const DATA = <contents>;` to update the live game).
const fs = require("fs");
const path = require("path");

const DIR = __dirname;
const dictLines = fs.readFileSync(path.join(DIR, "dictionary.txt"), "utf8").trim().split("\n");
const graphLines = fs.readFileSync(path.join(DIR, "graphics.txt"), "utf8").trim().split("\n");

const graphics = new Map();
for (const line of graphLines) {
  const obj = JSON.parse(line);
  graphics.set(obj.character, obj.medians);
}

// Jun Da's Modern Chinese Character Frequency List (via ruddfawcett/hanziDB.csv),
// used only to flag which characters are common enough to serve as the *daily
// target* — the full dataset above remains valid for guesses either way.
const COMMON_CUTOFF = 2000;
const freqRank = new Map();
for (const line of fs.readFileSync(path.join(DIR, "hanzi_db.json"), "utf8").trim().split("\n")) {
  const obj = JSON.parse(line);
  freqRank.set(obj.character, parseInt(obj.frequency_rank, 10));
}

const LR_OP = "⿰"; // ⿰
const TB_OP = "⿱"; // ⿱

function dist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function pathLength(pts) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += dist(pts[i - 1], pts[i]);
  return len;
}

// Perpendicular distance from point p to the line through a-b.
function perpDist(p, a, b) {
  const len = dist(a, b);
  if (len < 1e-6) return dist(p, a);
  const t = ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (len * len);
  const proj = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  return dist(p, proj);
}

function classifyStroke(pts, charMaxLen) {
  if (pts.length < 2) return "d";
  const start = pts[0];
  const end = pts[pts.length - 1];
  const straight = dist(start, end);
  const traveled = pathLength(pts);

  // 点: short both in absolute terms and relative to this character's longest
  // stroke, AND drawn with few median points (real dots are simple curves;
  // legitimate short 横/竖 strokes tend to have more points even when short).
  if (pts.length <= 4 && traveled < 260 && traveled < 0.35 * charMaxLen) return "d";

  // Find point of max deviation from the start-end chord.
  let maxDev = 0, maxIdx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpDist(pts[i], start, end);
    if (d > maxDev) { maxDev = d; maxIdx = i; }
  }
  const bendRatio = straight > 1 ? maxDev / straight : 0;

  // Hook: sharp reversal concentrated in the final ~30% of the path.
  if (pts.length >= 3) {
    const tailStart = pts[Math.max(0, Math.floor(pts.length * 0.7))];
    const bodyVec = [tailStart[0] - start[0], tailStart[1] - start[1]];
    const tailVec = [end[0] - tailStart[0], end[1] - tailStart[1]];
    const bodyLen = Math.hypot(...bodyVec), tailLen = Math.hypot(...tailVec);
    if (bodyLen > 40 && tailLen > 15 && tailLen < bodyLen * 0.6) {
      const dotp = bodyVec[0] * tailVec[0] + bodyVec[1] * tailVec[1];
      const cos = dotp / (bodyLen * tailLen);
      if (cos < 0.3) return "g"; // 钩: direction flips sharply near the tail
    }
  }

  // Gradual fold (e.g. 横折): classify by the first segment's direction instead
  // of the full chord, mirroring how box-shaped strokes read visually.
  let dx, dy;
  if (bendRatio > 0.22 && maxIdx > 0) {
    dx = pts[maxIdx][0] - start[0];
    dy = pts[maxIdx][1] - start[1];
  } else {
    dx = end[0] - start[0];
    dy = end[1] - start[1];
  }

  const adx = Math.abs(dx), ady = Math.abs(dy);
  if (ady <= 0.35 * adx) return "h"; // 横 (also catches 提, folded in)
  if (adx <= 0.35 * ady) return "s"; // 竖
  // Diagonal: empirically, in this dataset's coordinate convention, a
  // same-sign (dx,dy) pair is 撇 and an opposite-sign pair is 捺 (verified
  // against 木's two legs: left leg dx=-344,dy=-395 (same sign) is 撇;
  // right leg dx=423,dy=-354 (opposite sign) is 捺).
  const sameSign = (dx > 0 && dy > 0) || (dx < 0 && dy < 0);
  return sameSign ? "p" : "n";
}

function tallyStrokes(medians) {
  const t = { h: 0, s: 0, p: 0, n: 0, d: 0, g: 0 };
  const lengths = medians.map(pathLength);
  const maxLen = Math.max(...lengths, 1);
  medians.forEach((stroke, i) => { t[classifyStroke(stroke, maxLen)]++; });
  return t;
}

const byChar = new Map();
for (const line of dictLines) {
  let obj;
  try { obj = JSON.parse(line); } catch { continue; }
  byChar.set(obj.character, obj);
}

// Direct (own-glyph) classification for every character we have graphics for.
// Used as-is for single/independent characters, and as a fallback for LR/TB
// compounds whose parts aren't independently available.
const directTally = new Map();
for (const [char, medians] of graphics) {
  directTally.set(char, tallyStrokes(medians));
}

const results = [];
let skippedNoGraphics = 0, skippedShape = 0, composedFromParts = 0;

for (const [char, obj] of byChar) {
  const medians = graphics.get(char);
  if (!medians || medians.length === 0) { skippedNoGraphics++; continue; }

  let structure = null, parts = null;
  if (obj.radical === char) {
    structure = "single";
    parts = [char];
  } else {
    const d = Array.from(obj.decomposition || "");
    if (d.length === 3 && (d[0] === LR_OP || d[0] === TB_OP) && d[1] !== "？" && d[2] !== "？") {
      structure = d[0] === LR_OP ? "LR" : "TB";
      parts = [d[1], d[2]];
    }
  }
  if (!structure) { skippedShape++; continue; }

  const strokeCount = medians.length;
  let strokes = directTally.get(char);

  // A compound glyph's own strokes are compressed to fit each half of the
  // box, which distorts the length-based heuristics above. Where both parts
  // exist as independent entries whose own stroke counts add up cleanly,
  // prefer summing their (better-proportioned) standalone classifications.
  if (structure !== "single") {
    const [p1, p2] = parts;
    const t1 = directTally.get(p1), t2 = directTally.get(p2);
    const c1 = graphics.get(p1)?.length, c2 = graphics.get(p2)?.length;
    if (t1 && t2 && c1 != null && c2 != null && c1 + c2 === strokeCount) {
      strokes = { h: 0, s: 0, p: 0, n: 0, d: 0, g: 0 };
      for (const k of Object.keys(strokes)) strokes[k] = t1[k] + t2[k];
      composedFromParts++;
    }
  }

  results.push({ char, structure, parts, strokeCount, strokes, common: freqRank.has(char) && freqRank.get(char) <= COMMON_CUTOFF });
}

console.log(`Total dictionary entries: ${byChar.size}`);
console.log(`Skipped (no graphics data): ${skippedNoGraphics}`);
console.log(`Skipped (incompatible shape): ${skippedShape}`);
console.log(`Kept: ${results.length}`);
console.log(`Common (freq rank <= ${COMMON_CUTOFF}): ${results.filter(r => r.common).length}`);

const byStructure = { single: 0, LR: 0, TB: 0 };
for (const r of results) byStructure[r.structure]++;
console.log("By structure:", byStructure);
console.log(`Composed from parts' own tallies: ${composedFromParts} / ${byStructure.LR + byStructure.TB} compounds`);

fs.writeFileSync(path.join(DIR, "data-full.json"), JSON.stringify(results));
console.log(`Wrote data-full.json (${(fs.statSync(path.join(DIR, "data-full.json")).size / 1024).toFixed(0)} KB)`);

// Spot-check a handful of characters we hand-curated earlier, to sanity check.
const spotChecks = ["明", "妈", "好", "你", "想", "猫", "木", "心", "门", "水", "花"];
console.log("\nSpot checks:");
for (const c of spotChecks) {
  const r = results.find(r => r.char === c);
  console.log(c, r ? JSON.stringify(r) : "MISSING");
}
