import { createRoot } from "react-dom/client";
import { Workspace } from "./Workspace.jsx";
import ErrorBoundary from "./ErrorBoundary.jsx";
import "./styles.css";

createRoot(document.getElementById("root")).render(
  <ErrorBoundary>
    <Workspace />
  </ErrorBoundary>,
);
