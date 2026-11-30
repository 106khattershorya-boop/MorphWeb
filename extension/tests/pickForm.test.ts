// @vitest-environment jsdom
import { expect, it } from "vitest";
import { extractPage } from "../src/content/extract";
import { pickForm } from "../src/overlay/pickForm";

const pick = (html: string) => {
  document.body.innerHTML = html;
  return pickForm(extractPage(document).snapshot.elements).map((f) => f.label);
};

it("picks the form with the most fillable fields", () => {
  expect(
    pick(`<form><input name="search"><button>Go</button></form>
          <form><input name="user"><input name="pass" type="password"><input type="submit" value="Login"></form>
          <a href="/x">Help</a>`),
  ).toEqual(["user", "pass", "Login"]);
});

it("returns nothing when there are no fillable fields", () => {
  expect(pick(`<button>Menu</button><a href="/x">Home</a>`)).toEqual([]);
});
