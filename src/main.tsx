import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { BlockerWarning } from "./components/ui/BlockerWarning";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <BlockerWarning />
    <App />
  </React.StrictMode>,
);

if (typeof window !== "undefined" && "serviceWorker" in navigator) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });
  const baseUrl = import.meta.env.BASE_URL ?? "/";
  navigator.serviceWorker.register(`${baseUrl}sw.js`, { scope: baseUrl }).catch(() => undefined);
}
