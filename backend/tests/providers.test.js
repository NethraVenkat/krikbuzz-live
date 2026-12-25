import test from "node:test";
import assert from "node:assert/strict";
import { aiService } from "../src/ai.js";
import { roundThrough, initialSeq } from "../../frontend/src/match.js";
const rows = roundThrough(initialSeq).filter((b) => b.innings === 2);
test("Gemini requests constrain outputs to permitted facts and fail closed", async (t) => {
  const ai = aiService({ geminiKey: "fixture", model: "test-model" });
  let selected = "scorer";
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    const value =
      selected === "first-option"
        ? body.generationConfig.responseSchema.enum[0]
        : selected;
    return Response.json({
      candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }],
    });
  });
  assert.match(
    await ai.ask("Who has scored the most?", rows),
    /runs this innings/,
  );
  selected = "block";
  assert.equal(await ai.moderate("a fixture message"), false);
  selected = "first-option";
  assert.equal(await ai.commentary(rows.at(-1)), rows.at(-1).commentary);
  const summary = await ai.summary(rows);
  assert.equal(summary.highlights.length, 3);
  assert.equal(summary.source, "gemini");
  selected = "invented claim";
  await assert.rejects(ai.commentary(rows.at(-1)), { statusCode: 503 });
  assert.ok(
    requests.every((r) => r.generationConfig.responseSchema.type === "STRING"),
  );
});
