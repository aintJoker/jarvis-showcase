// Claude's answers can quote emails and web pages, so nothing in them may become live markup.
import test from "node:test";
import assert from "node:assert/strict";
import { markdown } from "../public/core/markdown.js";

test("HTML in an answer is shown as text", () => {
  const html = markdown('<script>alert(1)</script> <img src=x onerror="alert(1)">');
  assert.doesNotMatch(html, /<script|<img/);
  assert.match(html, /&lt;script&gt;/);
});

test("HTML inside a code block is escaped too", () => {
  assert.doesNotMatch(markdown("```\n<script>alert(1)</script>\n```"), /<script/);
});

test("only http(s) links become links", () => {
  assert.doesNotMatch(markdown("[click](javascript:alert(1))"), /<a /);
  assert.doesNotMatch(markdown("[click](file:///C:/secret.txt)"), /<a /);
  assert.match(markdown("[docs](https://example.com/a)"), /<a href="https:\/\/example\.com\/a" target="_blank" rel="noopener">docs<\/a>/);
});

test("a quote in a link address can't break out of the href", () => {
  assert.doesNotMatch(markdown('[x](https://a.com/"onmouseover="alert(1))'), /"onmouseover/);
});

test("the everyday formatting works", () => {
  assert.equal(markdown("**bold** and *italic* and `code`"), "<p><b>bold</b> and <i>italic</i> and <code>code</code></p>");
  assert.equal(markdown("- one\n- two"), "<ul><li>one</li><li>two</li></ul>");
  assert.equal(markdown("1. one\n2. two"), "<ol><li>one</li><li>two</li></ol>");
  assert.equal(markdown("> quoted"), "<blockquote><p>quoted</p></blockquote>");
});
