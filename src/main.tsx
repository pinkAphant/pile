import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { parsePair } from "../shared/insideOut";
import "./index.css";

const query = new URLSearchParams(location.search);
const split = !query.has("seat") && parsePair(query.get("pair"), "driver");
const root = createRoot(document.getElementById("root")!);
if (split) {
  void import("./Tandem").then(({ Tandem }) => root.render(<StrictMode><Tandem id={split.id} /></StrictMode>));
} else {
  void import("./App").then(({ default: App }) => root.render(<StrictMode><App /></StrictMode>));
}
