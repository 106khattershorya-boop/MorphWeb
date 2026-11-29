import { extractPage } from "./extract";

const { snapshot } = extractPage(document);
console.log("[MorphWeb] snapshot", snapshot);
