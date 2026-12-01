import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";

const canRegisterSw =
  "serviceWorker" in navigator &&
  (import.meta.env.PROD ||
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1");

if (canRegisterSw) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
