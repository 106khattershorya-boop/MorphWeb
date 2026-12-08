import { togglePageView } from "../overlay/mount";
import { extractPage } from "./extract";

// CRXJS calls this on every injection; top-level code would run only once per page.
export function onExecute() {
  const { snapshot } = extractPage(document);
  togglePageView(document, snapshot);
}
