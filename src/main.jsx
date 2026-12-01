import { createRoot } from "react-dom/client";
import { Workspace } from "./Workspace.jsx";
import ErrorBoundary from "./ErrorBoundary.jsx";
import "./styles.css";

localStorage.removeItem("gh-atlas-session");
sessionStorage.removeItem("gh-atlas-session");

createRoot(document.getElementById("root")).render(
  <ErrorBoundary>
    <Workspace />
  </ErrorBoundary>,
);
