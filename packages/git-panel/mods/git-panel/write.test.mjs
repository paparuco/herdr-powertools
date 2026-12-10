import test from "node:test";
import assert from "node:assert/strict";
import { events, functionsFrom, view } from "../../../../docs/tests/mod-view.mjs";

const source = name => new URL(`./${name}.js`, import.meta.url);

function panelWith(exec, id = "copilot:auto", servers = { code: 0, stdout: '{"mcpServers":{"fixture":{}}}', stderr: "" }) {
  const run = (command, args, options) => command === "copilot" && args[0] === "mcp" ? Promise.resolve(servers) : exec(command, args, options);
  const write = functionsFrom(source("write"), { exec: run, home: () => "/home/fixture" }, ["writer", "prompt", "write"]);
  write.gather = async () => ({ stat: "story.txt | 1 +", diff: "+new line", added: "", earlier: [] });
  const panel = view(source("main"), { write });
  let field = "";
  Object.assign(panel, {
    root: "/work", on: null, writer: id, status: { staged: [1], unstaged: [], branch: "main" },
    drafts: new Map(), writers: new Map(), pending: {},
    input: { value: () => field, set_value: value => { field = value; } },
  });
  panel.showDraft(JSON.stringify([null, "/work"]));
  panel.setDraft(panel.draftKey, "My draft");
  return { panel, field: () => field };
}

for (const id of ["copilot:auto", "copilot:gpt-5.3-codex"]) {
  test(`${id} fills the panel with a cleaned message without committing`, async () => {
    const { panel, field } = panelWith(async (command, args) => {
      if (command !== "copilot") throw new Error("Only Copilot is installed");
      // Auto chooses the model later, so the CLI rejects reasoning effort for it.
      if (args[args.indexOf("--model") + 1] === "auto" && args.includes("--effort")) {
        return { code: 1, stdout: "", stderr: 'Model "auto" does not support reasoning effort configuration' };
      }
      if (!args.includes("fixture")) return { code: 1, stdout: "", stderr: "A configured MCP server started instead of being disabled" };
      return { code: 0, stdout: "```text\r\nfeat: add a new line\r\n- extend the story\r\n```\r\n", stderr: "" };
    }, id);
    panel.ask = () => assert.fail("Generating a message must not commit");
    const { cx, settle } = events();
    panel.generate(cx); await settle();
    assert.equal(field(), "feat: add a new line\n\n- extend the story");
    assert.equal(panel.note, null);
  });
}

const failures = [
  ["authentication failure", async () => ({ code: 1, stdout: "Sign in to continue", stderr: "Authentication required" }),
    "Copilot · Auto did not answer: Authentication required"],
  ["empty response", async () => ({ code: 0, stdout: " \n", stderr: "" }), "Copilot · Auto did not answer"],
  ["missing CLI", async () => { throw new Error("copilot not found"); }, "The program “copilot” was not found"],
  ["timeout", async () => { throw new Error("Program timed out"); }, "Program timed out"],
];

for (const [name, exec, expected] of failures) {
  test(`Copilot ${name} keeps the draft and reports the error`, async () => {
    const { panel, field } = panelWith(exec);
    const { cx, settle } = events();
    panel.generate(cx); await settle();
    assert.equal(field(), "My draft");
    assert.equal(panel.note.error, expected);
    assert.equal(panel.drafts.get(panel.draftKey).suggestion, undefined);
  });
}

test("Copilot MCP inventory failure preserves the draft and does not launch generation", async () => {
  const { panel, field } = panelWith(async () => assert.fail("Do not generate with an unreadable MCP inventory"), "copilot:auto",
    { code: 1, stdout: "", stderr: "MCP configuration is unreadable" });
  const { cx, settle } = events();
  panel.generate(cx); await settle();
  assert.equal(field(), "My draft");
  assert.equal(panel.note.error, "Copilot · Auto could not list MCP servers: MCP configuration is unreadable");
  assert.equal(panel.drafts.get(panel.draftKey).suggestion, undefined);
});
